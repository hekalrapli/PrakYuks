/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 5: ALUR PENGAJUAN & PENINJAUAN IZIN]
 * Peran File     : Menangani submitLeaveRequest, updateLeaveReason, cancelLeaveRequest,
 *                  classifyLeaveRequest (oleh Asprak), decideLeaveRequest, & listener izin.
 * Alur Utama     :
 *   1. submitLeaveRequest() memastikan praktikan BELUM presensi di sesi tersebut, lalu
 *      menulis dokumen leaveRequests/{uid} (status pending, TANPA field AI) & mengirim
 *      push notification notifyLeaveSubmitted ke Asprak pengampu.
 *   2. Saat Asprak membuka review izin, classifyLeaveRequest() menjalankan AI on-device
 *      (classifyLeaveReason) & menyimpan hasilnya terpisah ke leaveClassifications/{uid}
 *      (hanya bisa dibaca/ditulis Asprak via Security Rules agar praktikan tidak memalsukan).
 *   3. Saat Asprak memutus via decideLeaveRequest(), status berubah ke approved/rejected
 *      (penolakan wajib isi reviewNote), dan notifyLeaveDecision dikirim ke Praktikan.
 * Poin Dosen     : Izin disetujui dicatat sebagai excused absence (bebas denda, tidak mengubah
 *                  dokumen attendance menjadi Hadir). Listener praktikan pakai getDoc/doc-listener
 *                  ("rules are not filters").
 * ============================================================================
 */
// src/services/leaveService.ts
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  serverTimestamp,
  where,
  Unsubscribe,
} from 'firebase/firestore';
import { db } from './firebase';
import { LeaveClassification, LeaveRequest, LeaveStatus } from '../types/attendance';
import { classifyLeaveReason } from './leaveClassifier';
import { getHumanReadableErrorMessage, validateLeaveReason } from './errorHandler';
import { notifyLeaveDecision, notifyLeaveSubmitted } from './pushDispatcher';

/**
 * Hasil klasifikasi AI disimpan di dokumen terpisah
 * (leaveClassifications/{uid}) agar hanya asisten pengampu yang dapat
 * membacanya. Sejak FR-18 direvisi, dokumen ini hanya ditulis oleh asisten
 * pengampu agar praktikan tidak dapat memalsukan hasil klasifikasi.
 */
function classificationDocRef(practicumId: string, sessionId: string, praktikanId: string) {
  // Referensi subkoleksi terpisah leaveClassifications/{uid} agar akses baca/tulis bisa dikunci ketat hanya untuk Asprak via Firestore Rules.
  return doc(
    db,
    'practicums',
    practicumId,
    'sessions',
    sessionId,
    'leaveClassifications',
    praktikanId
  );
}

/**
 * FR-17: Mengajukan izin oleh praktikan.
 * Memvalidasi alasan dan menyimpan dokumen ke
 * practicums/{pid}/sessions/{sid}/leaveRequests/{uid}. Klasifikasi AI tidak
 * lagi dijalankan di sini; asisten pengampu yang memicunya (FR-18).
 */
export async function submitLeaveRequest(params: {
  practicumId: string;
  sessionId: string;
  praktikanId: string;
  praktikanName: string;
  praktikanNim: string;
  reason: string;
}): Promise<LeaveRequest> {
  const { practicumId, sessionId, praktikanId, praktikanName, praktikanNim, reason } = params;

  // 1. Validasi input
  const validationError = validateLeaveReason(reason);
  if (validationError) {
    throw new Error(validationError);
  }

  try {
    // Mutual exclusion: cek subkoleksi attendance agar praktikan yang sudah presensi hadir tidak bisa mengajukan izin di sesi yang sama.
    const attendanceDocRef = doc(
      db,
      'practicums',
      practicumId,
      'sessions',
      sessionId,
      'attendance',
      praktikanId
    );
    const attendanceSnap = await getDoc(attendanceDocRef);
    if (attendanceSnap.exists()) {
      throw new Error(
        'Anda sudah tercatat hadir pada sesi ini sehingga tidak dapat mengajukan izin.'
      );
    }

    // Gunakan UID praktikan sebagai ID dokumen agar satu praktikan maksimal punya satu izin per sesi sekaligus mendukung idempotensi.
    const leaveDocRef = doc(db, 'practicums', practicumId, 'sessions', sessionId, 'leaveRequests', praktikanId);
    const existingSnap = await getDoc(leaveDocRef);

    if (existingSnap.exists()) {
      // Sudah pernah mengajukan: kembalikan dokumen yang ada agar UI langsung
      // menampilkan status izin (idempoten), bukan melempar error yang
      // membingungkan bila listener sempat gagal dimuat.
      const existing = existingSnap.data();

      return {
        id: existingSnap.id,
        praktikanId: existing.praktikanId ?? praktikanId,
        praktikanName: existing.praktikanName ?? praktikanName,
        praktikanNim: existing.praktikanNim ?? praktikanNim,
        reason: existing.reason ?? reason.trim(),
        status: (existing.status as LeaveStatus) ?? 'pending',
        createdAt: existing.createdAt,
        decidedBy: existing.decidedBy,
        decidedAt: existing.decidedAt,
        reviewNote: existing.reviewNote,
        sessionId,
        practicumId,
      };
    }

    // 2. Simpan dokumen izin (tanpa hasil AI; praktikan tidak boleh melihatnya)
    const newRequest: LeaveRequest = {
      praktikanId,
      praktikanName,
      praktikanNim,
      reason: reason.trim(),
      status: 'pending',
      createdAt: serverTimestamp(),
      sessionId,
      practicumId,
    };

    // Tulis payload awal dengan serverTimestamp agar waktu pengajuan tidak bisa dimanipulasi jam perangkat klien.
    await setDoc(leaveDocRef, {
      praktikanId,
      praktikanName,
      praktikanNim,
      reason: reason.trim(),
      status: 'pending',
      createdAt: serverTimestamp(),
    });

    // Kirim notifikasi non-blocking ke asisten pengampu setelah izin tersimpan.
    void notifyLeaveSubmitted({
      practicumId,
      sessionId,
      praktikanName,
      praktikanNim,
    }).catch(() => undefined);

    return newRequest;
  } catch (error: any) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

/**
 * FR-17: Memperbarui alasan izin yang masih berstatus pending
 */
export async function updateLeaveReason(
  practicumId: string,
  sessionId: string,
  praktikanId: string,
  newReason: string
): Promise<void> {
  // Validasi teks alasan baru terlebih dahulu agar permintaan tidak valid tidak menyentuh Firestore.
  const validationError = validateLeaveReason(newReason);
  if (validationError) {
    throw new Error(validationError);
  }

  try {
    // Pastikan dokumen izin ada dan masih berstatus 'pending' (izin yang sudah diputus bersifat final).
    const leaveDocRef = doc(db, 'practicums', practicumId, 'sessions', sessionId, 'leaveRequests', praktikanId);
    const snap = await getDoc(leaveDocRef);

    if (!snap.exists()) {
      throw new Error('Pengajuan izin tidak ditemukan.');
    }
    if (snap.data()?.status !== 'pending') {
      throw new Error('Izin tidak dapat diubah karena sudah diproses oleh asisten.');
    }

    // Hanya perbarui field reason agar status dan timestamp pengajuan awal tetap terjaga.
    await updateDoc(leaveDocRef, {
      reason: newReason.trim(),
    });
  } catch (error: any) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

/**
 * FR-17: Membatalkan pengajuan izin yang masih pending
 */
export async function cancelLeaveRequest(
  practicumId: string,
  sessionId: string,
  praktikanId: string
): Promise<void> {
  try {
    // Cek keberadaan dan status dokumen sebelum menghapus agar izin yang sudah diputus tidak bisa dibatalkan.
    const leaveDocRef = doc(db, 'practicums', practicumId, 'sessions', sessionId, 'leaveRequests', praktikanId);
    const snap = await getDoc(leaveDocRef);

    // Idempoten: jika dokumen sudah tidak ada, anggap pembatalan berhasil tanpa melempar error.
    if (!snap.exists()) {
      return;
    }
    if (snap.data()?.status !== 'pending') {
      throw new Error('Izin tidak dapat dibatalkan karena sudah diproses oleh asisten.');
    }

    // Hapus dokumen izin sehingga praktikan bisa kembali presensi atau mengajukan izin ulang.
    await deleteDoc(leaveDocRef);
  } catch (error: any) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

/**
 * FR-18: Klasifikasi AI dijalankan dan disimpan oleh asisten pengampu.
 * Praktikan hanya mengirim alasan; hasil klasifikasi tidak dapat dipalsukan.
 */
export async function classifyLeaveRequest(
  practicumId: string,
  sessionId: string,
  praktikanId: string,
  reason: string
): Promise<LeaveClassification> {
  try {
    // Jalankan klasifikasi AI on-device di sisi Asprak agar hasil tidak bisa direkayasa dari klien praktikan.
    const aiResult = await classifyLeaveReason(reason);
    // Simpan hasil klasifikasi ke dokumen terpisah leaveClassifications/{uid} (merge) supaya hanya Asprak yang bisa mengaksesnya.
    await setDoc(
      classificationDocRef(practicumId, sessionId, praktikanId),
      { ai: aiResult, updatedAt: serverTimestamp() },
      { merge: true }
    );
    return aiResult;
  } catch (error: any) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

/**
 * FR-19: Keputusan izin oleh asisten pengampu (terima / tolak)
 */
export async function decideLeaveRequest(params: {
  practicumId: string;
  sessionId: string;
  praktikanId: string;
  asistenId: string;
  decision: 'approved' | 'rejected';
  reviewNote?: string;
}): Promise<void> {
  const { practicumId, sessionId, praktikanId, asistenId, decision, reviewNote } = params;

  // Aturan bisnis: penolakan izin wajib menyertakan reviewNote agar praktikan mendapat alasan keputusan yang jelas.
  if (decision === 'rejected' && (!reviewNote || reviewNote.trim().length === 0)) {
    throw new Error('Catatan wajib diisi saat menolak izin.');
  }

  try {
    // Cek keberadaan dan status 'pending' untuk mencegah keputusan ganda (double-decision) pada izin yang sama.
    const leaveDocRef = doc(db, 'practicums', practicumId, 'sessions', sessionId, 'leaveRequests', praktikanId);
    const snap = await getDoc(leaveDocRef);

    if (!snap.exists()) {
      throw new Error('Pengajuan izin tidak ditemukan.');
    }
    if (snap.data()?.status !== 'pending') {
      throw new Error('Pengajuan izin ini sudah diputuskan sebelumnya.');
    }

    // Simpan status keputusan dan jejak audit (decidedBy, decidedAt); izin disetujui tercatat sebagai excused absence tanpa mengubah koleksi attendance.
    await updateDoc(leaveDocRef, {
      status: decision,
      decidedBy: asistenId,
      decidedAt: serverTimestamp(),
      reviewNote: reviewNote ? reviewNote.trim() : '',
    });
  } catch (error: any) {
    throw new Error(getHumanReadableErrorMessage(error));
  }

  // FR-P2-02 & FR-P2-05: Kirim notifikasi non-blocking setelah keputusan izin tersimpan.
  void notifyLeaveDecision({
    practicumId,
    sessionId,
    praktikanId,
    decision,
    reviewNote: reviewNote ? reviewNote.trim() : undefined,
  }).catch(() => undefined);
}

/**
 * FR-15: Sinkronisasi real-time pengajuan izin milik praktikan pada satu sesi.
 *
 * Memakai listener DOKUMEN (bukan query koleksi) karena Firestore Rules
 * praktikan hanya mengizinkan membaca dokumennya sendiri; query koleksi tanpa
 * filter akan ditolak ("rules are not filters").
 */
export function subscribeOwnLeaveRequest(
  practicumId: string,
  sessionId: string,
  praktikanId: string,
  onData: (request: LeaveRequest | null) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  try {
    // Gunakan listener DOKUMEN tunggal (ID = UID praktikan), bukan query koleksi, agar lolos Firestore Rules ("rules are not filters").
    const docRef = doc(
      db,
      'practicums',
      practicumId,
      'sessions',
      sessionId,
      'leaveRequests',
      praktikanId
    );

    return onSnapshot(
      docRef,
      (docSnap) => {
        // Kirim null ke UI bila praktikan belum mengajukan izin atau baru saja membatalkannya.
        if (!docSnap.exists()) {
          onData(null);
          return;
        }

        const data = docSnap.data();
        onData({
          id: docSnap.id,
          praktikanId: data.praktikanId,
          praktikanName: data.praktikanName || 'Praktikan',
          praktikanNim: data.praktikanNim || '',
          reason: data.reason || '',
          status: data.status as LeaveStatus,
          createdAt: data.createdAt,
          decidedBy: data.decidedBy,
          decidedAt: data.decidedAt,
          reviewNote: data.reviewNote,
          sessionId,
          practicumId,
        });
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
 * FR-15: Sinkronisasi real-time daftar izin untuk satu sesi (dipakai asisten)
 */
export function subscribeSessionLeaveRequests(
  practicumId: string,
  sessionId: string,
  onData: (requests: LeaveRequest[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  try {
    // Berlangganan seluruh dokumen leaveRequests dalam satu sesi; hanya diizinkan oleh Rules untuk Asprak pengampu.
    const colRef = collection(db, 'practicums', practicumId, 'sessions', sessionId, 'leaveRequests');
    return onSnapshot(
      colRef,
      (snapshot) => {
        const requests: LeaveRequest[] = [];
        // Petakan setiap snapshot ke tipe LeaveRequest lengkap dengan sessionId & practicumId untuk daftar tinjauan Asprak.
        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          requests.push({
            id: docSnap.id,
            praktikanId: data.praktikanId,
            praktikanName: data.praktikanName || 'Praktikan',
            praktikanNim: data.praktikanNim || '',
            reason: data.reason || '',
            status: data.status as LeaveStatus,
            createdAt: data.createdAt,
            decidedBy: data.decidedBy,
            decidedAt: data.decidedAt,
            reviewNote: data.reviewNote,
            sessionId,
            practicumId,
          });
        });
        onData(requests);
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
 * FR-18: Sinkronisasi real-time hasil klasifikasi AI untuk asisten.
 * Mengembalikan map praktikanId -> LeaveClassification. Praktikan tidak
 * berlangganan ini karena Firestore Rules menolak bacaannya.
 */
export function subscribeSessionLeaveClassifications(
  practicumId: string,
  sessionId: string,
  onData: (classifications: Record<string, LeaveClassification>) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  try {
    // Dengarkan subkoleksi terpisah leaveClassifications dan bentuk map praktikanId -> hasil AI agar lookup di UI cepat (O(1)).
    const colRef = collection(
      db,
      'practicums',
      practicumId,
      'sessions',
      sessionId,
      'leaveClassifications'
    );
    return onSnapshot(
      colRef,
      (snapshot) => {
        const classifications: Record<string, LeaveClassification> = {};
        snapshot.forEach((docSnap) => {
          const ai = docSnap.data()?.ai;
          if (ai && typeof ai === 'object') {
            classifications[docSnap.id] = ai as LeaveClassification;
          }
        });
        onData(classifications);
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
 * FR-15: riwayat pengajuan izin milik praktikan lintas sesi.
 *
 * Memakai collection-group query dengan where('praktikanId','==',uid) agar
 * Security Rules dapat membuktikan kepemilikan tanpa membuka izin praktikan
 * lain, dan tidak perlu membuka satu listener per sesi.
 */
export function subscribeOwnLeaveHistory(
  praktikanId: string,
  onData: (requests: LeaveRequest[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  try {
    // Query collectionGroup lintas sesi dengan filter eksplisit praktikanId == uid agar Firestore Rules memverifikasi kepemilikan tiap dokumen.
    const target = query(
      collectionGroup(db, 'leaveRequests'),
      where('praktikanId', '==', praktikanId)
    );

    return onSnapshot(
      target,
      (snapshot) => {
        const requests: LeaveRequest[] = [];

        snapshot.forEach((docSnap) => {
          const data = docSnap.data();
          // Ekstrak practicumId (indeks 1) dan sessionId (indeks 3) dari path "practicums/{pid}/sessions/{sid}/leaveRequests/{uid}".
          const segments = docSnap.ref.path.split('/');

          requests.push({
            id: docSnap.id,
            praktikanId: data.praktikanId,
            praktikanName: data.praktikanName || '',
            praktikanNim: data.praktikanNim || '',
            reason: data.reason || '',
            status: data.status as LeaveStatus,
            createdAt: data.createdAt,
            decidedBy: data.decidedBy,
            decidedAt: data.decidedAt,
            reviewNote: data.reviewNote,
            sessionId: segments[3],
            practicumId: segments[1],
          });
        });

        onData(requests);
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

