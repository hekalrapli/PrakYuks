/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 3 & 7: KALKULASI KETERLAMBATAN & ID DENDA]
 * Peran File     : Menghitung apakah waktu presensi melewati startTime + gracePeriodMinutes
 *                  (calculateLateness) dan membentuk ID denda deterministik (getDeterministicFineId).
 * Poin Dosen     : Jika praktikan hadir tepat di batas akhir toleransi (recordedAt <= deadline),
 *                  masih dianggap TEPAT WAKTU (bebas denda). Hanya lewat batas yang kena denda tetap.
 * ============================================================================
 */
// src/lib/lateness.ts
import type { PunctualityStatus } from '../types/attendance';
import { parseSessionDate, parseSessionTimeMinutes } from './session-date';

export interface LatenessCalculationResult {
  punctualityStatus: PunctualityStatus;
  lateMinutes: number;
  deadlineAt: Date;
  sessionStartAt: Date;
  gracePeriodMinutes: number;
}

/**
 * Menggabungkan tanggal sesi dan jam mulai menjadi objek Date lokal yang valid.
 * Mendukung seluruh format tanggal dari `parseSessionDate` dan jam "HH:mm" / "HH.mm".
 */
export function parseSessionDateTime(
  sessionDate: string,
  startTime: string
): Date | null {
  // Langkah 1: Urai tanggal sesi memakai parser lokal terlebih dahulu, lalu fallback ke Date.parse (ISO).
  const baseMillis = parseSessionDate(sessionDate);
  let year: number;
  let month: number;
  let day: number;

  if (Number.isFinite(baseMillis) && baseMillis > 0) {
    const d = new Date(baseMillis);
    year = d.getFullYear();
    month = d.getMonth();
    day = d.getDate();
  } else {
    const isoParsed = Date.parse(sessionDate);
    if (Number.isNaN(isoParsed)) {
      return null;
    }
    const d = new Date(isoParsed);
    year = d.getFullYear();
    month = d.getMonth();
    day = d.getDate();
  }

  // Langkah 2: Konversi jam mulai ("HH:mm" / "HH.mm") ke jam & menit (default 08:00 bila tidak valid).
  const startMinutes = parseSessionTimeMinutes(startTime);
  const hours = Number.isFinite(startMinutes) ? Math.floor(startMinutes / 60) : 8;
  const minutes = Number.isFinite(startMinutes) ? startMinutes % 60 : 0;

  // Langkah 3: Susun objek Date waktu lokal dengan detik dan milidetik dinolkan agar perbandingan stabil.
  return new Date(year, month, day, hours, minutes, 0, 0);
}

/**
 * Menentukan apakah presensi Tepat Waktu atau Terlambat berdasarkan
 * toleransi keterlambatan laboratorium/praktikum.
 *
 * Aturan Bisnis:
 * - Waktu mulai sesi = sessionStartAt (date + startTime).
 * - Batas akhir tepat waktu = sessionStartAt + gracePeriodMinutes (default 15 menit).
 * - Jika recordedAt <= deadlineAt -> on_time, lateMinutes = 0, bebas denda.
 * - Jika recordedAt > deadlineAt -> late, lateMinutes = ceil((recordedAt - deadlineAt) / 60_000).
 */
export function calculateLateness(params: {
  sessionDate: string;
  startTime: string;
  recordedAt?: Date | number;
  gracePeriodMinutes?: number;
  openedAt?: string | number | Date;
}): LatenessCalculationResult {
  const { sessionDate, startTime, recordedAt, gracePeriodMinutes, openedAt } =
    params;

  // Langkah 1: Sanitasi grace period menjadi bilangan bulat >= 0 (default 15 menit bila tidak diatur).
  const grace =
    typeof gracePeriodMinutes === 'number' &&
    Number.isFinite(gracePeriodMinutes) &&
    gracePeriodMinutes >= 0
      ? Math.round(gracePeriodMinutes)
      : 15;

  // Langkah 2: Tentukan waktu mulai sesi dari jadwal; fallback ke openedAt atau waktu saat ini jika gagal diurai.
  let sessionStartAt = parseSessionDateTime(sessionDate, startTime);

  if (!sessionStartAt || Number.isNaN(sessionStartAt.getTime())) {
    if (openedAt) {
      const openedDate =
        openedAt instanceof Date ? openedAt : new Date(openedAt);
      sessionStartAt = Number.isNaN(openedDate.getTime())
        ? new Date()
        : openedDate;
    } else {
      sessionStartAt = new Date();
    }
  }

  // Langkah 3: Hitung batas akhir tepat waktu (sessionStartAt + grace) dan ubah waktu presensi ke epoch ms.
  const deadlineAt = new Date(sessionStartAt.getTime() + grace * 60 * 1000);

  const recordedTime =
    recordedAt instanceof Date
      ? recordedAt.getTime()
      : typeof recordedAt === 'number'
        ? recordedAt
        : Date.now();

  // Langkah 4: Presensi tepat di atau sebelum deadline (<= deadlineAt) dianggap tepat waktu dan bebas denda.
  if (recordedTime <= deadlineAt.getTime()) {
    return {
      punctualityStatus: 'on_time',
      lateMinutes: 0,
      deadlineAt,
      sessionStartAt,
      gracePeriodMinutes: grace,
    };
  }

  // Langkah 5: Lewat deadline -> bulatkan selisih ke atas (minimal 1 menit) agar keterlambatan detik tetap tercatat.
  const diffMs = recordedTime - deadlineAt.getTime();
  const lateMinutes = Math.max(1, Math.ceil(diffMs / (60 * 1000)));

  return {
    punctualityStatus: 'late',
    lateMinutes,
    deadlineAt,
    sessionStartAt,
    gracePeriodMinutes: grace,
  };
}

/**
 * ID dokumen denda deterministik: "<sessionId>_<praktikanId>".
 * Mencegah duplikasi tagihan denda untuk kejadian keterlambatan yang sama.
 */
export function getDeterministicFineId(
  sessionId: string,
  praktikanId: string
): string {
  // Trim dan gabungkan sessionId + praktikanId agar setiap keterlambatan 1 praktikan per sesi selalu merujuk ke 1 dokumen.
  const cleanSid = String(sessionId ?? '').trim();
  const cleanUid = String(praktikanId ?? '').trim();
  return `${cleanSid}_${cleanUid}`;
}

export function formatLateMinutes(lateMinutes: number): string {
  // Format ringkas untuk badge UI: 'Tepat Waktu' jika 0, atau '+N mnt' bila terlambat.
  if (lateMinutes <= 0) return 'Tepat Waktu';
  return `+${lateMinutes} mnt`;
}
