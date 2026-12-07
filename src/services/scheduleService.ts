/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 2: JADWAL, CEK BENTROK & AUTO-CLOSE SESI]
 * Peran File     : Layanan utama listener praktikum/sesi per peran, CRUD sesi,
 *                  buka/tutup sesi, deteksi bentrok jadwal lintas praktikum, & auto-close.
 * Terhubung ke   : src/hooks/use-practicum-feed.ts, src/app/asisten/session/form.tsx,
 *                  src/components/attendance/session-detail.tsx.
 * Alur Utama     :
 *   1. findConflictingSession() menjalankan collectionGroup(db, 'sessions') filter
 *      where('date', '==', date) (limit 100) untuk mendeteksi overlap jam pada lab_id
 *      atau nama ruang yang sama lintas praktikum & lintas Asprak.
 *   2. createSession() & updateSession() memanggil cek bentrok dulu; jika aman baru
 *      menulis Firestore dan memicu notifySessionCreated / notifyScheduleModified.
 *   3. openSession() / closeSession() mengubah status sesi & mengirim notifySessionOpened.
 *   4. autoCloseOverdueSessions() menutup sesi upcoming/open yang tanggalnya < hari ini.
 * Poin Dosen     : Kenapa cek bentrok aman meski lintas Asprak? Karena rule collection-group
 *                  hanya membuka list dokumen sessions (tanpa mengekspos studentIds praktikum).
 * ============================================================================
 */
// src/services/scheduleService.ts
import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  collectionGroup,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type Query,
  type Unsubscribe,
} from 'firebase/firestore';

import { isSessionOverdue, parseSessionTimeMinutes } from '../lib/session-date';
import type { Practicum, Session, SessionConflict, SessionStatus } from '../types/attendance';
import type { UserProfile } from '../types/auth';
import { getHumanReadableErrorMessage } from './errorHandler';
import { auth, db } from './firebase';
import {
  notifyScheduleModified,
  notifySessionCreated,
  notifySessionOpened,
} from './pushDispatcher';

type DataHandler<T> = (data: T) => void;
type ErrorHandler = (message: string) => void;

function currentClockTime(): string {
  // Format jam lokal perangkat (HH:mm) untuk mencatat stempel waktu buka/tutup sesi di Firestore.
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

export function isAssistantOfPracticum(
  practicum: Pick<Practicum, 'assistantId' | 'assistantIds'> | null | undefined,
  uid?: string | null
): boolean {
  const cleanUid = uid?.trim();
  if (!practicum || !cleanUid) {
    return false;
  }
  // Cek field legacy assistantId lebih dulu, lalu array assistantIds agar kompatibel dengan skema lama & multi-asisten.
  if (practicum.assistantId === cleanUid) {
    return true;
  }
  return Array.isArray(practicum.assistantIds) && practicum.assistantIds.includes(cleanUid);
}

export function mapPracticum(id: string, data: DocumentData): Practicum {
  // Normalisasi nama field camelCase dan snake_case dari dokumen Firestore agar tahan terhadap perbedaan skema antar sprint.
  const labIdRaw = data.labId ?? data.lab_id;
  const graceRaw = Number(data.gracePeriodMinutes ?? data.grace_period_minutes ?? 15);
  const fineRaw = Number(data.lateFineAmount ?? data.late_fine_amount ?? 0);
  const name = typeof data.name === 'string' ? data.name : '';
  const courseNameRaw =
    typeof data.courseName === 'string' && data.courseName.trim()
      ? data.courseName.trim()
      : typeof data.course_name === 'string' && data.course_name.trim()
        ? data.course_name.trim()
        : name;

  // Gabungkan assistantIds[] dan assistantId tunggal ke dalam Set untuk deduplikasi serta menentukan asisten utama (primaryAssistantId).
  const assistantIdSet = new Set<string>();
  if (Array.isArray(data.assistantIds)) {
    data.assistantIds.forEach((value: unknown) => {
      if (typeof value === 'string' && value.trim()) {
        assistantIdSet.add(value.trim());
      }
    });
  }
  if (typeof data.assistantId === 'string' && data.assistantId.trim()) {
    assistantIdSet.add(data.assistantId.trim());
  }
  const assistantIds = Array.from(assistantIdSet);
  const primaryAssistantId =
    typeof data.assistantId === 'string' && data.assistantId.trim()
      ? data.assistantId.trim()
      : assistantIds[0] ?? '';

  // Kembalikan objek Practicum yang sudah disanitasi tipe datanya beserta nilai default aman untuk UI.
  return {
    id,
    courseName: courseNameRaw,
    name,
    className: typeof data.className === 'string' ? data.className : '',
    assistantId: primaryAssistantId,
    assistantIds,
    assistantName: typeof data.assistantName === 'string' ? data.assistantName : undefined,
    studentIds: Array.isArray(data.studentIds)
      ? data.studentIds.filter((value: unknown): value is string => typeof value === 'string')
      : [],
    labId: typeof labIdRaw === 'string' && labIdRaw.trim() ? labIdRaw.trim() : undefined,
    managedByAslabId:
      typeof data.managedByAslabId === 'string' && data.managedByAslabId.trim()
        ? data.managedByAslabId.trim()
        : undefined,
    gracePeriodMinutes:
      Number.isFinite(graceRaw) && graceRaw >= 0 ? Math.trunc(graceRaw) : 15,
    lateFineAmount:
      Number.isFinite(fineRaw) && fineRaw >= 0 ? Math.trunc(fineRaw) : 0,
    createdAt: data.createdAt ?? null,
    updatedAt: data.updatedAt ?? null,
  };
}

export function mapSession(
  practicumId: string,
  id: string,
  data: DocumentData
): Session {
  // Paksa status sesi selalu bernilai valid ('open' | 'closed' | 'upcoming') agar state UI tidak rusak oleh data tak terduga.
  const status: SessionStatus =
    data.status === 'open' || data.status === 'closed' ? data.status : 'upcoming';

  // Kontrak Sprint 3 memakai `lab_id`; aplikasi menulis `labId`. Keduanya dibaca.
  const labId =
    typeof data.labId === 'string'
      ? data.labId
      : typeof data.lab_id === 'string'
        ? data.lab_id
        : undefined;

  return {
    id,
    practicumId,
    practicumName:
      typeof data.practicumName === 'string' && data.practicumName.trim().length > 0
        ? data.practicumName.trim()
        : undefined,
    date: typeof data.date === 'string' ? data.date : '',
    startTime: typeof data.startTime === 'string' ? data.startTime : '',
    endTime: typeof data.endTime === 'string' ? data.endTime : '',
    room: typeof data.room === 'string' ? data.room : '',
    lab_id:
      typeof data.lab_id === 'string' && data.lab_id.trim().length > 0
        ? data.lab_id.trim()
        : undefined,
    status,
    labId,
    openedAt: typeof data.openedAt === 'string' ? data.openedAt : undefined,
    closedAt: typeof data.closedAt === 'string' ? data.closedAt : undefined,
  };
}

function subscribePracticumQuery(
  target: Query<DocumentData>,
  onData: DataHandler<Practicum[]>,
  onError?: ErrorHandler
): Unsubscribe {
  // Pembungkus listener onSnapshot generik untuk query koleksi practicums dengan pemetaan data & error Bahasa Indonesia.
  try {
    return onSnapshot(
      target,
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

/**
 * FR-13: asisten hanya melihat praktikum yang ia ampu
 * (`assistantIds` array-contains uid ATAU `assistantId == uid` untuk dokumen lama).
 */
export function subscribeAsistenPracticums(
  uid: string,
  onData: DataHandler<Practicum[]>,
  onError?: ErrorHandler
): Unsubscribe {
  try {
    // Simpan hasil dua listener terpisah (skema baru assistantIds[] & fallback legacy assistantId) agar dapat digabung tanpa duplikat.
    const byArray = new Map<string, Practicum>();
    const byLegacy = new Map<string, Practicum>();
    let gotArray = false;
    let gotLegacy = false;

    // Tunggu kedua query mengirim snapshot awal (gotArray && gotLegacy), lalu deduplikasi berdasarkan ID dokumen sebelum emit ke UI.
    const emit = () => {
      if (!gotArray || !gotLegacy) return;
      const merged = new Map<string, Practicum>();
      byLegacy.forEach((item, id) => merged.set(id, item));
      byArray.forEach((item, id) => merged.set(id, item));
      onData(Array.from(merged.values()));
    };

    // Listener 1 (skema multi-asisten): praktikum di mana UID tercantum pada array assistantIds.
    const unsubArray = onSnapshot(
      query(collection(db, 'practicums'), where('assistantIds', 'array-contains', uid)),
      (snapshot) => {
        byArray.clear();
        snapshot.docs.forEach((docSnap) => {
          byArray.set(docSnap.id, mapPracticum(docSnap.id, docSnap.data()));
        });
        gotArray = true;
        emit();
      },
      (error) => onError?.(getHumanReadableErrorMessage(error))
    );

    // Listener 2 (fallback kompatibilitas): dokumen praktikum lama yang hanya menyimpan satu field assistantId.
    const unsubLegacy = onSnapshot(
      query(collection(db, 'practicums'), where('assistantId', '==', uid)),
      (snapshot) => {
        byLegacy.clear();
        snapshot.docs.forEach((docSnap) => {
          byLegacy.set(docSnap.id, mapPracticum(docSnap.id, docSnap.data()));
        });
        gotLegacy = true;
        emit();
      },
      (error) => onError?.(getHumanReadableErrorMessage(error))
    );

    // Pastikan cleanup mematikan kedua listener sekaligus agar tidak ada subscription menggantung.
    return () => {
      unsubArray();
      unsubLegacy();
    };
  } catch (error) {
    onError?.(getHumanReadableErrorMessage(error));
    return () => {};
  }
}

export function subscribeAllPracticums(
  onData: DataHandler<Practicum[]>,
  onError?: ErrorHandler
): Unsubscribe {
  // Listener khusus peran Aslab: membaca seluruh koleksi practicums untuk pemantauan & peta laboratorium lintas kelas.
  return subscribePracticumQuery(collection(db, 'practicums'), onData, onError);
}

/**
 * FR-13: praktikan hanya melihat praktikum tempat ia terdaftar sebagai peserta.
 */
export function subscribePraktikanPracticums(
  uid: string,
  onData: DataHandler<Practicum[]>,
  onError?: ErrorHandler
): Unsubscribe {
  // Filter array-contains pada studentIds wajib sejajar dengan Firestore Security Rules agar query tidak ditolak permission-denied.
  return subscribePracticumQuery(
    query(collection(db, 'practicums'), where('studentIds', 'array-contains', uid)),
    onData,
    onError
  );
}

/**
 * FR-15: sinkronisasi real-time daftar sesi untuk satu praktikum.
 */
export function subscribePracticumSessions(
  practicumId: string,
  onData: DataHandler<Session[]>,
  onError?: ErrorHandler
): Unsubscribe {
  // Dengarkan subkoleksi sessions secara real-time agar pembukaan/penutupan sesi langsung tampil di perangkat praktikan tanpa refresh.
  try {
    return onSnapshot(
      collection(db, 'practicums', practicumId, 'sessions'),
      (snapshot) => {
        onData(
          snapshot.docs.map((docSnap) =>
            mapSession(practicumId, docSnap.id, docSnap.data())
          )
        );
      },
      (error) => onError?.(getHumanReadableErrorMessage(error))
    );
  } catch (error) {
    onError?.(getHumanReadableErrorMessage(error));
    return () => {};
  }
}

export function subscribePracticum(
  practicumId: string,
  onData: (practicum: Practicum | null) => void,
  onError?: ErrorHandler
): Unsubscribe {
  // Listener dokumen tunggal untuk layar detail praktikum; kembalikan null jika dokumen sudah dihapus.
  try {
    return onSnapshot(
      doc(db, 'practicums', practicumId),
      (snapshot) => {
        onData(snapshot.exists() ? mapPracticum(snapshot.id, snapshot.data()) : null);
      },
      (error) => onError?.(getHumanReadableErrorMessage(error))
    );
  } catch (error) {
    onError?.(getHumanReadableErrorMessage(error));
    return () => {};
  }
}

export function subscribeSession(
  practicumId: string,
  sessionId: string,
  onData: (session: Session | null) => void,
  onError?: ErrorHandler
): Unsubscribe {
  // Listener dokumen sesi tunggal untuk layar detail/presensi; kembalikan null bila sesi dihapus asisten lain.
  try {
    return onSnapshot(
      doc(db, 'practicums', practicumId, 'sessions', sessionId),
      (snapshot) => {
        onData(
          snapshot.exists() ? mapSession(practicumId, snapshot.id, snapshot.data()) : null
        );
      },
      (error) => onError?.(getHumanReadableErrorMessage(error))
    );
  } catch (error) {
    onError?.(getHumanReadableErrorMessage(error));
    return () => {};
  }
}

/**
 * FR-04: membuka sesi (upcoming -> open). Security Rules membatasi aksi ini
 * hanya untuk asisten pengampu dan hanya mengizinkan perubahan status +
 * openedAt, sehingga status di Firestore selalu menjadi sumber kebenaran.
 */
export async function openSession(practicumId: string, sessionId: string): Promise<void> {
  // Perbarui hanya field status & openedAt agar sesuai kontrak Security Rules pembukaan sesi oleh asisten pengampu.
  try {
    await updateDoc(doc(db, 'practicums', practicumId, 'sessions', sessionId), {
      status: 'open',
      openedAt: currentClockTime(),
    });
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }

  // FR-P2-02: Kirim notifikasi non-blocking setelah sesi berhasil dibuka.
  // Dijalankan fire-and-forget agar gangguan layanan push tidak menggagalkan transaksi buka sesi yang sudah tersimpan.
  void notifySessionOpened(practicumId, sessionId).catch(() => undefined);
}

/**
 * FR-05: menutup sesi (open/upcoming -> closed).
 */
export async function closeSession(practicumId: string, sessionId: string): Promise<void> {
  // Ubah status menjadi 'closed' dan catat jam penutupan agar pintu presensi praktikan langsung terkunci.
  try {
    await updateDoc(doc(db, 'practicums', practicumId, 'sessions', sessionId), {
      status: 'closed',
      closedAt: currentClockTime(),
    });
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

// Cache memori per sesi aplikasi untuk mencatat pasangan practicumId/sessionId yang sudah dicoba ditutup otomatis.
const attemptedAutoCloseKeys = new Set<string>();

/**
 * Menutup otomatis sesi milik asisten yang tanggalnya sudah lewat dari hari ini
 * (baik yang berstatus `open` maupun `upcoming`) agar status di Firestore
 * langsung konsisten dengan status efektif di aplikasi.
 */
export async function autoCloseOverdueSessions(sessions: Session[]): Promise<void> {
  const now = new Date();
  // Saring sesi overdue yang belum pernah dicoba ditutup pada sesi runtime ini untuk mencegah loop write berulang tiap onSnapshot.
  const overdue = sessions.filter((session) => {
    if (!isSessionOverdue(session, now)) {
      return false;
    }
    const key = `${session.practicumId}/${session.id}`;
    if (attemptedAutoCloseKeys.has(key)) {
      return false;
    }
    attemptedAutoCloseKeys.add(key);
    return true;
  });

  if (overdue.length === 0) {
    return;
  }

  // Gunakan Promise.allSettled agar jika satu dokumen gagal di-update (mis. jaringan/izin), penutupan sesi overdue lainnya tetap tuntas.
  await Promise.allSettled(
    overdue.map((session) =>
      updateDoc(doc(db, 'practicums', session.practicumId, 'sessions', session.id), {
        status: 'closed',
        closedAt: 'Otomatis',
      })
    )
  );
}

const MAX_BATCH_OPERATIONS = 400;
const TIME_24H_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface PracticumInput {
  name: string;
  className: string;
}

export interface SessionInput {
  date: string;
  startTime: string;
  endTime: string;
  room: string;
  lab_id?: string;
  practicumName?: string;
}

export type SessionSavePhase = 'checking' | 'saving';

export interface SessionSaveOptions {
  onPhaseChange?: (phase: SessionSavePhase) => void;
  knownPracticumNames?: Record<string, string>;
}

export function validatePracticumInput(
  input: PracticumInput
): Partial<Record<keyof PracticumInput, string>> {
  // Validasi sisi klien untuk nama & kelas praktikum agar input kosong/melebihi batas ditolak sebelum mengirim ke Firestore.
  const errors: Partial<Record<keyof PracticumInput, string>> = {};
  const name = input.name.trim();
  const className = input.className.trim();

  if (!name) {
    errors.name = 'Nama praktikum wajib diisi.';
  } else if (name.length > 100) {
    errors.name = 'Nama praktikum maksimal 100 karakter.';
  }

  if (!className) {
    errors.className = 'Kelas wajib diisi.';
  } else if (className.length > 30) {
    errors.className = 'Kelas maksimal 30 karakter.';
  }

  return errors;
}

export function validateSessionInput(
  input: SessionInput
): Partial<Record<keyof SessionInput, string>> {
  const errors: Partial<Record<keyof SessionInput, string>> = {};
  const date = input.date.trim();
  const startTime = input.startTime.trim();
  const endTime = input.endTime.trim();
  const room = input.room.trim();

  // Validasi kelengkapan & panjang tanggal agar cocok dengan batas aturan Firestore dan parser tanggal.
  if (!date) {
    errors.date = 'Tanggal sesi wajib diisi.';
  } else if (date.length < 8 || date.length > 30) {
    errors.date = 'Tanggal sesi harus 8–30 karakter (contoh: Senin, 26 Okt 2026).';
  }

  // Validasi format 24 jam HH:mm dan pastikan jam selesai lebih besar dari jam mulai agar rumus overlap waktu selalu valid.
  if (!startTime) {
    errors.startTime = 'Jam mulai wajib diisi.';
  } else if (!TIME_24H_REGEX.test(startTime)) {
    errors.startTime = 'Format jam mulai harus HH:mm (contoh: 08:00).';
  }

  if (!endTime) {
    errors.endTime = 'Jam selesai wajib diisi.';
  } else if (!TIME_24H_REGEX.test(endTime)) {
    errors.endTime = 'Format jam selesai harus HH:mm (contoh: 09:40).';
  } else if (TIME_24H_REGEX.test(startTime) && endTime <= startTime) {
    errors.endTime = 'Jam selesai harus setelah jam mulai.';
  }

  // Lokasi/ruang wajib terisi karena menjadi syarat penentuan bentrok jadwal pada findConflictingSession.
  if (!room) {
    errors.room = 'Lokasi praktikum wajib dipilih atau diisi.';
  } else if (room.length > 60) {
    errors.room = 'Nama lokasi maksimal 60 karakter.';
  }

  const labId = input.lab_id?.trim() ?? '';
  if (labId.length > 100) {
    errors.lab_id = 'ID laboratorium maksimal 100 karakter.';
  }

  const practicumName = input.practicumName?.trim() ?? '';
  if (practicumName.length > 140) {
    errors.practicumName = 'Nama praktikum maksimal 140 karakter.';
  }

  return errors;
}

async function commitDeleteChunks(refs: DocumentReference[]): Promise<void> {
  // Pecah daftar delete menjadi batch maks 400 dokumen karena Firestore membatasi keras 500 operasi per writeBatch.
  for (let index = 0; index < refs.length; index += MAX_BATCH_OPERATIONS) {
    const chunk = refs.slice(index, index + MAX_BATCH_OPERATIONS);
    const batch = writeBatch(db);
    chunk.forEach((ref) => batch.delete(ref));
    await batch.commit();
  }
}

async function collectSessionSubcollectionRefs(
  practicumId: string,
  sessionId: string
): Promise<DocumentReference[]> {
  // Kumpulkan referensi seluruh dokumen pada 3 subkoleksi anak secara paralel karena hapus dokumen induk di Firestore tidak otomatis menghapus subkoleksi.
  const subcollections = ['attendance', 'leaveRequests', 'leaveClassifications'] as const;
  const snapshots = await Promise.all(
    subcollections.map((subName) =>
      getDocs(
        collection(db, 'practicums', practicumId, 'sessions', sessionId, subName)
      ).catch(() => null)
    )
  );

  const refs: DocumentReference[] = [];
  snapshots.forEach((snap) => {
    if (!snap) return;
    snap.forEach((docSnap) => refs.push(docSnap.ref));
  });
  return refs;
}

/**
 * FR-13: Menambah praktikum baru oleh asisten pengampu.
 */
export async function createPracticum(params: {
  name: string;
  className: string;
  assistantId: string;
  assistantName: string;
}): Promise<string> {
  const errors = validatePracticumInput(params);
  const firstError = errors.name ?? errors.className;
  if (firstError) {
    throw new Error(firstError);
  }

  // Simpan dokumen praktikum baru dengan array studentIds kosong dan waktu server (serverTimestamp) agar konsisten lintas perangkat.
  try {
    const docRef = await addDoc(collection(db, 'practicums'), {
      name: params.name.trim(),
      className: params.className.trim(),
      assistantId: params.assistantId,
      assistantName: params.assistantName.trim(),
      studentIds: [],
      createdAt: serverTimestamp(),
    });
    return docRef.id;
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

/**
 * FR-13: Mengubah nama dan kelas praktikum oleh asisten pengampu.
 */
export async function updatePracticum(
  practicumId: string,
  params: PracticumInput
): Promise<void> {
  const errors = validatePracticumInput(params);
  const firstError = errors.name ?? errors.className;
  if (firstError) {
    throw new Error(firstError);
  }

  try {
    await updateDoc(doc(db, 'practicums', practicumId), {
      name: params.name.trim(),
      className: params.className.trim(),
    });
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

/**
 * FR-13: Menghitung jumlah sesi dan presensi di bawah praktikum sebelum dihapus.
 */
export async function getPracticumDeleteSummary(
  practicumId: string
): Promise<{ sessionCount: number; attendanceCount: number }> {
  // Baca seluruh sesi lalu hitung jumlah rekor presensi tiap sesi secara paralel untuk ringkasan dialog konfirmasi hapus.
  try {
    const sessionsSnap = await getDocs(
      collection(db, 'practicums', practicumId, 'sessions')
    );
    const attendanceCounts = await Promise.all(
      sessionsSnap.docs.map(async (sessionDoc) => {
        const attSnap = await getDocs(
          collection(
            db,
            'practicums',
            practicumId,
            'sessions',
            sessionDoc.id,
            'attendance'
          )
        );
        return attSnap.size;
      })
    );

    return {
      sessionCount: sessionsSnap.size,
      attendanceCount: attendanceCounts.reduce((sum, count) => sum + count, 0),
    };
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

/**
 * FR-13: Menghapus praktikum beserta seluruh sesi dan subkoleksi di bawahnya
 * secara bertahap (maks. 400 operasi per batch).
 */
export async function deletePracticumCascade(practicumId: string): Promise<void> {
  try {
    // Cascade Tahap 1 (daun terdalam): ambil seluruh sesi lalu kumpulkan & hapus dokumen subkoleksi (attendance, izin, klasifikasi) via batch chunk.
    const sessionsSnap = await getDocs(
      collection(db, 'practicums', practicumId, 'sessions')
    );

    const nestedSubcollectionRefs = (
      await Promise.all(
        sessionsSnap.docs.map((sessionDoc) =>
          collectSessionSubcollectionRefs(practicumId, sessionDoc.id)
        )
      )
    ).flat();

    if (nestedSubcollectionRefs.length > 0) {
      await commitDeleteChunks(nestedSubcollectionRefs).catch(() => undefined);
    }

    // Cascade Tahap 2: hapus seluruh dokumen sesi pada praktikum ini agar tidak menjadi orphan documents.
    const sessionRefs = sessionsSnap.docs.map((sessionDoc) => sessionDoc.ref);
    if (sessionRefs.length > 0) {
      await commitDeleteChunks(sessionRefs);
    }

    // Cascade Tahap 3 (akar): hapus dokumen induk praktikum paling akhir setelah seluruh anaknya bersih.
    await deleteDoc(doc(db, 'practicums', practicumId));
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

function mapUserProfile(id: string, data: DocumentData): UserProfile | null {
  if (data.role !== 'praktikan' && data.role !== 'asisten') {
    return null;
  }
  return {
    uid: id,
    name: typeof data.name === 'string' ? data.name : '',
    identifier: typeof data.identifier === 'string' ? data.identifier : '',
    email: typeof data.email === 'string' ? data.email : '',
    role: data.role,
  };
}

/**
 * FR-13: Mencari akun praktikan berdasarkan NIM (identifier) atau email.
 */
export async function searchPraktikanByNimOrEmail(
  keyword: string
): Promise<UserProfile[]> {
  const trimmed = keyword.trim();
  if (!trimmed) {
    return [];
  }

  try {
    // Pilih field query otomatis berdasarkan karakter '@' (email dinormalisasi lowercase, selain itu dicari sebagai NIM/identifier).
    const usersCol = collection(db, 'users');
    const q = trimmed.includes('@')
      ? query(usersCol, where('email', '==', trimmed.toLowerCase()))
      : query(usersCol, where('identifier', '==', trimmed));

    const snap = await getDocs(q);
    const results: UserProfile[] = [];

    // Saring ketat hanya akun ber-role 'praktikan' agar asisten/aslab tidak ikut ditambahkan sebagai peserta praktikum.
    snap.forEach((docSnap) => {
      const profile = mapUserProfile(docSnap.id, docSnap.data());
      if (profile && profile.role === 'praktikan') {
        results.push(profile);
      }
    });

    return results.sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

/**
 * FR-13: Memuat daftar profil peserta praktikum dari array studentIds.
 */
export async function getUsersByIds(uids: string[]): Promise<UserProfile[]> {
  // Deduplikasi UID terlebih dulu lalu baca dokumen profil secara paralel agar efisien dan tahan terhadap ID kosong/duplikat.
  const uniqueIds = Array.from(new Set(uids.filter(Boolean)));
  if (uniqueIds.length === 0) {
    return [];
  }

  try {
    const snapshots = await Promise.all(
      uniqueIds.map((uid) => getDoc(doc(db, 'users', uid)))
    );
    const profiles: UserProfile[] = [];

    snapshots.forEach((snap) => {
      if (!snap.exists()) return;
      const profile = mapUserProfile(snap.id, snap.data());
      if (profile) {
        profiles.push(profile);
      }
    });

    return profiles.sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

/**
 * FR-13: Menambahkan praktikan ke daftar peserta praktikum (cegah duplikat).
 */
export async function addPracticumParticipant(
  practicumId: string,
  praktikanId: string
): Promise<void> {
  try {
    // Cek keberadaan praktikum & keanggotaan lebih dulu agar bisa memberi pesan error ramah sebelum memakai arrayUnion atomik.
    const practicumRef = doc(db, 'practicums', practicumId);
    const snap = await getDoc(practicumRef);
    if (!snap.exists()) {
      throw new Error('Praktikum tidak ditemukan.');
    }

    const studentIds = Array.isArray(snap.data().studentIds)
      ? (snap.data().studentIds as unknown[])
      : [];
    if (studentIds.includes(praktikanId)) {
      throw new Error('Praktikan ini sudah terdaftar sebagai peserta.');
    }

    await updateDoc(practicumRef, {
      studentIds: arrayUnion(praktikanId),
    });
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

/**
 * FR-13: Menghapus praktikan dari daftar peserta praktikum.
 */
export async function removePracticumParticipant(
  practicumId: string,
  praktikanId: string
): Promise<void> {
  // Gunakan arrayRemove agar penghapusan peserta bersifat atomik tanpa menimpa perubahan asisten lain.
  try {
    await updateDoc(doc(db, 'practicums', practicumId), {
      studentIds: arrayRemove(praktikanId),
    });
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

function normalizeRoomName(room: string): string {
  // Seragamkan nama ruang (huruf kecil + rapatkan spasi ganda) supaya "Lab  A" dan "lab a" terdeteksi sebagai ruangan yang sama.
  return room.trim().toLowerCase().replace(/\s+/g, ' ');
}

function resolveSessionLabId(data: { lab_id?: unknown; labId?: unknown }): string {
  // Ambil ID laboratorium dari field snake_case (lab_id) maupun camelCase (labId) untuk konsistensi pengecekan bentrok lintas versi data.
  if (typeof data.lab_id === 'string' && data.lab_id.trim()) {
    return data.lab_id.trim();
  }
  if (typeof data.labId === 'string' && data.labId.trim()) {
    return data.labId.trim();
  }
  return '';
}

export function formatSessionConflictMessage(conflict: SessionConflict): string {
  return `Jadwal bentrok dengan sesi ${conflict.practicumName} pada ${conflict.date} ${conflict.startTime}–${conflict.endTime} di ${conflict.room}.`;
}

/**
 * Memeriksa apakah jadwal sesi yang diajukan bertabrakan dengan sesi lain
 * (lintas praktikum dan lintas asprak) pada tanggal yang sama, jam bertumpuk,
 * serta `lab_id` sama atau nama ruang yang dinormalisasi sama.
 */
export async function findConflictingSession(params: {
  date: string;
  startTime: string;
  endTime: string;
  room: string;
  lab_id?: string;
  exclude?: { practicumId: string; sessionId: string };
  knownPracticumNames?: Record<string, string>;
}): Promise<SessionConflict | null> {
  // Konversi jam kandidat ke menit sejak 00:00 untuk perbandingan numerik interval; keluar dini jika input tanggal/jam belum valid.
  const date = params.date.trim();
  const candidateStart = parseSessionTimeMinutes(params.startTime);
  const candidateEnd = parseSessionTimeMinutes(params.endTime);

  if (!date || !Number.isFinite(candidateStart) || !Number.isFinite(candidateEnd)) {
    return null;
  }

  const candidateLabId = params.lab_id?.trim() ?? '';
  const candidateRoomNorm = normalizeRoomName(params.room);

  // [ALUR CEK BENTROK 1] Query collectionGroup('sessions') lintas semua praktikum & Asprak pada tanggal yang sama.
  // Limit 100 melindungi biaya baca Firestore, sementara rule collection-group hanya membuka metadata sesi tanpa mengekspos studentIds praktikum lain.
  let snapshot;
  try {
    snapshot = await getDocs(
      query(
        collectionGroup(db, 'sessions'),
        where('date', '==', date),
        limit(100)
      )
    );
  } catch (error: unknown) {
    // Petakan error khusus Firestore (missing collection-group index & permission-denied) menjadi panduan perbaikan yang jelas.
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code ?? '')
        : '';
    const message =
      typeof error === 'object' && error !== null && 'message' in error
        ? String((error as { message?: unknown }).message ?? '')
        : '';

    if (
      code.includes('failed-precondition') ||
      message.includes('failed-precondition') ||
      message.toLowerCase().includes('requires an index')
    ) {
      throw new Error(
        'Gagal memeriksa bentrok jadwal: indeks Firestore untuk pencarian sesi lintas praktikum belum tersedia. Buat single-field collection-group index pada sessions.date di Firebase Console.'
      );
    }

    if (code.includes('permission-denied') || message.includes('permission-denied')) {
      throw new Error(
        'Gagal memeriksa bentrok jadwal: izin membaca jadwal lintas praktikum ditolak. Pastikan aturan Firestore terbaru sudah dipublikasikan.'
      );
    }

    throw new Error(
      `Gagal memeriksa bentrok jadwal: ${getHumanReadableErrorMessage(error)}`
    );
  }

  for (const docSnap of snapshot.docs) {
    // Parsing path dokumen ("practicums/{pid}/sessions/{sid}") untuk mengekstrak practicumId sekaligus memfilter dokumen di luar struktur resmi.
    const segments = docSnap.ref.path.split('/');
    if (
      segments.length !== 4 ||
      segments[0] !== 'practicums' ||
      segments[2] !== 'sessions'
    ) {
      continue;
    }

    // Saat mode edit (updateSession), lewati dokumen sesi itu sendiri agar tidak menandai dirinya sendiri sebagai bentrok.
    const pid = segments[1];
    const sid = docSnap.id;
    if (
      params.exclude &&
      pid === params.exclude.practicumId &&
      sid === params.exclude.sessionId
    ) {
      continue;
    }

    const data = docSnap.data();
    const existingStartStr =
      typeof data.startTime === 'string' ? data.startTime.trim() : '';
    const existingEndStr =
      typeof data.endTime === 'string' ? data.endTime.trim() : '';
    const existingStart = parseSessionTimeMinutes(existingStartStr);
    const existingEnd = parseSessionTimeMinutes(existingEndStr);

    if (!Number.isFinite(existingStart) || !Number.isFinite(existingEnd)) {
      continue;
    }

    // [ALUR CEK BENTROK 2] Formula overlap interval waktu: [A_start, A_end) bentrok [B_start, B_end) jika A_start < B_end && B_start < A_end.
    // Pertidaksamaan tegas (<) memastikan sesi berurutan pas (mis. 08:00-09:40 dan 09:40-11:20) tetap diperbolehkan.
    if (!(candidateStart < existingEnd && existingStart < candidateEnd)) {
      continue;
    }

    // [ALUR CEK BENTROK 3] Bentrok valid bila lab_id sama ATAU nama ruangan (dinormalisasi) sama.
    // Pengecekan ganda ini menjaga bentrok tetap terdeteksi baik untuk lokasi dari peta lab (lab_id) maupun ketikan ruang manual.
    const existingLabId = resolveSessionLabId(data);
    const existingRoomRaw = typeof data.room === 'string' ? data.room.trim() : '';
    const existingRoomNorm = normalizeRoomName(existingRoomRaw);

    const sameLabId = Boolean(
      candidateLabId && existingLabId && candidateLabId === existingLabId
    );
    const sameRoom = Boolean(
      candidateRoomNorm && existingRoomNorm && candidateRoomNorm === existingRoomNorm
    );

    if (!sameLabId && !sameRoom) {
      continue;
    }

    // Prioritaskan nama praktikum yang didenormalisasi di dokumen sesi agar tidak perlu read ekstra ke dokumen praktikum milik asisten lain.
    const practicumName =
      typeof data.practicumName === 'string' && data.practicumName.trim().length > 0
        ? data.practicumName.trim()
        : params.knownPracticumNames?.[pid] || 'praktikum lain';

    const status: SessionStatus =
      data.status === 'open' || data.status === 'closed' ? data.status : 'upcoming';

    return {
      sessionId: sid,
      practicumId: pid,
      practicumName,
      date: typeof data.date === 'string' && data.date.trim() ? data.date.trim() : date,
      startTime: existingStartStr,
      endTime: existingEndStr,
      room: existingRoomRaw || existingLabId || 'ruang tersebut',
      labId: existingLabId || undefined,
      status,
    };
  }

  return null;
}

/**
 * FR-13: Membuat sesi praktikum baru (selalu berstatus upcoming).
 */
export async function createSession(
  practicumId: string,
  params: SessionInput,
  options?: SessionSaveOptions
): Promise<string> {
  // Tahap 1: Validasi format & kelengkapan input form sebelum melakukan query jaringan ke Firestore.
  const errors = validateSessionInput(params);
  const firstError =
    errors.date ??
    errors.startTime ??
    errors.endTime ??
    errors.room ??
    errors.lab_id ??
    errors.practicumName;
  if (firstError) {
    throw new Error(firstError);
  }

  const date = params.date.trim();
  const startTime = params.startTime.trim();
  const endTime = params.endTime.trim();
  const room = params.room.trim();
  const labId = params.lab_id?.trim() ?? '';
  const practicumName = params.practicumName?.trim() ?? '';

  // Tahap 2 ('checking'): Periksa bentrok jadwal lintas praktikum & lintas Asprak; hentikan penyimpanan bila tabrakan ditemukan.
  options?.onPhaseChange?.('checking');
  const knownPracticumNames = {
    ...(options?.knownPracticumNames ?? {}),
    ...(practicumName ? { [practicumId]: practicumName } : {}),
  };
  const conflict = await findConflictingSession({
    date,
    startTime,
    endTime,
    room,
    lab_id: labId || undefined,
    knownPracticumNames,
  });
  if (conflict) {
    throw new Error(formatSessionConflictMessage(conflict));
  }

  // Tahap 3 ('saving'): Tulis sesi baru berstatus awal 'upcoming' beserta lab_id & practicumName (denormalisasi untuk pesan bentrok).
  options?.onPhaseChange?.('saving');

  try {
    const payload: Record<string, unknown> = {
      date,
      startTime,
      endTime,
      room,
      status: 'upcoming',
    };
    if (labId) {
      payload.lab_id = labId;
    }
    if (practicumName) {
      payload.practicumName = practicumName;
    }

    const docRef = await addDoc(
      collection(db, 'practicums', practicumId, 'sessions'),
      payload
    );

    // Kirim notifikasi non-blocking ke peserta setelah sesi baru berhasil dibuat.
    void notifySessionCreated({
      practicumId,
      sessionId: docRef.id,
      date,
      startTime,
      endTime,
      room,
      triggeredByUid: auth.currentUser?.uid,
    }).catch(() => undefined);

    return docRef.id;
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

/**
 * FR-13: Mengubah jadwal sesi (tidak diizinkan bila sesi sudah closed).
 */
export async function updateSession(
  practicumId: string,
  sessionId: string,
  params: SessionInput,
  options?: SessionSaveOptions
): Promise<void> {
  // Tahap 1: Validasi format input form sebelum membaca atau menulis dokumen sesi di Firestore.
  const errors = validateSessionInput(params);
  const firstError =
    errors.date ??
    errors.startTime ??
    errors.endTime ??
    errors.room ??
    errors.lab_id ??
    errors.practicumName;
  if (firstError) {
    throw new Error(firstError);
  }

  const nextDate = params.date.trim();
  const nextStart = params.startTime.trim();
  const nextEnd = params.endTime.trim();
  const nextRoom = params.room.trim();
  const nextLabId = params.lab_id?.trim() ?? '';
  const practicumName = params.practicumName?.trim() ?? '';

  // Tahap 2: Ambil dokumen sesi eksisting untuk verifikasi keberadaan & kunci status (sesi 'closed' tak boleh diubah demi integritas riwayat).
  const sessionRef = doc(db, 'practicums', practicumId, 'sessions', sessionId);
  let existingData: DocumentData;

  try {
    const snap = await getDoc(sessionRef);
    if (!snap.exists()) {
      throw new Error('Sesi tidak ditemukan.');
    }
    existingData = snap.data();
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }

  if (existingData.status === 'closed') {
    throw new Error('Sesi yang sudah ditutup tidak dapat diubah.');
  }

  const existingDate =
    typeof existingData.date === 'string' ? existingData.date.trim() : '';
  const existingStart =
    typeof existingData.startTime === 'string' ? existingData.startTime.trim() : '';
  const existingEnd =
    typeof existingData.endTime === 'string' ? existingData.endTime.trim() : '';
  const existingRoom =
    typeof existingData.room === 'string' ? existingData.room.trim() : '';
  const existingLabId = resolveSessionLabId(existingData);

  // Tahap 3: Jalankan cek bentrok hanya bila tanggal, jam, ruang, atau lab_id benar-benar berubah (dan kecualikan sesi ini sendiri).
  const scheduleChanged =
    nextDate !== existingDate ||
    nextStart !== existingStart ||
    nextEnd !== existingEnd ||
    nextRoom !== existingRoom ||
    nextLabId !== existingLabId;

  if (scheduleChanged) {
    options?.onPhaseChange?.('checking');
    const knownPracticumNames = {
      ...(options?.knownPracticumNames ?? {}),
      ...(practicumName ? { [practicumId]: practicumName } : {}),
    };
    const conflict = await findConflictingSession({
      date: nextDate,
      startTime: nextStart,
      endTime: nextEnd,
      room: nextRoom,
      lab_id: nextLabId || undefined,
      exclude: { practicumId, sessionId },
      knownPracticumNames,
    });
    if (conflict) {
      throw new Error(formatSessionConflictMessage(conflict));
    }
  }

  // Tahap 4 ('saving'): Simpan pembaruan jadwal; hapus field lab_id secara eksplisit via deleteField() jika lokasi lab dilepas.
  options?.onPhaseChange?.('saving');

  try {
    const payload: Record<string, unknown> = {
      date: nextDate,
      startTime: nextStart,
      endTime: nextEnd,
      room: nextRoom,
    };
    if (nextLabId) {
      payload.lab_id = nextLabId;
    } else if ('lab_id' in existingData) {
      payload.lab_id = deleteField();
    }
    if (practicumName) {
      payload.practicumName = practicumName;
    }

    await updateDoc(sessionRef, payload);
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }

  // FR-P2-02: Kirim notifikasi non-blocking setelah perubahan jadwal tersimpan.
  void notifyScheduleModified(
    practicumId,
    sessionId,
    auth.currentUser?.uid
  ).catch(() => undefined);
}

/**
 * FR-13: Menghitung jumlah kehadiran pada satu sesi sebelum dihapus.
 */
export async function getSessionAttendanceCount(
  practicumId: string,
  sessionId: string
): Promise<number> {
  // Dipakai oleh dialog konfirmasi hapus agar asisten tahu berapa data kehadiran yang akan ikut terhapus permanen.
  try {
    const snap = await getDocs(
      collection(db, 'practicums', practicumId, 'sessions', sessionId, 'attendance')
    );
    return snap.size;
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

/**
 * FR-13: Menghapus sesi beserta subkoleksinya.
 */
export async function deleteSessionCascade(
  practicumId: string,
  sessionId: string
): Promise<void> {
  try {
    // Hapus seluruh dokumen subkoleksi (attendance, leaveRequests, leaveClassifications) lebih dulu lewat batch chunk, lalu hapus dokumen sesi induk.
    const subRefs = await collectSessionSubcollectionRefs(practicumId, sessionId);
    if (subRefs.length > 0) {
      await commitDeleteChunks(subRefs).catch(() => undefined);
    }

    await deleteDoc(doc(db, 'practicums', practicumId, 'sessions', sessionId));
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}
