/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 7: ROUTER EXPRESS BACKEND PEMBAYARAN (VERCEL)]
 * Peran File     : Mendefinisikan 4 endpoint REST API pembayaran Midtrans Sandbox:
 *   1. GET  /api/health                      -> cek status server & mode sandbox (publik).
 *   2. POST /api/payments/create-transaction -> buat transaksi Midtrans Snap (Bearer Firebase Token).
 *   3. POST /api/payments/webhook            -> terima callback Midtrans & verifikasi SHA-512.
 *   4. GET  /api/payments/status/:orderId    -> verifikasi server-to-server ke Midtrans Status API.
 * ============================================================================
 */
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';

import { getBackendEnv } from './config/env';
import {
  requireFirebaseAuth,
  type AuthenticatedRequest,
} from './middleware/authMiddleware';
import {
  verifyMidtransWebhookSignature,
  type MidtransWebhookPayload,
} from './services/midtransService';
import {
  applyVerifiedMidtransUpdate,
  createPaymentTransactionForFine,
  HttpError,
  syncOrderStatusWithMidtrans,
} from './services/paymentProcessor';

export function createApp() {
  const app = express();

  // Aktifkan CORS lintas origin dan parser body JSON (batas 1 MB untuk mencegah payload berlebihan).
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  // Endpoint health check publik untuk memastikan server hidup dan mengecek mode Midtrans (sandbox/production).
  app.get('/api/health', (_req: Request, res: Response) => {
    const env = getBackendEnv();
    res.status(200).json({
      ok: true,
      service: 'prakyuks-payment-backend',
      mode: env.midtransIsProduction ? 'production' : 'sandbox',
      notifications: ['praktikan', 'aslab'],
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * Endpoint 1: POST /api/payments/create-transaction
   * Terautentikasi Firebase ID Token. Membuat transaksi Midtrans Snap Sandbox
   * menggunakan nominal asli dari dokumen `fines/{fineId}` di Firestore.
   */
  app.post(
    '/api/payments/create-transaction',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        // Validasi field fineId wajib ada; nominal tidak diterima dari klien demi mencegah manipulasi harga.
        const fineId =
          typeof req.body?.fineId === 'string' ? req.body.fineId : '';
        if (!fineId.trim()) {
          throw new HttpError(400, 'Field fineId wajib diisi.');
        }

        // Delegasikan pembuatan transaksi Snap ke paymentProcessor memakai UID hasil verifikasi middleware auth.
        const result = await createPaymentTransactionForFine({
          callerUid: req.authUid!,
          callerEmail: req.authEmail,
          fineId,
        });

        res.status(200).json(result);
      } catch (error) {
        // Teruskan error (termasuk HttpError) ke global error handler Express.
        next(error);
      }
    }
  );

  /**
   * Endpoint 2: POST /api/payments/webhook
   * Menerima HTTP notification dari Midtrans Sandbox, memverifikasi signature_key
   * SHA-512 secara constant-time, memperbarui Firestore secara atomik, dan mengirim push notif.
   */
  app.post(
    '/api/payments/webhook',
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const payload = (req.body ?? {}) as MidtransWebhookPayload;

        // Verifikasi signature_key SHA-512 Midtrans secara constant-time; tolak 403 bila tidak sah (cegah spoofing).
        const signatureValid = verifyMidtransWebhookSignature(payload);
        if (!signatureValid) {
          res.status(403).json({ error: 'Signature webhook Midtrans tidak valid.' });
          return;
        }

        // Pastikan order_id tersedia pada payload sebelum memperbarui dokumen transaksi.
        const orderId = typeof payload.order_id === 'string' ? payload.order_id : '';
        if (!orderId) {
          res.status(400).json({ error: 'order_id tidak ditemukan pada payload webhook.' });
          return;
        }

        try {
          // Terapkan status terverifikasi secara atomik ke Firestore (paymentTransactions + fines) & picu push notif.
          const result = await applyVerifiedMidtransUpdate({
            orderId,
            transactionStatus: payload.transaction_status,
            fraudStatus: payload.fraud_status,
            paymentType: payload.payment_type,
            gatewayTransactionId: payload.transaction_id,
            grossAmount: payload.gross_amount,
          });

          res.status(200).json({
            received: true,
            orderId,
            status: result.status,
            changed: result.changed,
          });
        } catch (err) {
          // Test notification dari dashboard Midtrans mengirim order_id dummy (mis. payment_notif_test_...)
          // yang tidak ada di Firestore; balas 200 OK bila signature sah agar test webhook dashboard hijau.
          if (err instanceof HttpError && err.statusCode === 404) {
            res.status(200).json({
              received: true,
              ignored: true,
              reason: 'order_not_found',
            });
            return;
          }
          throw err;
        }
      } catch (error) {
        next(error);
      }
    }
  );

  /**
   * Endpoint 3: GET /api/payments/status/:orderId
   * Fallback verifikasi server-to-server langsung ke Midtrans Status API.
   */
  app.get(
    '/api/payments/status/:orderId',
    requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      try {
        // Ambil orderId dari parameter URL lalu sinkronkan status terbaru langsung ke Midtrans Status API.
        const orderId = String(req.params.orderId ?? '');
        const result = await syncOrderStatusWithMidtrans({
          callerUid: req.authUid!,
          orderId,
        });
        res.status(200).json(result);
      } catch (error) {
        next(error);
      }
    }
  );

  // Fallback 404 agar setiap endpoint tak dikenal tetap membalas format JSON yang konsisten.
  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: 'Endpoint tidak ditemukan.' });
  });

  // Global error handler: petakan HttpError ke status HTTP spesifiknya, selain itu balas 500.
  app.use(
    (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
      if (err instanceof HttpError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }

      // Catat error tak terduga ke log server untuk investigasi sebelum mengembalikan status 500.
      console.error('[PaymentBackend] Error tak terduga:', err);
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Terjadi kesalahan pada server pembayaran.';
      res.status(500).json({ error: message });
    }
  );

  return app;
}
