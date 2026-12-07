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
  // Pisahkan token di subkoleksi 'qr_token/current' agar Firestore Rules dapat membatasi baca/tulis khusus asisten.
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
    // Langkah 1: Baca dokumen token aktif untuk menentukan apakah ini inisialisasi awal atau rotasi berkala.
    const qrRef = getQrTokenDocRef(practicumId, sessionId);
    const snapshot = await getDoc(qrRef);

    // Langkah 2: Jika belum ada token, buat dokumen baru dengan token acak awal dan previous_token kosong.
    if (!snapshot.exists()) {
      const nextToken = generateQrToken();
      await setDoc(qrRef, {
        token: nextToken,
        updated_at: serverTimestamp(),
        previous_token: null,
      });
      return { token: nextToken };
    }

    // Langkah 3: Ambil token lama yang valid (>= 16 karakter) untuk disimpan sebagai previous_token masa tenggang.
    const existingTokenRaw = snapshot.data().token;
    const existingToken =
      typeof existingTokenRaw === 'string' && existingTokenRaw.length >= 16
        ? existingTokenRaw
        : null;

    // Langkah 4: Hasilkan token acak baru dan pastikan nilainya berbeda dari token yang sedang aktif.
    let nextToken = generateQrToken();
    while (existingToken && nextToken === existingToken) {
      nextToken = generateQrToken();
    }

    // Langkah 5: Perbarui token & timestamp server, sambil menggeser token lama ke previous_token (grace window di Rules).
    await updateDoc(qrRef, {
      token: nextToken,
      updated_at: serverTimestamp(),
      previous_token: existingToken,
    });

    return { token: nextToken };
  } catch (error) {
    // Ubah error mentah Firestore menjadi pesan yang mudah dipahami asisten.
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
    // Hapus dokumen token segera agar QR yang sempat difoto tidak lagi dapat dipakai setelah layar ditutup.
    await deleteDoc(getQrTokenDocRef(practicumId, sessionId));
  } catch {
    // Pengabaian aman: jika dokumen sudah terhapus, sesi sudah ditutup, atau jaringan terputus,
    // token tetap akan kedaluwarsa otomatis di Security Rules berbasis request.time.
  }
}
