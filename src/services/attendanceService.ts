/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 3: PENCATATAN PRESENSI & DENDA OTOMATIS]
 * Peran File     : Menangani recordAttendance (GPS/QR oleh Praktikan),
 *                  recordManualAttendanceByAsprak, dan listener rekap/riwayat kehadiran.
 * Terhubung ke   : Layar Presensi, QR Scan, Rekap Asprak, dan Riwayat Praktikan.
 * Alur Utama     :
 *   1. Validasi sesi ada & berstatus open (serta belum lewat tanggal).
 *   2. Cek mutual exclusion: tolak jika praktikan punya izin pending/approved di leaveRequests/{uid}.
 *   3. Cek anti-duplikasi: dokumen kehadiran memakai ID = UID (attendance/{uid}); jika sudah ada -> tolak.
 *   4. Hitung keterlambatan (calculateLateness) terhadap startTime + grace_period_minutes.
 *   5. Tulis dokumen attendance/{uid} (termasuk audit distance_meter, device_lat/lng, is_late).
 *   6. Jika terlambat & nominal denda > 0: buat 1 tagihan deterministik fines/{sessionId_uid}
 *      dan kirim push notification notifyFineCreated.
 * Poin Dosen     : Menggunakan docId = uid pada attendance & sessionId_uid pada fines
 *                  menjamin tidak mungkin ada duplikat kehadiran maupun denda ganda per sesi.
 * ============================================================================
 */
// src/services/attendanceService.ts
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  serverTimestamp,
  collectionGroup,
  query,
  where,
  writeBatch,
  Unsubscribe,
  Timestamp,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  AttendanceDoc,
  AttendanceGeofence,
  AttendanceQrVerification,
  AttendanceVerificationMethod,
  FirestoreTimestamp,
  PunctualityStatus,
  Session,
} from '../types/attendance';
import type { Laboratory } from '../types/location';
import { calculateLateness, getDeterministicFineId } from '../lib/lateness';
import { getHumanReadableErrorMessage } from './errorHandler';
import { findLaboratoryForSession, mapLaboratory } from './laboratoryService';
import { notifyFineCreated } from './pushDispatcher';

export interface RecordAttendanceResult {
  success: boolean;
  recordedAtDisplay: string;
  punctualityStatus: PunctualityStatus;
  lateMinutes: number;
  fineId?: string;
  fineAmount?: number;
}

/**
 * Format server timestamp atau Date menjadi format HH:mm WIB
 */
export function formatTimestampToTime(ts: unknown): string {
  if (!ts) return '--:--';
  // Normalisasi beragam bentuk timestamp (Firestore Timestamp, Date, epoch ms, string, atau objek serialisasi) ke Date.
  let date: Date;
  if (ts instanceof Timestamp) {
    date = ts.toDate();
  } else if (ts instanceof Date) {
    date = ts;
  } else if (typeof ts === 'number') {
    date = new Date(ts);
  } else if (typeof ts === 'string') {
    if (ts.includes(':') && ts.length <= 5) return ts; // sudah HH:mm
    date = new Date(ts);
  } else if (
    typeof ts === 'object' &&
    'toDate' in ts &&
    typeof (ts as { toDate?: unknown }).toDate === 'function'
  ) {
    date = (ts as { toDate: () => Date }).toDate();
  } else if (
    typeof ts === 'object' &&
    'seconds' in ts &&
    typeof (ts as { seconds?: unknown }).seconds === 'number'
  ) {
    date = new Date((ts as { seconds: number }).seconds * 1000);
  } else {
    return '--:--';
  }

  // Kembalikan placeholder bila Date tidak valid; selain itu format menjadi HH:mm dua digit.
  if (isNaN(date.getTime())) return '--:--';

  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function parseTimestampValue(value: unknown): FirestoreTimestamp {
  // Saring tipe nilai timestamp mentah dari Firestore agar aman sesuai tipe union FirestoreTimestamp.
  if (
    value === null ||
    value === undefined ||
    value instanceof Timestamp ||
    value instanceof Date ||
    typeof value === 'number' ||
    typeof value === 'string'
  ) {
    return value ?? null;
  }
  if (typeof value === 'object') {
    if ('toDate' in value && typeof (value as { toDate?: unknown }).toDate === 'function') {
      return value as Timestamp;
    }
    if ('seconds' in value && typeof (value as { seconds?: unknown }).seconds === 'number') {
      return value as { seconds: number; nanoseconds?: number };
    }
  }
  return null;
}

/**
 * Mengubah Timestamp Firestore, Date, angka, atau string menjadi epoch ms
 * agar daftar riwayat dapat diurutkan dengan benar.
 */
export function timestampToMillis(value: unknown): number {
  // Ubah semua variasi tipe waktu ke epoch milidetik (0 jika tidak valid) untuk pengurutan kronologis.
  if (!value) return 0;
  if (value instanceof Timestamp) return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof value === 'object' && value !== null && 'toMillis' in value) {
    const toMillis = (value as { toMillis?: unknown }).toMillis;
    if (typeof toMillis === 'function') {
      return (toMillis as () => number).call(value);
    }
  }
  if (typeof value === 'object' && value !== null && 'seconds' in value) {
    const seconds = (value as { seconds?: unknown }).seconds;
    if (typeof seconds === 'number') return seconds * 1000;
  }
  return 0;
}

function parseNonNegativeInt(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.trunc(raw);
  }
  return undefined;
}

function firstNonEmptyString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === 'string' && value.trim().length > 0) {
      return value.trim();
    }
  }
  return '';
}

interface SessionFinePolicy {
  practicumName: string;
  sessionDate: string;
  startTime: string;
  openedAt?: string | number | Date;
  labId: string;
  labName: string;
  gracePeriodMinutes: number;
  lateFineAmount: number;
}

/**
 * Membaca jadwal sesi, kebijakan keterlambatan & denda dari Lab Praktikum
 * (`practicums/{pid}`), serta informasi lokasi dari Lab Tempat (`laboratorium/{labId}`).
 * Untuk kompatibilitas dokumen lama yang belum memiliki kebijakan di `practicums`,
 * sistem jatuh ke field lama di `laboratorium` lalu nilai bawaan (15 mnt, Rp 0).
 */
async function resolveSessionFinePolicy(
  practicumId: string,
  sessionId: string
): Promise<SessionFinePolicy> {
  // Langkah 1: Baca dokumen sesi & praktikum secara paralel untuk menghemat latensi jaringan.
  const [sessionSnap, practicumSnap] = await Promise.all([
    getDoc(doc(db, 'practicums', practicumId, 'sessions', sessionId)),
    getDoc(doc(db, 'practicums', practicumId)),
  ]);

  // Hentikan bila sesi tidak ada karena jadwal mulai dan kebijakan denda bergantung pada dokumen sesi.
  if (!sessionSnap.exists()) {
    throw new Error('Sesi praktikum tidak ditemukan.');
  }

  // Langkah 2: Ekstrak jadwal sesi (tanggal, jam mulai, ruangan, serta openedAt sebagai fallback jam mulai).
  const sessionData = sessionSnap.data();
  const practicumData = practicumSnap.exists() ? practicumSnap.data() : null;

  const practicumName = firstNonEmptyString(practicumData?.name) || 'Praktikum';
  const sessionDate = firstNonEmptyString(sessionData.date);
  const startTime = firstNonEmptyString(sessionData.startTime);
  const room = firstNonEmptyString(sessionData.room);
  const openedAt =
    typeof sessionData.openedAt === 'string' ||
    typeof sessionData.openedAt === 'number' ||
    sessionData.openedAt instanceof Date
      ? sessionData.openedAt
      : undefined;

  // Langkah 3: Tentukan laboratorium terkait (prioritas labId di sesi/praktikum, lalu fallback cocokkan nama ruangan).
  let labId = firstNonEmptyString(
    sessionData.labId,
    sessionData.lab_id,
    practicumData?.labId,
    practicumData?.lab_id
  );
  let labName = room || 'Laboratorium';
  let legacyLabGrace: number | undefined;
  let legacyLabFine: number | undefined;

  if (labId) {
    try {
      // Ambil nama lab resmi dan baca kebijakan lama (legacy) di koleksi laboratorium sebagai fallback kompatibilitas.
      const labSnap = await getDoc(doc(db, 'laboratorium', labId));
      if (labSnap.exists()) {
        const labData = labSnap.data();
        labName = firstNonEmptyString(labData.nama, labData.name, labName) || 'Laboratorium';
        legacyLabGrace = parseNonNegativeInt(
          labData.grace_period_minutes ?? labData.gracePeriodMinutes
        );
        legacyLabFine = parseNonNegativeInt(
          labData.late_fine_amount ?? labData.lateFineAmount
        );
      }
    } catch {
      // Abaikan kegagalan baca lab; tetap gunakan kebijakan praktikum/bawaan.
    }
  } else if (room) {
    try {
      // Fallback sesi lama tanpa labId: muat daftar laboratorium lalu cocokkan berdasarkan nama ruangan sesi.
      const labsSnap = await getDocs(collection(db, 'laboratorium'));
      const labs: Laboratory[] = [];
      labsSnap.forEach((docSnap) => {
        const mapped = mapLaboratory(docSnap.id, docSnap.data());
        if (mapped) {
          labs.push(mapped);
        }
      });

      const sessionObj: Session = {
        id: sessionId,
        practicumId,
        date: sessionDate,
        startTime,
        endTime: firstNonEmptyString(sessionData.endTime),
        room,
        status:
          sessionData.status === 'open' || sessionData.status === 'closed'
            ? sessionData.status
            : 'upcoming',
      };
      const matched = findLaboratoryForSession(labs, sessionObj);
      if (matched) {
        labId = matched.id;
        labName = matched.name || labName;
      }
    } catch {
      // Abaikan kegagalan pencocokan lab; tetap gunakan kebijakan praktikum/bawaan.
    }
  }

  // Langkah 4: Prioritaskan kebijakan grace period & denda dari praktikum, lalu legacy lab, lalu default (15 mnt / Rp 0).
  const practicumGrace = parseNonNegativeInt(
    practicumData?.gracePeriodMinutes ?? practicumData?.grace_period_minutes
  );
  const practicumFine = parseNonNegativeInt(
    practicumData?.lateFineAmount ?? practicumData?.late_fine_amount
  );

  return {
    practicumName,
    sessionDate,
    startTime,
    openedAt,
    labId,
    labName,
    gracePeriodMinutes: practicumGrace ?? legacyLabGrace ?? 15,
    lateFineAmount: practicumFine ?? legacyLabFine ?? 0,
  };
}

function mapAttendanceDoc(
  id: string,
  data: Record<string, unknown>,
  sessionId: string,
  practicumId: string
): AttendanceDoc {
  // Baca kedua variasi nama field (snake_case skema Firestore & camelCase legacy) agar data lama tetap terbaca utuh.
  const distanceRaw = data.distance_meter ?? data.distanceMeter;
  const latRaw = data.device_lat ?? data.deviceLat;
  const lngRaw = data.device_lng ?? data.deviceLng;
  const verifiedRaw = data.is_location_verified ?? data.isLocationVerified;
  const methodRaw = data.verification_method ?? data.verificationMethod;
  const qrTokenRaw = data.qr_token ?? data.qrToken;
  const recordedByRaw = data.recorded_by ?? data.recordedBy;
  const punctualityRaw = data.punctualityStatus ?? data.punctuality_status;
  const lateMinutesRaw = data.lateMinutes ?? data.late_minutes;
  // Validasi enum status ketepatan waktu & metode verifikasi agar nilai tak dikenal tidak merusak tampilan UI.
  const punctualityStatus: PunctualityStatus | undefined =
    punctualityRaw === 'on_time' || punctualityRaw === 'late'
      ? punctualityRaw
      : undefined;
  const verificationMethod: AttendanceVerificationMethod | undefined =
    methodRaw === 'geofence' || methodRaw === 'qr' || methodRaw === 'manual'
      ? methodRaw
      : undefined;

  return {
    id,
    praktikanId: String(data.praktikanId ?? id),
    praktikanName: String(data.praktikanName ?? 'Praktikan'),
    praktikanNim: String(data.praktikanNim ?? ''),
    status: 'present',
    punctualityStatus,
    lateMinutes: typeof lateMinutesRaw === 'number' ? lateMinutesRaw : undefined,
    recordedAt: parseTimestampValue(data.recordedAt),
    sessionId,
    practicumId,
    verificationMethod,
    qrToken: typeof qrTokenRaw === 'string' ? qrTokenRaw : undefined,
    recordedBy: typeof recordedByRaw === 'string' ? recordedByRaw : undefined,
    distanceMeter: typeof distanceRaw === 'number' ? distanceRaw : undefined,
    deviceLat: typeof latRaw === 'number' ? latRaw : undefined,
    deviceLng: typeof lngRaw === 'number' ? lngRaw : undefined,
    isLocationVerified: typeof verifiedRaw === 'boolean' ? verifiedRaw : undefined,
  };
}

/**
 * FR-14 & FR-S4-P2-03: Presensi Terintegrasi dengan perhitungan keterlambatan
 * otomatis & penerbitan tagihan denda atomik.
 * Menyimpan presensi di `practicums/{pid}/sessions/{sid}/attendance/{uid}`
 * serta (bila terlambat dan nominal denda > 0) menerbitkan tepat satu tagihan
 * di `fines/{sessionId}_{praktikanId}` dan mengirim push notification.
 */
export async function recordAttendance(params: {
  practicumId: string;
  sessionId: string;
  praktikanId: string;
  praktikanName: string;
  praktikanNim: string;
  geofence?: AttendanceGeofence;
  qrVerification?: AttendanceQrVerification;
}): Promise<RecordAttendanceResult> {
  const {
    practicumId,
    sessionId,
    praktikanId,
    praktikanName,
    praktikanNim,
    geofence,
    qrVerification,
  } = params;

  try {
    // [ALUR 1 — MUTUAL EXCLUSION] Cek apakah ada izin pending/approved; presensi ditolak agar tidak bentrok status.
    const leaveDocRef = doc(db, 'practicums', practicumId, 'sessions', sessionId, 'leaveRequests', praktikanId);
    const leaveSnap = await getDoc(leaveDocRef);
    const leaveStatus = leaveSnap.exists() ? leaveSnap.data()?.status : undefined;
    if (leaveStatus === 'approved') {
      throw new Error('Anda tidak dapat melakukan presensi karena pengajuan izin Anda untuk sesi ini telah disetujui.');
    }
    if (leaveStatus === 'pending') {
      throw new Error('Anda tidak dapat melakukan presensi selama pengajuan izin menunggu keputusan asisten. Tunggu keputusan asisten atau batalkan izin terlebih dahulu.');
    }

    // [ALUR 2 — ANTI-DUPLIKASI] Doc ID = praktikanId (attendance/{uid}), sehingga 1 praktikan maksimal punya 1 presensi/sesi.
    const attendanceDocRef = doc(db, 'practicums', practicumId, 'sessions', sessionId, 'attendance', praktikanId);
    const existingSnap = await getDoc(attendanceDocRef);
    if (existingSnap.exists()) {
      throw new Error('Kehadiran sudah dicatat sebelumnya untuk sesi ini.');
    }

    // [ALUR 3 — HITUNG KETERLAMBATAN] Bandingkan waktu sekarang vs startTime + gracePeriodMinutes (default 15 menit).
    const policy = await resolveSessionFinePolicy(practicumId, sessionId);
    const now = new Date();
    const lateness = calculateLateness({
      sessionDate: policy.sessionDate,
      startTime: policy.startTime,
      recordedAt: now,
      gracePeriodMinutes: policy.gracePeriodMinutes,
      openedAt: policy.openedAt,
    });

    // 4. Simpan dokumen presensi + tagihan denda (jika terlambat) secara atomik
    const cleanName = praktikanName.trim() || 'Praktikan';
    const cleanNim = praktikanNim.trim();
    const payload: Record<string, unknown> = {
      praktikanId,
      praktikanName: cleanName,
      praktikanNim: cleanNim,
      status: 'present',
      punctualityStatus: lateness.punctualityStatus,
      lateMinutes: lateness.lateMinutes,
      recordedAt: serverTimestamp(),
    };

    // Lampirkan bukti verifikasi sesuai metode: token QR (divalidasi di Firestore Rules) atau jejak audit geofence GPS.
    if (qrVerification) {
      payload.verification_method = 'qr';
      payload.qr_token = qrVerification.token;
    } else if (geofence) {
      payload.distance_meter = geofence.distanceMeter;
      payload.device_lat = geofence.deviceLat;
      payload.device_lng = geofence.deviceLng;
      payload.is_location_verified = geofence.isLocationVerified;
    }

    // [ALUR 4 — WRITE BATCH ATOMIK] Tulis attendance/{uid} + (bila terlambat & denda > 0) fines/{sessionId_uid} sekaligus.
    const batch = writeBatch(db);
    batch.set(attendanceDocRef, payload);

    // Terbitkan denda hanya saat status 'late' dan nominal > 0; ID deterministik <sessionId>_<uid> cegah denda ganda.
    const shouldCreateFine =
      lateness.punctualityStatus === 'late' && policy.lateFineAmount > 0;
    const fineId = shouldCreateFine
      ? getDeterministicFineId(sessionId, praktikanId)
      : undefined;

    if (shouldCreateFine && fineId) {
      const fineDocRef = doc(db, 'fines', fineId);
      batch.set(fineDocRef, {
        id: fineId,
        praktikanId,
        praktikanName: cleanName,
        praktikanNim: cleanNim,
        practicumId,
        practicumName: policy.practicumName,
        sessionId,
        sessionDate: policy.sessionDate,
        labId: policy.labId,
        labName: policy.labName,
        attendanceId: praktikanId,
        lateMinutes: lateness.lateMinutes,
        gracePeriodMinutes: lateness.gracePeriodMinutes,
        amount: policy.lateFineAmount,
        status: 'unpaid',
        createdAt: serverTimestamp(),
      });
    }

    // Komit batch atomik agar dokumen presensi dan tagihan denda sukses bersamaan atau gagal bersamaan.
    await batch.commit();

    // Kirim notifikasi push denda secara fire-and-forget agar kegagalan push tidak membatalkan presensi yang sudah tersimpan.
    if (shouldCreateFine && fineId) {
      void notifyFineCreated({
        fineId,
        praktikanId,
        practicumName: policy.practicumName,
        sessionDate: policy.sessionDate,
        amount: policy.lateFineAmount,
      }).catch(() => undefined);
    }

    const displayTime = formatTimestampToTime(now);
    return {
      success: true,
      recordedAtDisplay: displayTime,
      punctualityStatus: lateness.punctualityStatus,
      lateMinutes: lateness.lateMinutes,
      fineId,
      fineAmount: shouldCreateFine ? policy.lateFineAmount : undefined,
    };
  } catch (error: any) {
    // Jika mode QR ditolak permission-denied, tampilkan pesan khusus karena validasi token/kedaluwarsa dikerjakan Firestore Rules.
    const code = typeof error?.code === 'string' ? error.code : '';
    const msg = typeof error?.message === 'string' ? error.message : '';
    if (
      qrVerification &&
      (code.includes('permission-denied') || msg.includes('permission-denied'))
    ) {
      throw new Error(
        'Kode QR kedaluwarsa, tidak cocok, atau sesi sudah ditutup. Pindai ulang QR terbaru dari asisten.'
      );
    }
    const message = getHumanReadableErrorMessage(error);
    throw new Error(message);
  }
}

/**
 * Presensi manual oleh Asprak pengampu (mis. saat HP praktikan habis baterai
 * atau mengalami kendala perangkat). Turut menghitung status keterlambatan,
 * menerbitkan tagihan denda atomik bila melewati batas toleransi, serta
 * mengirim notifikasi push denda ke perangkat praktikan.
 */
export async function recordManualAttendanceByAsprak(params: {
  practicumId: string;
  sessionId: string;
  praktikanId: string;
  praktikanName: string;
  praktikanNim: string;
  assistantId: string;
}): Promise<RecordAttendanceResult> {
  const {
    practicumId,
    sessionId,
    praktikanId,
    praktikanName,
    praktikanNim,
    assistantId,
  } = params;

  try {
    // Langkah 1 (Mutual Exclusion): Tolak presensi manual jika praktikan sudah punya izin approved atau pending.
    const leaveDocRef = doc(
      db,
      'practicums',
      practicumId,
      'sessions',
      sessionId,
      'leaveRequests',
      praktikanId
    );
    const leaveSnap = await getDoc(leaveDocRef);
    const leaveStatus = leaveSnap.exists() ? leaveSnap.data()?.status : undefined;
    if (leaveStatus === 'approved') {
      throw new Error(
        'Praktikan ini sudah memiliki izin yang disetujui untuk sesi ini.'
      );
    }
    if (leaveStatus === 'pending') {
      throw new Error(
        'Praktikan ini memiliki pengajuan izin yang masih menunggu keputusan. Tinjau dan putuskan izin tersebut terlebih dahulu.'
      );
    }

    // Langkah 2 (Anti-Duplikasi): Cek dokumen attendance/{uid} agar asisten tidak mencatat kehadiran praktikan dua kali.
    const attendanceDocRef = doc(
      db,
      'practicums',
      practicumId,
      'sessions',
      sessionId,
      'attendance',
      praktikanId
    );
    const existingSnap = await getDoc(attendanceDocRef);
    if (existingSnap.exists()) {
      throw new Error('Kehadiran praktikan ini sudah tercatat sebelumnya.');
    }

    // Langkah 3: Ambil kebijakan keterlambatan sesi & hitung ketepatan waktu terhadap jam pencatatan saat ini.
    const policy = await resolveSessionFinePolicy(practicumId, sessionId);
    const now = new Date();
    const lateness = calculateLateness({
      sessionDate: policy.sessionDate,
      startTime: policy.startTime,
      recordedAt: now,
      gracePeriodMinutes: policy.gracePeriodMinutes,
      openedAt: policy.openedAt,
    });

    // Langkah 4 (Write Batch Atomik): Simpan presensi bermetode 'manual' beserta UID asisten pencatat (recorded_by).
    const cleanName = praktikanName.trim() || 'Praktikan';
    const cleanNim = praktikanNim.trim();
    const batch = writeBatch(db);
    batch.set(attendanceDocRef, {
      praktikanId,
      praktikanName: cleanName,
      praktikanNim: cleanNim,
      status: 'present',
      punctualityStatus: lateness.punctualityStatus,
      lateMinutes: lateness.lateMinutes,
      recordedAt: serverTimestamp(),
      verification_method: 'manual',
      recorded_by: assistantId,
    });

    // Ikut terbitkan 1 tagihan denda deterministik dalam batch yang sama jika terlambat & nominal denda > 0.
    const shouldCreateFine =
      lateness.punctualityStatus === 'late' && policy.lateFineAmount > 0;
    const fineId = shouldCreateFine
      ? getDeterministicFineId(sessionId, praktikanId)
      : undefined;

    if (shouldCreateFine && fineId) {
      const fineDocRef = doc(db, 'fines', fineId);
      batch.set(fineDocRef, {
        id: fineId,
        praktikanId,
        praktikanName: cleanName,
        praktikanNim: cleanNim,
        practicumId,
        practicumName: policy.practicumName,
        sessionId,
        sessionDate: policy.sessionDate,
        labId: policy.labId,
        labName: policy.labName,
        attendanceId: praktikanId,
        lateMinutes: lateness.lateMinutes,
        gracePeriodMinutes: lateness.gracePeriodMinutes,
        amount: policy.lateFineAmount,
        status: 'unpaid',
        createdAt: serverTimestamp(),
      });
    }

    // Eksekusi tulis kehadiran manual dan denda sekaligus secara atomik.
    await batch.commit();

    // Kirim push notification denda secara non-blocking agar kegagalan notifikasi tidak membatalkan pencatatan.
    if (shouldCreateFine && fineId) {
      void notifyFineCreated({
        fineId,
        praktikanId,
        practicumName: policy.practicumName,
        sessionDate: policy.sessionDate,
        amount: policy.lateFineAmount,
      }).catch(() => undefined);
    }

    return {
      success: true,
      recordedAtDisplay: formatTimestampToTime(now),
      punctualityStatus: lateness.punctualityStatus,
      lateMinutes: lateness.lateMinutes,
      fineId,
      fineAmount: shouldCreateFine ? policy.lateFineAmount : undefined,
    };
  } catch (error: any) {
    // Beri panduan jelas jika ditolak Security Rules (mis. sesi belum berstatus open atau bukan asisten pengampu).
    const code = typeof error?.code === 'string' ? error.code : '';
    const msg = typeof error?.message === 'string' ? error.message : '';
    if (code.includes('permission-denied') || msg.includes('permission-denied')) {
      throw new Error(
        'Gagal mencatat presensi manual. Pastikan sesi berstatus Dibuka dan aturan Firestore terbaru sudah dipublikasikan.'
      );
    }
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

/**
 * FR-15: Sinkronisasi real-time daftar kehadiran untuk satu sesi
 */
export function subscribeSessionAttendance(
  practicumId: string,
  sessionId: string,
  onData: (records: AttendanceDoc[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  try {
    // Dengarkan seluruh subkoleksi attendance sesi agar daftar rekap kehadiran di layar asisten terbarui real-time.
    const attendanceColRef = collection(db, 'practicums', practicumId, 'sessions', sessionId, 'attendance');
    return onSnapshot(
      attendanceColRef,
      (snapshot) => {
        const records: AttendanceDoc[] = [];
        snapshot.forEach((docSnap) => {
          records.push(
            mapAttendanceDoc(docSnap.id, docSnap.data(), sessionId, practicumId)
          );
        });
        onData(records);
      },
      (error) => {
        if (onError) onError(new Error(getHumanReadableErrorMessage(error)));
      }
    );
  } catch (err: any) {
    // Kembalikan cleanup no-op bila gagal memasang listener agar unmount React tetap aman.
    if (onError) onError(new Error(getHumanReadableErrorMessage(err)));
    return () => {};
  }
}

/**
 * FR-14 & FR-15: listener dokumen presensi milik praktikan sendiri.
 * Praktikan hanya diizinkan membaca dokumennya sendiri oleh Security Rules,
 * sehingga query koleksi (tanpa filter kepemilikan) tidak dapat dipakai.
 */
export function subscribeOwnAttendance(
  practicumId: string,
  sessionId: string,
  praktikanId: string,
  onData: (record: AttendanceDoc | null) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  try {
    // Dengarkan tepat satu dokumen attendance/{praktikanId} agar mematuhi Security Rules kepemilikan data praktikan.
    const docRef = doc(
      db,
      'practicums',
      practicumId,
      'sessions',
      sessionId,
      'attendance',
      praktikanId
    );

    return onSnapshot(
      docRef,
      (docSnap) => {
        // Kirim null bila belum ada catatan hadir sehingga UI tetap menampilkan opsi presensi.
        if (!docSnap.exists()) {
          onData(null);
          return;
        }
        onData(mapAttendanceDoc(docSnap.id, docSnap.data(), sessionId, practicumId));
      },
      (error) => {
        if (onError) onError(new Error(getHumanReadableErrorMessage(error)));
      }
    );
  } catch (err: any) {
    if (onError) onError(new Error(getHumanReadableErrorMessage(err)));
    return () => {};
  }
}

/**
 * FR-15 & FR-16: Sinkronisasi real-time riwayat kehadiran praktikan lintas sesi
 * Menggunakan collection group query 'attendance'
 */
export function subscribeUserAttendanceHistory(
  praktikanId: string,
  onData: (records: AttendanceDoc[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  try {
    // Query lintas seluruh subkoleksi 'attendance' berfilter praktikanId untuk menyusun riwayat hadir semua praktikum.
    const q = query(collectionGroup(db, 'attendance'), where('praktikanId', '==', praktikanId));
    return onSnapshot(
      q,
      (snapshot) => {
        // Petakan tiap dokumen dengan mengekstrak practicumId (segmen 1) & sessionId (segmen 3) dari path dokumen.
        const records: AttendanceDoc[] = [];
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          // Ekstrak session ID dari path jika perlu
          const segments = docSnap.ref.path.split('/');
          const pid = segments[1];
          const sid = segments[3];

          records.push(mapAttendanceDoc(docSnap.id, data, sid, pid));
        });
        onData(records);
      },
      (error) => {
        if (onError) onError(new Error(getHumanReadableErrorMessage(error)));
      }
    );
  } catch (err: any) {
    if (onError) onError(new Error(getHumanReadableErrorMessage(err)));
    return () => {};
  }
}

