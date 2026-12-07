/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 7: PUSH NOTIFIKASI PEMBAYARAN (BACKEND)]
 * Peran File     : Dipanggil oleh paymentProcessor.ts setelah verifikasi pembayaran Midtrans
 *                  final (success/failed). Mengirim push notification & menyimpan salinan
 *                  kotak masuk secara terpisah ke Praktikan DAN Aslab pengelola.
 * ============================================================================
 */
import { FieldValue } from 'firebase-admin/firestore';

import { getAdminDb } from './firebaseAdmin';

const EXPO_PUSH_ENDPOINT = 'https://exp.host/--/api/v2/push/send';
const EXPO_PUSH_TOKEN_REGEX = /^ExponentPushToken\[.+\]$/;
const PUSH_TIMEOUT_MS = 10_000;

export function formatRupiah(amount: number): string {
  // Sanitasi nominal non-negatif lalu format dengan pemisah ribuan titik khas Indonesia.
  const safe = Math.max(0, Math.trunc(Number.isFinite(amount) ? amount : 0));
  return `Rp ${safe.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

function isValidExpoPushToken(value: unknown): value is string {
  // Pastikan token mengikuti format `ExponentPushToken[...]` dengan panjang 20–120 karakter.
  return (
    typeof value === 'string' &&
    value.length >= 20 &&
    value.length <= 120 &&
    EXPO_PUSH_TOKEN_REGEX.test(value)
  );
}

interface ExpoPushPayload {
  to: string;
  title: string;
  body: string;
  sound: 'default';
  channelId: 'default';
  priority: 'high';
  data: Record<string, string>;
}

async function collectTokensForUids(uids: string[]): Promise<string[]> {
  // Deduplikasi UID penerima agar pembacaan dokumen `users/{uid}` di Firestore Admin tidak berulang.
  const uniqueUids = Array.from(
    new Set(uids.map((uid) => uid.trim()).filter(Boolean))
  );
  if (uniqueUids.length === 0) {
    return [];
  }

  // Ambil dokumen user secara paralel dengan `allSettled` supaya satu kegagalan tidak membatalkan penerima lain.
  const db = getAdminDb();
  const snaps = await Promise.allSettled(
    uniqueUids.map((uid) => db.collection('users').doc(uid).get())
  );

  // Kumpulkan seluruh token valid dari `fcm_tokens` ke dalam Set agar perangkat bersama tidak menerima push ganda.
  const tokens = new Set<string>();
  snaps.forEach((result) => {
    if (result.status !== 'fulfilled' || !result.value.exists) {
      return;
    }
    const rawTokens = result.value.data()?.fcm_tokens;
    if (!Array.isArray(rawTokens)) {
      return;
    }
    rawTokens.forEach((token) => {
      if (isValidExpoPushToken(token)) {
        tokens.add(token);
      }
    });
  });

  return Array.from(tokens);
}

/**
 * Menentukan UID Aslab penerima notifikasi pembayaran denda:
 * 1. Utamakan `managedByAslabId` pada `practicums/{practicumId}` (pemilik Lab Praktikum
 *    & kebijakan denda), lalu fallback ke `laboratorium/{labId}`.
 * 2. Fallback ke seluruh akun dengan `role == 'aslab'` agar denda tanpa pemilik eksplisit
 *    tetap mengirimkan laporan pembayaran ke Aslab.
 */
async function resolveAslabRecipientUids(params: {
  labId?: string;
  practicumId?: string;
  excludeUid?: string;
}): Promise<string[]> {
  const db = getAdminDb();
  const excludeUid = params.excludeUid?.trim() ?? '';
  let resolvedLabId = params.labId?.trim() ?? '';
  let candidateAslabId = '';

  // Tahap 1: Cari `managedByAslabId` (atau fallback `labId`) dari dokumen praktikum terkait denda.
  if (params.practicumId?.trim()) {
    const pracSnap = await db
      .collection('practicums')
      .doc(params.practicumId.trim())
      .get()
      .catch(() => null);
    if (pracSnap?.exists) {
      const pracData = pracSnap.data() ?? {};
      if (
        typeof pracData.managedByAslabId === 'string' &&
        pracData.managedByAslabId.trim()
      ) {
        candidateAslabId = pracData.managedByAslabId.trim();
      } else if (!resolvedLabId) {
        const pracLabId =
          typeof pracData.labId === 'string'
            ? pracData.labId.trim()
            : typeof pracData.lab_id === 'string'
              ? pracData.lab_id.trim()
              : '';
        if (pracLabId) {
          resolvedLabId = pracLabId;
        }
      }
    }
  }

  // Tahap 2: Bila praktikum tidak mencantumkan Aslab, telusuri pemilik lab pada `laboratorium/{labId}`.
  if (!candidateAslabId && resolvedLabId) {
    const labSnap = await db
      .collection('laboratorium')
      .doc(resolvedLabId)
      .get()
      .catch(() => null);
    const managed = labSnap?.exists ? labSnap.data()?.managedByAslabId : null;
    if (typeof managed === 'string' && managed.trim()) {
      candidateAslabId = managed.trim();
    }
  }

  // Tahap 3: Validasi bahwa kandidat benar ber-role `aslab` dan memiliki token aktif sebelum dipilih tunggal.
  if (candidateAslabId && candidateAslabId !== excludeUid) {
    const userSnap = await db
      .collection('users')
      .doc(candidateAslabId)
      .get()
      .catch(() => null);
    const userData = userSnap?.exists ? userSnap.data() : null;
    const rawTokens = userData?.fcm_tokens;
    const hasValidToken =
      Array.isArray(rawTokens) && rawTokens.some(isValidExpoPushToken);
    if (userData?.role === 'aslab' && hasValidToken) {
      return [candidateAslabId];
    }
  }

  // Tahap 4 (fallback): Kirim ke seluruh akun ber-role `aslab` agar laporan pembayaran tidak terlewat.
  const allAslabsSnap = await db
    .collection('users')
    .where('role', '==', 'aslab')
    .get()
    .catch(() => null);
  if (!allAslabsSnap) {
    return [];
  }

  const uids: string[] = [];
  allAslabsSnap.forEach((docSnap) => {
    if (docSnap.id && docSnap.id !== excludeUid) {
      uids.push(docSnap.id);
    }
  });
  return uids;
}

async function sendSingleExpoBatch(
  messages: ExpoPushPayload[],
  label: string
): Promise<boolean> {
  // Batasi panggilan HTTP ke Expo Push API maksimal 10 detik agar webhook Midtrans tidak ikut tertahan.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PUSH_TIMEOUT_MS);

  try {
    const response = await fetch(EXPO_PUSH_ENDPOINT, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(messages),
      signal: controller.signal,
    });

    // Kembalikan false pada status non-2xx agar pemanggil bisa memicu retry per-pesan.
    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      console.warn(
        `[PushNotifier] Expo Push API HTTP ${response.status} (${label}): ${errorText.slice(0, 200)}`
      );
      return false;
    }

    return true;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Mengirim batch pesan ke Expo Push API.
 * Bila batch (>1 pesan) ditolak (mis. PUSH_TOO_MANY_EXPERIENCE_IDS saat perangkat
 * memiliki token lintas build/experience), otomatis mengirim ulang per-pesan secara
 * terpisah agar satu token usang tidak menggagalkan pengiriman token lainnya.
 */
async function postExpoPushMessages(
  messages: ExpoPushPayload[],
  label: string
): Promise<void> {
  if (messages.length === 0) {
    return;
  }

  // Kirim serempak dalam satu batch terlebih dahulu; bila ditolak (>1 pesan), pecah dan retry satu per satu.
  const ok = await sendSingleExpoBatch(messages, label);
  if (!ok && messages.length > 1) {
    await Promise.allSettled(
      messages.map((msg, idx) =>
        sendSingleExpoBatch([msg], `${label}#${idx + 1}`)
      )
    );
  }
}

/**
 * FR-S4-P3-03: Mengirim push notification `payment_success` atau `payment_failed`
 * ke perangkat Praktikan DAN Aslab melalui Expo Push API setelah verifikasi Midtrans selesai.
 * Pengiriman untuk Praktikan dan Aslab dipisah agar token usang di salah satu pihak
 * tidak pernah memblokir pengiriman ke pihak lainnya.
 */
export async function sendPaymentResultNotification(params: {
  praktikanId: string;
  praktikanName?: string;
  practicumId?: string;
  practicumName: string;
  labId?: string;
  status: 'success' | 'failed';
  fineId: string;
  orderId: string;
  amount: number;
}): Promise<void> {
  try {
    // Siapkan jenis event, nama praktikum/praktikan, dan format Rupiah untuk isi pesan notifikasi.
    const isSuccess = params.status === 'success';
    const type = isSuccess ? 'payment_success' : 'payment_failed';
    const practicumName = params.practicumName.trim() || 'Praktikum';
    const praktikanName = params.praktikanName?.trim() || 'Praktikan';
    const amountText = formatRupiah(params.amount);

    // Kumpulkan token Praktikan sekaligus tentukan UID Aslab pengelola secara paralel, lalu ambil token Aslab.
    const [praktikanTokens, aslabUids] = await Promise.all([
      collectTokensForUids([params.praktikanId]),
      resolveAslabRecipientUids({
        labId: params.labId,
        practicumId: params.practicumId,
        excludeUid: params.praktikanId,
      }),
    ]);

    const aslabTokens = await collectTokensForUids(aslabUids);

    // Susun judul, isi pesan, dan payload deep-link terpisah antara sudut pandang Praktikan vs Aslab.
    const praktikanTitle = isSuccess
      ? 'Pembayaran Denda Berhasil'
      : 'Pembayaran Denda Belum Berhasil';
    const praktikanBody = isSuccess
      ? `Pembayaran denda ${practicumName} sebesar ${amountText} telah berhasil diverifikasi.`
      : `Pembayaran denda ${practicumName} gagal atau kedaluwarsa. Silakan lakukan pembayaran ulang.`;

    const aslabTitle = isSuccess
      ? 'Pembayaran Denda Diterima'
      : 'Pembayaran Denda Gagal';
    const aslabBody = isSuccess
      ? `${praktikanName} telah melunasi denda ${practicumName} sebesar ${amountText}.`
      : `Pembayaran denda ${praktikanName} untuk ${practicumName} (${amountText}) gagal atau kedaluwarsa.`;

    const praktikanData: Record<string, string> = {
      type,
      fineId: params.fineId,
      orderId: params.orderId,
    };
    const aslabData: Record<string, string> = {
      type,
      fineId: params.fineId,
      orderId: params.orderId,
      roleTarget: 'aslab',
    };

    // Bentuk array pesan Expo Push terpisah untuk masing-masing kelompok perangkat Praktikan dan Aslab.
    const praktikanMessages: ExpoPushPayload[] = praktikanTokens.map((to) => ({
      to,
      title: praktikanTitle,
      body: praktikanBody,
      sound: 'default',
      channelId: 'default',
      priority: 'high',
      data: praktikanData,
    }));

    const aslabMessages: ExpoPushPayload[] = aslabTokens.map((to) => ({
      to,
      title: aslabTitle,
      body: aslabBody,
      sound: 'default',
      channelId: 'default',
      priority: 'high',
      data: aslabData,
    }));

    // Siapkan penulisan salinan kotak masuk ke `users/{uid}/notifications` (Firestore Admin) untuk Praktikan dan tiap Aslab.
    const db = getAdminDb();
    const inboxWrites: Promise<unknown>[] = [];
    if (params.praktikanId.trim()) {
      inboxWrites.push(
        db
          .collection('users')
          .doc(params.praktikanId.trim())
          .collection('notifications')
          .add({
            type,
            title: praktikanTitle,
            body: praktikanBody,
            data: praktikanData,
            read: false,
            createdAt: FieldValue.serverTimestamp(),
          })
      );
    }
    Array.from(new Set(aslabUids.map((uid) => uid.trim()).filter(Boolean))).forEach(
      (aslabUid) => {
        inboxWrites.push(
          db
            .collection('users')
            .doc(aslabUid)
            .collection('notifications')
            .add({
              type,
              title: aslabTitle,
              body: aslabBody,
              data: aslabData,
              read: false,
              createdAt: FieldValue.serverTimestamp(),
            })
        );
      }
    );

    // Jalankan simpan kotak masuk dan pengiriman push Praktikan/Aslab secara paralel dan terisolasi lewat `allSettled`.
    await Promise.allSettled([
      ...inboxWrites,
      postExpoPushMessages(praktikanMessages, `praktikan:${params.orderId}`),
      postExpoPushMessages(aslabMessages, `aslab:${params.orderId}`),
    ]);
  } catch (error) {
    console.warn(
      '[PushNotifier] Gagal mengirim push notification pembayaran:',
      error instanceof Error ? error.message : error
    );
  }
}
