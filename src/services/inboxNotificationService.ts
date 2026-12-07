/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 7: KOTAK MASUK NOTIFIKASI IN-APP]
 * Peran File     : Menyimpan & menyinkronkan riwayat notifikasi di users/{uid}/notifications
 *                  agar pemberitahuan tetap terbaca walau pengguna sedang logout/offline,
 *                  serta markMatchingInboxNotificationsAsRead() saat notifikasi OS diketuk.
 * ============================================================================
 */
// src/services/inboxNotificationService.ts
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';

import type { FirestoreTimestamp } from '@/types/attendance';
import { getHumanReadableErrorMessage } from './errorHandler';
import { db } from './firebase';
import {
  isNotificationTargetMatch,
  type NotificationTargetPayload,
} from './notificationService';
import { timestampToEpochMs } from './paymentDataService';

const MAX_INBOX_ITEMS = 50;
const MAX_TITLE_LENGTH = 120;
const MAX_BODY_LENGTH = 400;

export interface AppNotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  data: NotificationTargetPayload;
  read: boolean;
  createdAt: FirestoreTimestamp;
}

function truncateText(text: string, maxLength: number): string {
  // Potong teks yang melebihi batas karakter dengan elipsis agar dokumen Firestore tetap ringkas.
  const trimmed = text.trim();
  if (trimmed.length <= maxLength) {
    return trimmed;
  }
  return `${trimmed.slice(0, maxLength - 1)}…`;
}

function parseDataRecord(raw: unknown): NotificationTargetPayload {
  if (!raw || typeof raw !== 'object') {
    return {};
  }
  // Ambil hanya field target deep-link bertipe string yang dikenal agar struktur payload aman.
  const rec = raw as Record<string, unknown>;
  return {
    type: typeof rec.type === 'string' ? rec.type : undefined,
    sessionId: typeof rec.sessionId === 'string' ? rec.sessionId : undefined,
    practicumId: typeof rec.practicumId === 'string' ? rec.practicumId : undefined,
    fineId: typeof rec.fineId === 'string' ? rec.fineId : undefined,
    orderId: typeof rec.orderId === 'string' ? rec.orderId : undefined,
  };
}

function mapNotificationDoc(id: string, data: DocumentData): AppNotificationItem {
  // Konversi dokumen mentah Firestore menjadi model `AppNotificationItem` dengan nilai cadangan aman.
  const parsedData = parseDataRecord(data.data);
  const type =
    typeof data.type === 'string' && data.type.trim()
      ? data.type.trim()
      : parsedData.type ?? 'general';

  return {
    id,
    type,
    title: typeof data.title === 'string' ? data.title : 'Notifikasi',
    body: typeof data.body === 'string' ? data.body : '',
    data: { ...parsedData, type },
    read: data.read === true,
    createdAt: (data.createdAt as FirestoreTimestamp | undefined) ?? null,
  };
}

/**
 * Menyimpan salinan notifikasi ke kotak masuk `users/{uid}/notifications`
 * agar riwayat notifikasi tetap tersedia walau push OS terlewat atau pengguna
 * baru login kembali. Bersifat non-blocking dan tidak pernah melempar error.
 */
export async function persistInboxNotifications(params: {
  recipientUids: string[];
  type: string;
  title: string;
  body: string;
  data: Record<string, string>;
}): Promise<void> {
  // Deduplikasi UID penerima agar tiap pengguna hanya mendapat satu dokumen kotak masuk per event.
  const uniqueUids = Array.from(
    new Set(params.recipientUids.map((uid) => uid.trim()).filter(Boolean))
  );
  if (uniqueUids.length === 0) {
    return;
  }

  // Sanitasi dan batasi panjang teks tipe, judul, serta isi sebelum ditulis ke Firestore.
  const safeType = truncateText(params.type || 'general', 50) || 'general';
  const safeTitle = truncateText(params.title || 'Notifikasi', MAX_TITLE_LENGTH) || 'Notifikasi';
  const safeBody = truncateText(params.body || safeTitle, MAX_BODY_LENGTH) || safeTitle;

  // Tulis salinan kotak masuk ke subkoleksi `users/{uid}/notifications` tiap penerima secara paralel.
  const results = await Promise.allSettled(
    uniqueUids.map((uid) =>
      addDoc(collection(db, 'users', uid, 'notifications'), {
        type: safeType,
        title: safeTitle,
        body: safeBody,
        data: params.data,
        read: false,
        createdAt: serverTimestamp(),
      })
    )
  );

  // Catat kegagalan parsial di console tanpa melempar error agar aksi utama tetap berjalan.
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      console.warn(
        `[InboxNotification] Gagal menyimpan notifikasi untuk users/${uniqueUids[index]}:`,
        result.reason instanceof Error ? result.reason.message : result.reason
      );
    }
  });
}

/**
 * Listener real-time kotak masuk notifikasi milik pengguna yang sedang login.
 */
export function subscribeUserNotifications(
  uid: string,
  onData: (items: AppNotificationItem[]) => void,
  onError?: (message: string) => void
): Unsubscribe {
  try {
    // Susun query real-time untuk 50 notifikasi terbaru milik user (urut descending berdasarkan waktu).
    const q = query(
      collection(db, 'users', uid, 'notifications'),
      orderBy('createdAt', 'desc'),
      limit(MAX_INBOX_ITEMS)
    );
    // Pasang snapshot listener agar perubahan status baca dan notifikasi baru langsung memperbarui UI.
    return onSnapshot(
      q,
      (snapshot) => {
        const items = snapshot.docs.map((docSnap) =>
          mapNotificationDoc(docSnap.id, docSnap.data())
        );
        onData(items);
      },
      (error) => onError?.(getHumanReadableErrorMessage(error))
    );
  } catch (error) {
    onError?.(getHumanReadableErrorMessage(error));
    return () => {};
  }
}

export async function markNotificationAsRead(
  uid: string,
  notificationId: string
): Promise<void> {
  try {
    // Tandai satu dokumen kotak masuk sebagai sudah dibaca; abaikan error ringan agar navigasi tetap lancar.
    await updateDoc(doc(db, 'users', uid, 'notifications', notificationId), {
      read: true,
    });
  } catch {
    // Abaikan kegagalan ringan agar navigasi tetap mulus.
  }
}

export async function markAllNotificationsAsRead(
  uid: string,
  notificationIds: string[]
): Promise<void> {
  // Deduplikasi ID lalu gabungkan seluruh pembaruan `read: true` dalam satu writeBatch atomik.
  const uniqueIds = Array.from(new Set(notificationIds.filter(Boolean)));
  if (uniqueIds.length === 0) {
    return;
  }

  try {
    const batch = writeBatch(db);
    uniqueIds.forEach((id) => {
      batch.update(doc(db, 'users', uid, 'notifications', id), { read: true });
    });
    await batch.commit();
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

function normalizeInboxText(value?: string): string {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Menandai dokumen notifikasi belum dibaca di kotak masuk `users/{uid}/notifications`
 * yang cocok dengan notifikasi OS yang baru diketuk.
 * Mengembalikan jumlah notifikasi belum dibaca yang tersisa (atau -1 bila gagal),
 * agar bilah notifikasi OS dapat langsung dibersihkan bila sudah 0.
 */
export async function markMatchingInboxNotificationsAsRead(
  uid: string,
  criteria: {
    title?: string;
    body?: string;
    data?: NotificationTargetPayload;
  }
): Promise<number> {
  if (!uid) {
    return -1;
  }

  try {
    // Ambil daftar notifikasi kotak masuk yang masih berstatus `read: false`; kembalikan 0 bila sudah kosong.
    const unreadQuery = query(
      collection(db, 'users', uid, 'notifications'),
      where('read', '==', false),
      limit(MAX_INBOX_ITEMS)
    );
    const snapshot = await getDocs(unreadQuery);
    if (snapshot.empty) {
      return 0;
    }

    const targetTitle = normalizeInboxText(criteria.title);
    const targetBody = normalizeInboxText(criteria.body);

    // Cocokkan dokumen belum dibaca lewat payload terstruktur atau kesamaan judul/isi teks dari tap notifikasi OS.
    const matchedIds: string[] = [];
    snapshot.docs.forEach((docSnap) => {
      const item = mapNotificationDoc(docSnap.id, docSnap.data());
      const dataMatched =
        criteria.data && isNotificationTargetMatch(item.data, criteria.data);
      const textMatched =
        Boolean(targetTitle) &&
        normalizeInboxText(item.title) === targetTitle &&
        (!targetBody || normalizeInboxText(item.body) === targetBody);

      if (dataMatched || textMatched) {
        matchedIds.push(docSnap.id);
      }
    });

    if (matchedIds.length === 0) {
      return snapshot.size;
    }

    // Tandai seluruh dokumen yang cocok sebagai terbaca sekaligus dan kembalikan sisa belum dibaca untuk sinkronisasi badge/tray.
    const batch = writeBatch(db);
    matchedIds.forEach((id) => {
      batch.update(doc(db, 'users', uid, 'notifications', id), { read: true });
    });
    await batch.commit();

    return Math.max(0, snapshot.size - matchedIds.length);
  } catch {
    return -1;
  }
}

export async function deleteUserNotification(
  uid: string,
  notificationId: string
): Promise<void> {
  try {
    // Hapus permanen satu dokumen notifikasi dari subkoleksi kotak masuk pengguna.
    await deleteDoc(doc(db, 'users', uid, 'notifications', notificationId));
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

const MONTHS_SHORT_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const;

export function formatNotificationTime(
  ts: FirestoreTimestamp | undefined,
  now = new Date()
): string {
  // Hitung selisih waktu dari sekarang untuk menampilkan label relatif (< 1 menit / < 1 jam).
  const ms = timestampToEpochMs(ts);
  if (ms <= 0) {
    return 'Baru saja';
  }

  const diffMs = now.getTime() - ms;
  if (diffMs < 60_000) {
    return 'Baru saja';
  }
  if (diffMs < 60 * 60_000) {
    const mins = Math.max(1, Math.floor(diffMs / 60_000));
    return `${mins} mnt lalu`;
  }

  // Bandingkan batas tengah malam kalender untuk membedakan format `Hari ini`, `Kemarin`, atau tanggal lengkap WIB.
  const date = new Date(ms);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');

  const todayMidnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const dateMidnight = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate()
  ).getTime();
  const diffDays = Math.round((todayMidnight - dateMidnight) / (24 * 60 * 60 * 1000));

  if (diffDays === 0) {
    return `Hari ini, ${hh}:${mm} WIB`;
  }
  if (diffDays === 1) {
    return `Kemarin, ${hh}:${mm} WIB`;
  }

  return `${date.getDate()} ${MONTHS_SHORT_ID[date.getMonth()]} ${date.getFullYear()}, ${hh}:${mm} WIB`;
}
