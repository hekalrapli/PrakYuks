/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 2: PARSER TANGGAL & STATUS EFEKTIF SESI]
 * Peran File     : Utilitas parsing berbagai format tanggal/jam sesi (ISO, DMY, teks ID)
 *                  serta penentuan getEffectiveSessionStatus() & isSessionOverdue().
 * Poin Dosen     : Jika sesi masih berstatus upcoming/open di DB tapi tanggalnya sudah
 *                  lewat dari hari ini, getEffectiveSessionStatus() langsung mengembalikan
 *                  'closed' agar UI konsisten sebelum autoCloseOverdueSessions() selesai.
 * ============================================================================
 */
import type { Session, SessionStatus } from '../types/attendance';

const MONTHS: Record<string, number> = {
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  mei: 4,
  may: 4,
  jun: 5,
  jul: 6,
  agu: 7,
  agt: 7,
  aug: 7,
  sep: 8,
  okt: 9,
  oct: 9,
  nov: 10,
  des: 11,
  dec: 11,
};

const DAYS_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'] as const;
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

const MONTHS_FULL_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
] as const;

const DAY_MS = 24 * 60 * 60 * 1000;

function toValidMidnightTimestamp(year: number, monthIndex: number, day: number): number {
  // Tolak nilai tanggal di luar rentang wajar lebih awal; kembalikan Infinity agar data rusak jatuh ke urutan paling akhir saat sorting.
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(monthIndex) ||
    !Number.isInteger(day) ||
    year < 1970 ||
    year > 2100 ||
    monthIndex < 0 ||
    monthIndex > 11 ||
    day < 1 ||
    day > 31
  ) {
    return Number.POSITIVE_INFINITY;
  }

  // Verifikasi ulang komponen Date karena JS otomatis menggeser tanggal mustahil (mis. 31 Feb -> 3 Mar).
  const constructed = new Date(year, monthIndex, day);
  if (
    constructed.getFullYear() !== year ||
    constructed.getMonth() !== monthIndex ||
    constructed.getDate() !== day
  ) {
    return Number.POSITIVE_INFINITY;
  }

  return constructed.getTime();
}

export function getStartOfDayTimestamp(reference = new Date()): number {
  // Normalisasi waktu ke pukul 00:00:00 waktu lokal agar perbandingan tanggal kalender tidak terpengaruh jam/menit saat ini.
  return new Date(
    reference.getFullYear(),
    reference.getMonth(),
    reference.getDate()
  ).getTime();
}

/**
 * Mengubah string tanggal sesi menjadi timestamp tengah malam lokal (ms) agar
 * dapat diurutkan dan dibandingkan dengan akurat.
 *
 * Mendukung berbagai format yang umum dimasukkan pengguna/seed:
 * - Teks Indonesia/Inggris: "Senin, 26 Okt 2026", "28 November 2026", "5 Des 2026"
 * - ISO: "2026-11-28", "2026/11/28"
 * - Numerik DMY: "28/11/2026", "28-11-2026", "Sabtu, 28.11.2026"
 */
export function parseSessionDate(date: string): number {
  const trimmed = date.trim();
  // String kosong mengembalikan Infinity sebagai penanda "tak bisa diparse" sekaligus agar ditaruh di bawah saat pengurutan.
  if (!trimmed) {
    return Number.POSITIVE_INFINITY;
  }

  // 1. Format ISO YYYY-MM-DD atau YYYY/MM/DD (opsional diikuti jam T...)
  const isoMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:$|[\sT])/.exec(trimmed);
  if (isoMatch) {
    return toValidMidnightTimestamp(
      Number(isoMatch[1]),
      Number(isoMatch[2]) - 1,
      Number(isoMatch[3])
    );
  }

  // 2. Format numerik DD/MM/YYYY, DD-MM-YYYY, atau DD.MM.YYYY
  const dmyMatch = /(?:^|[^\d])(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:$|[^\d])/.exec(
    trimmed
  );
  if (dmyMatch) {
    return toValidMidnightTimestamp(
      Number(dmyMatch[3]),
      Number(dmyMatch[2]) - 1,
      Number(dmyMatch[1])
    );
  }

  // 3. Format teks DD MMM YYYY / DD MMMM YYYY (mis. "Senin, 26 Okt 2026")
  // Pencocokan 3 huruf pertama bulan di peta MONTHS menangani singkatan maupun nama bulan penuh (ID & EN) sekaligus.
  const textMatch = /(\d{1,2})\s+([A-Za-z]+)\.?\s+(\d{4})/.exec(trimmed);
  if (textMatch) {
    const month = MONTHS[textMatch[2].slice(0, 3).toLowerCase()];
    if (month !== undefined) {
      return toValidMidnightTimestamp(Number(textMatch[3]), month, Number(textMatch[1]));
    }
  }

  return Number.POSITIVE_INFINITY;
}

/**
 * Mengubah jam sesi ("08:00", "8:30", "13.45") menjadi menit sejak 00:00
 * agar "8:00" selalu terurut sebelum "10:00".
 */
export function parseSessionTimeMinutes(time: string): number {
  // Terima pemisah titik dua (:) maupun titik (.) yang umum dipakai pada input jadwal Indonesia.
  const match = /^(\d{1,2})[:.](\d{2})$/.exec(time.trim());
  if (!match) {
    return Number.POSITIVE_INFINITY;
  }

  // Validasi batas jam 24-jam (0-23) dan menit (0-59) sebelum dikonversi ke total menit untuk sorting & cek bentrok.
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return Number.POSITIVE_INFINITY;
  }

  return hours * 60 + minutes;
}

export function formatTimestampDisplay(midnightMs: number): string {
  const d = new Date(midnightMs);
  return `${DAYS_ID[d.getDay()]}, ${d.getDate()} ${MONTHS_SHORT_ID[d.getMonth()]} ${d.getFullYear()}`;
}

export function formatShortDateLabel(midnightMs: number, now = new Date()): string {
  // Gunakan selisih hari terhadap tengah malam hari ini agar label cepat menampilkan "Hari ini", "Besok", atau "Kemarin".
  const today = getStartOfDayTimestamp(now);
  const diffDays = Math.round((midnightMs - today) / DAY_MS);
  if (diffDays === 0) return 'Hari ini';
  if (diffDays === 1) return 'Besok';
  if (diffDays === -1) return 'Kemarin';

  const d = new Date(midnightMs);
  return `${d.getDate()} ${MONTHS_SHORT_ID[d.getMonth()]} ${d.getFullYear()}`;
}

export function formatMonthYearLabel(year: number, monthIndex: number): string {
  const safeMonth = Math.max(0, Math.min(11, monthIndex));
  return `${MONTHS_FULL_ID[safeMonth]} ${year}`;
}

/**
 * Mengembalikan label tampilan tanggal yang konsisten dalam Bahasa Indonesia.
 * Format teks yang sudah mudah dibaca dipertahankan, sedangkan format numerik
 * (mis. "2026-11-28" atau "28/11/2026") diformat menjadi "Sabtu, 28 Nov 2026".
 */
export function formatSessionDateDisplay(date: string): string {
  const trimmed = date.trim();
  if (!trimmed) {
    return 'Tanggal belum diatur';
  }

  // Jika tanggal tidak bisa diparse, tampilkan string aslinya agar data dari Firestore tetap terlihat tanpa error.
  const parsed = parseSessionDate(trimmed);
  if (!Number.isFinite(parsed)) {
    return trimmed;
  }

  // Pertahankan string yang sudah memiliki nama bulan/hari agar tidak mengubah format baku.
  if (/[A-Za-z]{3,}/.test(trimmed)) {
    return trimmed;
  }

  return formatTimestampDisplay(parsed);
}

/**
 * Menghasilkan label relatif ("Hari ini", "Besok", "Kemarin") bila tanggal sesi
 * berdekatan dengan hari ini.
 */
export function getRelativeDateLabel(date: string, now = new Date()): string | null {
  const parsed = parseSessionDate(date);
  if (!Number.isFinite(parsed)) {
    return null;
  }

  // Math.round mencegah selisih meleset 1 jam bila terjadi perubahan zona waktu/DST.
  const today = getStartOfDayTimestamp(now);
  const diffDays = Math.round((parsed - today) / DAY_MS);

  if (diffDays === 0) return 'Hari ini';
  if (diffDays === 1) return 'Besok';
  if (diffDays === -1) return 'Kemarin';
  return null;
}

/** Kunci kanonis untuk mengelompokkan sesi pada hari kalender yang sama. */
export function getSessionDateGroupKey(date: string): string {
  // Pakai timestamp tengah malam sebagai kunci utama supaya "2026-10-26" dan "Senin, 26 Okt 2026" tergabung di grup hari yang sama.
  const parsed = parseSessionDate(date);
  if (Number.isFinite(parsed)) {
    return `ts:${parsed}`;
  }
  return `raw:${date.trim().toLowerCase()}`;
}

export function compareSessions(a: Session, b: Session): number {
  // Urutan bertingkat 1: bandingkan tanggal kalender lebih dulu secara kronologis.
  const dateA = parseSessionDate(a.date);
  const dateB = parseSessionDate(b.date);

  if (dateA !== dateB) {
    return dateA < dateB ? -1 : 1;
  }

  // Urutan bertingkat 2: pada tanggal yang sama, urutkan berdasarkan menit jam mulai (fallback teks bila jam gagal diparse).
  const startA = parseSessionTimeMinutes(a.startTime);
  const startB = parseSessionTimeMinutes(b.startTime);
  if (startA !== startB) {
    return startA < startB ? -1 : 1;
  }

  const byStartText = a.startTime.localeCompare(b.startTime);
  if (byStartText !== 0) {
    return byStartText;
  }

  // Urutan bertingkat 3: tie-breaker berdasarkan jam selesai lalu ID dokumen agar urutan daftar selalu deterministik.
  const endA = parseSessionTimeMinutes(a.endTime);
  const endB = parseSessionTimeMinutes(b.endTime);
  if (endA !== endB) {
    return endA < endB ? -1 : 1;
  }

  return a.id.localeCompare(b.id);
}

/**
 * Mengembalikan true bila jadwal sesi sudah melewati waktu saat ini:
 * - Tanggal sesi lebih awal dari hari ini (`date < todayMidnight`), ATAU
 * - Tanggal sesi hari ini dan jam selesai (atau jam mulai bila jam selesai tak valid)
 *   sudah terlewat dari waktu sekarang (`now > endTimestamp`).
 * Tanggal yang tidak bisa diparse tidak dianggap lewat agar tidak hilang tak terduga.
 */
export function isSessionPast(session: Session, now = new Date()): boolean {
  const midnight = parseSessionDate(session.date);
  if (!Number.isFinite(midnight)) {
    return false;
  }

  // Cek hari kalender dulu: kemarin atau sebelumnya pasti lewat, besok atau seterusnya pasti belum.
  const todayMidnight = getStartOfDayTimestamp(now);
  if (midnight < todayMidnight) {
    return true;
  }
  if (midnight > todayMidnight) {
    return false;
  }

  // Khusus sesi hari ini, bandingkan waktu sekarang dengan jam selesai (atau jam mulai jika jam selesai tak valid).
  const endMinutes = parseSessionTimeMinutes(session.endTime);
  const referenceMinutes = Number.isFinite(endMinutes)
    ? endMinutes
    : parseSessionTimeMinutes(session.startTime);
  if (!Number.isFinite(referenceMinutes)) {
    return false;
  }

  return now.getTime() > midnight + referenceMinutes * 60_000;
}

/**
 * Mengembalikan true bila tanggal kalender sesi sudah lebih awal dari hari ini
 * (`date < todayMidnight`). Tanggal yang tidak bisa diparse mengembalikan false.
 */
export function isSessionDateBeforeToday(date: string, now = new Date()): boolean {
  const midnight = parseSessionDate(date);
  if (!Number.isFinite(midnight)) {
    return false;
  }
  // Hanya sesi dari hari sebelumnya (< 00:00 hari ini) yang dianggap lewat tanggal agar sesi hari ini tetap fleksibel dibuka/tutup asisten.
  return midnight < getStartOfDayTimestamp(now);
}

/**
 * Mengembalikan true bila sesi belum ditutup (`open` / `upcoming`) di Firestore,
 * namun tanggal jadwalnya sudah lewat dari hari ini sehingga harus otomatis ditutup.
 */
export function isSessionOverdue(session: Session, now = new Date()): boolean {
  // Menjadi kondisi tunggal pemicu auto-close di scheduleService sekaligus dasar status efektif di UI.
  return session.status !== 'closed' && isSessionDateBeforeToday(session.date, now);
}

/**
 * Status efektif sesi: setiap sesi yang tanggalnya sudah lewat dari hari ini
 * (baik `open` maupun `upcoming`) otomatis diperlakukan sebagai `closed` ("Ditutup").
 */
export function getEffectiveSessionStatus(
  session: Session,
  now = new Date()
): SessionStatus {
  // Override instan di sisi klien agar Praktikan/Aslab langsung melihat status 'closed' meski proses autoCloseOverdueSessions oleh Asisten belum berjalan.
  if (isSessionOverdue(session, now)) {
    return 'closed';
  }
  return session.status;
}

/**
 * Menentukan apakah sesi aktif (bukan `closed` dan tanggalnya hari ini/mendatang).
 * Menjamin invarian: Aktif + Selesai === Semua.
 */
export function isSessionActiveNow(session: Session, now = new Date()): boolean {
  // Diturunkan langsung dari getEffectiveSessionStatus agar tab Aktif dan tab Selesai tidak pernah tumpang tindih.
  return getEffectiveSessionStatus(session, now) !== 'closed';
}
