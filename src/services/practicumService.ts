/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 6: CRUD KELAS PRAKTIKUM & KEBIJAKAN DENDA (ASLAB)]
 * Peran File     : Memisahkan entitas kelas praktikum (practicums/{pid}) dari ruang fisik
 *                  lab (laboratorium/{labId}), termasuk kebijakan gracePeriodMinutes (0-120 mnt),
 *                  lateFineAmount (Rp), penugasan Asprak (assistantIds), & peserta (studentIds).
 * Terhubung ke   : src/app/aslab/practicums/form.tsx, [practicumId].tsx, use-practicums.ts.
 * ============================================================================
 */
// src/services/practicumService.ts
import {
  addDoc,
  collection,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  updateDoc,
  type Unsubscribe,
} from 'firebase/firestore';

import type { Practicum } from '../types/attendance';
import type { UserProfile } from '../types/auth';
import { getHumanReadableErrorMessage } from './errorHandler';
import { auth, db } from './firebase';
import { parseIntegerInput } from './labService';
import {
  deletePracticumCascade,
  isAssistantOfPracticum,
  mapPracticum,
  subscribeAllPracticums as subscribeAllPracticumsBase,
} from './scheduleService';

export const PRACTICUM_GRACE_PERIOD_MIN = 0;
export const PRACTICUM_GRACE_PERIOD_MAX = 120;
export const PRACTICUM_GRACE_PERIOD_DEFAULT = 15;
export const PRACTICUM_FINE_DEFAULT = 0;

export { isAssistantOfPracticum };

export interface PracticumFormInput {
  courseName: string;
  name: string;
  className: string;
  labId?: string;
  gracePeriodMinutes: string;
  lateFineAmount: string;
}

export interface ParsedPracticumInput {
  courseName: string;
  name: string;
  className: string;
  labId: string;
  gracePeriodMinutes: number;
  lateFineAmount: number;
}

export type PracticumFieldKey = keyof PracticumFormInput;
export type PracticumValidationErrors = Partial<Record<PracticumFieldKey, string>>;

export function validatePracticumFormInput(input: PracticumFormInput): {
  errors: PracticumValidationErrors;
  parsed: ParsedPracticumInput | null;
} {
  const errors: PracticumValidationErrors = {};
  const courseName = input.courseName.trim();
  const name = input.name.trim();
  const className = input.className.trim();
  const labId = input.labId?.trim() ?? '';

  // Validasi identitas kelas praktikum (mata kuliah, nama praktikum, kelas) beserta batas panjang karakternya.
  if (!courseName) {
    errors.courseName = 'Mata kuliah wajib diisi.';
  } else if (courseName.length > 100) {
    errors.courseName = 'Mata kuliah maksimal 100 karakter.';
  }

  if (!name) {
    errors.name = 'Nama lab praktikum wajib diisi.';
  } else if (name.length > 100) {
    errors.name = 'Nama lab praktikum maksimal 100 karakter.';
  }

  if (!className) {
    errors.className = 'Kelas wajib diisi.';
  } else if (className.length > 30) {
    errors.className = 'Kelas maksimal 30 karakter.';
  }

  // Validasi toleransi keterlambatan (grace period): wajib bilangan bulat dalam rentang 0-120 menit.
  const grace = parseIntegerInput(input.gracePeriodMinutes);
  if (!input.gracePeriodMinutes.trim()) {
    errors.gracePeriodMinutes = 'Batasan keterlambatan wajib diisi.';
  } else if (grace === null) {
    errors.gracePeriodMinutes =
      'Batasan keterlambatan harus berupa bilangan bulat (menit).';
  } else if (
    grace < PRACTICUM_GRACE_PERIOD_MIN ||
    grace > PRACTICUM_GRACE_PERIOD_MAX
  ) {
    errors.gracePeriodMinutes = `Batasan keterlambatan harus antara ${PRACTICUM_GRACE_PERIOD_MIN} sampai ${PRACTICUM_GRACE_PERIOD_MAX} menit.`;
  }

  // Validasi nominal denda keterlambatan: wajib bilangan bulat >= 0 (nilai 0 menandakan kelas tanpa denda).
  const fine = parseIntegerInput(input.lateFineAmount);
  if (!input.lateFineAmount.trim()) {
    errors.lateFineAmount = 'Nominal denda wajib diisi (isi 0 jika tanpa denda).';
  } else if (fine === null || fine < 0) {
    errors.lateFineAmount = 'Nominal denda harus berupa bilangan bulat >= 0.';
  }

  // Kembalikan parsed = null jika masih ada error validasi agar UI bisa menampilkan pesan per field.
  if (Object.keys(errors).length > 0 || grace === null || fine === null) {
    return { errors, parsed: null };
  }

  return {
    errors,
    parsed: {
      courseName,
      name,
      className,
      labId,
      gracePeriodMinutes: grace,
      lateFineAmount: fine,
    },
  };
}

function getFirstValidationError(errors: PracticumValidationErrors): string | undefined {
  // Ambil pesan error pertama sesuai urutan tampilan field form saat melempar error di fungsi CRUD.
  return (
    errors.courseName ??
    errors.name ??
    errors.className ??
    errors.gracePeriodMinutes ??
    errors.lateFineAmount
  );
}

export function subscribeAllPracticums(
  onData: (practicums: Practicum[]) => void,
  onError?: (message: string) => void
): Unsubscribe {
  // Bungkus listener dasar dari scheduleService dan urutkan kelas secara natural (mata kuliah -> nama -> nomor kelas).
  return subscribeAllPracticumsBase(
    (list) =>
      onData(
        [...list].sort(
          (a, b) =>
            a.courseName.localeCompare(b.courseName, 'id') ||
            a.name.localeCompare(b.name, 'id') ||
            a.className.localeCompare(b.className, 'id', { numeric: true })
        )
      ),
    onError
  );
}

export function subscribePracticumById(
  practicumId: string,
  onData: (practicum: Practicum | null) => void,
  onError?: (message: string) => void
): Unsubscribe {
  try {
    // Dengarkan perubahan satu dokumen kelas praktikum secara real-time; kirim null bila dokumen sudah dihapus.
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

export async function createPracticumAslab(
  input: PracticumFormInput,
  options?: { managedByAslabId?: string }
): Promise<string> {
  // Validasi identitas kelas, toleransi keterlambatan (gracePeriodMinutes), dan nominal denda sebelum menyimpan.
  const { errors, parsed } = validatePracticumFormInput(input);
  const firstError = getFirstValidationError(errors);
  if (firstError || !parsed) {
    throw new Error(firstError ?? 'Data lab praktikum tidak valid.');
  }

  // Pastikan UID Aslab pembuat tersedia agar kepemilikan pengelolaan kelas tercatat jelas.
  const managedByAslabId =
    options?.managedByAslabId?.trim() || auth.currentUser?.uid || '';
  if (!managedByAslabId) {
    throw new Error('Sesi aslab tidak valid. Silakan masuk ulang.');
  }

  try {
    // Simpan entitas kelas praktikum di koleksi 'practicums' (terpisah dari ruang fisik 'laboratorium', cukup simpan referensi labId)
    // dengan daftar anggota studentIds & assistantIds awal kosong.
    const docRef = await addDoc(collection(db, 'practicums'), {
      courseName: parsed.courseName,
      name: parsed.name,
      className: parsed.className,
      labId: parsed.labId,
      managedByAslabId,
      assistantId: '',
      assistantIds: [],
      assistantName: '',
      studentIds: [],
      gracePeriodMinutes: parsed.gracePeriodMinutes,
      lateFineAmount: parsed.lateFineAmount,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docRef.id;
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

export async function updatePracticumAslab(
  practicumId: string,
  input: PracticumFormInput,
  options?: { existing?: Practicum; managedByAslabId?: string }
): Promise<void> {
  // Validasi ulang identitas kelas & kebijakan keterlambatan/denda sebelum memperbarui dokumen.
  const { errors, parsed } = validatePracticumFormInput(input);
  const firstError = getFirstValidationError(errors);
  if (firstError || !parsed) {
    throw new Error(firstError ?? 'Data lab praktikum tidak valid.');
  }

  try {
    const docRef = doc(db, 'practicums', practicumId);
    // Pertahankan managedByAslabId dari dokumen lama agar penanggung jawab Aslab tidak hilang saat edit.
    let existing = options?.existing;
    if (!existing) {
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        existing = mapPracticum(snap.id, snap.data());
      }
    }

    const managedByAslabId =
      existing?.managedByAslabId?.trim() ||
      options?.managedByAslabId?.trim() ||
      auth.currentUser?.uid ||
      '';
    if (!managedByAslabId) {
      throw new Error('Sesi aslab tidak valid. Silakan masuk ulang.');
    }

    // Gunakan updateDoc parsial agar array anggota (studentIds/assistantIds) yang sudah terdaftar tidak ikut terhapus.
    await updateDoc(docRef, {
      courseName: parsed.courseName,
      name: parsed.name,
      className: parsed.className,
      labId: parsed.labId,
      managedByAslabId,
      gracePeriodMinutes: parsed.gracePeriodMinutes,
      lateFineAmount: parsed.lateFineAmount,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

export async function deletePracticumAslab(practicumId: string): Promise<void> {
  // Delegasikan ke cascade delete agar seluruh subkoleksi (sessions, attendance, leaveRequests, dll.) ikut bersih tanpa data yatim (orphan).
  await deletePracticumCascade(practicumId);
}

/**
 * Menyusun label nama Asprak dipisah koma berdasarkan urutan UID `assistantIds`.
 */
export async function resolveAssistantDisplayName(
  assistantIds: string[],
  knownNames?: Map<string, string>
): Promise<string> {
  // Deduplikasi dan bersihkan daftar UID Asprak sebelum mencari nama tampilannya.
  const cleanIds = Array.from(new Set(assistantIds.map((id) => id.trim()).filter(Boolean)));
  if (cleanIds.length === 0) {
    return '';
  }

  // Prioritaskan cache knownNames untuk hemat baca Firestore; jika belum ada baru baca dokumen users/{uid} secara paralel.
  const names = await Promise.all(
    cleanIds.map(async (uid) => {
      const cached = knownNames?.get(uid)?.trim();
      if (cached) {
        return cached;
      }
      try {
        const snap = await getDoc(doc(db, 'users', uid));
        const raw = snap.exists() ? snap.data()?.name : '';
        return typeof raw === 'string' && raw.trim() ? raw.trim() : '';
      } catch {
        return '';
      }
    })
  );

  // Gabungkan nama Asprak yang valid menjadi label string terdenormalisasi untuk tampilan kartu/daftar kelas.
  return names.filter(Boolean).join(', ');
}

export async function addPracticumMember(
  practicumId: string,
  kind: 'praktikan' | 'asprak',
  user: Pick<UserProfile, 'uid' | 'name'>
): Promise<void> {
  const trimmedUid = user.uid.trim();
  if (!trimmedUid) {
    throw new Error('UID pengguna tidak valid.');
  }

  try {
    // Baca dokumen kelas praktikum terbaru untuk memastikan kelas ada dan mencegah penambahan anggota duplikat.
    const docRef = doc(db, 'practicums', practicumId);
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      throw new Error('Lab praktikum tujuan tidak ditemukan.');
    }

    const practicum = mapPracticum(snap.id, snap.data());
    // Cabang praktikan: tolak jika UID sudah terdaftar, lalu tambahkan ke array studentIds.
    if (kind === 'praktikan') {
      if (practicum.studentIds.includes(trimmedUid)) {
        throw new Error('Praktikan ini sudah terdaftar di lab praktikum tujuan.');
      }
      await updateDoc(docRef, {
        studentIds: [...practicum.studentIds, trimmedUid],
        updatedAt: serverTimestamp(),
      });
      return;
    }

    // Cabang Asprak: cegah duplikasi pada assistantIds, sinkronkan assistantId utama (elemen pertama) demi kompatibilitas query lama,
    // serta perbarui string denormalisasi assistantName.
    if (practicum.assistantIds.includes(trimmedUid)) {
      throw new Error('Asprak ini sudah ditugaskan di lab praktikum tujuan.');
    }

    const nextAssistantIds = [...practicum.assistantIds, trimmedUid];
    const known = new Map<string, string>();
    if (user.name.trim()) {
      known.set(trimmedUid, user.name.trim());
    }
    const assistantName = await resolveAssistantDisplayName(nextAssistantIds, known);

    await updateDoc(docRef, {
      assistantIds: nextAssistantIds,
      assistantId: nextAssistantIds[0] ?? '',
      assistantName,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

export async function removePracticumMember(
  practicumId: string,
  kind: 'praktikan' | 'asprak',
  uid: string
): Promise<void> {
  const trimmedUid = uid.trim();
  if (!trimmedUid) {
    throw new Error('UID pengguna tidak valid.');
  }

  try {
    // Pastikan dokumen kelas praktikum masih ada sebelum memodifikasi daftar anggotanya.
    const docRef = doc(db, 'practicums', practicumId);
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      throw new Error('Lab praktikum tidak ditemukan.');
    }

    const practicum = mapPracticum(snap.id, snap.data());
    // Cabang praktikan: pastikan UID memang terdaftar, lalu hapus dari array studentIds.
    if (kind === 'praktikan') {
      if (!practicum.studentIds.includes(trimmedUid)) {
        throw new Error('Praktikan ini sudah tidak terdaftar di lab praktikum tersebut.');
      }
      await updateDoc(docRef, {
        studentIds: practicum.studentIds.filter((id) => id !== trimmedUid),
        updatedAt: serverTimestamp(),
      });
      return;
    }

    // Cabang Asprak: hapus UID dari assistantIds, geser assistantId utama ke elemen pertama tersisa (atau ''), lalu susun ulang assistantName.
    if (!practicum.assistantIds.includes(trimmedUid)) {
      throw new Error('Asprak ini sudah tidak bertugas di lab praktikum tersebut.');
    }

    const nextAssistantIds = practicum.assistantIds.filter((id) => id !== trimmedUid);
    const assistantName = await resolveAssistantDisplayName(nextAssistantIds);

    await updateDoc(docRef, {
      assistantIds: nextAssistantIds,
      assistantId: nextAssistantIds[0] ?? '',
      assistantName,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}
