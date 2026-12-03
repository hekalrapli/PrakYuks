import { useCallback, useEffect, useState } from 'react';

import {
  subscribeAllPracticums,
  subscribePracticumById,
} from '../services/practicumService';
import type { Practicum } from '../types/attendance';

interface PracticumsState {
  attempt: number;
  practicums: Practicum[];
  error: string | null;
}

interface PracticumDetailState {
  key: string;
  practicum: Practicum | null;
  error: string | null;
}

const EMPTY_PRACTICUMS: Practicum[] = [];

/**
 * Listener real-time daftar seluruh Lab Praktikum pada koleksi `practicums`
 * untuk kebutuhan CRUD & manajemen anggota oleh Aslab.
 */
export function useAllPracticums(enabled = true) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<PracticumsState | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let active = true;
    const unsubscribe = subscribeAllPracticums(
      (practicums) => {
        if (!active) return;
        setState({ attempt, practicums, error: null });
        setRefreshing(false);
      },
      (message) => {
        if (!active) return;
        setState({ attempt, practicums: EMPTY_PRACTICUMS, error: message });
        setRefreshing(false);
      }
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, [attempt, enabled]);

  const loaded = enabled && state?.attempt === attempt ? state : null;

  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);

  const refresh = useCallback(() => {
    setRefreshing(true);
    setAttempt((value) => value + 1);
  }, []);

  return {
    practicums: loaded?.practicums ?? EMPTY_PRACTICUMS,
    loading: enabled && !loaded,
    refreshing,
    error: loaded?.error ?? null,
    retry,
    refresh,
  };
}

export function usePracticum(practicumId?: string) {
  const hasTarget = Boolean(practicumId);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<PracticumDetailState | null>(null);
  const requestKey = `${practicumId ?? ''}|${attempt}`;

  useEffect(() => {
    if (!practicumId) {
      return;
    }

    const key = `${practicumId}|${attempt}`;
    let active = true;

    const unsubscribe = subscribePracticumById(
      practicumId,
      (practicum) => {
        if (!active) return;
        setState({ key, practicum, error: null });
      },
      (message) => {
        if (!active) return;
        setState({ key, practicum: null, error: message });
      }
    );

    return () => {
      active = false;
      unsubscribe();
    };
  }, [practicumId, attempt]);

  const loaded = hasTarget && state?.key === requestKey ? state : null;

  return {
    practicum: loaded?.practicum ?? null,
    loading: hasTarget && !loaded,
    error: loaded?.error ?? null,
    retry: useCallback(() => setAttempt((value) => value + 1), []),
  };
}
