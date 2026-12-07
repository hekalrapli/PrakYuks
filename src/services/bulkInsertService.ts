/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 6: BULK INSERT CSV & STAGING REVIEW (ASLAB)]
 * Peran File     : Validasi per baris & batch commit terpisah untuk 3 jenis impor CSV:
 *                  (1) Lab Praktikum (practicums), (2) Praktikan (studentIds),
 *                  dan (3) Asprak (assistantIds).
 * Alur Utama     :
 *   1. Parser CSV (src/lib/bulk-parser.ts) mengubah file menjadi list staging yang bisa
 *      diedit, dipilih accept/deny per baris oleh Aslab sebelum disimpan.
 *   2. validateBulkLabRows() / validateBulkMemberRows() memverifikasi kolom, duplikasi,
 *      serta lookup akun user (konkurensi 8 + cache).
 *   3. commitBulkLabs() / commitBulkMembers() memecah writeBatch per 400 dokumen
 *      (BULK_WRITE_BATCH_LIMIT, aman di bawah batas Firestore 500 operasi/batch).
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
  where,
  writeBatch,
  type DocumentData,
} from 'firebase/firestore';

import { validateLabRowData, validateMemberRowData } from '@/lib/bulk-parser';
import { getHumanReadableErrorMessage } from './errorHandler';
import { auth, db } from './firebase';
import {
  resolveAssistantDisplayName,
  validatePracticumFormInput,
} from './practicumService';
import { mapPracticum } from './scheduleService';
import type {
  BulkLabRowData,
  BulkMemberRowData,
  BulkRowItem,
  Practicum,
} from '@/types/attendance';
import type { UserProfile } from '@/types/auth';

export const BULK_WRITE_BATCH_LIMIT = 400;
const USER_LOOKUP_CONCURRENCY = 8;

export interface BulkCommitSummary {
  savedCount: number;
  skippedCount: number;
  failedCount: number;
  errorMessages: string[];
  savedRowIds: string[];
}

export interface MemberLookupCache {
  roleKey: string;
  targetByEmail: Map<string, UserProfile | null>;
  targetById: Map<string, UserProfile | null>;
  oppositeByEmail: Map<string, UserProfile | null>;
  oppositeById: Map<string, UserProfile | null>;
  nameByUid: Map<string, string>;
}

export function createMemberLookupCache(
  kind: 'praktikan' | 'asprak'
): MemberLookupCache {
  return {
    roleKey: kind,
    targetByEmail: new Map(),
    targetById: new Map(),
    oppositeByEmail: new Map(),
    oppositeById: new Map(),
    nameByUid: new Map(),
  };
}

function hasRowErrors<T>(row: BulkRowItem<T>): boolean {
  return Object.values(row.errors).some((msg) => Boolean(msg));
}

function practicumDuplicateKey(name: string, className: string): string {
  return `${name.trim().toLowerCase()}::${className.trim().toLowerCase()}`;
}

/**
 * Memvalidasi seluruh baris Bulk Lab Praktikum terhadap aturan field & duplikasi
 * `(nama + kelas)` pada mata kuliah yang sama maupun duplikasi antar baris staging.
 */
export function validateBulkLabRows(
  rows: BulkRowItem<BulkLabRowData>[],
  courseName: string,
  existingPracticums: Practicum[]
): BulkRowItem<BulkLabRowData>[] {
  const normalizedCourse = courseName.trim().toLowerCase();
  const existingKeys = new Set(
    existingPracticums
      .filter((prac) => prac.courseName.trim().toLowerCase() === normalizedCourse)
      .map((prac) => practicumDuplicateKey(prac.name, prac.className))
  );

  const seenStagingKeys = new Set<string>();

  return rows.map((row) => {
    const data: BulkLabRowData = {
      nama: row.data.nama.trim(),
      kelas: row.data.kelas.trim(),
      grace_period_minutes: row.data.grace_period_minutes.trim(),
      late_fine_amount: row.data.late_fine_amount.trim(),
    };

    const errors = validateLabRowData(data);
    const dupKey = practicumDuplicateKey(data.nama, data.kelas);

    if (!errors.nama && !errors.kelas && data.nama && data.kelas) {
      if (existingKeys.has(dupKey)) {
        errors.nama = `Lab praktikum "${data.nama} (${data.kelas})" sudah ada untuk mata kuliah ini.`;
      } else if (row.decision !== 'denied') {
        if (seenStagingKeys.has(dupKey)) {
          errors.nama = `Duplikat "${data.nama} (${data.kelas})" pada file ini.`;
        } else {
          seenStagingKeys.add(dupKey);
        }
      }
    }

    const valid = Object.keys(errors).length === 0;
    const nextDecision = !valid && row.decision === 'accepted' ? 'pending' : row.decision;

    return {
      ...row,
      data,
      errors,
      decision: nextDecision,
      statusNote: valid ? 'Siap diterima untuk mata kuliah ini' : undefined,
    };
  });
}

function mapMatchedUser(id: string, data: DocumentData): UserProfile | null {
  if (
    data.role !== 'praktikan' &&
    data.role !== 'asisten' &&
    data.role !== 'aslab'
  ) {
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

async function queryUserByField(
  role: 'praktikan' | 'asisten',
  field: 'email' | 'identifier',
  value: string
): Promise<UserProfile | null> {
  const q = query(
    collection(db, 'users'),
    where('role', '==', role),
    where(field, '==', value),
    limit(5)
  );
  const snap = await getDocs(q);
  for (const docSnap of snap.docs) {
    const mapped = mapMatchedUser(docSnap.id, docSnap.data());
    if (mapped) {
      return mapped;
    }
  }
  return null;
}

async function runLimited<T>(
  tasks: (() => Promise<T>)[],
  concurrency = USER_LOOKUP_CONCURRENCY
): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let cursor = 0;

  async function worker() {
    while (cursor < tasks.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await tasks[idx]();
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, tasks.length) },
    () => worker()
  );
  await Promise.all(workers);
  return results;
}

/**
 * Memvalidasi baris Bulk Praktikan atau Bulk Asprak terhadap koleksi `users`
 * (cek keberadaan akun & kesesuaian role), duplikasi di Lab Praktikum tujuan,
 * dan duplikasi antar baris.
 */
export async function validateBulkMemberRows(
  kind: 'praktikan' | 'asprak',
  rows: BulkRowItem<BulkMemberRowData>[],
  targetPracticum: Practicum,
  lookupCache?: MemberLookupCache
): Promise<BulkRowItem<BulkMemberRowData>[]> {
  const targetRole: 'praktikan' | 'asisten' =
    kind === 'praktikan' ? 'praktikan' : 'asisten';
  const oppositeRole: 'praktikan' | 'asisten' =
    kind === 'praktikan' ? 'asisten' : 'praktikan';
  const idLabel = kind === 'praktikan' ? 'NIM' : 'NIP';
  const roleLabel = kind === 'praktikan' ? 'Praktikan' : 'Asprak (asisten)';
  const oppositeLabel = kind === 'praktikan' ? 'Asprak (asisten)' : 'Praktikan';

  const existingIds = new Set(
    kind === 'praktikan' ? targetPracticum.studentIds : targetPracticum.assistantIds
  );

  const normalizedRows = rows.map((row) => {
    const data: BulkMemberRowData = {
      identifier: row.data.identifier.trim(),
      email: row.data.email.trim().toLowerCase(),
      nama: row.data.nama.trim(),
    };
    const errors = validateMemberRowData(kind, data);
    return { row, data, errors };
  });

  const uniqueEmails = new Set<string>();
  const uniqueIdentifiers = new Set<string>();

  normalizedRows.forEach(({ data, errors }) => {
    if (data.email && !errors.email) uniqueEmails.add(data.email);
    if (data.identifier && !errors.identifier) uniqueIdentifiers.add(data.identifier);
  });

  const cache =
    lookupCache && lookupCache.roleKey === kind
      ? lookupCache
      : createMemberLookupCache(kind);

  const uncachedEmails = Array.from(uniqueEmails).filter(
    (email) => !cache.targetByEmail.has(email)
  );
  const uncachedIds = Array.from(uniqueIdentifiers).filter(
    (identifier) => !cache.targetById.has(identifier)
  );

  if (uncachedEmails.length > 0 || uncachedIds.length > 0) {
    try {
      await runLimited([
        ...uncachedEmails.map((email) => async () => {
          const user = await queryUserByField(targetRole, 'email', email);
          cache.targetByEmail.set(email, user);
          if (user?.name) {
            cache.nameByUid.set(user.uid, user.name);
          }
          if (!user) {
            const other = await queryUserByField(oppositeRole, 'email', email);
            cache.oppositeByEmail.set(email, other);
          } else {
            cache.oppositeByEmail.set(email, null);
          }
        }),
        ...uncachedIds.map((identifier) => async () => {
          const user = await queryUserByField(targetRole, 'identifier', identifier);
          cache.targetById.set(identifier, user);
          if (user?.name) {
            cache.nameByUid.set(user.uid, user.name);
          }
          if (!user) {
            const other = await queryUserByField(oppositeRole, 'identifier', identifier);
            cache.oppositeById.set(identifier, other);
          } else {
            cache.oppositeById.set(identifier, null);
          }
        }),
      ]);
    } catch (error) {
      throw new Error(getHumanReadableErrorMessage(error));
    }
  }

  const seenUids = new Set<string>();

  return normalizedRows.map(({ row, data, errors }) => {
    let matchedUserId: string | undefined;
    let statusNote: string | undefined;

    if (!errors.identifier && !errors.email) {
      const matchFromId = data.identifier
        ? (cache.targetById.get(data.identifier) ?? undefined)
        : undefined;
      const matchFromEmail = data.email
        ? (cache.targetByEmail.get(data.email) ?? undefined)
        : undefined;
      const wrongRoleFromId = data.identifier
        ? (cache.oppositeById.get(data.identifier) ?? undefined)
        : undefined;
      const wrongRoleFromEmail = data.email
        ? (cache.oppositeByEmail.get(data.email) ?? undefined)
        : undefined;

      if (matchFromId && matchFromEmail && matchFromId.uid !== matchFromEmail.uid) {
        errors.email = `${idLabel} dan email mengarah ke akun yang berbeda.`;
      } else if (wrongRoleFromId && !matchFromId) {
        errors.identifier = `Akun terdaftar sebagai ${oppositeLabel}, bukan ${roleLabel}.`;
      } else if (wrongRoleFromEmail && !matchFromEmail) {
        errors.email = `Akun terdaftar sebagai ${oppositeLabel}, bukan ${roleLabel}.`;
      } else {
        const matched = matchFromId ?? matchFromEmail;
        if (!matched) {
          const keyLabel =
            data.identifier && data.email
              ? `${idLabel} atau email`
              : data.identifier
                ? idLabel
                : 'email';
          errors.identifier = `Akun ${roleLabel} dengan ${keyLabel} tersebut belum terdaftar.`;
        } else if (
          data.email &&
          matched.email.toLowerCase() !== data.email &&
          !matchFromEmail
        ) {
          errors.email = `Email tidak cocok dengan akun pemilik ${idLabel} (${matched.email}).`;
        } else {
          matchedUserId = matched.uid;
          cache.nameByUid.set(matched.uid, matched.name);
          statusNote = `Akun cocok: ${matched.name} (${matched.identifier})`;

          if (existingIds.has(matched.uid)) {
            const dupField: keyof BulkMemberRowData = data.identifier
              ? 'identifier'
              : 'email';
            errors[dupField] = 'Sudah terdaftar di lab praktikum tujuan.';
          } else if (row.decision !== 'denied') {
            if (seenUids.has(matched.uid)) {
              const dupField: keyof BulkMemberRowData = data.identifier
                ? 'identifier'
                : 'email';
              errors[dupField] = 'Duplikat akun pada daftar import ini.';
            } else {
              seenUids.add(matched.uid);
            }
          }
        }
      }
    }

    const valid = Object.keys(errors).length === 0 && Boolean(matchedUserId);
    const nextDecision =
      !valid && row.decision === 'accepted' ? 'pending' : row.decision;

    return {
      ...row,
      data,
      errors,
      matchedUserId,
      statusNote,
      decision: nextDecision,
    };
  });
}

/**
 * Menyimpan seluruh baris Lab Praktikum berstatus `accepted` dan valid ke koleksi
 * `practicums` menggunakan `writeBatch`.
 */
export async function commitBulkLabs(params: {
  courseName: string;
  defaultLabId?: string;
  rows: BulkRowItem<BulkLabRowData>[];
  managedByAslabId?: string;
}): Promise<BulkCommitSummary> {
  const courseName = params.courseName.trim();
  if (!courseName) {
    throw new Error('Mata kuliah wajib diisi sebelum menyimpan lab praktikum.');
  }

  const managedByAslabId =
    params.managedByAslabId?.trim() || auth.currentUser?.uid || '';
  if (!managedByAslabId) {
    throw new Error('Sesi aslab tidak valid. Silakan masuk ulang.');
  }

  const acceptedRows = params.rows.filter(
    (row) => row.decision === 'accepted' && !hasRowErrors(row)
  );
  const skippedCount = params.rows.length - acceptedRows.length;

  if (acceptedRows.length === 0) {
    return {
      savedCount: 0,
      skippedCount,
      failedCount: 0,
      errorMessages: ['Tidak ada baris valid berstatus Diterima untuk disimpan.'],
      savedRowIds: [],
    };
  }

  let savedCount = 0;
  let failedCount = 0;
  const errorMessages: string[] = [];
  const savedRowIds: string[] = [];
  const defaultLabId = params.defaultLabId?.trim() ?? '';

  for (let i = 0; i < acceptedRows.length; i += BULK_WRITE_BATCH_LIMIT) {
    const chunk = acceptedRows.slice(i, i + BULK_WRITE_BATCH_LIMIT);
    const batch = writeBatch(db);
    const preparedIds: string[] = [];
    let chunkInvalid = false;

    for (const row of chunk) {
      const { parsed } = validatePracticumFormInput({
        courseName,
        name: row.data.nama,
        className: row.data.kelas,
        labId: defaultLabId,
        gracePeriodMinutes: row.data.grace_period_minutes,
        lateFineAmount: row.data.late_fine_amount,
      });

      if (!parsed) {
        chunkInvalid = true;
        failedCount += chunk.length;
        errorMessages.push(
          `Baris #${row.rowNumber} (${row.data.nama || 'tanpa nama'}) tidak lolos validasi.`
        );
        break;
      }

      const ref = doc(collection(db, 'practicums'));
      batch.set(ref, {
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
      preparedIds.push(row.rowId);
    }

    if (chunkInvalid) {
      continue;
    }

    try {
      await batch.commit();
      savedCount += chunk.length;
      savedRowIds.push(...preparedIds);
    } catch (error) {
      failedCount += chunk.length;
      errorMessages.push(getHumanReadableErrorMessage(error));
    }
  }

  return {
    savedCount,
    skippedCount,
    failedCount,
    errorMessages,
    savedRowIds,
  };
}

/**
 * Menyimpan baris anggota (`praktikan` atau `asprak`) berstatus `accepted` dan valid
 * langsung ke Lab Praktikum tujuan (`practicums/{practicumId}`).
 */
export async function commitBulkMembers(params: {
  kind: 'praktikan' | 'asprak';
  practicumId: string;
  rows: BulkRowItem<BulkMemberRowData>[];
  knownNames?: Map<string, string>;
}): Promise<BulkCommitSummary> {
  const acceptedRows = params.rows.filter(
    (row) =>
      row.decision === 'accepted' &&
      !hasRowErrors(row) &&
      Boolean(row.matchedUserId)
  );
  const skippedCount = params.rows.length - acceptedRows.length;

  if (acceptedRows.length === 0) {
    return {
      savedCount: 0,
      skippedCount,
      failedCount: 0,
      errorMessages: ['Tidak ada baris valid berstatus Diterima untuk disimpan.'],
      savedRowIds: [],
    };
  }

  try {
    const practicumRef = doc(db, 'practicums', params.practicumId);
    const snap = await getDoc(practicumRef);
    if (!snap.exists()) {
      throw new Error('Lab praktikum tujuan tidak ditemukan.');
    }

    const practicum = mapPracticum(snap.id, snap.data());
    const currentList =
      params.kind === 'praktikan'
        ? [...practicum.studentIds]
        : [...practicum.assistantIds];
    const currentSet = new Set(currentList);
    const savedRowIds: string[] = [];
    let addedCount = 0;

    acceptedRows.forEach((row) => {
      const uid = row.matchedUserId;
      if (!uid) return;
      if (!currentSet.has(uid)) {
        currentSet.add(uid);
        currentList.push(uid);
        addedCount += 1;
      }
      savedRowIds.push(row.rowId);
    });

    if (addedCount > 0) {
      const batch = writeBatch(db);
      if (params.kind === 'praktikan') {
        batch.update(practicumRef, {
          studentIds: currentList,
          updatedAt: serverTimestamp(),
        });
      } else {
        const assistantName = await resolveAssistantDisplayName(
          currentList,
          params.knownNames
        );
        batch.update(practicumRef, {
          assistantIds: currentList,
          assistantId: currentList[0] ?? '',
          assistantName,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    return {
      savedCount: addedCount,
      skippedCount,
      failedCount: 0,
      errorMessages: [],
      savedRowIds,
    };
  } catch (error) {
    return {
      savedCount: 0,
      skippedCount,
      failedCount: acceptedRows.length,
      errorMessages: [getHumanReadableErrorMessage(error)],
      savedRowIds: [],
    };
  }
}
