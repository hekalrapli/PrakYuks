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
  if (handlerConfigured || Platform.OS === 'web') {
    return;
  }

  try {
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
  if (Platform.OS !== 'android') {
    return;
  }

  try {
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
    await ensureAndroidNotificationChannel();

    const current = await getPermissionsAsync();
    if (current.granted || current.status === 'granted') {
      return { granted: true, status: 'granted' };
    }

    if (current.canAskAgain === false) {
      return { granted: false, status: current.status ?? 'denied' };
    }

    const requested = await requestPermissionsAsync();
    const granted = requested.granted || requested.status === 'granted';
    return { granted, status: requested.status ?? (granted ? 'granted' : 'denied') };
  } catch {
    return { granted: false, status: 'error' };
  }
}

function resolveEasProjectId(): string | undefined {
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
  if (Platform.OS === 'web') {
    return null;
  }
  if (Platform.OS === 'ios' && !Device.isDevice) {
    return null;
  }

  try {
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
  if (!uid || isUnregistering || activeUserId !== uid || !isValidExpoPushToken(token)) {
    return;
  }

  const userRef = doc(db, 'users', uid);

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists() || isUnregistering || activeUserId !== uid) {
      return;
    }

    const rawTokens = snap.data()?.fcm_tokens;
    const existingTokens = Array.isArray(rawTokens)
      ? rawTokens.filter(isValidExpoPushToken)
      : [];

    const alreadyRegistered = existingTokens.includes(token);
    const hasPrevious = Boolean(
      previousToken && existingTokens.includes(previousToken)
    );

    if (alreadyRegistered && !hasPrevious && existingTokens.length <= MAX_FCM_TOKENS_PER_USER) {
      return;
    }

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

  const previousToken =
    activePushToken ??
    (await AsyncStorage.getItem(STORED_PUSH_TOKEN_KEY).catch(() => null));
  if (isUnregistering || activeUserId !== uid) {
    return { granted: false, token: null, reason: 'cancelled' };
  }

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

  isUnregistering = false;
  activeUserId = uid;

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

  activeRefreshSubscription?.remove();
  activeRefreshSubscription = null;

  try {
    const subscription = addPushTokenListener(async (event) => {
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
  const targetUid = uid ?? activeUserId;
  isUnregistering = true;
  activeUserId = null;

  activeRefreshSubscription?.remove();
  activeRefreshSubscription = null;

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

  if (!tokenToRemove) {
    tokenToRemove = await AsyncStorage.getItem(STORED_PUSH_TOKEN_KEY).catch(
      () => null
    );
  }
  if (!tokenToRemove) {
    tokenToRemove = await fetchExpoPushToken();
  }

  await AsyncStorage.removeItem(STORED_PUSH_TOKEN_KEY).catch(() => undefined);
  await dismissAllPresentedNotifications();

  if (!targetUid || !tokenToRemove) {
    isUnregistering = false;
    return;
  }

  try {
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
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function isBodyTextMatch(presented: string, target: string): boolean {
  if (!presented || !target) {
    return false;
  }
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
  if (!hasStructuredTargetData(a) || !hasStructuredTargetData(b)) {
    return false;
  }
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
  if (criteria.identifier && record.identifier === criteria.identifier) {
    return true;
  }
  if (criteria.data && isNotificationTargetMatch(record.data, criteria.data)) {
    return true;
  }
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

  if (pendingDismissAllPromise) {
    await pendingDismissAllPromise;
    return;
  }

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

  if (
    options?.remainingUnreadCount !== undefined &&
    options.remainingUnreadCount <= 0
  ) {
    await dismissAllPresentedNotifications();
    return;
  }

  try {
    if (criteria.identifier) {
      await dismissNotificationAsync(criteria.identifier).catch(() => undefined);
    }

    const presented = await getPresentedNotificationsAsync().catch(
      () => [] as Notification[]
    );
    const records = presented.map(extractPresentedRecord);
    const realRecords = records.filter((item) => !item.isSystemSummary);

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

    const matchedSet = new Set(matchedIds);
    const remainingRealCount = realRecords.filter(
      (item) => !matchedSet.has(item.identifier)
    ).length;

    // Pada Android 11 / Samsung One UI, menghapus anak terakhir dalam grup kadang
    // menyisakan ringkasan grup sistem (`ranker_group`); `cancelAll` membersihkan tuntas.
    if (records.length > 0 && remainingRealCount === 0) {
      await dismissAllNotificationsAsync().catch(() => undefined);
    }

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

  configureForegroundNotificationHandler();

  try {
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

  try {
    const lastResponse = getLastNotificationResponse();
    if (lastResponse) {
      handleResponse(lastResponse.notification, true);
    }
  } catch {
    // Abaikan bila getLastNotificationResponse tidak tersedia di runtime saat ini.
  }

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
