/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 6: TRANSFER ANGGOTA & PENANGGUNG JAWAB LAB (ASLAB)]
 * Peran File     : Memindahkan praktikan (studentIds) atau asprak (assistantIds) antar
 *                  Lab Praktikum secara atomik lewat writeBatch (transferLabMembers), serta
 *                  mengalihkan penanggung jawab Aslab (reassignLabManager mengubah
 *                  managedByAslabId) tanpa memindahkan jadwal/subkoleksi sessions.
 * ============================================================================
 */
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';

import type { UserProfile } from '@/types/auth';
import { getHumanReadableErrorMessage } from './errorHandler';
import { db } from './firebase';
import { resolveAssistantDisplayName } from './practicumService';
import { mapPracticum } from './scheduleService';

export type TransferMemberKind = 'praktikan' | 'asprak';

export interface TransferPracticumMembersParams {
  kind: TransferMemberKind;
  sourcePracticumId: string;
  targetPracticumId: string;
  memberUids: string[];
}

export interface TransferPracticumMembersResult {
  movedCount: number;
  alreadyInTargetCount: number;
  sourceName: string;
  targetName: string;
}

const USER_FETCH_CONCURRENCY = 8;

function mapUserProfileDoc(uid: string, data: DocumentData): UserProfile | null {
  // Pastikan hanya dokumen user dengan role yang dikenali sistem yang dipetakan ke UserProfile.
  if (
    data.role !== 'praktikan' &&
    data.role !== 'asisten' &&
    data.role !== 'aslab'
  ) {
    return null;
  }

  return {
    uid,
    name: typeof data.name === 'string' ? data.name : '',
    identifier: typeof data.identifier === 'string' ? data.identifier : '',
    email: typeof data.email === 'string' ? data.email : '',
    role: data.role,
  };
}

async function runWithConcurrency<T>(
  tasks: (() => Promise<T>)[],
  concurrency = USER_FETCH_CONCURRENCY
): Promise<T[]> {
  if (tasks.length === 0) {
    return [];
  }

  // Siapkan array hasil terurut dan cursor bersama agar tiap worker mengambil tugas tanpa bentrok.
  const results: T[] = new Array(tasks.length);
  let cursor = 0;

  // Jalankan maksimal N worker (default 8) secara paralel untuk membatasi jumlah baca Firestore bersamaan.
  async function worker() {
    while (cursor < tasks.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await tasks[index]();
    }
  }

  const workerCount = Math.min(concurrency, tasks.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

/**
 * Mengambil profil pengguna untuk daftar UID tertentu (untuk tampilan Detail & Transfer).
 * Dokumen yang tidak ada atau gagal dibaca dilewati agar daftar tetap tampil.
 */
export async function fetchUsersByIds(
  uids: string[]
): Promise<Map<string, UserProfile>> {
  // Bersihkan spasi dan hilangkan duplikasi UID agar setiap dokumen user hanya dibaca sekali.
  const uniqueUids = Array.from(
    new Set(uids.map((uid) => uid.trim()).filter(Boolean))
  );
  const profiles = new Map<string, UserProfile>();

  if (uniqueUids.length === 0) {
    return profiles;
  }

  // Ambil dokumen profil secara paralel terbatas (konkurensi 8) dan simpan yang valid ke Map hasil.
  await runWithConcurrency(
    uniqueUids.map((uid) => async () => {
      try {
        const snap = await getDoc(doc(db, 'users', uid));
        if (!snap.exists()) {
          return;
        }
        const mapped = mapUserProfileDoc(snap.id, snap.data());
        if (mapped) {
          profiles.set(uid, mapped);
        }
      } catch {
        // Abaikan profil individual yang tidak dapat dibaca agar UI tetap jalan.
      }
    })
  );

  return profiles;
}

/**
 * Mengambil daftar akun terdaftar berperan `aslab` (limit <= 50 sesuai Security Rules)
 * untuk kebutuhan pengalihan penanggung jawab Lab Praktikum.
 */
export async function fetchAslabUsers(): Promise<UserProfile[]> {
  try {
    // Query akun ber-role 'aslab' dengan batas limit(50) sesuai aturan keamanan (Security Rules) Firestore.
    const snap = await getDocs(
      query(collection(db, 'users'), where('role', '==', 'aslab'), limit(50))
    );
    // Petakan profil Aslab yang valid lalu urutkan berdasarkan nama secara alfabetis (lokal Indonesia).
    const list: UserProfile[] = [];
    snap.forEach((docSnap) => {
      const mapped = mapUserProfileDoc(docSnap.id, docSnap.data());
      if (mapped && mapped.role === 'aslab') {
        list.push(mapped);
      }
    });
    return list.sort((a, b) => a.name.localeCompare(b.name, 'id'));
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

/**
 * FR-S4-P1-05: Memindahkan praktikan (`studentIds`) atau asprak (`assistantIds`)
 * dari satu Lab Praktikum ke Lab Praktikum lainnya secara atomik via `writeBatch`.
 *
 * Jadwal dan subkoleksi `sessions` pada kedua Lab Praktikum TIDAK dipindahkan.
 */
export async function transferLabMembers(
  params: TransferPracticumMembersParams
): Promise<TransferPracticumMembersResult> {
  // Validasi input dasar: lab asal & tujuan wajib terisi, tidak boleh sama, dan minimal ada 1 anggota dipilih.
  const sourcePracticumId = params.sourcePracticumId.trim();
  const targetPracticumId = params.targetPracticumId.trim();
  const uniqueMemberUids = Array.from(
    new Set(params.memberUids.map((uid) => uid.trim()).filter(Boolean))
  );

  if (!sourcePracticumId || !targetPracticumId) {
    throw new Error('Lab praktikum asal dan tujuan wajib dipilih.');
  }
  if (sourcePracticumId === targetPracticumId) {
    throw new Error('Lab praktikum tujuan tidak boleh sama dengan asal.');
  }
  if (uniqueMemberUids.length === 0) {
    throw new Error(
      params.kind === 'praktikan'
        ? 'Pilih minimal satu praktikan untuk dipindahkan.'
        : 'Pilih minimal satu asprak untuk dipindahkan.'
    );
  }

  try {
    // Baca dokumen lab asal dan tujuan secara paralel untuk memastikan keduanya masih ada dan datanya terbaru.
    const sourceRef = doc(db, 'practicums', sourcePracticumId);
    const targetRef = doc(db, 'practicums', targetPracticumId);
    const [sourceSnap, targetSnap] = await Promise.all([
      getDoc(sourceRef),
      getDoc(targetRef),
    ]);

    if (!sourceSnap.exists()) {
      throw new Error('Lab praktikum asal tidak ditemukan.');
    }
    if (!targetSnap.exists()) {
      throw new Error('Lab praktikum tujuan tidak ditemukan.');
    }

    // Pilih array anggota sesuai jenis transfer (studentIds/assistantIds) dan saring hanya UID yang masih ada di lab asal.
    const sourcePrac = mapPracticum(sourceSnap.id, sourceSnap.data());
    const targetPrac = mapPracticum(targetSnap.id, targetSnap.data());

    const sourceList =
      params.kind === 'praktikan' ? sourcePrac.studentIds : sourcePrac.assistantIds;
    const targetList =
      params.kind === 'praktikan' ? targetPrac.studentIds : targetPrac.assistantIds;

    const sourceSet = new Set(sourceList);
    const movableUids = uniqueMemberUids.filter((uid) => sourceSet.has(uid));

    if (movableUids.length === 0) {
      throw new Error(
        params.kind === 'praktikan'
          ? 'Praktikan yang dipilih sudah tidak berada di lab praktikum asal.'
          : 'Asprak yang dipilih sudah tidak berada di lab praktikum asal.'
      );
    }

    // Susun daftar anggota baru: keluarkan UID dari lab asal dan tambahkan ke lab tujuan tanpa duplikasi.
    const movableSet = new Set(movableUids);
    const nextSourceList = sourceList.filter((uid) => !movableSet.has(uid));

    const targetSet = new Set(targetList);
    const nextTargetList = [...targetList];
    let alreadyInTargetCount = 0;

    movableUids.forEach((uid) => {
      if (targetSet.has(uid)) {
        alreadyInTargetCount += 1;
      } else {
        targetSet.add(uid);
        nextTargetList.push(uid);
      }
    });

    // Perbarui kedua dokumen lab secara atomik via writeBatch agar transfer tidak pernah setengah jalan
    // (jadwal dan subkoleksi sessions sengaja tidak ikut dipindahkan).
    const batch = writeBatch(db);
    if (params.kind === 'praktikan') {
      batch.update(sourceRef, {
        studentIds: nextSourceList,
        updatedAt: serverTimestamp(),
      });
      batch.update(targetRef, {
        studentIds: nextTargetList,
        updatedAt: serverTimestamp(),
      });
    } else {
      // Khusus asprak, hitung ulang label assistantName dan assistantId utama pada lab asal maupun tujuan.
      const [sourceAssistantName, targetAssistantName] = await Promise.all([
        resolveAssistantDisplayName(nextSourceList),
        resolveAssistantDisplayName(nextTargetList),
      ]);
      batch.update(sourceRef, {
        assistantIds: nextSourceList,
        assistantId: nextSourceList[0] ?? '',
        assistantName: sourceAssistantName,
        updatedAt: serverTimestamp(),
      });
      batch.update(targetRef, {
        assistantIds: nextTargetList,
        assistantId: nextTargetList[0] ?? '',
        assistantName: targetAssistantName,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();

    // Bentuk label nama lab yang mudah dibaca lalu kembalikan ringkasan jumlah anggota yang dipindahkan.
    const sourceLabel = sourcePrac.className
      ? `${sourcePrac.name} (${sourcePrac.className})`
      : sourcePrac.name;
    const targetLabel = targetPrac.className
      ? `${targetPrac.name} (${targetPrac.className})`
      : targetPrac.name;

    return {
      movedCount: movableUids.length,
      alreadyInTargetCount,
      sourceName: sourceLabel,
      targetName: targetLabel,
    };
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}

/**
 * FR-S4-P1-05: Mengalihkan penanggung jawab Aslab (`managedByAslabId`) pada suatu
 * Lab Praktikum ke akun Aslab lain tanpa mengubah jadwal/sesi praktikum.
 */
export async function reassignLabManager(params: {
  practicumId: string;
  nextAslabUid: string;
}): Promise<{ practicumName: string }> {
  // Pastikan ID lab praktikum dan UID Aslab pengganti sudah terisi sebelum membaca Firestore.
  const practicumId = params.practicumId.trim();
  const nextAslabUid = params.nextAslabUid.trim();

  if (!practicumId || !nextAslabUid) {
    throw new Error('Lab praktikum dan aslab pengganti wajib dipilih.');
  }

  try {
    // Baca dokumen lab dan akun tujuan secara paralel untuk verifikasi keberadaan lab, role 'aslab', dan mencegah pindah ke orang yang sama.
    const pracRef = doc(db, 'practicums', practicumId);
    const [pracSnap, aslabSnap] = await Promise.all([
      getDoc(pracRef),
      getDoc(doc(db, 'users', nextAslabUid)),
    ]);

    if (!pracSnap.exists()) {
      throw new Error('Lab praktikum tidak ditemukan.');
    }
    if (!aslabSnap.exists() || aslabSnap.data()?.role !== 'aslab') {
      throw new Error('Akun tujuan bukan Asisten Laboratorium (Aslab) yang valid.');
    }

    const prac = mapPracticum(pracSnap.id, pracSnap.data());
    if (prac.managedByAslabId === nextAslabUid) {
      throw new Error('Aslab tersebut sudah menjadi penanggung jawab lab praktikum ini.');
    }

    // Perbarui hanya field managedByAslabId & updatedAt tanpa menyentuh anggota maupun jadwal/sesi praktikum.
    await updateDoc(pracRef, {
      managedByAslabId: nextAslabUid,
      updatedAt: serverTimestamp(),
    });

    return {
      practicumName: prac.className ? `${prac.name} (${prac.className})` : prac.name,
    };
  } catch (error) {
    throw new Error(getHumanReadableErrorMessage(error));
  }
}
