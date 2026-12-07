/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 6: AGREGASI DASHBOARD OPERASIONAL & KEUANGAN ASLAB]
 * Peran File     : Membangun snapshot metrik Dashboard Aslab (buildDashboardSnapshot) dengan
 *                  filter periode Hari ini, Minggu ini, dan Bulan ini (getPeriodBounds).
 * Alur Utama     :
 *   1. Menggabungkan data laboratorium, practicums, sessions, fines, & paymentTransactions.
 *   2. Menghitung jumlah lab, praktikan unik, status tiap lab (Berlangsung / Akan Datang / Kosong),
 *      sesi melewati jam selesai, riwayat kegiatan, dan total denda lunas vs belum lunas.
 * ============================================================================
 */
import {
  collection,
  getDocs,
  onSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';

import {
  compareSessions,
  parseSessionDate,
  parseSessionTimeMinutes,
} from '@/lib/session-date';
import type {
  FineDoc,
  FineStatus,
  FirestoreTimestamp,
  Laboratory,
  PaymentTransactionDoc,
  PaymentTransactionStatus,
  Practicum,
  Session,
} from '@/types/attendance';
import { getHumanReadableErrorMessage } from './errorHandler';
import { db } from './firebase';
import { formatTimestampDateTimeWib, timestampToEpochMs } from './paymentDataService';
import { mapPracticum } from './scheduleService';

export type DashboardPeriod = 'day' | 'week' | 'month';

export interface PeriodBounds {
  startMs: number;
  endMs: number;
  label: string;
}

export interface SessionActivityMetrics {
  presentOnTime: number;
  presentLate: number;
  excusedLeave: number;
  pendingLeave: number;
}

export interface DashboardAlert {
  id: string;
  tone: 'warning' | 'info';
  title: string;
  description: string;
  route: '/aslab/denda' | '/aslab/labs';
  params?: Record<string, string>;
}

export type LabLiveStatus = 'open' | 'upcoming' | 'idle';

export interface LabLiveStatusItem {
  lab: Laboratory;
  status: LabLiveStatus;
  statusLabel: string;
  activePracticumName?: string;
  activeTimeRange?: string;
  activeDateLabel?: string;
  assistantLabel: string;
  studentCount: number;
  sessionCountInPeriod: number;
}

export interface DashboardSessionItem {
  session: Session;
  practicumName: string;
  className: string;
  assistantName: string;
  labName: string;
  building: string;
  labId?: string;
  isOverdueOpen: boolean;
}

export interface DashboardClosedSessionItem extends DashboardSessionItem {
  metrics: SessionActivityMetrics | null;
  fineCount: number;
  fineTotalAmount: number;
}

export interface DashboardFinanceActivity {
  id: string;
  kind: 'payment' | 'fine';
  praktikanName: string;
  praktikanNim: string;
  practicumName: string;
  labName: string;
  amount: number;
  status: FineStatus | PaymentTransactionStatus;
  timestampMs: number;
  timestampLabel: string;
  methodLabel?: string;
}

export interface DashboardFinanceSummary {
  collectedAmount: number;
  outstandingAmount: number;
  totalAmount: number;
  collectionRate: number;
  lateIncidentCount: number;
  paidCount: number;
  unpaidCount: number;
  pendingCount: number;
  failedCount: number;
  recentActivities: DashboardFinanceActivity[];
}

export interface DashboardSnapshot {
  bounds: PeriodBounds;
  summary: {
    labCount: number;
    practicumCount: number;
    uniqueStudentCount: number;
    uniqueAssistantCount: number;
    openSessionCount: number;
    upcomingSessionCount: number;
    closedSessionCount: number;
  };
  alerts: DashboardAlert[];
  labStatuses: LabLiveStatusItem[];
  activeSessions: DashboardSessionItem[];
  closedSessions: DashboardClosedSessionItem[];
  finance: DashboardFinanceSummary;
}

export function sessionMetricsKey(practicumId: string, sessionId: string): string {
  return `${practicumId}::${sessionId}`;
}

export function subscribeAllPracticums(
  onData: (practicums: Practicum[]) => void,
  onError?: (message: string) => void
): Unsubscribe {
  // Dengarkan seluruh koleksi 'practicums' secara realtime; jika setup gagal, kembalikan unsubscribe kosong agar UI aman.
  try {
    return onSnapshot(
      collection(db, 'practicums'),
      (snapshot) => {
        onData(snapshot.docs.map((docSnap) => mapPracticum(docSnap.id, docSnap.data())));
      },
      (error) => onError?.(getHumanReadableErrorMessage(error))
    );
  } catch (error) {
    onError?.(getHumanReadableErrorMessage(error));
    return () => {};
  }
}

function isPermissionDeniedError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = 'code' in error ? String((error as { code?: unknown }).code ?? '') : '';
  const msg = 'message' in error ? String((error as { message?: unknown }).message ?? '') : '';
  return code.includes('permission-denied') || msg.includes('permission-denied');
}

const MAX_METRICS_SESSIONS = 20;

/**
 * Mengambil ringkasan kehadiran (tepat waktu, terlambat, izin) untuk sesi
 * yang sudah ditutup. Jika rules baca Aslab untuk subkoleksi `attendance` atau
 * `leaveRequests` belum dipublikasikan, fungsi tidak melempar error agar
 * Dashboard tetap tampil utuh.
 */
export async function fetchClosedSessionMetrics(
  sessions: { practicumId: string; sessionId: string }[]
): Promise<{
  byKey: Record<string, SessionActivityMetrics>;
  permissionDenied: boolean;
}> {
  // Hilangkan sesi duplikat dan batasi maksimal 20 sesi agar pembacaan subkoleksi tidak membebani kuota Firestore.
  const uniqueTargets: { practicumId: string; sessionId: string; key: string }[] = [];
  const seen = new Set<string>();

  for (const item of sessions) {
    if (uniqueTargets.length >= MAX_METRICS_SESSIONS) break;
    const key = sessionMetricsKey(item.practicumId, item.sessionId);
    if (seen.has(key)) continue;
    seen.add(key);
    uniqueTargets.push({ ...item, key });
  }

  if (uniqueTargets.length === 0) {
    return { byKey: {}, permissionDenied: false };
  }

  // Ambil subkoleksi attendance dan leaveRequests tiap sesi secara paralel untuk merangkum statistik kehadiran.
  let permissionDenied = false;
  const entries = await Promise.all(
    uniqueTargets.map(async ({ practicumId, sessionId, key }) => {
      try {
        const [attSnap, leaveSnap] = await Promise.all([
          getDocs(
            collection(db, 'practicums', practicumId, 'sessions', sessionId, 'attendance')
          ),
          getDocs(
            collection(db, 'practicums', practicumId, 'sessions', sessionId, 'leaveRequests')
          ),
        ]);

        // Hitung hadir tepat waktu vs terlambat (dukung format camelCase & snake_case) serta izin disetujui vs menunggu.
        let presentOnTime = 0;
        let presentLate = 0;
        attSnap.forEach((docSnap) => {
          const data = docSnap.data();
          const punctuality = data.punctualityStatus ?? data.punctuality_status;
          if (punctuality === 'late') {
            presentLate += 1;
          } else {
            presentOnTime += 1;
          }
        });

        let excusedLeave = 0;
        let pendingLeave = 0;
        leaveSnap.forEach((docSnap) => {
          const status = docSnap.data()?.status;
          if (status === 'approved') {
            excusedLeave += 1;
          } else if (status === 'pending') {
            pendingLeave += 1;
          }
        });

        return [
          key,
          { presentOnTime, presentLate, excusedLeave, pendingLeave },
        ] as const;
      } catch (error) {
        // Tandai permissionDenied tanpa melempar error agar kartu ringkasan lain tetap dirender.
        if (isPermissionDeniedError(error)) {
          permissionDenied = true;
        }
        return [key, null] as const;
      }
    })
  );

  const byKey: Record<string, SessionActivityMetrics> = {};
  entries.forEach(([key, metrics]) => {
    if (metrics) {
      byKey[key] = metrics;
    }
  });

  return { byKey, permissionDenied };
}

export function getPeriodBounds(
  period: DashboardPeriod,
  reference = new Date()
): PeriodBounds {
  const year = reference.getFullYear();
  const month = reference.getMonth();
  const date = reference.getDate();

  // Periode 'day' (Hari ini): rentang penuh 00:00:00.000 sampai 23:59:59.999 pada tanggal acuan.
  if (period === 'day') {
    return {
      startMs: new Date(year, month, date, 0, 0, 0, 0).getTime(),
      endMs: new Date(year, month, date, 23, 59, 59, 999).getTime(),
      label: 'Hari ini',
    };
  }

  // Periode 'week' (Minggu ini / 7 hari): jendela ±6 hari agar riwayat dekat dan jadwal mendatang sama-sama tercakup.
  if (period === 'week') {
    return {
      startMs: new Date(year, month, date - 6, 0, 0, 0, 0).getTime(),
      endMs: new Date(year, month, date + 6, 23, 59, 59, 999).getTime(),
      label: '7 hari',
    };
  }

  // Periode 'month' (Bulan ini / 30 hari): jendela ±29 hari dari tanggal acuan untuk cakupan bulanan.
  return {
    startMs: new Date(year, month, date - 29, 0, 0, 0, 0).getTime(),
    endMs: new Date(year, month, date + 29, 23, 59, 59, 999).getTime(),
    label: '30 hari',
  };
}

export function isSessionInPeriod(session: Session, bounds: PeriodBounds): boolean {
  // Konversi tanggal sesi ke epoch tengah malam lalu cek apakah berada di dalam batas periode aktif.
  const midnight = parseSessionDate(session.date);
  if (!Number.isFinite(midnight)) {
    return false;
  }
  return midnight >= bounds.startMs && midnight <= bounds.endMs;
}

export function isOpenSessionOverdue(
  session: Session,
  nowMs = Date.now()
): boolean {
  // Hanya sesi berstatus 'open' yang dicek: bandingkan waktu sekarang dengan (epoch tanggal sesi + menit jam selesai).
  if (session.status !== 'open') {
    return false;
  }
  const midnight = parseSessionDate(session.date);
  const endMinutes = parseSessionTimeMinutes(session.endTime);
  if (!Number.isFinite(midnight) || !Number.isFinite(endMinutes)) {
    return false;
  }
  return nowMs > midnight + endMinutes * 60_000;
}

function normalizeName(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function matchLabForSession(
  labs: Laboratory[],
  session: Session,
  practicum?: Practicum
): Laboratory | null {
  // Prioritaskan pencocokan ruang lab lewat ID (session.lab_id/labId atau practicum.labId), lalu fallback ke nama ruang ternormalisasi.
  const targetLabId = session.lab_id ?? session.labId ?? practicum?.labId;
  if (targetLabId) {
    const byId = labs.find((lab) => lab.id === targetLabId);
    if (byId) return byId;
  }

  const roomNorm = normalizeName(session.room);
  if (!roomNorm) return null;
  return labs.find((lab) => normalizeName(lab.nama) === roomNorm) ?? null;
}

function resolveTimestampMs(
  ts: FirestoreTimestamp | undefined,
  fallbackDateStr: string
): number {
  // Pakai epoch dari Firestore Timestamp jika tersedia, atau fallback ke parsing tanggal sesi agar data lama tetap terhitung.
  const ms = timestampToEpochMs(ts);
  if (ms > 0) {
    return ms;
  }
  const parsedDate = parseSessionDate(fallbackDateStr);
  return Number.isFinite(parsedDate) ? parsedDate : 0;
}

function isTimestampInBounds(
  ts: FirestoreTimestamp | undefined,
  fallbackDateStr: string,
  bounds: PeriodBounds
): boolean {
  const ms = resolveTimestampMs(ts, fallbackDateStr);
  if (ms <= 0) return false;
  return ms >= bounds.startMs && ms <= bounds.endMs;
}

function toSessionItem(
  session: Session,
  practicumById: Map<string, Practicum>,
  labs: Laboratory[],
  nowMs: number
): DashboardSessionItem {
  // Gabungkan data sesi dengan metadata praktikum, ruang lab fisik, serta flag apakah sesi melewati jam selesai.
  const practicum = practicumById.get(session.practicumId);
  const lab = matchLabForSession(labs, session, practicum);

  return {
    session,
    practicumName:
      practicum?.name || session.practicumName || 'Praktikum',
    className: practicum?.className || '',
    assistantName: practicum?.assistantName || 'Asprak belum ditugaskan',
    labName: lab?.nama || session.room || 'Ruang belum diatur',
    building: lab?.gedung || '',
    labId: lab?.id,
    isOverdueOpen: isOpenSessionOverdue(session, nowMs),
  };
}

export function buildDashboardSnapshot(params: {
  period: DashboardPeriod;
  labs: Laboratory[];
  practicums: Practicum[];
  sessions: Session[];
  fines: FineDoc[];
  transactions: PaymentTransactionDoc[];
  metricsByKey: Record<string, SessionActivityMetrics>;
  nowMs?: number;
}): DashboardSnapshot {
  // Hitung batas periode aktif, peta lookup praktikum, serta total unik praktikan & asprak di seluruh praktikum.
  const nowMs = params.nowMs ?? Date.now();
  const bounds = getPeriodBounds(params.period, new Date(nowMs));
  const practicumById = new Map(
    params.practicums.map((item) => [item.id, item])
  );

  const uniqueStudents = new Set<string>();
  const uniqueAssistants = new Set<string>();
  params.practicums.forEach((prac) => {
    prac.studentIds.forEach((uid) => uniqueStudents.add(uid));
    prac.assistantIds.forEach((uid) => uniqueAssistants.add(uid));
    if (prac.assistantId) uniqueAssistants.add(prac.assistantId);
  });

  // Saring sesi dalam rentang periode aktif lalu kelompokkan berdasarkan status open, upcoming, dan closed.
  const periodSessions = params.sessions.filter((session) =>
    isSessionInPeriod(session, bounds)
  );

  // Semua sesi `open` tetap ditampilkan di daftar aktif agar sesi lembur/overdue tetap terpantau.
  const openSessions = params.sessions.filter((s) => s.status === 'open');
  const openIds = new Set(openSessions.map((s) => s.id));
  const upcomingInPeriod = periodSessions.filter(
    (s) => s.status === 'upcoming' && !openIds.has(s.id)
  );
  const closedInPeriod = periodSessions.filter((s) => s.status === 'closed');

  // Gabungkan sesi aktif dengan prioritas sesi 'open' di urutan teratas, lalu urutkan secara kronologis.
  const activeSessions = [...openSessions, ...upcomingInPeriod]
    .sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === 'open' ? -1 : 1;
      }
      return compareSessions(a, b);
    })
    .map((session) =>
      toSessionItem(session, practicumById, params.labs, nowMs)
    );

  // Rekap jumlah & nominal denda per sessionId, lalu susun daftar sesi selesai dari terbaru beserta metrik kehadiran.
  const fineStatsBySession = new Map<string, { count: number; totalAmount: number }>();
  params.fines.forEach((fine) => {
    const prev = fineStatsBySession.get(fine.sessionId) ?? { count: 0, totalAmount: 0 };
    prev.count += 1;
    prev.totalAmount += fine.amount;
    fineStatsBySession.set(fine.sessionId, prev);
  });

  const closedSessions: DashboardClosedSessionItem[] = [...closedInPeriod]
    .sort((a, b) => compareSessions(b, a))
    .map((session) => {
      const base = toSessionItem(session, practicumById, params.labs, nowMs);
      const fineStats = fineStatsBySession.get(session.id) ?? {
        count: 0,
        totalAmount: 0,
      };
      return {
        ...base,
        metrics:
          params.metricsByKey[sessionMetricsKey(session.practicumId, session.id)] ??
          null,
        fineCount: fineStats.count,
        fineTotalAmount: fineStats.totalAmount,
      };
    });

  // Status live per Lab Tempat (ruang fisik)
  const labStatuses: LabLiveStatusItem[] = params.labs
    .map((lab) => {
      // Kumpulkan sesi milik ruang lab ini, lalu pisahkan yang sedang berlangsung vs akan datang pada periode aktif.
      const sessionsOfLab = params.sessions.filter((session) => {
        const prac = practicumById.get(session.practicumId);
        return matchLabForSession(params.labs, session, prac)?.id === lab.id;
      });
      const openOfLab = sessionsOfLab
        .filter((s) => s.status === 'open')
        .sort(compareSessions);
      const upcomingOfLab = sessionsOfLab
        .filter((s) => s.status === 'upcoming' && isSessionInPeriod(s, bounds))
        .sort(compareSessions);
      const inPeriodCount = sessionsOfLab.filter(
        (s) => s.status === 'open' || isSessionInPeriod(s, bounds)
      ).length;

      // Tentukan status live lab berdasarkan prioritas: 'open' (Berlangsung) > 'upcoming' (Akan Datang) > 'idle' (Kosong/Selesai).
      const leadSession = openOfLab[0] ?? upcomingOfLab[0] ?? null;
      const status: LabLiveStatus = openOfLab[0]
        ? 'open'
        : upcomingOfLab[0]
          ? 'upcoming'
          : 'idle';
      const statusLabel =
        status === 'open'
          ? 'Berlangsung'
          : status === 'upcoming'
            ? 'Akan Datang'
            : 'Kosong / Selesai';

      const leadPrac = leadSession
        ? practicumById.get(leadSession.practicumId)
        : undefined;

      // Jika tidak ada sesi utama yang aktif, pakai gabungan praktikum terhubung ke lab ini untuk info asprak & jumlah praktikan.
      const linkedPracs = params.practicums.filter((p) => p.labId === lab.id);
      const linkedStudents = new Set<string>();
      const linkedAssistants = new Set<string>();
      linkedPracs.forEach((p) => {
        p.studentIds.forEach((uid) => linkedStudents.add(uid));
        p.assistantIds.forEach((uid) => linkedAssistants.add(uid));
        if (p.assistantId) linkedAssistants.add(p.assistantId);
      });

      const assistantLabel =
        leadPrac?.assistantName?.trim() ||
        (leadPrac
          ? `${leadPrac.assistantIds.length} Asprak`
          : linkedAssistants.size > 0
            ? `${linkedAssistants.size} Asprak`
            : 'Belum ada asprak');
      const studentCount = leadPrac ? leadPrac.studentIds.length : linkedStudents.size;

      return {
        lab,
        status,
        statusLabel,
        activePracticumName: leadPrac?.name || leadSession?.practicumName,
        activeTimeRange: leadSession
          ? `${leadSession.startTime}–${leadSession.endTime}`
          : undefined,
        activeDateLabel: leadSession?.date,
        assistantLabel,
        studentCount,
        sessionCountInPeriod: inPeriodCount,
      };
    })
    .sort((a, b) => {
      // Urutkan kartu lab berdasarkan prioritas status live (open -> upcoming -> idle), lalu alfabetis nama lab.
      const rank: Record<LabLiveStatus, number> = {
        open: 0,
        upcoming: 1,
        idle: 2,
      };
      if (rank[a.status] !== rank[b.status]) {
        return rank[a.status] - rank[b.status];
      }
      return a.lab.nama.localeCompare(b.lab.nama, 'id');
    });

  // Agregasi keuangan denda periode aktif
  // Saring denda & transaksi dalam periode aktif (pakai paidAt untuk yang lunas agar masuk ke periode pelunasan).
  const periodFines = params.fines.filter((fine) =>
    isTimestampInBounds(
      fine.status === 'success' ? (fine.paidAt ?? fine.createdAt) : fine.createdAt,
      fine.sessionDate,
      bounds
    )
  );
  const periodTransactions = params.transactions.filter((tx) =>
    isTimestampInBounds(
      tx.status === 'success' ? (tx.paidAt ?? tx.createdAt) : tx.createdAt,
      tx.sessionDate,
      bounds
    )
  );

  // Pisahkan akumulasi denda lunas (collectedAmount) vs belum lunas (outstandingAmount) lalu hitung persentase collectionRate.
  let collectedAmount = 0;
  let outstandingAmount = 0;
  let paidCount = 0;
  let unpaidCount = 0;
  let pendingCount = 0;
  let failedCount = 0;

  periodFines.forEach((fine) => {
    if (fine.status === 'success') {
      paidCount += 1;
      collectedAmount += fine.amount;
    } else if (fine.status === 'pending') {
      pendingCount += 1;
      outstandingAmount += fine.amount;
    } else if (fine.status === 'failed') {
      failedCount += 1;
      outstandingAmount += fine.amount;
    } else {
      unpaidCount += 1;
      outstandingAmount += fine.amount;
    }
  });

  const totalAmount = collectedAmount + outstandingAmount;
  const collectionRate =
    totalAmount > 0 ? Math.round((collectedAmount / totalAmount) * 100) : 0;

  // Gabungkan riwayat transaksi pembayaran & denda (hindari duplikasi via coveredFineIds), lalu ambil 3 aktivitas terbaru.
  const coveredFineIds = new Set(
    periodTransactions.map((tx) => tx.fineId).filter(Boolean)
  );

  const txActivities: DashboardFinanceActivity[] = periodTransactions.map((tx) => {
    const ts = tx.status === 'success' ? (tx.paidAt ?? tx.createdAt) : tx.createdAt;
    const ms = resolveTimestampMs(ts, tx.sessionDate);
    return {
      id: `tx_${tx.orderId}`,
      kind: 'payment',
      praktikanName: tx.praktikanName,
      praktikanNim: tx.praktikanNim,
      practicumName: tx.practicumName,
      labName: '',
      amount: tx.amount,
      status: tx.status,
      timestampMs: ms,
      timestampLabel: ms > 0 ? formatTimestampDateTimeWib(ts) : tx.sessionDate || '—',
      methodLabel: tx.paymentType,
    };
  });

  const fineActivities: DashboardFinanceActivity[] = periodFines
    .filter((fine) => !coveredFineIds.has(fine.id))
    .map((fine) => {
      const ts =
        fine.status === 'success' ? (fine.paidAt ?? fine.createdAt) : fine.createdAt;
      const ms = resolveTimestampMs(ts, fine.sessionDate);
      return {
        id: `fine_${fine.id}`,
        kind: 'fine',
        praktikanName: fine.praktikanName,
        praktikanNim: fine.praktikanNim,
        practicumName: fine.practicumName,
        labName: fine.labName,
        amount: fine.amount,
        status: fine.status,
        timestampMs: ms,
        timestampLabel: ms > 0 ? formatTimestampDateTimeWib(ts) : fine.sessionDate || '—',
      };
    });

  const recentActivities = [...txActivities, ...fineActivities]
    .sort((a, b) => b.timestampMs - a.timestampMs)
    .slice(0, 3);

  // Konsep C: Smart Alerts (muncul hanya jika ada kondisi yang butuh perhatian)
  const alerts: DashboardAlert[] = [];
  // Alert 1 (warning): deteksi sesi yang masih berstatus 'open' padahal jam selesainya sudah lewat.
  const overdueCount = activeSessions.filter((item) => item.isOverdueOpen).length;
  if (overdueCount > 0) {
    alerts.push({
      id: 'overdue-sessions',
      tone: 'warning',
      title: `${overdueCount} sesi melewati jam selesai`,
      description: 'Masih berstatus Dibuka. Koordinasikan dengan Asprak untuk menutup sesi.',
      route: '/aslab/labs',
    });
  }

  // Alert 2 (warning): deteksi transaksi denda berstatus 'pending' yang perlu disinkronkan dengan Midtrans.
  const pendingPaymentsCount = params.transactions.filter(
    (tx) => tx.status === 'pending'
  ).length;
  if (pendingPaymentsCount > 0) {
    alerts.push({
      id: 'pending-payments',
      tone: 'warning',
      title: `${pendingPaymentsCount} transaksi denda menunggu verifikasi`,
      description: 'Buka tab Riwayat Bayar di Denda untuk menyinkronkan status Midtrans.',
      route: '/aslab/denda',
      params: { tab: 'payments' },
    });
  }

  // Alert 3 (info): tandai lab praktikum yang belum memiliki asprak atau peserta praktikan.
  const practicumsNeedingSetup = params.practicums.filter(
    (prac) => prac.assistantIds.length === 0 || prac.studentIds.length === 0
  ).length;
  if (practicumsNeedingSetup > 0) {
    alerts.push({
      id: 'labs-incomplete',
      tone: 'info',
      title: `${practicumsNeedingSetup} lab praktikum belum lengkap anggotanya`,
      description: 'Lengkapi penugasan Asprak atau peserta praktikan di menu Kelola.',
      route: '/aslab/labs',
    });
  }

  return {
    bounds,
    summary: {
      labCount: params.labs.length,
      practicumCount: params.practicums.length,
      uniqueStudentCount: uniqueStudents.size,
      uniqueAssistantCount: uniqueAssistants.size,
      openSessionCount: openSessions.length,
      upcomingSessionCount: upcomingInPeriod.length,
      closedSessionCount: closedInPeriod.length,
    },
    alerts,
    labStatuses,
    activeSessions,
    closedSessions,
    finance: {
      collectedAmount,
      outstandingAmount,
      totalAmount,
      collectionRate,
      lateIncidentCount: periodFines.length,
      paidCount,
      unpaidCount,
      pendingCount,
      failedCount,
      recentActivities,
    },
  };
}
