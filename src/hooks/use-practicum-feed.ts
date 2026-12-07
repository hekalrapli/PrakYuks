/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 2: HOOK FEED JADWAL REAL-TIME]
 * Peran File     : Hook tunggal (usePracticumFeed) yang memasok daftar praktikum & sesi
 *                  sesuai peran (praktikan, asisten, aslab) secara real-time.
 * Terhubung ke   : Tab Jadwal Praktikan/Asprak, Form Sesi, dan Peta Laboratorium.
 * Alur Utama     :
 *   1. Subscribe daftar practicums sesuai peran via scheduleService.
 *   2. Untuk setiap practicumId, buka listener subscribePracticumSessions secara paralel.
 *   3. Gabungkan dan urutkan seluruh sesi dengan compareSessions().
 *   4. Jika peran asisten, panggil autoCloseOverdueSessions() untuk sesi lewat tanggal.
 * ============================================================================
 */
import { useCallback, useEffect, useMemo, useState } from 'react';

import { compareSessions } from '../lib/session-date';
import {
  autoCloseOverdueSessions,
  subscribeAllPracticums,
  subscribeAsistenPracticums,
  subscribePraktikanPracticums,
  subscribePracticumSessions,
} from '../services/scheduleService';
import type { Practicum, Session, UserRole } from '../types/attendance';

interface PracticumState {
  key: string;
  practicums: Practicum[];
  error: string | null;
}

interface SessionState {
  key: string;
  byPracticum: Record<string, Session[]>;
  error: string | null;
}

const EMPTY_SESSIONS: Record<string, Session[]> = {};

/**
 * Sumber jadwal tunggal untuk semua peran:
 * - aslab: seluruh praktikum (`subscribeAllPracticums`) untuk Maps & monitoring
 * - asisten: praktikum yang ia ampu (`assistantIds` array-contains uid / `assistantId == uid`)
 * - praktikan: hanya praktikum yang memuat uid di `studentIds`
 *
 * `refresh` mempertahankan data yang sudah tampil (tidak diganti skeleton)
 * dan hanya memicu ulang listener Firestore.
 */
export function usePracticumFeed(role: UserRole, userId?: string) {
  const [practicumAttempt, setPracticumAttempt] = useState(0);
  const [practicumState, setPracticumState] = useState<PracticumState | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // Ikat state ke kunci role|userId agar data akun lama tidak sempat muncul saat berpindah akun/peran.
  const practicumKey = `${role}|${userId ?? ''}`;

  // Langkah 1: Pasang listener onSnapshot daftar praktikum sesuai peran pengguna aktif.
  useEffect(() => {
    if (!userId) {
      return;
    }

    const handleData = (data: Practicum[]) => {
      setPracticumState({ key: practicumKey, practicums: data, error: null });
      setRefreshing(false);
    };
    const handleError = (message: string) => {
      setPracticumState({ key: practicumKey, practicums: [], error: message });
      setRefreshing(false);
    };

    // Aslab berhak melihat semua praktikum untuk pemetaan lab & monitoring lintas kelas.
    if (role === 'aslab') {
      return subscribeAllPracticums(handleData, handleError);
    }

    // Asisten hanya mendengarkan praktikum yang diampu (termasuk fallback assistantId lama), sedangkan Praktikan hanya yang memuat uid di studentIds.
    return role === 'asisten'
      ? subscribeAsistenPracticums(userId, handleData, handleError)
      : subscribePraktikanPracticums(userId, handleData, handleError);
  }, [role, userId, practicumAttempt, practicumKey]);

  // Validasi kecocokan key agar status loading otomatis aktif bila role/userId baru saja berubah.
  const loadedPracticums = practicumState?.key === practicumKey ? practicumState : null;
  const practicums = useMemo(
    () => loadedPracticums?.practicums ?? [],
    [loadedPracticums]
  );
  const practicumsLoading = Boolean(userId) && !loadedPracticums;
  const practicumsError = loadedPracticums?.error ?? null;

  // Buat kunci stabil berisi ID praktikum terurut agar perubahan metadata praktikum tidak membongkar-pasang listener sesi.
  const practicumIdsKey = useMemo(
    () =>
      practicums
        .map((practicum) => practicum.id)
        .sort()
        .join('|'),
    [practicums]
  );

  const [sessionsAttempt, setSessionsAttempt] = useState(0);
  const [sessionState, setSessionState] = useState<SessionState | null>(null);

  // Langkah 2: Buka listener subkoleksi sessions secara paralel untuk setiap praktikum yang diterima.
  useEffect(() => {
    const ids = practicumIdsKey ? practicumIdsKey.split('|') : [];

    if (ids.length === 0) {
      return;
    }

    // Tahan render state awal sampai semua listener praktikum mengirim snapshot pertamanya agar daftar tidak berkedip parsial.
    const pendingFirstEmit = new Set(ids);
    const collected: Record<string, Session[]> = {};

    const unsubscribes = ids.map((practicumId) =>
      subscribePracticumSessions(
        practicumId,
        (sessionList) => {
          collected[practicumId] = sessionList;
          pendingFirstEmit.delete(practicumId);

          if (pendingFirstEmit.size === 0) {
            setSessionState({
              key: practicumIdsKey,
              byPracticum: { ...collected },
              error: null,
            });
            setRefreshing(false);
          }
        },
        (message) => {
          setSessionState({
            key: practicumIdsKey,
            byPracticum: { ...collected },
            error: message,
          });
          setRefreshing(false);
        }
      )
    );

    // Lepas seluruh listener Firestore saat daftar praktikum berubah atau komponen unmount untuk mencegah memory leak.
    return () => {
      unsubscribes.forEach((unsubscribe) => unsubscribe());
    };
  }, [practicumIdsKey, sessionsAttempt]);

  const loadedSessions = sessionState?.key === practicumIdsKey ? sessionState : null;
  const sessionsByPracticum = loadedSessions?.byPracticum ?? EMPTY_SESSIONS;
  const sessionsLoading = practicumIdsKey.length > 0 && !loadedSessions;
  const sessionsError = loadedSessions?.error ?? null;

  // Langkah 3: Gabungkan seluruh sesi lintas praktikum menjadi satu daftar terurut kronologis.
  const sessions = useMemo(() => {
    const list: Session[] = [];
    Object.values(sessionsByPracticum).forEach((items) => list.push(...items));
    return list.sort(compareSessions);
  }, [sessionsByPracticum]);

  // Langkah 4: Khusus Asisten, tutup otomatis sesi lewat tanggal di Firestore sesuai izin tulis pada Security Rules.
  useEffect(() => {
    if (role !== 'asisten' || sessions.length === 0) {
      return;
    }
    void autoCloseOverdueSessions(sessions);
  }, [role, sessions]);

  // Naikkan counter attempt untuk memaksa kedua useEffect memasang ulang listener Firestore setelah error jaringan.
  const retry = useCallback(() => {
    setPracticumAttempt((value) => value + 1);
    setSessionsAttempt((value) => value + 1);
  }, []);

  // Pull-to-refresh memicu sinkronisasi ulang listener tanpa mengosongkan data yang sedang tampil di layar.
  const refresh = useCallback(() => {
    setRefreshing(true);
    setPracticumAttempt((value) => value + 1);
    setSessionsAttempt((value) => value + 1);
  }, []);

  return {
    practicums,
    sessions,
    loading: practicumsLoading || sessionsLoading,
    refreshing,
    error: practicumsError ?? sessionsError,
    retry,
    refresh,
  };
}
