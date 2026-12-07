/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 7: LOGIKA TRANSAKSI & UPDATE ATOMIK FIRESTORE]
 * Peran File     : Inti pemrosesan pembayaran di sisi backend (createPaymentTransactionForFine,
 *                  applyVerifiedMidtransUpdate, syncOrderStatusWithMidtrans).
 * Alur Utama     :
 *   1. Validasi kepemilikan fine.praktikanId === callerUid & status belum success.
 *   2. Baca amount asli dari Firestore -> buat order Snap Midtrans -> simpan paymentTransactions.
 *   3. Saat webhook/Status API masuk: jalankan db.runTransaction() (atomik & idempoten):
 *      - Validasi grossAmount cocok dengan tagihan asli.
 *      - Tidak pernah menurunkan transaksi yang sudah success.
 *      - Update paymentTransactions & fines ke success/failed.
 *      - ATURAN INTEGRITAS: TIDAK PERNAH menyentuh/mengubah dokumen attendance/{uid}.
 *   4. Jika baru mencapai status final (success/failed), kirim push notif ke Praktikan & Aslab.
 * ============================================================================
 */
import { FieldValue } from 'firebase-admin/firestore';

import { getAdminDb } from './firebaseAdmin';
import {
  createSnapTransaction,
  expireMidtransTransactionBestEffort,
  fetchMidtransTransactionStatus,
  generateMidtransOrderId,
  mapMidtransStatus,
  type AppPaymentStatus,
} from './midtransService';
import { sendPaymentResultNotification } from './pushNotifier';

export class HttpError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export interface CreateTransactionResult {
  orderId: string;
  fineId: string;
  amount: number;
  snapToken: string;
  redirectUrl: string;
  status: AppPaymentStatus;
}

export interface SyncStatusResult {
  orderId: string;
  fineId: string;
  status: AppPaymentStatus;
  fineStatus: string;
  gatewayStatus: string;
  paymentType: string | null;
}

/**
 * FR-S4-P3-01 Endpoint 1: Membuat transaksi Midtrans Snap Sandbox dari tagihan Firestore.
 * Nominal `gross_amount` selalu diambil langsung dari `fines/{fineId}` (tidak pernah dari client).
 */
export async function createPaymentTransactionForFine(params: {
  callerUid: string;
  callerEmail?: string;
  fineId: string;
}): Promise<CreateTransactionResult> {
  // Langkah 1: Validasi fineId dan cegah karakter '/' agar tidak terjadi path traversal dokumen Firestore.
  const fineId = params.fineId.trim();
  if (!fineId || fineId.includes('/')) {
    throw new HttpError(400, 'ID tagihan denda tidak valid.');
  }

  // Langkah 2: Ambil dokumen tagihan asli dari koleksi 'fines' untuk memastikan tagihan ada.
  const db = getAdminDb();
  const fineRef = db.collection('fines').doc(fineId);
  const fineSnap = await fineRef.get();

  if (!fineSnap.exists) {
    throw new HttpError(404, 'Tagihan denda tidak ditemukan.');
  }

  // [KEAMANAN 1] Pastikan pemanggil adalah pemilik sah tagihan denda (cegah bayar/baca tagihan orang lain).
  const fineData = fineSnap.data() ?? {};
  const praktikanId = String(fineData.praktikanId ?? '');
  if (praktikanId !== params.callerUid) {
    throw new HttpError(403, 'Anda tidak memiliki akses ke tagihan denda ini.');
  }

  // [KEAMANAN 2] Tolak pembayaran ganda bila status tagihan sudah lunas (`success`).
  const currentStatus = String(fineData.status ?? 'unpaid');
  if (currentStatus === 'success') {
    throw new HttpError(409, 'Tagihan denda ini sudah lunas.');
  }

  // [KEAMANAN 3] Nominal gross_amount diambil 100% dari Firestore server-side, BUKAN dari body request klien!
  const amount = Math.round(Number(fineData.amount ?? 0));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new HttpError(400, 'Nominal tagihan denda tidak valid untuk dibayar.');
  }

  // Langkah 3: Ekstrak metadata praktikan, praktikum, dan orderId sebelumnya untuk disimpan pada transaksi baru.
  const praktikanName = String(fineData.praktikanName ?? 'Praktikan');
  const praktikanNim = String(fineData.praktikanNim ?? '');
  const practicumId = String(fineData.practicumId ?? '');
  const practicumName = String(fineData.practicumName ?? 'Praktikum');
  const sessionId = String(fineData.sessionId ?? '');
  const sessionDate = String(fineData.sessionDate ?? '');
  const previousOrderId =
    typeof fineData.latestOrderId === 'string' ? fineData.latestOrderId.trim() : '';

  // Opsional: coba nonaktifkan transaksi pending sebelumnya bila masih terbuka di Midtrans.
  if (previousOrderId && currentStatus === 'pending') {
    await expireMidtransTransactionBestEffort(previousOrderId);
  }

  // Ambil email praktikan dari `users/{uid}` bila belum ada di token auth.
  let customerEmail = params.callerEmail?.trim();
  if (!customerEmail) {
    const userSnap = await db.collection('users').doc(praktikanId).get();
    const emailFromDoc = userSnap.data()?.email;
    if (typeof emailFromDoc === 'string' && emailFromDoc.trim()) {
      customerEmail = emailFromDoc.trim();
    }
  }

  // Langkah 4: Generate orderId unik (<= 50 karakter) dan buat transaksi Snap di Midtrans.
  const orderId = generateMidtransOrderId();
  const snap = await createSnapTransaction({
    orderId,
    grossAmount: amount,
    itemId: fineId,
    itemName: `Denda ${practicumName}`,
    customerName: praktikanName,
    customerEmail,
    fineId,
  });

  // Langkah 5: Catat dokumen paymentTransactions baru & ubah status denda ke 'pending' dalam satu batch atomik.
  const txRef = db.collection('paymentTransactions').doc(orderId);
  const batch = db.batch();

  batch.set(txRef, {
    orderId,
    fineId,
    praktikanId,
    praktikanName,
    praktikanNim,
    practicumId,
    practicumName,
    sessionId,
    sessionDate,
    amount,
    status: 'pending',
    paymentType: null,
    snapToken: snap.snapToken,
    redirectUrl: snap.redirectUrl,
    gatewayTransactionId: null,
    gatewayStatus: 'pending',
    fineCreatedAt: fineData.createdAt ?? FieldValue.serverTimestamp(),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  batch.update(fineRef, {
    status: 'pending',
    latestOrderId: orderId,
    updatedAt: FieldValue.serverTimestamp(),
  });

  await batch.commit();

  // Langkah 6: Kembalikan orderId, nominal, dan Snap token/URL agar aplikasi mobile dapat membuka halaman bayar.
  return {
    orderId,
    fineId,
    amount,
    snapToken: snap.snapToken,
    redirectUrl: snap.redirectUrl,
    status: 'pending',
  };
}

/**
 * Memperbarui `paymentTransactions/{orderId}` dan `fines/{fineId}` secara atomik & idempoten
 * berdasarkan data terverifikasi dari Midtrans (webhook atau Status API).
 *
 * ATURAN INTEGRITAS (Sprint 4 #4 / FR-S4-P2-04):
 * Fungsi ini TIDAK PERNAH menyentuh dokumen `attendance/{uid}`.
 */
export async function applyVerifiedMidtransUpdate(params: {
  orderId: string;
  transactionStatus?: string;
  fraudStatus?: string;
  paymentType?: string;
  gatewayTransactionId?: string;
  grossAmount?: string;
}): Promise<{
  changed: boolean;
  status: AppPaymentStatus;
  fineId: string;
  fineStatus: string;
  paymentType: string | null;
}> {
  // Validasi order_id wajib ada sebelum memetakan status dan membuka Firestore transaction.
  const orderId = params.orderId.trim();
  if (!orderId) {
    throw new HttpError(400, 'order_id wajib diisi.');
  }

  // Petakan status mentah dari Midtrans menjadi 3 status standar aplikasi (pending | success | failed).
  const db = getAdminDb();
  const txRef = db.collection('paymentTransactions').doc(orderId);
  const nextStatus = mapMidtransStatus(params.transactionStatus, params.fraudStatus);
  const normalizedGatewayStatus = (params.transactionStatus ?? 'pending')
    .trim()
    .toLowerCase();

  // Penampung target push notification; hanya diisi jika transaksi baru saja berpindah ke status final.
  let notificationTarget: {
    praktikanId: string;
    praktikanName: string;
    practicumId: string;
    practicumName: string;
    labId: string;
    status: 'success' | 'failed';
    fineId: string;
    orderId: string;
    amount: number;
  } | null = null;

  // [ALUR ATOMIK] Jalankan Firestore Transaction agar update paymentTransactions + fines anti race-condition & idempoten.
  const outcome = await db.runTransaction(async (tx) => {
    // Baca dokumen transaksi di dalam transaction agar aman dari webhook ganda atau race condition.
    const txSnap = await tx.get(txRef);
    if (!txSnap.exists) {
      throw new HttpError(404, `Transaksi ${orderId} tidak ditemukan.`);
    }

    const txData = txSnap.data() ?? {};
    const fineId = String(txData.fineId ?? '');
    const expectedAmount = Math.round(Number(txData.amount ?? 0));
    const currentTxStatus = String(txData.status ?? 'pending') as AppPaymentStatus;

    // [KEAMANAN] Verifikasi gross_amount dari Midtrans cocok persis dengan nominal tagihan asli di Firestore.
    if (params.grossAmount !== undefined) {
      const incomingAmount = Math.round(Number(params.grossAmount));
      if (
        Number.isFinite(incomingAmount) &&
        expectedAmount > 0 &&
        incomingAmount !== expectedAmount
      ) {
        throw new HttpError(
          400,
          'Nominal pada notifikasi Midtrans tidak cocok dengan nominal tagihan.'
        );
      }
    }

    // Baca dokumen tagihan denda terkait dan pertahankan paymentType lama jika payload baru tidak mengirimnya.
    const fineRef = fineId ? db.collection('fines').doc(fineId) : null;
    const fineSnap = fineRef ? await tx.get(fineRef) : null;
    const fineData = fineSnap?.exists ? (fineSnap.data() ?? {}) : null;
    const currentFineStatus = String(fineData?.status ?? 'pending');

    const resolvedPaymentType =
      typeof params.paymentType === 'string' && params.paymentType.trim()
        ? params.paymentType.trim()
        : typeof txData.paymentType === 'string'
          ? txData.paymentType
          : null;

    // Idempoten: jangan menurunkan transaksi yang sudah `success`.
    if (currentTxStatus === 'success') {
      return {
        changed: false,
        status: 'success' as AppPaymentStatus,
        fineId,
        fineStatus: currentFineStatus,
        paymentType: resolvedPaymentType,
      };
    }

    // Susun field pembaruan paymentTransactions (termasuk gatewayTransactionId & timestamp paidAt saat lunas).
    const statusChanged = currentTxStatus !== nextStatus;
    const txUpdate: Record<string, unknown> = {
      status: nextStatus,
      paymentType: resolvedPaymentType,
      gatewayStatus: normalizedGatewayStatus,
      updatedAt: FieldValue.serverTimestamp(),
    };

    if (
      typeof params.gatewayTransactionId === 'string' &&
      params.gatewayTransactionId.trim()
    ) {
      txUpdate.gatewayTransactionId = params.gatewayTransactionId.trim();
    }
    if (nextStatus === 'success') {
      txUpdate.paidAt = FieldValue.serverTimestamp();
    }

    tx.update(txRef, txUpdate);

    // Sinkronkan dokumen 'fines' (anti-downgrade dari 'success', dan hanya ubah status non-success jika ini latestOrderId).
    // ATURAN INTEGRITAS: Hanya memperbarui 'paymentTransactions' dan 'fines', TIDAK PERNAH menyentuh koleksi 'attendance'.
    let nextFineStatus = currentFineStatus;
    if (fineRef && fineData) {
      const isLatestOrder =
        !fineData.latestOrderId || String(fineData.latestOrderId) === orderId;

      if (currentFineStatus !== 'success') {
        if (nextStatus === 'success') {
          nextFineStatus = 'success';
          tx.update(fineRef, {
            status: 'success',
            latestOrderId: orderId,
            paidAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
        } else if (isLatestOrder && currentFineStatus !== nextStatus) {
          nextFineStatus = nextStatus;
          tx.update(fineRef, {
            status: nextStatus,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      }
    }

    // Kirim push notification hanya sekali ketika transisi mencapai status final.
    if (statusChanged && (nextStatus === 'success' || nextStatus === 'failed')) {
      const praktikanId = String(txData.praktikanId ?? '');
      const praktikanName = String(
        txData.praktikanName ?? fineData?.praktikanName ?? 'Praktikan'
      );
      const practicumId = String(
        txData.practicumId ?? fineData?.practicumId ?? ''
      );
      const practicumName = String(
        txData.practicumName ?? fineData?.practicumName ?? 'Praktikum'
      );
      const labId = String(fineData?.labId ?? '');
      if (praktikanId) {
        notificationTarget = {
          praktikanId,
          praktikanName,
          practicumId,
          practicumName,
          labId,
          status: nextStatus,
          fineId,
          orderId,
          amount: expectedAmount,
        };
      }
    }

    return {
      changed: statusChanged,
      status: nextStatus,
      fineId,
      fineStatus: nextFineStatus,
      paymentType: resolvedPaymentType,
    };
  });

  // Kirim push notification di luar Firestore transaction agar tidak terkirim ganda jika transaction di-retry.
  if (notificationTarget) {
    await sendPaymentResultNotification(notificationTarget);
  }

  return outcome;
}

/**
 * FR-S4-P3-01 Endpoint 3: Verifikasi status transaksi server-to-server ke Midtrans Status API.
 */
export async function syncOrderStatusWithMidtrans(params: {
  callerUid: string;
  orderId: string;
}): Promise<SyncStatusResult> {
  // Langkah 1: Validasi format orderId dan cegah path traversal sebelum mengakses Firestore.
  const orderId = params.orderId.trim();
  if (!orderId || orderId.includes('/')) {
    throw new HttpError(400, 'Order ID tidak valid.');
  }

  // Langkah 2: Ambil dokumen transaksi dari Firestore untuk memastikan orderId terdaftar.
  const db = getAdminDb();
  const txSnap = await db.collection('paymentTransactions').doc(orderId).get();
  if (!txSnap.exists) {
    throw new HttpError(404, 'Transaksi pembayaran tidak ditemukan.');
  }

  // Langkah 3: Verifikasi hak akses — hanya praktikan pemilik transaksi atau pengguna berperan 'aslab' yang diizinkan.
  const txData = txSnap.data() ?? {};
  const ownerUid = String(txData.praktikanId ?? '');
  if (ownerUid !== params.callerUid) {
    const callerDoc = await db.collection('users').doc(params.callerUid).get();
    if (callerDoc.data()?.role !== 'aslab') {
      throw new HttpError(403, 'Anda tidak memiliki akses ke transaksi ini.');
    }
  }

  // Langkah 4: Cek status terbaru server-to-server ke Midtrans Status API lalu terapkan secara atomik ke Firestore.
  const midtransStatus = await fetchMidtransTransactionStatus(orderId);
  const updated = await applyVerifiedMidtransUpdate({
    orderId,
    transactionStatus: midtransStatus.transaction_status,
    fraudStatus: midtransStatus.fraud_status,
    paymentType: midtransStatus.payment_type,
    gatewayTransactionId: midtransStatus.transaction_id,
    grossAmount: midtransStatus.gross_amount,
  });

  // Langkah 5: Kembalikan ringkasan status transaksi & tagihan terbaru ke aplikasi mobile.
  return {
    orderId,
    fineId: updated.fineId,
    status: updated.status,
    fineStatus: updated.fineStatus,
    gatewayStatus: String(midtransStatus.transaction_status ?? updated.status),
    paymentType: updated.paymentType,
  };
}
