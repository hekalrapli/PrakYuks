/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 6: CRUD RUANG LABORATORIUM FISIK (ASLAB)]
 * Peran File     : Validasi & CRUD koleksi laboratorium/{labId} untuk ruang fisik lab
 *                  (nama, gedung, koordinat GPS latitude/longitude, radius_meter 1-1000 m).
 *                  Catatan: kebijakan denda & toleransi telat kini diatur per kelas
 *                  praktikum di practicumService.ts (practicums/{pid}).
 * Terhubung ke   : src/app/aslab/(tabs)/labs.tsx, src/app/aslab/labs/form.tsx, [labId].tsx.
 * ============================================================================
 */
// src/services/labService.ts
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  type DocumentData,
  type Unsubscribe,
} from 'firebase/firestore';

import type { FirestoreTimestamp, Laboratory } from '../types/attendance';
import type { UserProfile } from '../types/auth';
import { getHumanReadableErrorMessage } from './errorHandler';
import { auth, db } from './firebase';

type DataHandler<T> = (data: T) => void;
type ErrorHandler = (message: string) => void;

export const LABORATORY_RADIUS_MIN = 1;
export const LABORATORY_RADIUS_MAX = 1000;

const DECIMAL_NUMBER_REGEX = /^[+-]?(\d+(\.\d+)?|\.\d+)$/;
const INTEGER_NUMBER_REGEX = /^\d+$/;

export interface LaboratoryFormInput {
  nama: string;
  gedung: string;
  latitude: string;
  longitude: string;
  radius_meter: string;
}

export interface ParsedLaboratoryInput {
  nama: string;
  gedung: string;
  latitude: number;
  longitude: number;
  radius_meter: number;
}

export type LaboratoryFieldKey = keyof LaboratoryFormInput;
export type LaboratoryValidationErrors = Partial<Record<LaboratoryFieldKey, string>>;

/**
 * Format angka Rupiah secara deterministik tanpa bergantung pada dukungan locale Hermes/Web.
 */
export function formatRupiah(amount: number): string {
  // Amankan angka agar non-negatif & bulat, lalu sisipkan pemisah ribuan titik secara manual agar konsisten di Hermes & Web.
  const safe = Math.max(0, Math.trunc(Number.isFinite(amount) ? amount : 0));
  return `Rp ${safe.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

/**
 * Mengurai string bilangan bulat non-negatif.
 * Mengembalikan null bila kosong, negatif, desimal, atau tidak valid.
 */
export function parseIntegerInput(raw: string): number | null {
  // Tolak string kosong, negatif, atau desimal sejak awal lewat regex agar hanya menerima bilangan bulat non-negatif.
  const trimmed = raw.trim();
  if (!trimmed || !INTEGER_NUMBER_REGEX.test(trimmed)) {
    return null;
  }

  // Pastikan hasil konversi aman dari overflow integer JavaScript dan hindari nilai -0.
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed)) {
    return null;
  }

  return parsed === 0 ? 0 : parsed;
}

/**
 * Mengurai string angka desimal dengan menerima titik maupun koma sebagai pemisah desimal.
 * Mengembalikan null bila input kosong atau bukan angka yang valid.
 */
export function parseDecimalInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  // Normalisasi koma menjadi titik agar format desimal keyboard Indonesia (mis. "-7,77") tetap lolos validasi koordinat/radius.
  const normalized = trimmed.replace(/,/g, '.');
  if (!DECIMAL_NUMBER_REGEX.test(normalized)) {
    return null;
  }

  // Pastikan angka hasil parsing berhingga (bukan NaN/Infinity) sebelum dipakai perhitungan GPS.
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) {
    return null;
  }

  return parsed === 0 ? 0 : parsed;
}

export function validateLaboratoryInput(input: LaboratoryFormInput): {
  errors: LaboratoryValidationErrors;
  parsed: ParsedLaboratoryInput | null;
} {
  const errors: LaboratoryValidationErrors = {};
  const nama = input.nama.trim();
  const gedung = input.gedung.trim();

  // Validasi identitas ruang fisik: nama wajib diisi (maks 100 karakter), gedung opsional (maks 100 karakter).
  if (!nama) {
    errors.nama = 'Nama lab tempat wajib diisi.';
  } else if (nama.length > 100) {
    errors.nama = 'Nama lab tempat maksimal 100 karakter.';
  }

  if (gedung.length > 100) {
    errors.gedung = 'Keterangan gedung/lantai maksimal 100 karakter.';
  }

  // Validasi koordinat GPS latitude wajib berada pada rentang geografis standar [-90, 90].
  const latitude = parseDecimalInput(input.latitude);
  if (!input.latitude.trim()) {
    errors.latitude = 'Latitude wajib diisi.';
  } else if (latitude === null) {
    errors.latitude = 'Latitude harus berupa angka desimal yang valid.';
  } else if (latitude < -90 || latitude > 90) {
    errors.latitude = 'Latitude harus berada di antara -90 dan 90.';
  }

  // Validasi koordinat GPS longitude wajib berada pada rentang geografis standar [-180, 180].
  const longitude = parseDecimalInput(input.longitude);
  if (!input.longitude.trim()) {
    errors.longitude = 'Longitude wajib diisi.';
  } else if (longitude === null) {
    errors.longitude = 'Longitude harus berupa angka desimal yang valid.';
  } else if (longitude < -180 || longitude > 180) {
    errors.longitude = 'Longitude harus berada di antara -180 dan 180.';
  }

  // Validasi radius geofencing presensi wajib berada di rentang aman [1..1000] meter.
  const radius = parseDecimalInput(input.radius_meter);
  if (!input.radius_meter.trim()) {
    errors.radius_meter = 'Radius presensi wajib diisi.';
  } else if (radius === null) {
    errors.radius_meter = 'Radius harus berupa angka yang valid (dalam meter).';
  } else if (radius < LABORATORY_RADIUS_MIN || radius > LABORATORY_RADIUS_MAX) {
    errors.radius_meter = `Radius harus antara ${LABORATORY_RADIUS_MIN} sampai ${LABORATORY_RADIUS_MAX} meter.`;
  }

  // Kembalikan parsed = null jika ada satu pun error agar form dapat menampilkan pesan validasi per field.
  const hasErrors = Object.keys(errors).length > 0;
  if (hasErrors || latitude === null || longitude === null || radius === null) {
    return { errors, parsed: null };
  }

  return {
    errors,
    parsed: {
      nama,
      gedung,
      latitude,
      longitude,
      radius_meter: radius,
    },
  };
}

export function mapLaboratory(id: string, data: DocumentData): Laboratory {
  // Pemetaan backward-compatible: terima variasi nama field dokumen lama (lat/lng/lon/radiusMeter/name/building) dan fallback ke 0 jika tidak valid.
  const rawLat = Number(data.latitude ?? data.lat);
  const rawLng = Number(data.longitude ?? data.lng ?? data.lon);
  const rawRadius = Number(data.radius_meter ?? data.radiusMeter ?? data.radius);

  return {
    id,
    nama:
      typeof data.nama === 'string'
        ? data.nama
        : typeof data.name === 'string'
          ? data.name
          : '',
    gedung:
      typeof data.gedung === 'string'
        ? data.gedung
        : typeof data.building === 'string'
          ? data.building
          : '',
    latitude: Number.isFinite(rawLat) ? rawLat : 0,
    longitude: Number.isFinite(rawLng) ? rawLng : 0,
    radius_meter: Number.isFinite(rawRadius) ? rawRadius : 0,
    managedByAslabId:
      typeof data.managedByAslabId === 'string' ? data.managedByAslabId : '',
    updated_at: (data.updated_at as FirestoreTimestamp | undefined) ?? null,
  };
}

/**
 * Listener real-time daftar Lab Tempat pada koleksi root `laboratorium`.
 */
export function subscribeLaboratories(
  onData: DataHandler<Laboratory[]>,
  onError?: ErrorHandler
): Unsubscribe {
  try {
    // Dengarkan seluruh ruang fisik pada koleksi root 'laboratorium', petakan tiap dokumen, lalu urutkan alfabetis (locale 'id').
    return onSnapshot(
      collection(db, 'laboratorium'),
      (snapshot) => {
        const labs = snapshot.docs
          .map((docSnap) => mapLaboratory(docSnap.id, docSnap.data()))
          .sort((a, b) => a.nama.localeCompare(b.nama, 'id'));
        onData(labs);
      },
      (error) => onError?.(getHumanReadableErrorMessage(error))
    );
  } catch (error) {
    onError?.(getHumanReadableErrorMessage(error));
    return () => {};
  }
}

export function subscribeLaboratory(
  labId: string,
  onData: (lab: Laboratory | null) => void,
  onError?: ErrorHandler
): Unsubscribe {
  try {
    // Listener real-time untuk satu dokumen ruang fisik lab; kirim null ke UI bila dokumen sudah dihapus.
    return onSnapshot(
      doc(db, 'laboratorium', labId),
      (snapshot) => {
        onData(snapshot.exists() ? mapLaboratory(snapshot.id, snapshot.data()) : null);
      },
      (error) => onError?.(getHumanReadableErrorMessage(error))
    );
  } catch (error) {
    onError?.(getHumanReadableErrorMessage(error));
    return () => {};
  }
}

function getFirstValidationError(errors: LaboratoryValidationErrors): string | undefined {
  // Ambil pesan error validasi pertama sesuai urutan tampilan field form saat melempar error di service.
  return (
    errors.nama ??
    errors.gedung ??
    errors.latitude ??
    errors.longitude ??
    errors.radius_meter
  );
}

export async function createLaboratory(
  input: LaboratoryFormInput,
  options?: { managedByAslabId?: string }
): Promise<string> {
  // Validasi ulang di lapisan service agar data koordinat GPS & radius yang masuk ke Firestore selalu bersih.
  const { errors, parsed } = validateLaboratoryInput(input);
  const firstError = getFirstValidationError(errors);
  if (firstError || !parsed) {
    throw new Error(firstError ?? 'Data lokasi lab tempat tidak valid.');
  }

  // Tetapkan UID Aslab penanggung jawab dari opsi atau sesi auth aktif; wajib ada untuk kepemilikan dokumen.
  const managedByAslabId =
    options?.managedByAslabId?.trim() || auth.currentUser?.uid || '';
  if (!managedByAslabId) {
    throw new Error('Sesi aslab tidak valid. Silakan masuk ulang.');
  }

  try {
    // Buat dokumen ruang fisik baru di koleksi 'laboratorium' (terpisah dari entitas kelas praktikum di 'practicums').
    const docRef = await addDoc(collection(db, 'laboratorium'), {
      nama: parsed.nama,
      gedung: parsed.gedung,
      latitude: parsed.latitude,
      longitude: parsed.longitude,
      radius_meter: parsed.radius_meter,
      managedByAslabId,
      updated_at: serverTimestamp(),
    });
    return docRef.id;
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

/**
 * Menggunakan `setDoc` penuh (tanpa merge) agar dokumen lama yang masih memiliki
 * field usang (`courseName`, `assistantIds`, dsb.) bersih dan lolos rule `hasOnly(...)`.
 */
export async function updateLaboratory(
  labId: string,
  input: LaboratoryFormInput,
  options?: { existing?: Laboratory; managedByAslabId?: string }
): Promise<void> {
  // Validasi ulang seluruh field ruang fisik sebelum menimpa dokumen di Firestore.
  const { errors, parsed } = validateLaboratoryInput(input);
  const firstError = getFirstValidationError(errors);
  if (firstError || !parsed) {
    throw new Error(firstError ?? 'Data lokasi lab tempat tidak valid.');
  }

  try {
    const docRef = doc(db, 'laboratorium', labId);
    // Pertahankan managedByAslabId dari dokumen lama (baca dari Firestore bila belum dikirim) agar kepemilikan tidak tertimpa.
    let existing = options?.existing;
    if (!existing) {
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        existing = mapLaboratory(snap.id, snap.data());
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

    // Tulis ulang seluruh dokumen dengan setDoc (tanpa merge) agar field usang non-ruang-fisik terhapus dan lolos skema ketat Rules.
    await setDoc(docRef, {
      nama: parsed.nama,
      gedung: parsed.gedung,
      latitude: parsed.latitude,
      longitude: parsed.longitude,
      radius_meter: parsed.radius_meter,
      managedByAslabId,
      updated_at: serverTimestamp(),
    });
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

export async function deleteLaboratory(labId: string): Promise<void> {
  try {
    // Hapus dokumen ruang fisik laboratorium berdasarkan ID; tidak menghapus kelas praktikum secara cascade.
    await deleteDoc(doc(db, 'laboratorium', labId));
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

/**
 * Mencari akun terdaftar berperan `praktikan` atau `asisten`
 * berdasarkan NIM/NIP atau email dengan query sempit (limit <= 20).
 */
export async function searchUsersByRoleForLab(
  role: 'praktikan' | 'asisten',
  keyword: string
): Promise<UserProfile[]> {
  const trimmed = keyword.trim();
  if (!trimmed) {
    return [];
  }

  try {
    const usersCol = collection(db, 'users');
    // Deteksi mode pencarian otomatis: filter email bila mengandung '@', atau identifier (NIM/NIP) selain itu, dibatasi 20 hasil agar hemat kuota.
    const q = trimmed.includes('@')
      ? query(
          usersCol,
          where('role', '==', role),
          where('email', '==', trimmed.toLowerCase()),
          limit(20)
        )
      : query(
          usersCol,
          where('role', '==', role),
          where('identifier', '==', trimmed),
          limit(20)
        );

    const snap = await getDocs(q);
    const results: UserProfile[] = [];

    // Saring ulang role sebagai pengaman klien, lalu urutkan hasil pencarian alfabetis berdasarkan nama.
    snap.forEach((docSnap) => {
      const data = docSnap.data();
      if (data.role !== role) {
        return;
      }
      results.push({
        uid: docSnap.id,
        name: typeof data.name === 'string' ? data.name : '',
        identifier: typeof data.identifier === 'string' ? data.identifier : '',
        email: typeof data.email === 'string' ? data.email : '',
        role,
      });
    });

    return results.sort((a, b) => a.name.localeCompare(b.name, 'id'));
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

/**
 * Menghitung jumlah sesi pada praktikum yang diampu oleh asisten ini (`assistantId`)
 * yang memiliki field `lab_id == labId`.
 */
export async function getLaboratoryOwnedSessionUsageCount(
  labId: string,
  assistantId: string
): Promise<number> {
  try {
    // Ambil semua kelas praktikum yang diampu asisten ini terlebih dahulu karena subkoleksi sessions berada di bawah tiap practicumId.
    const practicumsSnap = await getDocs(
      query(collection(db, 'practicums'), where('assistantId', '==', assistantId))
    );

    if (practicumsSnap.empty) {
      return 0;
    }

    // Hitung secara paralel jumlah sesi pada tiap praktikum yang merujuk ruang fisik lab_id ini (untuk peringatan sebelum menghapus lab).
    const counts = await Promise.all(
      practicumsSnap.docs.map(async (practicumDoc) => {
        const sessionsSnap = await getDocs(
          query(
            collection(db, 'practicums', practicumDoc.id, 'sessions'),
            where('lab_id', '==', labId)
          )
        );
        return sessionsSnap.size;
      })
    );

    return counts.reduce((sum, count) => sum + count, 0);
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}
