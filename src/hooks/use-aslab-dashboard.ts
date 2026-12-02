import { useCallback, useEffect, useMemo, useState } from 'react';

import { compareSessions } from '@/lib/session-date';
import {
  buildDashboardSnapshot,
  fetchClosedSessionMetrics,
  getPeriodBounds,
  isSessionInPeriod,
  sessionMetricsKey,
  subscribeAllPracticums,
  type DashboardPeriod,
  type SessionActivityMetrics,
} from '@/services/dashboardService';
import { subscribePracticumSessions } from '@/services/scheduleService';
import type { Practicum, Session } from '@/types/attendance';
import { useAslabFines, useAslabPaymentHistory } from './use-aslab-fines';
import { useLaboratories } from './use-laboratories';

interface PracticumState {
  attempt: number;
  practicums: Practicum[];
  error: string | null;
}

interface SessionState {
  key: string;
  byPracticum: Record<string, Session[]>;
  error: string | null;
}

interface MetricsState {
  key: string;
  byKey: Record<string, SessionActivityMetrics>;
  permissionDenied: boolean;
}

const EMPTY_PRACTICUMS: Practicum[] = [];
const EMPTY_SESSIONS: Record<string, Session[]> = {};
const EMPTY_METRICS: Record<string, SessionActivityMetrics> = {};

/**
 * FR-S4-P2-02: Hook data real-time untuk Dashboard Keberlangsungan Lab Aslab.
 * Menggabungkan listener `laboratorium`, `practicums` + subkoleksi `sessions`,
 * `fines`, `paymentTransactions`, serta ringkasan presensi/izin sesi selesai.
 */
export function useAslabDashboard(enabled = true) {
  const [period, setPeriod] = useState<DashboardPeriod>('day');
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const labsFeed = useLaboratories(enabled);
  const finesFeed = useAslabFines(enabled);
  const paymentsFeed = useAslabPaymentHistory(enabled);

  const [practicumState, setPracticumState] = useState<PracticumState | null>(null);
  const [sessionState, setSessionState] = useState<SessionState | null>(null);
  const [metricsState, setMetricsState] = useState<MetricsState | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;

    return subscribeAllPracticums(
      (practicums) => {
        setPracticumState({ attempt, practicums, error: null });
        setRefreshing(false);
      },
      (message) => {
        setPracticumState({ attempt, practicums: EMPTY_PRACTICUMS, error: message });
        setRefreshing(false);
      }
    );
  }, [enabled, attempt]);

  const loadedPracticums =
    enabled && practicumState?.attempt === attempt ? practicumState : null;
  const practicums = loadedPracticums?.practicums ?? EMPTY_PRACTICUMS;
  const practicumsLoading = enabled && !loadedPracticums;
  const practicumsError = loadedPracticums?.error ?? null;

  const practicumIdsKey = useMemo(
    () =>
      practicums
        .map((item) => item.id)
        .sort()
        .join('|'),
    [practicums]
  );

  const sessionsKey = `${practicumIdsKey}|${attempt}`;

  useEffect(() => {
    if (!enabled) return;
    const ids = practicumIdsKey ? practicumIdsKey.split('|') : [];
    if (ids.length === 0) return;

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
              key: sessionsKey,
              byPracticum: { ...collected },
              error: null,
            });
            setRefreshing(false);
          }
        },
        (message) => {
          setSessionState({
            key: sessionsKey,
            byPracticum: { ...collected },
            error: message,
          });
          setRefreshing(false);
        }
      )
    );

    return () => {
      unsubscribes.forEach((unsubscribe) => unsubscribe());
    };
  }, [enabled, practicumIdsKey, sessionsKey]);

  const loadedSessions = sessionState?.key === sessionsKey ? sessionState : null;
  const sessionsByPracticum = loadedSessions?.byPracticum ?? EMPTY_SESSIONS;
  const sessionsLoading =
    enabled && practicumIdsKey.length > 0 && !loadedSessions;
  const sessionsError = loadedSessions?.error ?? null;

  const sessions = useMemo(() => {
    const list: Session[] = [];
    Object.values(sessionsByPracticum).forEach((items) => list.push(...items));
    return list.sort(compareSessions);
  }, [sessionsByPracticum]);

  const closedTargetsInPeriod = useMemo(() => {
    const bounds = getPeriodBounds(period, new Date(nowMs));
    return sessions
      .filter((s) => s.status === 'closed' && isSessionInPeriod(s, bounds))
      .sort((a, b) => compareSessions(b, a))
      .slice(0, 20)
      .map((s) => ({ practicumId: s.practicumId, sessionId: s.id }));
  }, [sessions, period, nowMs]);

  const metricsRequestKey = useMemo(() => {
    const targetIds = closedTargetsInPeriod
      .map((item) => sessionMetricsKey(item.practicumId, item.sessionId))
      .join(',');
    return `${attempt}|${targetIds}`;
  }, [attempt, closedTargetsInPeriod]);

  useEffect(() => {
    if (!enabled || closedTargetsInPeriod.length === 0) {
      return;
    }

    let cancelled = false;
    void fetchClosedSessionMetrics(closedTargetsInPeriod).then((result) => {
      if (cancelled) return;
      setMetricsState({
        key: metricsRequestKey,
        byKey: result.byKey,
        permissionDenied: result.permissionDenied,
      });
    });

    return () => {
      cancelled = true;
    };
  }, [enabled, closedTargetsInPeriod, metricsRequestKey]);

  const loadedMetrics =
    metricsState?.key === metricsRequestKey ? metricsState : null;
  const metricsByKey = loadedMetrics?.byKey ?? EMPTY_METRICS;
  const metricsPermissionNotice = loadedMetrics?.permissionDenied ?? false;
  const metricsLoading =
    enabled && closedTargetsInPeriod.length > 0 && !loadedMetrics;

  const snapshot = useMemo(
    () =>
      buildDashboardSnapshot({
        period,
        labs: labsFeed.labs,
        practicums,
        sessions,
        fines: finesFeed.fines,
        transactions: paymentsFeed.transactions,
        metricsByKey,
        nowMs,
      }),
    [
      period,
      labsFeed.labs,
      practicums,
      sessions,
      finesFeed.fines,
      paymentsFeed.transactions,
      metricsByKey,
      nowMs,
    ]
  );

  const retry = useCallback(() => {
    labsFeed.retry();
    finesFeed.retry();
    paymentsFeed.retry();
    setAttempt((value) => value + 1);
  }, [labsFeed, finesFeed, paymentsFeed]);

  const refresh = useCallback(() => {
    if (!enabled) return;
    setRefreshing(true);
    setNowMs(Date.now());
    labsFeed.refresh();
    finesFeed.refresh();
    paymentsFeed.refresh();
    setAttempt((value) => value + 1);
  }, [enabled, labsFeed, finesFeed, paymentsFeed]);

  const loading =
    labsFeed.loading ||
    practicumsLoading ||
    sessionsLoading ||
    finesFeed.loading ||
    paymentsFeed.loading;

  const error =
    labsFeed.error ??
    practicumsError ??
    sessionsError ??
    finesFeed.error ??
    paymentsFeed.error;

  const isRefreshing =
    refreshing ||
    labsFeed.refreshing ||
    finesFeed.refreshing ||
    paymentsFeed.refreshing;

  return {
    period,
    setPeriod,
    snapshot,
    loading,
    metricsLoading,
    metricsPermissionNotice,
    refreshing: isRefreshing,
    error,
    retry,
    refresh,
  };
}
