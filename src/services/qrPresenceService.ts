/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 3: ROTASI TOKEN QR DINAMIS (60 DETIK)]
 * Peran File     : Menghasilkan & merotasi token QR presensi di subkoleksi terpisah
 *                  sessions/{sid}/qr_token/current agar praktikan tidak bisa mengintip token.
 * Terhubung ke   : Layar QR Asprak (src/app/asisten/session/[sessionId]/qr.tsx),
 *                  Scanner Praktikan (src/app/praktikan/qr-scan/[sessionId].tsx).
 * Alur Utama     :
 *   1. Asprak memanggil rotateSessionQrToken() tiap 60 detik.
 *   2. Token lama disimpan di previous_token sebagai masa tenggang 30 detik (grace window)
 *      supaya praktikan yang memindai tepat saat QR berganti tidak gagal scan.
 *   3. Saat sesi ditutup, clearSessionQrToken() menghapus token aktif.
 * Poin Dosen     : Validasi token QR dilakukan langsung oleh firestore.rules (isValidQrToken),
 *                  termasuk batas kedaluwarsa 75 detik (token aktif) / 30 detik (previous_token).
 * ============================================================================
 */
// src/services/qrPresenceService.ts
import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';

import { generateQrToken } from '../lib/qr-presence';
import { getHumanReadableErrorMessage } from './errorHandler';
import { db } from './firebase';

function getQrTokenDocRef(practicumId: string, sessionId: string) {
  return doc(db, 'practicums', practicumId, 'sessions', sessionId, 'qr_token', 'current');
}

/**
 * Memutar token QR aktif pada dokumen terpisah `qr_token/current` yang hanya dapat
 * dibaca dan ditulis oleh asisten pengampu. Menyimpan `previous_token` sebagai
 * masa tenggang agar pemindaian tepat di detik rotasi tidak gagal.
 */
export async function rotateSessionQrToken(
  practicumId: string,
  sessionId: string
): Promise<{ token: string }> {
  try {
    const qrRef = getQrTokenDocRef(practicumId, sessionId);
    const snapshot = await getDoc(qrRef);

    if (!snapshot.exists()) {
      const nextToken = generateQrToken();
      await setDoc(qrRef, {
        token: nextToken,
        updated_at: serverTimestamp(),
        previous_token: null,
      });
      return { token: nextToken };
    }

    const existingTokenRaw = snapshot.data().token;
    const existingToken =
      typeof existingTokenRaw === 'string' && existingTokenRaw.length >= 16
        ? existingTokenRaw
        : null;

    let nextToken = generateQrToken();
    while (existingToken && nextToken === existingToken) {
      nextToken = generateQrToken();
    }

    await updateDoc(qrRef, {
      token: nextToken,
      updated_at: serverTimestamp(),
      previous_token: existingToken,
    });

    return { token: nextToken };
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

/**
 * Menghapus token QR aktif saat layar asisten ditinggalkan atau sesi ditutup.
 */
export async function clearSessionQrToken(
  practicumId: string,
  sessionId: string
): Promise<void> {
  try {
    await deleteDoc(getQrTokenDocRef(practicumId, sessionId));
  } catch {
    // Pengabaian aman: jika dokumen sudah terhapus, sesi sudah ditutup, atau jaringan terputus,
    // token tetap akan kedaluwarsa otomatis di Security Rules berbasis request.time.
  }
}
