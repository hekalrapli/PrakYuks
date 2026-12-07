/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 7: INTEGRASI MIDTRANS SNAP & VERIFIKASI SHA-512]
 * Peran File     : Berkomunikasi langsung dengan Midtrans Sandbox menggunakan Server Key
 *                  (Basic Auth) dan memverifikasi keaslian webhook via SHA-512.
 * Poin Keamanan  :
 *   - verifyMidtransWebhookSignature() menghitung SHA-512(order_id + status_code + gross_amount + SecretKey)
 *     dan membandingkannya memakai crypto.timingSafeEqual() (mencegah timing attack).
 *   - mapMidtransStatus() memetakan status Midtrans (settlement, capture, expire,
 *     deny, cancel, pending) ke 3 status standar aplikasi: pending | success | failed.
 * ============================================================================
 */
import crypto from 'node:crypto';

import { getBackendEnv } from '../config/env';

export type AppPaymentStatus = 'pending' | 'success' | 'failed';

export interface MidtransCreateSnapParams {
  orderId: string;
  grossAmount: number;
  itemId: string;
  itemName: string;
  customerName: string;
  customerEmail?: string;
  fineId: string;
}

export interface MidtransCreateSnapResult {
  snapToken: string;
  redirectUrl: string;
}

export interface MidtransWebhookPayload {
  order_id?: string;
  status_code?: string;
  gross_amount?: string;
  signature_key?: string;
  transaction_status?: string;
  fraud_status?: string;
  payment_type?: string;
  transaction_id?: string;
}

export interface MidtransStatusApiResponse {
  order_id?: string;
  status_code?: string;
  status_message?: string;
  gross_amount?: string;
  transaction_status?: string;
  fraud_status?: string;
  payment_type?: string;
  transaction_id?: string;
}

const MIDTRANS_TIMEOUT_MS = 15_000;

function buildBasicAuthHeader(serverKey: string): string {
  // Midtrans mewajibkan otorisasi HTTP Basic Auth berformat Base64("<ServerKey>:") dengan password kosong.
  if (!serverKey) {
    throw new Error('MIDTRANS_SERVER_KEY belum dikonfigurasi di server.');
  }
  const encoded = Buffer.from(`${serverKey}:`).toString('base64');
  return `Basic ${encoded}`;
}

function timingSafeHexEqual(expectedHex: string, actualHex: string): boolean {
  // Normalisasi hex ke huruf kecil & konversi ke Buffer agar perbandingan hash berjalan dalam waktu konstan.
  const a = Buffer.from(expectedHex.trim().toLowerCase(), 'utf8');
  const b = Buffer.from(actualHex.trim().toLowerCase(), 'utf8');
  // Pastikan panjang Buffer identik sebelum memanggil timingSafeEqual (karena panjang berbeda melempar error).
  if (a.length !== b.length || a.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

/**
 * Menghasilkan `order_id` unik yang dijamin <= 50 karakter (batas wajib Midtrans).
 * Contoh hasil: `PK-m8x92k1-a4f8c2d91e3b` (~24 karakter, URL-safe).
 */
export function generateMidtransOrderId(): string {
  // Gabungkan timestamp base36 + 6 byte hex acak (~24 karakter) agar unik dan selalu <= 50 karakter.
  const timePart = Date.now().toString(36);
  const randPart = crypto.randomBytes(6).toString('hex');
  return `PK-${timePart}-${randPart}`;
}

/**
 * Memetakan `transaction_status` + `fraud_status` Midtrans ke 3 status standar Sprint 4:
 * `pending` | `success` | `failed`.
 */
export function mapMidtransStatus(
  transactionStatus?: string,
  fraudStatus?: string
): AppPaymentStatus {
  // Normalisasi huruf kecil untuk menghindari perbedaan kapitalisasi dari respons/webhook Midtrans.
  const status = (transactionStatus ?? '').trim().toLowerCase();
  const fraud = (fraudStatus ?? '').trim().toLowerCase();

  // 'settlement' menandakan dana telah masuk penuh -> transaksi dinyatakan lunas ('success').
  if (status === 'settlement') {
    return 'success';
  }
  // Khusus pembayaran kartu ('capture'), periksa fraud_status: 'deny' -> gagal, 'challenge' -> pending, lainnya lunas.
  if (status === 'capture') {
    if (fraud === 'deny') {
      return 'failed';
    }
    if (fraud === 'challenge') {
      return 'pending';
    }
    return 'success';
  }
  // Transaksi masih menunggu pembayaran atau otorisasi dana -> pertahankan 'pending'.
  if (status === 'pending' || status === 'authorize') {
    return 'pending';
  }
  // Seluruh status pembatalan, kadaluarsa, penolakan, atau pengembalian dana dipetakan menjadi 'failed'.
  if (
    status === 'deny' ||
    status === 'cancel' ||
    status === 'expire' ||
    status === 'failure' ||
    status === 'refund' ||
    status === 'partial_refund' ||
    status === 'chargeback'
  ) {
    return 'failed';
  }

  // Perlakukan status tak dikenal secara konservatif sebagai 'pending' agar tidak salah melunasi tagihan.
  return 'pending';
}

/**
 * Memverifikasi `signature_key` webhook Midtrans menggunakan SHA-512 secara constant-time:
 * `SHA-512(order_id + status_code + gross_amount + SecretKey)`.
 *
 * Mendukung `MIDTRANS_SIGNATURE_SECRET_KEY` (standar Scoped Access Keys Midtrans terbaru)
 * serta `MIDTRANS_SERVER_KEY` (akun Midtrans klasik) bila salah satu yang dipakai Midtrans.
 */
export function verifyMidtransWebhookSignature(
  payload: MidtransWebhookPayload,
  overrideKeys?: { signatureSecretKey?: string; serverKey?: string }
): boolean {
  // Ekstrak 4 field pembentuk signature; jika salah satu kosong langsung tolak (false).
  const orderId = typeof payload.order_id === 'string' ? payload.order_id : '';
  const statusCode =
    typeof payload.status_code === 'string' ? payload.status_code : '';
  const grossAmount =
    typeof payload.gross_amount === 'string' ? payload.gross_amount : '';
  const signatureKey =
    typeof payload.signature_key === 'string' ? payload.signature_key : '';

  if (!orderId || !statusCode || !grossAmount || !signatureKey) {
    return false;
  }

  // Kumpulkan kandidat secret key unik (Scoped Signature Secret Key dan/atau Server Key klasik) dari env/override.
  const env = getBackendEnv();
  const candidateKeys = Array.from(
    new Set(
      [
        overrideKeys?.signatureSecretKey ?? env.midtransSignatureSecretKey,
        overrideKeys?.serverKey ?? env.midtransServerKey,
      ]
        .map((key) => key.trim())
        .filter(Boolean)
    )
  );

  if (candidateKeys.length === 0) {
    return false;
  }

  // [KEAMANAN] Hitung SHA-512(order_id + status_code + gross_amount + SecretKey) dan bandingkan constant-time (timingSafeEqual).
  return candidateKeys.some((secretKey) => {
    const expected = crypto
      .createHash('sha512')
      .update(`${orderId}${statusCode}${grossAmount}${secretKey}`)
      .digest('hex');
    return timingSafeHexEqual(expected, signatureKey);
  });
}

function sanitizeItemName(name: string): string {
  // Bersihkan karakter spesial yang ditolak Midtrans dan pangkas nama item maksimal 50 karakter.
  const cleaned = name.replace(/[^\p{L}\p{N}\s.,()-]/gu, '').trim();
  const base = cleaned || 'Denda Keterlambatan Praktikum';
  return base.length > 50 ? `${base.slice(0, 47)}...` : base;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  init: RequestInit
): Promise<{ ok: boolean; status: number; data: T | null }> {
  // Bungkus fetch ke API Midtrans dengan AbortController (15 detik) agar proses server tidak menggantung.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), MIDTRANS_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
    });
    const data = (await response.json().catch(() => null)) as T | null;
    return { ok: response.ok, status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Memanggil Midtrans Snap API untuk membuat transaksi pembayaran denda.
 */
export async function createSnapTransaction(
  params: MidtransCreateSnapParams
): Promise<MidtransCreateSnapResult> {
  // Siapkan header Basic Auth Server Key dan pastikan gross_amount berupa bilangan bulat rupiah.
  const env = getBackendEnv();
  const authHeader = buildBasicAuthHeader(env.midtransServerKey);
  const grossAmount = Math.round(params.grossAmount);

  // Susun payload Snap API (order_id, nominal, detail item denda, data praktikan, & fineId di custom_field1).
  const body = {
    transaction_details: {
      order_id: params.orderId,
      gross_amount: grossAmount,
    },
    item_details: [
      {
        id: params.itemId.slice(0, 50),
        price: grossAmount,
        quantity: 1,
        name: sanitizeItemName(params.itemName),
      },
    ],
    customer_details: {
      first_name: params.customerName.trim().slice(0, 50) || 'Praktikan',
      ...(params.customerEmail ? { email: params.customerEmail.trim() } : {}),
    },
    custom_field1: params.fineId.slice(0, 255),
  };

  // Panggil POST /transactions pada Midtrans Snap API untuk memperoleh snapToken & redirect_url.
  const { ok, status, data } = await fetchJsonWithTimeout<{
    token?: string;
    redirect_url?: string;
    error_messages?: string[];
  }>(`${env.midtransSnapBaseUrl}/transactions`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: authHeader,
    },
    body: JSON.stringify(body),
  });

  // Gagalkan proses jika Midtrans menolak payload atau tidak mengembalikan token/URL pembayaran.
  if (!ok || !data?.token || !data?.redirect_url) {
    const detail = Array.isArray(data?.error_messages)
      ? data.error_messages.join('; ')
      : `HTTP ${status}`;
    throw new Error(`Gagal membuat transaksi Midtrans: ${detail}`);
  }

  return {
    snapToken: data.token,
    redirectUrl: data.redirect_url,
  };
}

/**
 * Mengecek status transaksi langsung server-to-server ke Midtrans Status API.
 */
export async function fetchMidtransTransactionStatus(
  orderId: string
): Promise<MidtransStatusApiResponse> {
  // Bangun Basic Auth Server Key lalu panggil GET /{orderId}/status pada Midtrans Core API.
  const env = getBackendEnv();
  const authHeader = buildBasicAuthHeader(env.midtransServerKey);

  const { ok, status, data } = await fetchJsonWithTimeout<MidtransStatusApiResponse>(
    `${env.midtransApiBaseUrl}/${encodeURIComponent(orderId)}/status`,
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: authHeader,
      },
    }
  );

  // Tangani respons HTTP gagal atau body kosong dari Midtrans Status API.
  if (!ok || !data) {
    throw new Error(
      `Gagal memeriksa status transaksi di Midtrans (HTTP ${status}).`
    );
  }

  // Midtrans membalas HTTP 200 dengan status_code "404" bila praktikan belum memilih metode bayar di halaman Snap.
  if (data.status_code === '404') {
    throw new Error(
      'Transaksi belum tercatat di Midtrans. Selesaikan pemilihan metode bayar terlebih dahulu.'
    );
  }

  return data;
}

/**
 * Opsional best-effort: meng-expire order pending lama sebelum membuat order baru.
 * Kegagalan tidak pernah menghentikan pembuatan transaksi baru.
 */
export async function expireMidtransTransactionBestEffort(
  orderId: string
): Promise<void> {
  try {
    // Kirim POST /{orderId}/expire secara best-effort agar order pending lama ditutup sebelum membuat order baru.
    const env = getBackendEnv();
    if (!env.midtransServerKey) return;
    const authHeader = buildBasicAuthHeader(env.midtransServerKey);
    await fetchJsonWithTimeout(
      `${env.midtransApiBaseUrl}/${encodeURIComponent(orderId)}/expire`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          Authorization: authHeader,
        },
      }
    );
  } catch {
    // Abaikan bila key tidak memiliki izin expire atau transaksi sudah final/belum dipilih.
  }
}
