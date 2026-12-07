/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 2: FILTER, GRUP TANGGAL & HIGHLIGHT JADWAL]
 * Peran File     : Logika murni (pure functions) untuk menyaring jadwal berdasarkan tab status
 *                  (Aktif/Selesai/Semua), praktikum, dan rentang tanggal (Hari ini, 7 Hari,
 *                  30 Hari, Semua tanggal, Custom), serta mengelompokkan sesi per hari.
 * Terhubung ke   : Layar Jadwal Praktikan & Asprak (schedule-list.tsx).
 * Poin Dosen     : Memisahkan logika filter ke src/lib/ agar UI tetap ringan, mudah dites,
 *                  dan tidak melakukan query ulang ke Firestore setiap filter diubah.
 * ============================================================================
 */
import type { Practicum, Session } from '@/types/attendance';
import {
  compareSessions,
  formatSessionDateDisplay,
  getEffectiveSessionStatus,
  getRelativeDateLabel,
  getSessionDateGroupKey,
  getStartOfDayTimestamp,
  isSessionActiveNow,
  parseSessionDate,
  parseSessionTimeMinutes,
} from './session-date';

export type ScheduleStatusFilter = 'active' | 'closed' | 'all';
export type ScheduleDateRange = 'today' | 'week' | 'month' | 'all';
export type ScheduleDateIndicator = 'open' | 'upcoming' | 'closed';

const DAY_MS = 24 * 60 * 60 * 1000;

function matchesDateRange(
  session: Session,
  range: ScheduleDateRange,
  todayMidnight: number
): boolean {
  if (range === 'all') {
    return true;
  }
  const parsed = parseSessionDate(session.date);
  // Sesi dengan format tanggal tak valid tetap diloloskan selain filter 'today' agar tidak hilang diam-diam dari daftar.
  if (!Number.isFinite(parsed)) {
    return range !== 'today';
  }
  if (range === 'today') {
    return parsed === todayMidnight;
  }
  // Jendela 'week' (±7 hari) dan 'month' (±30 hari) dihitung simetris dari tengah malam hari ini agar mencakup agenda dekat maupun riwayat terbaru.
  const windowDays = range === 'week' ? 7 : 30;
  return Math.abs(parsed - todayMidnight) <= windowDays * DAY_MS;
}

export interface ScheduleRow {
  session: Session;
  practicum: Practicum;
}

export interface SchedulePracticumOption {
  id: string;
  label: string;
  fullName: string;
  className: string;
  count: number;
}

export interface ScheduleTimeSlot {
  key: string;
  startTime: string;
  /** Terisi bila seluruh sesi dalam slot ini memiliki jam selesai yang sama. */
  endTime: string | null;
  rows: ScheduleRow[];
}

export interface ScheduleSection {
  key: string;
  title: string;
  relativeLabel: string | null;
  highlightTone?: 'open' | 'default';
  sessionCount: number;
  data: ScheduleTimeSlot[];
}

export interface OrganizedSchedule {
  statusCounts: {
    active: number;
    closed: number;
    all: number;
  };
  rangeCounts: {
    today: number;
    week: number;
    month: number;
    all: number;
  };
  practicumOptions: SchedulePracticumOption[];
  /** Peta timestamp tengah malam lokal -> status tertinggi pada tanggal tsb (untuk titik kalender). */
  dateIndicators: Record<number, ScheduleDateIndicator>;
  highlight: ScheduleRow | null;
  sections: ScheduleSection[];
  filteredTotalCount: number;
}

const INDICATOR_PRIORITY: Record<ScheduleDateIndicator, number> = {
  open: 3,
  upcoming: 2,
  closed: 1,
};

function matchesStatusFilter(
  session: Session,
  filter: ScheduleStatusFilter,
  now: Date
): boolean {
  // Gunakan status efektif (bukan status mentah DB) supaya sesi yang tanggalnya sudah lewat otomatis masuk ke tab Selesai.
  if (filter === 'active') {
    return isSessionActiveNow(session, now);
  }
  if (filter === 'closed') {
    return getEffectiveSessionStatus(session, now) === 'closed';
  }
  return true;
}

function matchesDateFilter(session: Session, selectedDateMs: number | null): boolean {
  if (selectedDateMs === null) {
    return true;
  }
  // Cocokkan langsung terhadap timestamp tengah malam tanggal yang dipilih pengguna pada kalender.
  return parseSessionDate(session.date) === selectedDateMs;
}

function toSessionEpochMs(session: Session): number {
  const midnight = parseSessionDate(session.date);
  if (!Number.isFinite(midnight)) {
    return Number.POSITIVE_INFINITY;
  }
  // Gabungkan tanggal (00:00) + menit jam mulai untuk menghitung jarak waktu aktual terhadap jam sekarang.
  const minutes = parseSessionTimeMinutes(session.startTime);
  return Number.isFinite(minutes) ? midnight + minutes * 60_000 : midnight;
}

function compareByProximityToNow(a: ScheduleRow, b: ScheduleRow, nowMs: number): number {
  const timeA = toSessionEpochMs(a.session);
  const timeB = toSessionEpochMs(b.session);
  const finiteA = Number.isFinite(timeA);
  const finiteB = Number.isFinite(timeB);

  // Urutkan berdasarkan selisih absolut paling dekat ke waktu saat ini; sesi dengan tanggal/jam valid selalu didahulukan.
  if (finiteA && finiteB) {
    const diffA = Math.abs(timeA - nowMs);
    const diffB = Math.abs(timeB - nowMs);
    if (diffA !== diffB) {
      return diffA - diffB;
    }
  } else if (finiteA !== finiteB) {
    return finiteA ? -1 : 1;
  }

  return compareSessions(a.session, b.session);
}

/**
 * Memilih satu kartu sorotan utama (hanya dari sesi yang benar-benar masih aktif):
 * 1. Prioritas utama: sesi yang sedang berlangsung (`open`) hari ini/mendatang, paling dekat dengan sekarang.
 * 2. Fallback: sesi mendatang (`upcoming`) terdekat yang belum melewati waktu sekarang.
 */
export function pickHighlightRow(
  rows: ScheduleRow[],
  now = new Date()
): ScheduleRow | null {
  const nowMs = now.getTime();
  // Saring hanya sesi yang masih aktif hari ini/mendatang agar sesi lewat tanggal tak pernah tampil sebagai kartu sorotan.
  const activeRows = rows.filter((row) => isSessionActiveNow(row.session, now));

  // Prioritas 1: pilih sesi berstatus 'open' yang paling dekat dengan jam sekarang agar aksi presensi langsung terlihat di puncak layar.
  const openRows = activeRows.filter((row) => row.session.status === 'open');
  if (openRows.length > 0) {
    return [...openRows].sort((a, b) => compareByProximityToNow(a, b, nowMs))[0];
  }

  // Prioritas 2: jika tidak ada sesi dibuka, sorot sesi 'upcoming' paling dekat secara kronologis.
  const upcomingRows = activeRows.filter((row) => row.session.status === 'upcoming');
  if (upcomingRows.length === 0) {
    return null;
  }

  return [...upcomingRows].sort((a, b) => compareSessions(a.session, b.session))[0];
}

function formatPracticumShortLabel(
  practicum: Practicum,
  hasDuplicateName: boolean
): string {
  // Hapus awalan "Praktikum " agar chip filter ringkas di layar mobile; tambahkan nama kelas hanya bila ada nama mata kuliah kembar.
  const rawName = practicum.name.trim();
  const stripped = rawName.replace(/^praktikum\s+/i, '').trim();
  const baseName = stripped || rawName || 'Praktikum';

  if (hasDuplicateName && practicum.className.trim()) {
    return `${baseName} · ${practicum.className.trim()}`;
  }
  return baseName;
}

function buildPracticumOptions(
  practicums: Practicum[],
  rows: ScheduleRow[],
  statusFilter: ScheduleStatusFilter,
  selectedDateMs: number | null,
  now: Date
): SchedulePracticumOption[] {
  // Hitung badge jumlah sesi tiap praktikum mengikuti filter status & tanggal yang sedang aktif.
  const counts = new Map<string, number>();
  rows.forEach((row) => {
    if (
      matchesStatusFilter(row.session, statusFilter, now) &&
      matchesDateFilter(row.session, selectedDateMs)
    ) {
      counts.set(row.practicum.id, (counts.get(row.practicum.id) ?? 0) + 1);
    }
  });

  // Deteksi nama praktikum duplikat (beda kelas) untuk menentukan apakah label chip perlu menyertakan suffix kelas.
  const normalizedNameCounts = new Map<string, number>();
  practicums.forEach((practicum) => {
    const key = practicum.name.trim().toLowerCase();
    normalizedNameCounts.set(key, (normalizedNameCounts.get(key) ?? 0) + 1);
  });

  // Urutkan opsi chip berdasarkan nama lalu kelas sesuai locale Indonesia agar konsisten di seluruh layar.
  return [...practicums]
    .sort((a, b) => {
      const byName = a.name.localeCompare(b.name, 'id');
      if (byName !== 0) return byName;
      return a.className.localeCompare(b.className, 'id');
    })
    .map((practicum) => {
      const normalized = practicum.name.trim().toLowerCase();
      const duplicate = (normalizedNameCounts.get(normalized) ?? 0) > 1;
      return {
        id: practicum.id,
        label: formatPracticumShortLabel(practicum, duplicate),
        fullName: practicum.name.trim() || 'Praktikum',
        className: practicum.className.trim(),
        count: counts.get(practicum.id) ?? 0,
      };
    });
}

function buildDateIndicators(
  rows: ScheduleRow[],
  now: Date
): Record<number, ScheduleDateIndicator> {
  const indicators: Record<number, ScheduleDateIndicator> = {};

  rows.forEach((row) => {
    const midnight = parseSessionDate(row.session.date);
    if (!Number.isFinite(midnight)) {
      return;
    }

    // Ambil status dengan prioritas tertinggi per tanggal (open > upcoming > closed) sebagai warna titik indikator di kalender.
    const candidate: ScheduleDateIndicator = isSessionActiveNow(row.session, now)
      ? row.session.status
      : 'closed';
    const existing = indicators[midnight];
    if (!existing || INDICATOR_PRIORITY[candidate] > INDICATOR_PRIORITY[existing]) {
      indicators[midnight] = candidate;
    }
  });

  return indicators;
}

function normalizeClockDisplay(time: string): string {
  const minutes = parseSessionTimeMinutes(time);
  if (!Number.isFinite(minutes)) {
    return time.trim() || '—';
  }
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * Mengelompokkan sesi pada hari yang sama ke dalam satu slot rentang jam
 * (mis. semua sesi 08:00–09:40 digabung di satu blok jam agar "08:00" tidak
 * diulang-ulang di sisi kiri timeline).
 */
function groupRowsIntoTimeSlots(
  sectionKey: string,
  rows: ScheduleRow[],
  preserveOrder = false
): ScheduleTimeSlot[] {
  // Pertahankan urutan asli saat preserveOrder aktif (khusus section 'Sedang dibuka' yang sudah terurut berdasarkan kedekatan waktu).
  const orderedRows = preserveOrder
    ? rows
    : [...rows].sort((a, b) => compareSessions(a.session, b.session));

  const slotMap = new Map<
    string,
    {
      startMinutes: number;
      startTime: string;
      rows: ScheduleRow[];
    }
  >();

  // Gabungkan sesi yang memiliki tanggal & jam mulai identik ke dalam satu slot waktu timeline.
  orderedRows.forEach((row) => {
    const startMinutes = parseSessionTimeMinutes(row.session.startTime);
    const startDisplay = normalizeClockDisplay(row.session.startTime);
    const dateKey = getSessionDateGroupKey(row.session.date);
    const slotKey = Number.isFinite(startMinutes)
      ? `${sectionKey}|${dateKey}|m:${startMinutes}`
      : `${sectionKey}|${dateKey}|raw:${startDisplay}`;

    const existing = slotMap.get(slotKey);
    if (existing) {
      existing.rows.push(row);
    } else {
      slotMap.set(slotKey, {
        startMinutes,
        startTime: startDisplay,
        rows: [row],
      });
    }
  });

  // Tampilkan sharedEndTime di header slot hanya jika seluruh sesi di dalamnya berakhir pada menit yang sama.
  const slots = Array.from(slotMap.entries()).map(([key, bucket]) => {
    const endMinutesSet = new Set(
      bucket.rows.map((row) => parseSessionTimeMinutes(row.session.endTime))
    );
    const firstEnd = bucket.rows[0]?.session.endTime ?? '';
    const sharedEndTime =
      endMinutesSet.size === 1 && Number.isFinite(parseSessionTimeMinutes(firstEnd))
        ? normalizeClockDisplay(firstEnd)
        : null;

    return {
      key,
      startTime: bucket.startTime,
      endTime: sharedEndTime,
      rows: bucket.rows,
    };
  });

  return slots;
}

function groupRowsByDate(
  rows: ScheduleRow[],
  dateOrder: 'asc' | 'desc',
  now: Date
): ScheduleSection[] {
  const buckets = new Map<
    string,
    { timestamp: number; title: string; rawDate: string; rows: ScheduleRow[] }
  >();

  // Kelompokkan sesi per hari kalender memakai kunci kanonis; promosikan string teks berhuruf (mis. "Senin, 26 Okt 2026") sebagai judul jika tersedia.
  rows.forEach((row) => {
    const key = getSessionDateGroupKey(row.session.date);
    const parsed = parseSessionDate(row.session.date);
    const existing = buckets.get(key);

    if (existing) {
      existing.rows.push(row);
      if (!/[A-Za-z]{3,}/.test(existing.rawDate) && /[A-Za-z]{3,}/.test(row.session.date)) {
        existing.rawDate = row.session.date;
        existing.title = formatSessionDateDisplay(row.session.date);
      }
    } else {
      buckets.set(key, {
        timestamp: parsed,
        title: formatSessionDateDisplay(row.session.date),
        rawDate: row.session.date,
        rows: [row],
      });
    }
  });

  // Urutkan grup tanggal naik (agenda mendatang) atau turun (riwayat/selesai); tanggal yang tak bisa diparse selalu diletakkan paling akhir.
  const sortedBuckets = Array.from(buckets.entries()).sort(([keyA, a], [keyB, b]) => {
    const finiteA = Number.isFinite(a.timestamp);
    const finiteB = Number.isFinite(b.timestamp);

    if (finiteA && finiteB) {
      if (a.timestamp !== b.timestamp) {
        return dateOrder === 'asc'
          ? a.timestamp - b.timestamp
          : b.timestamp - a.timestamp;
      }
    } else if (finiteA !== finiteB) {
      return finiteA ? -1 : 1;
    }

    return keyA.localeCompare(keyB, 'id');
  });

  // Bentuk objek section untuk SectionList sekaligus sub-grupkan sesi per slot jam mulai.
  return sortedBuckets.map(([key, bucket]) => ({
    key,
    title: bucket.title,
    relativeLabel: getRelativeDateLabel(bucket.rawDate, now),
    highlightTone: 'default',
    sessionCount: bucket.rows.length,
    data: groupRowsIntoTimeSlots(key, bucket.rows),
  }));
}

/**
 * Menyusun data tab Jadwal secara konsisten untuk Praktikan & Asisten:
 * - Filter berdasarkan praktikum terpilih, tanggal terpilih, & status (`active` / `closed` / `all`).
 * - Menghitung indikator titik kalender (`dateIndicators`) berdasarkan praktikum terpilih.
 * - Memilih 1 Highlight Card (`open` prioritas utama, lalu `upcoming` terdekat dari hari ini).
 * - Mengelompokkan tanggal secara cerdas (`Sedang dibuka`, hari ini/mendatang naik, lampau/selesai turun).
 */
export function organizeSchedule(params: {
  practicums: Practicum[];
  rows: ScheduleRow[];
  statusFilter: ScheduleStatusFilter;
  selectedPracticumId: string | null;
  selectedDateMs?: number | null;
  dateRange?: ScheduleDateRange;
  now?: Date;
}): OrganizedSchedule {
  const { practicums, rows, statusFilter } = params;
  const selectedDateMs = params.selectedDateMs ?? null;
  const dateRange = params.dateRange ?? 'all';
  // Validasi selectedPracticumId terhadap daftar terbaru agar filter otomatis reset jika praktikum tersebut baru saja dihapus.
  const selectedPracticumId =
    params.selectedPracticumId &&
    practicums.some((item) => item.id === params.selectedPracticumId)
      ? params.selectedPracticumId
      : null;
  const now = params.now ?? new Date();
  const todayMidnight = getStartOfDayTimestamp(now);
  const nowMs = now.getTime();

  // Langkah 1: Bangun opsi chip filter praktikum dan batasi data sesuai praktikum terpilih (client-side, tanpa re-query Firestore).
  const practicumOptions = buildPracticumOptions(
    practicums,
    rows,
    statusFilter,
    selectedDateMs,
    now
  );

  const practicumScopedRows = selectedPracticumId
    ? rows.filter((row) => row.practicum.id === selectedPracticumId)
    : rows;

  // Titik kalender dihitung dari seluruh tanggal pada praktikum terpilih agar pengguna tetap melihat jadwal di hari lain saat memilih tanggal.
  const dateIndicators = buildDateIndicators(practicumScopedRows, now);

  // Langkah 2: Saring berdasarkan tanggal kalender (jika dipilih) lalu hitung counter tab Aktif/Selesai/Semua.
  const dateAndPracticumRows = practicumScopedRows.filter((row) =>
    matchesDateFilter(row.session, selectedDateMs)
  );

  const activeRows = dateAndPracticumRows.filter((row) =>
    isSessionActiveNow(row.session, now)
  );
  const closedRows = dateAndPracticumRows.filter(
    (row) => getEffectiveSessionStatus(row.session, now) === 'closed'
  );

  const statusCounts = {
    active: activeRows.length,
    closed: closedRows.length,
    all: dateAndPracticumRows.length,
  };

  // Langkah 3: Terapkan filter status lalu hitung counter & saring rentang tanggal (hanya bila mode tanggal spesifik tidak aktif).
  const statusScopedRows =
    statusFilter === 'active'
      ? activeRows
      : statusFilter === 'closed'
        ? closedRows
        : dateAndPracticumRows;

  const rangeCounts = {
    today: statusScopedRows.filter((row) =>
      matchesDateRange(row.session, 'today', todayMidnight)
    ).length,
    week: statusScopedRows.filter((row) =>
      matchesDateRange(row.session, 'week', todayMidnight)
    ).length,
    month: statusScopedRows.filter((row) =>
      matchesDateRange(row.session, 'month', todayMidnight)
    ).length,
    all: statusScopedRows.length,
  };

  const filteredRows =
    selectedDateMs === null
      ? statusScopedRows.filter((row) =>
          matchesDateRange(row.session, dateRange, todayMidnight)
        )
      : statusScopedRows;

  // Langkah 4: Pilih 1 kartu highlight utama (nonaktif di tab Selesai) dan keluarkan dari daftar bawah agar tidak tampil ganda.
  const highlight =
    statusFilter === 'closed' ? null : pickHighlightRow(filteredRows, now);

  const remainingRows = highlight
    ? filteredRows.filter(
        (row) =>
          row.session.id !== highlight.session.id ||
          row.practicum.id !== highlight.practicum.id
      )
    : filteredRows;

  // Langkah 5: Susun section akhir sesuai konteks tab (Selesai: urut terbaru ke terlama; Aktif/Semua: Sedang dibuka -> Mendatang -> Lampau).
  let sections: ScheduleSection[];

  if (statusFilter === 'closed') {
    sections = groupRowsByDate(remainingRows, 'desc', now);
  } else {
    // Sesi 'open' lain (selain yang sudah masuk highlight) dikumpulkan ke section teratas 'Sedang dibuka' agar tidak terlewat.
    const extraOpenRows = remainingRows
      .filter(
        (row) => row.session.status === 'open' && isSessionActiveNow(row.session, now)
      )
      .sort((a, b) => compareByProximityToNow(a, b, nowMs));

    const nonOpenRows = remainingRows.filter(
      (row) => !(row.session.status === 'open' && isSessionActiveNow(row.session, now))
    );

    // Pisahkan agenda hari ini/mendatang (urut naik) dari sesi lampau (urut turun) agar jadwal paling relevan selalu di atas.
    const todayAndFutureRows: ScheduleRow[] = [];
    const pastRows: ScheduleRow[] = [];
    const unparsedRows: ScheduleRow[] = [];

    nonOpenRows.forEach((row) => {
      const parsed = parseSessionDate(row.session.date);
      if (!Number.isFinite(parsed)) {
        unparsedRows.push(row);
      } else if (parsed >= todayMidnight) {
        todayAndFutureRows.push(row);
      } else {
        pastRows.push(row);
      }
    });

    sections = [
      ...(extraOpenRows.length > 0
        ? [
            {
              key: 'open-now',
              title: 'Sedang dibuka',
              relativeLabel: null,
              highlightTone: 'open' as const,
              sessionCount: extraOpenRows.length,
              data: groupRowsIntoTimeSlots('open-now', extraOpenRows, true),
            },
          ]
        : []),
      ...groupRowsByDate(todayAndFutureRows, 'asc', now),
      ...groupRowsByDate(pastRows, 'desc', now),
      ...groupRowsByDate(unparsedRows, 'asc', now),
    ];
  }

  return {
    statusCounts,
    rangeCounts,
    practicumOptions,
    dateIndicators,
    highlight,
    sections,
    filteredTotalCount: filteredRows.length,
  };
}
