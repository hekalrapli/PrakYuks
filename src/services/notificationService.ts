/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 7: CORE FCM PUSH & PEMBERSIHAN TRAY ANDROID]
 * Peran File     : Mengelola izin notifikasi, channel Android (default), registrasi/hapus
 *                  Expo Push Token (users/{uid}.fcm_tokens), listener foreground & tap,
 *                  serta pembersihan tray notifikasi OS saat notifikasi dibaca di aplikasi.
 * Poin Dosen     : Pada Android 11 (Samsung One UI), notifikasi FCM background dibungkus grup
 *                  (foreign_notifications + ringkasan ranker_group). dismissPresentedNotificationsMatching
 *                  mencocokkan payload maupun judul/isi teks, dan memanggil dismissAllNotificationsAsync()
 *                  saat sisa belum dibaca = 0 agar grup notifikasi di tray ikut hilang bersih.
 * ============================================================================
 */
// src/services/notificationService.ts
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import {
  addNotificationReceivedListener,
  addNotificationResponseReceivedListener,
  addPushTokenListener,
  AndroidImportance,
  clearLastNotificationResponse,
  dismissAllNotificationsAsync,
  dismissNotificationAsync,
  getExpoPushTokenAsync,
  getLastNotificationResponse,
  getPermissionsAsync,
  getPresentedNotificationsAsync,
  requestPermissionsAsync,
  setBadgeCountAsync,
  setNotificationChannelAsync,
  setNotificationHandler,
  type Notification,
} from 'expo-notifications';
import {
  arrayRemove,
  arrayUnion,
  doc,
  getDoc,
  updateDoc,
} from 'firebase/firestore';
import { Platform } from 'react-native';

import { db } from './firebase';

export const DEFAULT_NOTIFICATION_CHANNEL_ID = 'default';
export const MAX_FCM_TOKENS_PER_USER = 5;
export const MIN_EXPO_PUSH_TOKEN_LENGTH = 20;
export const MAX_EXPO_PUSH_TOKEN_LENGTH = 120;

const EXPO_PUSH_TOKEN_REGEX = /^ExponentPushToken\[.+\]$/;
const FALLBACK_EAS_PROJECT_ID = '424ffacd-ce35-4722-be6e-a57a6ec91a5d';
const STORED_PUSH_TOKEN_KEY = '@prakpresensi:expo_push_token';

let handlerConfigured = false;
let activePushToken: string | null = null;
let activeUserId: string | null = null;
let isUnregistering = false;
let lastNativeTokenEvent: string | null = null;
let pendingRegistrationPromise: Promise<PushRegistrationResult> | null = null;
let activeRefreshSubscription: { remove: () => void } | null = null;
let pendingDismissAllPromise: Promise<void> | null = null;
let lastSyncedBadgeCount: number | null = null;

export interface NotificationTargetPayload {
  sessionId?: string;
  practicumId?: string;
  fineId?: string;
  orderId?: string;
  type?:
    | 'session_created'
    | 'session_opened'
    | 'schedule_modified'
    | 'leave_submitted'
    | 'leave_decision'
    | 'fine_created'
    | 'payment_success'
    | 'payment_failed'
    | string;
}

export interface ForegroundNotificationPayload {
  id: string;
  title: string;
  body: string;
  data: NotificationTargetPayload;
}

export interface TappedNotificationPayload {
  id: string;
  title: string;
  body: string;
  data: NotificationTargetPayload;
}

export interface DismissNotificationMatchCriteria {
  identifier?: string;
  title?: string;
  body?: string;
  data?: NotificationTargetPayload;
}

export interface PushRegistrationResult {
  granted: boolean;
  token: string | null;
  reason?: string;
}

/**
 * Validasi format Expo Push Token sesuai aturan Firestore (`ExponentPushToken[...]`,
 * panjang 20–120 karakter).
 */
export function isValidExpoPushToken(token: unknown): token is string {
  // Validasi tipe, panjang 20–120 karakter, dan pola `ExponentPushToken[...]` agar sesuai aturan Firestore.
  return (
    typeof token === 'string' &&
    token.length >= MIN_EXPO_PUSH_TOKEN_LENGTH &&
    token.length <= MAX_EXPO_PUSH_TOKEN_LENGTH &&
    EXPO_PUSH_TOKEN_REGEX.test(token)
  );
}

/**
 * FR-P2-01: Mengatur perilaku notifikasi saat aplikasi sedang terbuka (foreground)
 * agar tetap menampilkan banner sistem dan memutar suara notifikasi.
 */
export function configureForegroundNotificationHandler(): void {
  // Lewati bila handler sudah terpasang (idempoten) atau berjalan di platform web.
  if (handlerConfigured || Platform.OS === 'web') {
    return;
  }

  try {
    // Tampilkan banner & suara di foreground, namun matikan daftar tray/badge otomatis
    // agar kotak masuk dan angka badge tetap dikendalikan penuh oleh aplikasi.
    setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: false,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
    handlerConfigured = true;
  } catch {
    // Abaikan bila dijalankan di lingkungan yang tidak mendukung native notification handler.
  }
}

/**
 * Wajib dipanggil pada Android (terutama Android 13+) sebelum meminta izin
 * notifikasi dan sebelum mengambil push token.
 */
export async function ensureAndroidNotificationChannel(): Promise<void> {
  // Notification channel hanya berlaku di Android; lewati di iOS/web.
  if (Platform.OS !== 'android') {
    return;
  }

  try {
    // Daftarkan channel `default` berprioritas MAX agar notifikasi muncul sebagai heads-up banner dengan getar.
    await setNotificationChannelAsync(DEFAULT_NOTIFICATION_CHANNEL_ID, {
      name: 'Notifikasi Praktikum',
      importance: AndroidImportance.MAX,
      vibrationPattern: [0, 250, 250, 250],
      lightColor: '#C9492B',
    });
  } catch {
    // Abaikan bila channel tidak dapat dibuat (mis. lingkungan non-native).
  }
}

/**
 * Meminta izin notifikasi secara aman. Penolakan izin tidak pernah melempar error
 * maupun membuat aplikasi crash.
 */
export async function requestNotificationPermission(): Promise<{
  granted: boolean;
  status: string;
}> {
  if (Platform.OS === 'web') {
    return { granted: false, status: 'unavailable' };
  }

  try {
    // Pastikan channel Android sudah dibuat terlebih dahulu sebelum cek/minta izin (syarat Android 13+).
    await ensureAndroidNotificationChannel();

    // Cek status izin saat ini agar tidak memunculkan dialog OS bila sudah diizinkan.
    const current = await getPermissionsAsync();
    if (current.granted || current.status === 'granted') {
      return { granted: true, status: 'granted' };
    }

    // Jika pengguna memilih menolak permanen, hentikan tanpa memicu dialog ulang.
    if (current.canAskAgain === false) {
      return { granted: false, status: current.status ?? 'denied' };
    }

    // Minta izin runtime ke OS dan kembalikan status ternormalisasi.
    const requested = await requestPermissionsAsync();
    const granted = requested.granted || requested.status === 'granted';
    return { granted, status: requested.status ?? (granted ? 'granted' : 'denied') };
  } catch {
    return { granted: false, status: 'error' };
  }
}

function resolveEasProjectId(): string | undefined {
  // Prioritaskan projectId dari konfigurasi EAS build, lalu fallback ke app.json extra dan konstanta cadangan.
  const fromEasConfig = Constants.easConfig?.projectId;
  if (typeof fromEasConfig === 'string' && fromEasConfig.trim().length > 0) {
    return fromEasConfig.trim();
  }

  const extra = Constants.expoConfig?.extra as
    | { eas?: { projectId?: string } }
    | undefined;
  const fromExtra = extra?.eas?.projectId;
  if (typeof fromExtra === 'string' && fromExtra.trim().length > 0) {
    return fromExtra.trim();
  }

  return FALLBACK_EAS_PROJECT_ID;
}

/**
 * Mengambil Expo Push Token (`ExponentPushToken[...]`).
 * Mengembalikan null secara aman bila berjalan di simulator tanpa dukungan push,
 * Expo Go, atau sebelum `google-services.json` dipasang di development build.
 */
export async function fetchExpoPushToken(): Promise<string | null> {
  // Web dan iOS Simulator tidak dapat menerbitkan token push native.
  if (Platform.OS === 'web') {
    return null;
  }
  if (Platform.OS === 'ios' && !Device.isDevice) {
    return null;
  }

  try {
    // Siapkan channel Android & EAS projectId, lalu minta Expo Push Token dan validasi formatnya.
    await ensureAndroidNotificationChannel();
    const projectId = resolveEasProjectId();
    const response = await getExpoPushTokenAsync({ projectId });
    const token = response?.data?.trim() ?? '';
    return isValidExpoPushToken(token) ? token : null;
  } catch (error) {
    console.warn(
      '[PushNotification] Gagal mengambil Expo Push Token:',
      error instanceof Error ? error.message : error
    );
    return null;
  }
}

/**
 * Menyimpan Expo Push Token ke field `fcm_tokens` pada dokumen `users/{uid}`.
 * Menjaga agar seluruh elemen valid dan jumlahnya tidak melebihi `MAX_FCM_TOKENS_PER_USER` (5).
 */
export async function saveUserPushToken(
  uid: string,
  token: string,
  previousToken?: string | null
): Promise<void> {
  // Cegah race condition: batalkan penyimpanan bila sedang logout, user berganti, atau token tidak valid.
  if (!uid || isUnregistering || activeUserId !== uid || !isValidExpoPushToken(token)) {
    return;
  }

  const userRef = doc(db, 'users', uid);

  try {
    // Baca daftar fcm_tokens saat ini dan cek ulang sesi aktif setelah operasi async selesai.
    const snap = await getDoc(userRef);
    if (!snap.exists() || isUnregistering || activeUserId !== uid) {
      return;
    }

    // Saring hanya token valid agar entri rusak/usang tidak ikut dipertahankan.
    const rawTokens = snap.data()?.fcm_tokens;
    const existingTokens = Array.isArray(rawTokens)
      ? rawTokens.filter(isValidExpoPushToken)
      : [];

    const alreadyRegistered = existingTokens.includes(token);
    const hasPrevious = Boolean(
      previousToken && existingTokens.includes(previousToken)
    );

    // Lewati write ke Firestore bila token sudah terdaftar, tidak ada rotasi, dan masih dalam batas maks 5.
    if (alreadyRegistered && !hasPrevious && existingTokens.length <= MAX_FCM_TOKENS_PER_USER) {
      return;
    }

    // Jalur cepat: cukup tambahkan dengan arrayUnion jika kuota (< 5) masih tersedia dan tidak perlu mengganti token lama.
    if (
      !hasPrevious &&
      !alreadyRegistered &&
      existingTokens.length < MAX_FCM_TOKENS_PER_USER
    ) {
      await updateDoc(userRef, {
        fcm_tokens: arrayUnion(token),
      });
      return;
    }

    // Jalur rotasi/pembatasan: hapus token lama & duplikat, sisakan maks 4 token terbaru lalu tambah token aktif (total maks 5).
    const filtered = existingTokens.filter(
      (item) => item !== token && item !== previousToken
    );
    const trimmed = filtered.slice(-(MAX_FCM_TOKENS_PER_USER - 1));
    const nextTokens = [...trimmed, token];

    await updateDoc(userRef, {
      fcm_tokens: nextTokens,
    });
  } catch {
    if (isUnregistering || activeUserId !== uid) {
      return;
    }
    // Fallback offline/cache: gunakan arrayUnion bila pembacaan awal gagal.
    try {
      await updateDoc(userRef, {
        fcm_tokens: arrayUnion(token),
      });
    } catch (error) {
      console.warn(
        '[PushNotification] Gagal menyimpan fcm_tokens ke Firestore:',
        error instanceof Error ? error.message : error
      );
    }
  }
}

async function performUserPushRegistration(
  uid: string
): Promise<PushRegistrationResult> {
  // Siapkan foreground handler lalu minta izin OS; hentikan bila ditolak atau pengguna keburu logout.
  configureForegroundNotificationHandler();

  const permission = await requestNotificationPermission();
  if (!permission.granted || isUnregistering || activeUserId !== uid) {
    console.warn(
      `[PushNotification] Registrasi dilewati untuk ${uid}: izin=${permission.status}`
    );
    return {
      granted: false,
      token: null,
      reason: `permission-${permission.status}`,
    };
  }

  // Ambil Expo Push Token dari perangkat fisik; bila gagal/tidak tersedia, akhiri tanpa crash.
  const token = await fetchExpoPushToken();
  if (!token || isUnregistering || activeUserId !== uid) {
    console.warn(
      `[PushNotification] Token tidak tersedia untuk ${uid} (isDevice=${Device.isDevice}).`
    );
    return {
      granted: true,
      token: null,
      reason: Device.isDevice ? 'token-unavailable' : 'not-physical-device',
    };
  }

  // Ambil token perangkat sebelumnya dari memori/AsyncStorage agar rotasi token mengganti entri lama di Firestore.
  const previousToken =
    activePushToken ??
    (await AsyncStorage.getItem(STORED_PUSH_TOKEN_KEY).catch(() => null));
  if (isUnregistering || activeUserId !== uid) {
    return { granted: false, token: null, reason: 'cancelled' };
  }

  // Simpan token aktif ke cache lokal dan sinkronkan ke dokumen `users/{uid}.fcm_tokens`.
  activePushToken = token;
  await AsyncStorage.setItem(STORED_PUSH_TOKEN_KEY, token).catch(() => undefined);
  await saveUserPushToken(uid, token, previousToken);
  console.info(`[PushNotification] Token berhasil diproses untuk users/${uid}.`);

  return { granted: true, token };
}

/**
 * FR-P2-01: Meminta izin notifikasi saat login, mengambil Expo Push Token,
 * dan menyimpannya ke `users/{uid}.fcm_tokens`.
 */
export async function registerUserPushNotifications(
  uid: string
): Promise<PushRegistrationResult> {
  if (!uid) {
    return { granted: false, token: null, reason: 'missing-uid' };
  }

  // Reset status logout dan kunci sesi registrasi ke UID pengguna yang baru login.
  isUnregistering = false;
  activeUserId = uid;

  // Simpan promise berjalan agar proses logout bisa menunggu registrasi selesai sebelum menghapus token.
  const task = performUserPushRegistration(uid);
  pendingRegistrationPromise = task;
  try {
    return await task;
  } finally {
    if (pendingRegistrationPromise === task) {
      pendingRegistrationPromise = null;
    }
  }
}

/**
 * Mendengarkan pembaruan token perangkat dari OS selama pengguna sedang login,
 * lalu memperbarui `users/{uid}.fcm_tokens`.
 */
export function subscribePushTokenRefresh(uid: string): () => void {
  if (!uid || Platform.OS === 'web') {
    return () => {};
  }

  // Putus listener refresh sebelumnya agar tidak ada langganan ganda saat berganti akun.
  activeRefreshSubscription?.remove();
  activeRefreshSubscription = null;

  try {
    const subscription = addPushTokenListener(async (event) => {
      // Abaikan event jika pengguna sudah logout/berganti atau OS mengirim token native yang identik.
      if (isUnregistering || activeUserId !== uid) {
        return;
      }

      const rawData = typeof event?.data === 'string' ? event.data.trim() : '';
      if (!rawData || rawData === lastNativeTokenEvent) {
        return;
      }
      lastNativeTokenEvent = rawData;

      // Hanya proses bila sudah selesai registrasi awal dan event membawa perubahan.
      if (!activePushToken) {
        return;
      }

      // Gunakan token Expo langsung bila valid, atau tukar token native terbaru ke Expo Push Token.
      const candidate = isValidExpoPushToken(rawData)
        ? rawData
        : await fetchExpoPushToken();

      if (
        !candidate ||
        candidate === activePushToken ||
        isUnregistering ||
        activeUserId !== uid
      ) {
        return;
      }

      // Perbarui cache lokal dan ganti token lama di `users/{uid}.fcm_tokens`.
      const previous =
        activePushToken ??
        (await AsyncStorage.getItem(STORED_PUSH_TOKEN_KEY).catch(() => null));
      activePushToken = candidate;
      await AsyncStorage.setItem(STORED_PUSH_TOKEN_KEY, candidate).catch(
        () => undefined
      );
      await saveUserPushToken(uid, candidate, previous);
    });

    activeRefreshSubscription = subscription;

    return () => {
      subscription.remove();
      if (activeRefreshSubscription === subscription) {
        activeRefreshSubscription = null;
      }
    };
  } catch {
    return () => {};
  }
}

/**
 * FR-P2-01: Menghapus token perangkat saat ini dari `users/{uid}.fcm_tokens`
 * menggunakan `arrayRemove` sebelum `signOut(auth)` dijalankan.
 */
export async function unregisterUserPushToken(uid?: string): Promise<void> {
  // Tandai proses logout segera dan lepas listener refresh agar tidak ada penulisan token susulan.
  const targetUid = uid ?? activeUserId;
  isUnregistering = true;
  activeUserId = null;

  activeRefreshSubscription?.remove();
  activeRefreshSubscription = null;

  // Tunggu registrasi token yang sedang berjalan (jika ada) agar token tidak tertulis ulang setelah dihapus.
  if (pendingRegistrationPromise) {
    await pendingRegistrationPromise.catch(() => undefined);
    pendingRegistrationPromise = null;
  }

  let tokenToRemove = activePushToken;
  activePushToken = null;
  lastNativeTokenEvent = null;

  if (Platform.OS === 'web') {
    isUnregistering = false;
    return;
  }

  // Cari token yang harus dihapus secara berurutan: memori -> AsyncStorage -> ambil ulang dari Expo.
  if (!tokenToRemove) {
    tokenToRemove = await AsyncStorage.getItem(STORED_PUSH_TOKEN_KEY).catch(
      () => null
    );
  }
  if (!tokenToRemove) {
    tokenToRemove = await fetchExpoPushToken();
  }

  // Bersihkan cache token lokal dan hapus semua notifikasi akun lama di tray OS.
  await AsyncStorage.removeItem(STORED_PUSH_TOKEN_KEY).catch(() => undefined);
  await dismissAllPresentedNotifications();

  if (!targetUid || !tokenToRemove) {
    isUnregistering = false;
    return;
  }

  try {
    // Hapus hanya token perangkat ini dari Firestore agar perangkat lain milik user tetap menerima push.
    await updateDoc(doc(db, 'users', targetUid), {
      fcm_tokens: arrayRemove(tokenToRemove),
    });
  } catch (error) {
    console.warn(
      '[PushNotification] Gagal menghapus fcm_tokens saat logout:',
      error instanceof Error ? error.message : error
    );
  } finally {
    isUnregistering = false;
  }
}

function parseTargetPayload(raw: unknown): NotificationTargetPayload {
  if (!raw || typeof raw !== 'object') {
    return {};
  }

  // Normalisasi key target dari format camelCase maupun snake_case agar deep link konsisten lintas sumber push.
  const record = raw as Record<string, unknown>;
  return {
    sessionId:
      typeof record.sessionId === 'string'
        ? record.sessionId
        : typeof record.session_id === 'string'
          ? record.session_id
          : undefined,
    practicumId:
      typeof record.practicumId === 'string'
        ? record.practicumId
        : typeof record.practicum_id === 'string'
          ? record.practicum_id
          : undefined,
    fineId:
      typeof record.fineId === 'string'
        ? record.fineId
        : typeof record.fine_id === 'string'
          ? record.fine_id
          : undefined,
    orderId:
      typeof record.orderId === 'string'
        ? record.orderId
        : typeof record.order_id === 'string'
          ? record.order_id
          : undefined,
    type: typeof record.type === 'string' ? record.type : undefined,
  };
}

function normalizeNotificationText(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  // Seragamkan spasi & huruf kecil agar pencocokan teks tray OS vs kotak masuk lebih toleran.
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function isBodyTextMatch(presented: string, target: string): boolean {
  if (!presented || !target) {
    return false;
  }
  // Cocokkan teks penuh terlebih dahulu sebelum fallback ke pencocokan awalan.
  if (presented === target) {
    return true;
  }
  // Android / Samsung One UI dapat memotong pratinjau teks panjang dengan elipsis.
  const cleanPresented = presented.replace(/(\.\.\.|…)+$/g, '').trim();
  const cleanTarget = target.replace(/(\.\.\.|…)+$/g, '').trim();
  if (cleanPresented.length >= 20 && cleanTarget.startsWith(cleanPresented)) {
    return true;
  }
  if (cleanTarget.length >= 20 && cleanPresented.startsWith(cleanTarget)) {
    return true;
  }
  return false;
}

function hasStructuredTargetData(data: NotificationTargetPayload): boolean {
  return Boolean(
    data.type || data.sessionId || data.practicumId || data.fineId || data.orderId
  );
}

/**
 * Membandingkan payload target terstruktur antara notifikasi OS dan dokumen kotak masuk.
 */
export function isNotificationTargetMatch(
  a: NotificationTargetPayload,
  b: NotificationTargetPayload
): boolean {
  // Pastikan kedua sisi membawa identitas target terstruktur sebelum dibandingkan.
  if (!hasStructuredTargetData(a) || !hasStructuredTargetData(b)) {
    return false;
  }
  // Prioritaskan kecocokan identitas paling spesifik: orderId (pembayaran), fineId (denda), lalu sessionId.
  if (a.orderId && b.orderId) {
    return a.orderId === b.orderId && (!a.type || !b.type || a.type === b.type);
  }
  if (a.fineId && b.fineId) {
    return a.fineId === b.fineId && (!a.type || !b.type || a.type === b.type);
  }
  if (a.sessionId && b.sessionId) {
    if (a.sessionId !== b.sessionId) {
      return false;
    }
    if (a.practicumId && b.practicumId && a.practicumId !== b.practicumId) {
      return false;
    }
    if (a.type && b.type && a.type !== b.type) {
      return false;
    }
    return true;
  }
  return false;
}

interface PresentedNotificationRecord {
  identifier: string;
  title: string;
  body: string;
  bigText: string;
  data: NotificationTargetPayload;
  isSystemSummary: boolean;
}

function extractPresentedRecord(
  notification: Notification
): PresentedNotificationRecord {
  // Ekstrak konten standar Expo sekaligus extras bawaan Android (`android.title`, `android.text`, `android.bigText`)
  // karena notifikasi FCM background pada Android 11 sering tidak mengisi field `content.data` lengkap.
  const identifier = notification.request.identifier ?? '';
  const content = notification.request.content;
  const rawData =
    content.data && typeof content.data === 'object'
      ? (content.data as Record<string, unknown>)
      : {};

  const title = normalizeNotificationText(
    content.title ?? rawData['android.title']
  );
  const body = normalizeNotificationText(
    content.body ?? rawData['android.text']
  );
  const bigText = normalizeNotificationText(
    rawData['android.bigText'] ?? rawData['android.text'] ?? content.body
  );
  const data = parseTargetPayload(content.data);

  // Deteksi baris ringkasan grup bawaan OS (`ranker_group`, `expo-group-summary`, atau baris kosong)
  // agar dipisahkan dari notifikasi nyata saat menghitung sisa tray.
  const lowerId = identifier.toLowerCase();
  const isSystemSummary =
    lowerId.includes('ranker_group') ||
    lowerId.includes('expo-group-summary') ||
    lowerId.includes('id=2147483647') ||
    (!title && !body && !bigText && !hasStructuredTargetData(data));

  return {
    identifier,
    title,
    body,
    bigText,
    data,
    isSystemSummary,
  };
}

function matchesDismissCriteria(
  record: PresentedNotificationRecord,
  criteria: DismissNotificationMatchCriteria
): boolean {
  // Tahap 1 & 2: cocokkan berdasarkan identifier OS eksak atau payload target terstruktur.
  if (criteria.identifier && record.identifier === criteria.identifier) {
    return true;
  }
  if (criteria.data && isNotificationTargetMatch(record.data, criteria.data)) {
    return true;
  }
  // Tahap 3 (fallback Android 11 FCM background): cocokkan judul dan teks isi/bigText yang dinormalisasi.
  const targetTitle = normalizeNotificationText(criteria.title);
  const targetBody = normalizeNotificationText(criteria.body);
  if (targetTitle && record.title === targetTitle) {
    if (!targetBody) {
      return true;
    }
    if (
      isBodyTextMatch(record.body, targetBody) ||
      isBodyTextMatch(record.bigText, targetBody)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Menyelaraskan angka lencana (badge) ikon aplikasi pada launcher yang mendukungnya.
 */
export async function syncAppBadgeCount(unreadCount: number): Promise<void> {
  if (Platform.OS === 'web') {
    return;
  }

  // Normalisasi angka ke bilangan bulat >= 0 dan lewati panggilan native bila nilainya belum berubah.
  const normalized = Math.max(0, Math.trunc(Number.isFinite(unreadCount) ? unreadCount : 0));
  if (lastSyncedBadgeCount === normalized) {
    return;
  }
  lastSyncedBadgeCount = normalized;

  try {
    await setBadgeCountAsync(normalized);
  } catch {
    // Beberapa launcher Android tidak mendukung badge angka; abaikan dengan aman.
  }
}

/**
 * Menghapus seluruh notifikasi aplikasi dari bilah notifikasi OS (termasuk ringkasan grup
 * otomatis `ranker_group` pada Android 11 / Samsung One UI) dan mereset badge ke 0.
 */
export async function dismissAllPresentedNotifications(): Promise<void> {
  if (Platform.OS === 'web') {
    return;
  }

  // Gabungkan pemanggilan paralel agar tidak memanggil native clear berulang bersamaan.
  if (pendingDismissAllPromise) {
    await pendingDismissAllPromise;
    return;
  }

  // Hapus seluruh notifikasi tray termasuk ringkasan grup OS, lalu paksa reset badge ke 0.
  const task = (async () => {
    try {
      await dismissAllNotificationsAsync();
    } catch {
      // Abaikan kegagalan native agar tidak mengganggu alur aplikasi.
    }
    lastSyncedBadgeCount = null;
    await syncAppBadgeCount(0);
  })();

  pendingDismissAllPromise = task;
  try {
    await task;
  } finally {
    if (pendingDismissAllPromise === task) {
      pendingDismissAllPromise = null;
    }
  }
}

/**
 * Menghapus notifikasi OS yang cocok dengan item yang baru dibaca/diketuk.
 * - Mendukung notifikasi foreground (payload terstruktur) maupun notifikasi FCM background
 *   di Android 11 (`foreign_notifications` yang hanya menyimpan judul & isi di extras).
 * - Bila tidak ada lagi notifikasi belum dibaca (`remainingUnreadCount === 0`) atau seluruh
 *   notifikasi nyata di tray sudah terhapus, memanggil `dismissAllNotificationsAsync()`
 *   agar grup ringkasan bawaan Android/Samsung (`ranker_group`) ikut bersih sepenuhnya.
 */
export async function dismissPresentedNotificationsMatching(
  criteria: DismissNotificationMatchCriteria,
  options?: { remainingUnreadCount?: number }
): Promise<void> {
  if (Platform.OS === 'web') {
    return;
  }

  // Jalur cepat: bila sisa belum dibaca di kotak masuk sudah 0, bersihkan seluruh tray sekaligus
  // agar grup ringkasan otomatis Android 11 / Samsung One UI tidak tertinggal.
  if (
    options?.remainingUnreadCount !== undefined &&
    options.remainingUnreadCount <= 0
  ) {
    await dismissAllPresentedNotifications();
    return;
  }

  try {
    // Jika identifier OS diketahui (mis. dari tap langsung), hapus item tersebut terlebih dahulu.
    if (criteria.identifier) {
      await dismissNotificationAsync(criteria.identifier).catch(() => undefined);
    }

    // Baca seluruh notifikasi aktif di tray OS lalu pisahkan notifikasi nyata dari ringkasan grup sistem.
    const presented = await getPresentedNotificationsAsync().catch(
      () => [] as Notification[]
    );
    const records = presented.map(extractPresentedRecord);
    const realRecords = records.filter((item) => !item.isSystemSummary);

    // Kumpulkan seluruh ID notifikasi nyata yang cocok dengan payload atau teks notifikasi yang dibaca.
    const matchedIds = Array.from(
      new Set(
        realRecords
          .filter((item) => matchesDismissCriteria(item, criteria))
          .map((item) => item.identifier)
          .filter(Boolean)
      )
    );

    if (matchedIds.length > 0) {
      await Promise.allSettled(
        matchedIds.map((id) => dismissNotificationAsync(id))
      );
    }

    // Hitung sisa notifikasi nyata di tray setelah penghapusan parsial dilakukan.
    const matchedSet = new Set(matchedIds);
    const remainingRealCount = realRecords.filter(
      (item) => !matchedSet.has(item.identifier)
    ).length;

    // Pada Android 11 / Samsung One UI, menghapus anak terakhir dalam grup kadang
    // menyisakan ringkasan grup sistem (`ranker_group`); `cancelAll` membersihkan tuntas.
    if (records.length > 0 && remainingRealCount === 0) {
      await dismissAllNotificationsAsync().catch(() => undefined);
    }

    // Sinkronkan angka badge ikon aplikasi sesuai sisa belum dibaca atau 0 bila tray sudah kosong.
    if (options?.remainingUnreadCount !== undefined) {
      await syncAppBadgeCount(options.remainingUnreadCount);
    } else if (records.length > 0 && remainingRealCount === 0) {
      await syncAppBadgeCount(0);
    }
  } catch {
    // Abaikan error platform agar interaksi pengguna tetap lancar.
  }
}

function buildTappedPayload(notification: Notification): TappedNotificationPayload {
  // Baca judul, isi, dan payload deep link dengan fallback ke extras Android untuk notifikasi background FCM.
  const content = notification.request.content;
  const rawData =
    content.data && typeof content.data === 'object'
      ? (content.data as Record<string, unknown>)
      : {};
  const data = parseTargetPayload(content.data);
  const title =
    typeof content.title === 'string' && content.title.trim()
      ? content.title.trim()
      : typeof rawData['android.title'] === 'string'
        ? rawData['android.title'].trim()
        : '';
  const body =
    typeof content.body === 'string' && content.body.trim()
      ? content.body.trim()
      : typeof rawData['android.bigText'] === 'string'
        ? rawData['android.bigText'].trim()
        : typeof rawData['android.text'] === 'string'
          ? rawData['android.text'].trim()
          : '';
  // Buat ID deterministik cadangan bila OS tidak menyertakan identifier unik untuk deduplikasi tap.
  const rawId = notification.request.identifier?.trim();
  const fallbackId = `${data.type ?? 'notif'}:${data.orderId ?? data.fineId ?? data.sessionId ?? title}:${notification.date ?? 0}`;

  return {
    id: rawId || fallbackId,
    title,
    body,
    data,
  };
}

function clearHandledLastNotificationResponse(): void {
  try {
    clearLastNotificationResponse();
  } catch {
    // Abaikan bila tidak didukung di lingkungan saat ini.
  }
}

/**
 * Listener notifikasi saat aplikasi sedang di foreground (untuk menampilkan in-app toast/banner).
 */
export function subscribeForegroundNotifications(
  onNotification: (payload: ForegroundNotificationPayload) => void
): () => void {
  if (Platform.OS === 'web') {
    return () => {};
  }

  // Pastikan konfigurasi foreground aktif sebelum mendaftarkan listener penerima notifikasi.
  configureForegroundNotificationHandler();

  try {
    // Teruskan notifikasi yang tiba saat aplikasi terbuka ke callback UI (toast/banner in-app).
    const subscription = addNotificationReceivedListener(
      (notification) => {
        const content = notification.request.content;
        onNotification({
          id: notification.request.identifier,
          title: content.title?.trim() || 'Notifikasi Praktikum',
          body: content.body?.trim() || '',
          data: parseTargetPayload(content.data),
        });
      }
    );

    return () => {
      subscription.remove();
    };
  } catch {
    return () => {};
  }
}

/**
 * Listener saat pengguna mengetuk notifikasi (baik dari background maupun cold start).
 * Otomatis menghapus notifikasi yang diketuk dari bilah notifikasi OS dan membersihkan
 * respons terakhir agar tidak diputar ulang saat layar dimuat ulang.
 */
export function subscribeNotificationResponses(
  onTap: (payload: TappedNotificationPayload) => void
): () => void {
  if (Platform.OS === 'web') {
    return () => {};
  }

  let active = true;

  // Handler terpusat saat notifikasi diketuk: bersihkan tray OS, hapus cache respons terakhir, lalu picu deep link.
  const handleResponse = (
    notification: Notification,
    shouldClearLastResponse: boolean
  ) => {
    if (!active) return;
    const payload = buildTappedPayload(notification);
    void dismissPresentedNotificationsMatching({
      identifier: notification.request.identifier,
      title: payload.title,
      body: payload.body,
      data: payload.data,
    });
    if (shouldClearLastResponse) {
      clearHandledLastNotificationResponse();
    }
    onTap(payload);
  };

  // Skenario cold start: tangkap notifikasi yang memicu pembukaan aplikasi dari kondisi tertutup penuh.
  try {
    const lastResponse = getLastNotificationResponse();
    if (lastResponse) {
      handleResponse(lastResponse.notification, true);
    }
  } catch {
    // Abaikan bila getLastNotificationResponse tidak tersedia di runtime saat ini.
  }

  // Skenario warm/background: dengarkan ketukan notifikasi secara real-time selama listener aktif.
  try {
    const subscription = addNotificationResponseReceivedListener(
      (response) => {
        handleResponse(response.notification, true);
      }
    );

    return () => {
      active = false;
      subscription.remove();
    };
  } catch {
    return () => {
      active = false;
    };
  }
}
