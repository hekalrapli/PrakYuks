/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 7: LISTENER REAL-TIME DENDA & TRANSAKSI]
 * Peran File     : Menyediakan listener onSnapshot untuk koleksi fines dan
 *                  paymentTransactions baik untuk Praktikan (milik sendiri) maupun Aslab (semua).
 * Poin Dosen     : Saat backend memperbarui status tagihan dari webhook Midtrans, UI aplikasi
 *                  otomatis berubah ke "Lunas" secara real-time tanpa perlu refresh manual.
 * ============================================================================
 */
// src/services/paymentDataService.ts
import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';

import type {
  FineDoc,
  FineStatus,
  FirestoreTimestamp,
  PaymentTransactionDoc,
  PaymentTransactionStatus,
} from '@/types/attendance';
import { getHumanReadableErrorMessage } from './errorHandler';
import { db } from './firebase';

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

export function timestampToEpochMs(ts: FirestoreTimestamp | undefined): number {
  // Normalisasi berbagai tipe timestamp (Firestore Timestamp, Date, epoch, string) ke milidetik agar aman disortir.
  if (!ts) return 0;
  if (typeof ts === 'number') return Number.isFinite(ts) ? ts : 0;
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof ts === 'object') {
    if ('toDate' in ts && typeof ts.toDate === 'function') {
      return ts.toDate().getTime();
    }
    if ('seconds' in ts && typeof ts.seconds === 'number') {
      return ts.seconds * 1000;
    }
  }
  return 0;
}

export function formatTimestampDate(ts: FirestoreTimestamp | undefined): string {
  // Ubah timestamp menjadi tanggal singkat Indonesia (mis. "7 Des 2026"); tampilkan "—" bila kosong.
  const ms = timestampToEpochMs(ts);
  if (ms <= 0) return '—';
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS_SHORT_ID[d.getMonth()]} ${d.getFullYear()}`;
}

export function formatTimestampDateTimeWib(
  ts: FirestoreTimestamp | undefined
): string {
  // Format tanggal dan jam:menit WIB untuk tampilan waktu bayar pada riwayat transaksi.
  const ms = timestampToEpochMs(ts);
  if (ms <= 0) return '—';
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getDate()} ${MONTHS_SHORT_ID[d.getMonth()]} ${d.getFullYear()}, ${hh}:${mm} WIB`;
}

export function formatPaymentMethodLabel(paymentType?: string | null): string {
  // Petakan kode payment_type teknis dari Midtrans menjadi label metode pembayaran yang mudah dibaca di UI.
  if (!paymentType) return 'Midtrans Sandbox';
  const normalized = paymentType.trim().toLowerCase();
  const labels: Record<string, string> = {
    bank_transfer: 'Transfer Bank (VA)',
    echannel: 'Mandiri Bill (VA)',
    permata: 'Permata VA',
    qris: 'QRIS',
    gopay: 'GoPay',
    shopeepay: 'ShopeePay',
    credit_card: 'Kartu Kredit/Debit',
    cstore: 'Gerai Retail',
    akulaku: 'Akulaku',
    kredivo: 'Kredivo',
  };
  return labels[normalized] ?? paymentType.replace(/_/g, ' ');
}

function parseFineStatus(raw: unknown): FineStatus {
  // Validasi status tagihan denda agar konsisten; fallback ke 'unpaid' bila nilai belum valid.
  if (raw === 'pending' || raw === 'success' || raw === 'failed') {
    return raw;
  }
  return 'unpaid';
}

function parseTransactionStatus(raw: unknown): PaymentTransactionStatus {
  // Validasi status transaksi pembayaran; nilai selain final ('success'/'failed') dianggap masih 'pending'.
  if (raw === 'success' || raw === 'failed') {
    return raw;
  }
  return 'pending';
}

export function mapFineDoc(id: string, data: DocumentData): FineDoc {
  // Petakan dokumen mentah koleksi 'fines' ke FineDoc bertipe aman, termasuk normalisasi status & nominal non-negatif.
  return {
    id,
    praktikanId: String(data.praktikanId ?? ''),
    praktikanName: String(data.praktikanName ?? 'Praktikan'),
    praktikanNim: String(data.praktikanNim ?? ''),
    practicumId: String(data.practicumId ?? ''),
    practicumName: String(data.practicumName ?? 'Praktikum'),
    sessionId: String(data.sessionId ?? ''),
    sessionDate: String(data.sessionDate ?? ''),
    labId: String(data.labId ?? ''),
    labName: String(data.labName ?? 'Laboratorium'),
    attendanceId: String(data.attendanceId ?? data.praktikanId ?? ''),
    lateMinutes: Math.max(0, Math.trunc(Number(data.lateMinutes ?? 0) || 0)),
    gracePeriodMinutes: Math.max(
      0,
      Math.trunc(Number(data.gracePeriodMinutes ?? 15) || 0)
    ),
    amount: Math.max(0, Math.trunc(Number(data.amount ?? 0) || 0)),
    status: parseFineStatus(data.status),
    latestOrderId:
      typeof data.latestOrderId === 'string' && data.latestOrderId.trim()
        ? data.latestOrderId.trim()
        : undefined,
    createdAt: (data.createdAt as FirestoreTimestamp | undefined) ?? null,
    paidAt: (data.paidAt as FirestoreTimestamp | undefined) ?? undefined,
    updatedAt: (data.updatedAt as FirestoreTimestamp | undefined) ?? undefined,
  };
}

export function mapPaymentTransactionDoc(
  orderId: string,
  data: DocumentData
): PaymentTransactionDoc {
  // Petakan dokumen mentah koleksi 'paymentTransactions' ke PaymentTransactionDoc lengkap dengan nominal, status, & info gateway.
  return {
    orderId: typeof data.orderId === 'string' && data.orderId ? data.orderId : orderId,
    fineId: String(data.fineId ?? ''),
    praktikanId: String(data.praktikanId ?? ''),
    praktikanName: String(data.praktikanName ?? 'Praktikan'),
    praktikanNim: String(data.praktikanNim ?? ''),
    practicumId: String(data.practicumId ?? ''),
    practicumName: String(data.practicumName ?? 'Praktikum'),
    sessionId: String(data.sessionId ?? ''),
    sessionDate: String(data.sessionDate ?? ''),
    amount: Math.max(0, Math.trunc(Number(data.amount ?? 0) || 0)),
    status: parseTransactionStatus(data.status),
    paymentType:
      typeof data.paymentType === 'string' && data.paymentType.trim()
        ? data.paymentType.trim()
        : undefined,
    snapToken:
      typeof data.snapToken === 'string' && data.snapToken.trim()
        ? data.snapToken.trim()
        : undefined,
    redirectUrl:
      typeof data.redirectUrl === 'string' && data.redirectUrl.trim()
        ? data.redirectUrl.trim()
        : undefined,
    gatewayTransactionId:
      typeof data.gatewayTransactionId === 'string' && data.gatewayTransactionId.trim()
        ? data.gatewayTransactionId.trim()
        : undefined,
    gatewayStatus:
      typeof data.gatewayStatus === 'string' && data.gatewayStatus.trim()
        ? data.gatewayStatus.trim()
        : undefined,
    fineCreatedAt: (data.fineCreatedAt as FirestoreTimestamp | undefined) ?? null,
    createdAt: (data.createdAt as FirestoreTimestamp | undefined) ?? null,
    paidAt: (data.paidAt as FirestoreTimestamp | undefined) ?? undefined,
    updatedAt: (data.updatedAt as FirestoreTimestamp | undefined) ?? undefined,
  };
}

/**
 * FR-S4-P3-02: Listener real-time daftar tagihan denda milik praktikan tertentu.
 * Disortir terbaru di atas di klien agar tidak bergantung pada composite index.
 */
export function subscribePraktikanFines(
  praktikanId: string,
  onData: (fines: FineDoc[]) => void,
  onError?: (message: string) => void
): Unsubscribe {
  try {
    // Scope khusus Praktikan: hanya ambil tagihan denda milik praktikanId yang sedang login.
    const q = query(
      collection(db, 'fines'),
      where('praktikanId', '==', praktikanId)
    );
    // Buka listener onSnapshot agar ringkasan status & nominal denda di UI otomatis update real-time.
    return onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs
          .map((docSnap) => mapFineDoc(docSnap.id, docSnap.data()))
          .sort(
            (a, b) =>
              timestampToEpochMs(b.createdAt) - timestampToEpochMs(a.createdAt)
          );
        onData(list);
      },
      (error) => onError?.(getHumanReadableErrorMessage(error))
    );
  } catch (error) {
    // Kembalikan unsubscribe kosong bila registrasi listener gagal agar cleanup komponen tetap aman.
    onError?.(getHumanReadableErrorMessage(error));
    return () => {};
  }
}

/**
 * FR-S4-P3-02: Listener real-time satu dokumen tagihan `fines/{fineId}`.
 */
export function subscribeFineById(
  fineId: string,
  onData: (fine: FineDoc | null) => void,
  onError?: (message: string) => void
): Unsubscribe {
  try {
    // Dengarkan perubahan satu dokumen denda secara real-time agar layar detail langsung berubah saat webhook melunasinya.
    return onSnapshot(
      doc(db, 'fines', fineId),
      (snapshot) => {
        onData(snapshot.exists() ? mapFineDoc(snapshot.id, snapshot.data()) : null);
      },
      (error) => onError?.(getHumanReadableErrorMessage(error))
    );
  } catch (error) {
    onError?.(getHumanReadableErrorMessage(error));
    return () => {};
  }
}

/**
 * FR-S4-P3-04: Listener real-time seluruh riwayat transaksi pembayaran milik praktikan
 * dari koleksi `paymentTransactions` (persisten lintas restart/force close).
 */
export function subscribePraktikanPaymentTransactions(
  praktikanId: string,
  onData: (transactions: PaymentTransactionDoc[]) => void,
  onError?: (message: string) => void
): Unsubscribe {
  try {
    // Scope khusus Praktikan: saring riwayat pembayaran hanya milik akun praktikan bersangkutan.
    const q = query(
      collection(db, 'paymentTransactions'),
      where('praktikanId', '==', praktikanId)
    );
    // Dengarkan perubahan riwayat transaksi secara real-time lalu urutkan dari transaksi terbaru di klien.
    return onSnapshot(
      q,
      (snapshot) => {
        const list = snapshot.docs
          .map((docSnap) => mapPaymentTransactionDoc(docSnap.id, docSnap.data()))
          .sort(
            (a, b) =>
              timestampToEpochMs(b.createdAt) - timestampToEpochMs(a.createdAt)
          );
        onData(list);
      },
      (error) => onError?.(getHumanReadableErrorMessage(error))
    );
  } catch (error) {
    onError?.(getHumanReadableErrorMessage(error));
    return () => {};
  }
}

/**
 * Listener real-time seluruh tagihan denda keterlambatan untuk monitoring Aslab.
 */
export function subscribeAllFines(
  onData: (fines: FineDoc[]) => void,
  onError?: (message: string) => void
): Unsubscribe {
  try {
    // Scope khusus Aslab: pantau semua dokumen 'fines' lintas praktikan untuk rekap status & total nominal denda.
    return onSnapshot(
      collection(db, 'fines'),
      (snapshot) => {
        const list = snapshot.docs
          .map((docSnap) => mapFineDoc(docSnap.id, docSnap.data()))
          .sort(
            (a, b) =>
              timestampToEpochMs(b.createdAt) - timestampToEpochMs(a.createdAt)
          );
        onData(list);
      },
      (error) => onError?.(getHumanReadableErrorMessage(error))
    );
  } catch (error) {
    onError?.(getHumanReadableErrorMessage(error));
    return () => {};
  }
}

/**
 * Listener real-time seluruh riwayat transaksi pembayaran denda untuk monitoring Aslab.
 */
export function subscribeAllPaymentTransactions(
  onData: (transactions: PaymentTransactionDoc[]) => void,
  onError?: (message: string) => void
): Unsubscribe {
  try {
    // Scope khusus Aslab: pantau seluruh transaksi pembayaran dan urutkan berdasar waktu lunas (paidAt) atau waktu dibuat.
    return onSnapshot(
      collection(db, 'paymentTransactions'),
      (snapshot) => {
        const list = snapshot.docs
          .map((docSnap) => mapPaymentTransactionDoc(docSnap.id, docSnap.data()))
          .sort(
            (a, b) =>
              timestampToEpochMs(b.paidAt ?? b.createdAt) -
              timestampToEpochMs(a.paidAt ?? a.createdAt)
          );
        onData(list);
      },
      (error) => onError?.(getHumanReadableErrorMessage(error))
    );
  } catch (error) {
    onError?.(getHumanReadableErrorMessage(error));
    return () => {};
  }
}
