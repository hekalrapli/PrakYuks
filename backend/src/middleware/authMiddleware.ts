/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 7: MIDDLEWARE VERIFIKASI FIREBASE ID TOKEN]
 * Peran File     : Memverifikasi header Authorization: Bearer <idToken> di sisi server
 *                  menggunakan Firebase Admin SDK (getAdminAuth().verifyIdToken()).
 * Poin Dosen     : Menjamin hanya pengguna yang benar-benar terautentikasi (UID valid) yang
 *                  dapat membuat transaksi atau mengecek status order miliknya (401 jika gagal).
 * ============================================================================
 */
import type { NextFunction, Request, Response } from 'express';

import { getAdminAuth } from '../services/firebaseAdmin';

export interface AuthenticatedRequest extends Request {
  authUid?: string;
  authEmail?: string;
}

export async function requireFirebaseAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  // Pastikan header Authorization hadir dan menggunakan skema standar "Bearer <token>".
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({
      error: 'Header Authorization Bearer token Firebase wajib disertakan.',
    });
    return;
  }

  // Ekstrak string ID Token setelah prefix "Bearer " dan tolak 401 bila kosong.
  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Token autentikasi Firebase kosong.' });
    return;
  }

  try {
    // Verifikasi keaslian dan masa berlaku token ke Firebase Admin Auth, lalu simpan UID & email pada request.
    const decoded = await getAdminAuth().verifyIdToken(idToken);
    req.authUid = decoded.uid;
    req.authEmail = decoded.email;
    next();
  } catch (error) {
    // Tolak akses dengan 401 jika verifikasi token gagal (kedaluwarsa, rusak, atau palsu).
    console.warn(
      '[AuthMiddleware] Verifikasi Firebase ID Token gagal:',
      error instanceof Error ? error.message : error
    );
    res.status(401).json({
      error: 'Sesi login tidak valid atau telah kedaluwarsa. Silakan masuk ulang.',
    });
  }
}
