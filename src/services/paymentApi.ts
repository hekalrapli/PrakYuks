/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 7: CLIENT REST API PEMBAYARAN (MOBILE)]
 * Peran File     : Satu-satunya jembatan HTTP dari aplikasi mobile ke Backend Vercel
 *                  (EXPO_PUBLIC_PAYMENT_API_URL), tanpa menyimpan secret key Midtrans di HP.
 * Alur Utama     :
 *   1. Ambil Firebase ID Token aktif (auth.currentUser.getIdToken()) -> header Authorization: Bearer.
 *   2. createFinePaymentTransaction(fineId) -> POST /api/payments/create-transaction (kirim fineId saja!).
 *   3. verifyPaymentOrderStatus(orderId) -> GET /api/payments/status/:orderId (fallback cek status).
 *   4. Dilengkapi AbortController timeout 20 detik & pemetaan error jaringan yang ramah pengguna.
 * Poin Dosen     : Kenapa hanya kirim fineId dan bukan nominal amount? Agar praktikan tidak
 *                  bisa memanipulasi harga tagihan lewat request yang dimodifikasi.
 * ============================================================================
 */
// src/services/paymentApi.ts
import type { PaymentTransactionStatus } from '@/types/attendance';
import { auth } from './firebase';

const REQUEST_TIMEOUT_MS = 20_000;

export interface CreatePaymentTransactionResponse {
  orderId: string;
  fineId: string;
  amount: number;
  snapToken: string;
  redirectUrl: string;
  status: PaymentTransactionStatus;
}

export interface VerifyPaymentStatusResponse {
  orderId: string;
  fineId: string;
  status: PaymentTransactionStatus;
  fineStatus: string;
  gatewayStatus: string;
  paymentType: string | null;
}

/**
 * URL dasar backend pembayaran publik (bukan rahasia).
 * Seluruh kunci rahasia Midtrans hanya tersimpan di server backend.
 */
export function getPaymentApiBaseUrl(): string {
  // Ambil URL publik backend dari env dan hapus trailing slash agar penggabungan path selalu rapi.
  const raw = process.env.EXPO_PUBLIC_PAYMENT_API_URL ?? '';
  return raw.trim().replace(/\/+$/, '');
}

export function isPaymentApiConfigured(): boolean {
  // Pastikan base URL berformat http/https valid sebelum mengizinkan pemanggilan API.
  const baseUrl = getPaymentApiBaseUrl();
  return /^https?:\/\/.+/i.test(baseUrl);
}

async function getFirebaseBearerToken(): Promise<string> {
  // Pastikan sesi pengguna Firebase masih aktif sebelum meminta token otorisasi.
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Sesi login tidak aktif. Silakan masuk ulang.');
  }
  // Ambil Firebase ID Token (JWT) terbaru untuk diverifikasi backend lewat header Authorization Bearer.
  return currentUser.getIdToken();
}

async function requestBackendJson<T>(
  path: string,
  init: { method: 'GET' | 'POST'; body?: unknown }
): Promise<T> {
  // Validasi konfigurasi URL backend sejak awal agar gagal cepat jika .env belum diisi.
  const baseUrl = getPaymentApiBaseUrl();
  if (!/^https?:\/\/.+/i.test(baseUrl)) {
    throw new Error(
      'URL backend pembayaran belum diatur. Isi EXPO_PUBLIC_PAYMENT_API_URL di file .env.'
    );
  }

  // Ambil ID Token dan siapkan AbortController agar request tidak menggantung lebih dari 20 detik.
  const token = await getFirebaseBearerToken();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    // Kirim request JSON terautentikasi ke backend pembayaran dengan sinyal timeout.
    const response = await fetch(`${baseUrl}${path}`, {
      method: init.method,
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: controller.signal,
    });

    // Parse body JSON secara defensif (fallback null bila server membalas non-JSON).
    const data = (await response.json().catch(() => null)) as
      | (T & { error?: string })
      | null;

    // Tangani respons HTTP error: prioritaskan pesan dari server agar informatif di UI.
    if (!response.ok) {
      const serverMessage =
        typeof data?.error === 'string' && data.error.trim()
          ? data.error.trim()
          : `Server pembayaran merespons kesalahan (HTTP ${response.status}).`;
      throw new Error(serverMessage);
    }

    // Tolak respons 2xx yang body JSON-nya kosong atau rusak.
    if (!data) {
      throw new Error('Respons server pembayaran tidak valid.');
    }

    return data;
  } catch (error) {
    // Terjemahkan error timeout AbortController menjadi pesan yang ramah pengguna.
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error(
        'Permintaan ke server pembayaran melewati batas waktu. Periksa koneksi internet Anda lalu coba lagi.'
      );
    }
    // Terjemahkan kegagalan koneksi jaringan mentah agar mudah dipahami pengguna mobile.
    if (
      error instanceof Error &&
      /network request failed|failed to fetch/i.test(error.message)
    ) {
      throw new Error(
        'Tidak dapat terhubung ke server pembayaran. Pastikan koneksi internet aktif dan server berjalan.'
      );
    }
    throw error;
  } finally {
    // Selalu bersihkan timer timeout agar tidak menimbulkan kebocoran memori setelah request selesai.
    clearTimeout(timer);
  }
}

/**
 * FR-S4-P3-02: Meminta backend membuat transaksi Midtrans Snap Sandbox
 * menggunakan nominal denda asli di Firestore.
 */
export async function createFinePaymentTransaction(
  fineId: string
): Promise<CreatePaymentTransactionResponse> {
  // Hanya kirim fineId (tanpa nominal) agar harga denda selalu diambil dari Firestore di sisi server.
  return requestBackendJson<CreatePaymentTransactionResponse>(
    '/api/payments/create-transaction',
    {
      method: 'POST',
      body: { fineId },
    }
  );
}

/**
 * FR-S4-P3-01 & FR-S4-P3-02: Meminta backend memverifikasi status pembayaran
 * server-to-server ke Midtrans Status API dan menyinkronkannya ke Firestore.
 */
export async function verifyPaymentOrderStatus(
  orderId: string
): Promise<VerifyPaymentStatusResponse> {
  // Encode orderId pada path untuk memicu verifikasi fallback server-to-server ke Midtrans Status API.
  return requestBackendJson<VerifyPaymentStatusResponse>(
    `/api/payments/status/${encodeURIComponent(orderId)}`,
    {
      method: 'GET',
    }
  );
}
