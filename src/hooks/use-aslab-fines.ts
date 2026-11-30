// src/hooks/use-aslab-fines.ts
import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  subscribeAllFines,
  subscribeAllPaymentTransactions,
} from '@/services/paymentDataService';
import type { FineDoc, PaymentTransactionDoc } from '@/types/attendance';

interface AslabFinesState {
  key: string;
  fines: FineDoc[];
  error: string | null;
}

interface AslabPaymentsState {
  key: string;
  transactions: PaymentTransactionDoc[];
  error: string | null;
}

const EMPTY_FINES: FineDoc[] = [];
const EMPTY_TRANSACTIONS: PaymentTransactionDoc[] = [];

export function useAslabFines(enabled = true) {
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [state, setState] = useState<AslabFinesState | null>(null);
  const key = `${enabled ? 'on' : 'off'}|${attempt}`;

  useEffect(() => {
    if (!enabled) {
      return;
    }

    return subscribeAllFines(
      (fines) => {
        setState({ key, fines, error: null });
        setRefreshing(false);
      },
      (message) => {
        setState({ key, fines: EMPTY_FINES, error: message });
        setRefreshing(false);
      }
    );
  }, [enabled, key]);

  const loaded = state?.key === key ? state : null;
  const fines = loaded?.fines ?? EMPTY_FINES;
  const loading = enabled && !loaded;
  const error = loaded?.error ?? null;

  const summary = useMemo(() => {
    let unpaidCount = 0;
    let pendingCount = 0;
    let failedCount = 0;
    let successCount = 0;
    let totalCollectedAmount = 0;
    let totalOutstandingAmount = 0;

    fines.forEach((fine) => {
      if (fine.status === 'success') {
        successCount += 1;
        totalCollectedAmount += fine.amount;
      } else if (fine.status === 'pending') {
        pendingCount += 1;
        totalOutstandingAmount += fine.amount;
      } else if (fine.status === 'failed') {
        failedCount += 1;
        totalOutstandingAmount += fine.amount;
      } else {
        unpaidCount += 1;
        totalOutstandingAmount += fine.amount;
      }
    });

    return {
      totalCount: fines.length,
      unpaidCount,
      pendingCount,
      failedCount,
      successCount,
      actionableCount: unpaidCount + pendingCount + failedCount,
      totalCollectedAmount,
      totalOutstandingAmount,
    };
  }, [fines]);

  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);

  const refresh = useCallback(() => {
    if (!enabled) return;
    setRefreshing(true);
    setAttempt((value) => value + 1);
  }, [enabled]);

  return {
    fines,
    summary,
    loading,
    refreshing,
    error,
    retry,
    refresh,
  };
}

export function useAslabPaymentHistory(enabled = true) {
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [state, setState] = useState<AslabPaymentsState | null>(null);
  const key = `${enabled ? 'on' : 'off'}|${attempt}`;

  useEffect(() => {
    if (!enabled) {
      return;
    }

    return subscribeAllPaymentTransactions(
      (transactions) => {
        setState({ key, transactions, error: null });
        setRefreshing(false);
      },
      (message) => {
        setState({ key, transactions: EMPTY_TRANSACTIONS, error: message });
        setRefreshing(false);
      }
    );
  }, [enabled, key]);

  const loaded = state?.key === key ? state : null;
  const transactions = loaded?.transactions ?? EMPTY_TRANSACTIONS;
  const loading = enabled && !loaded;
  const error = loaded?.error ?? null;

  const counts = useMemo(() => {
    let pending = 0;
    let success = 0;
    let failed = 0;

    transactions.forEach((tx) => {
      if (tx.status === 'success') success += 1;
      else if (tx.status === 'failed') failed += 1;
      else pending += 1;
    });

    return {
      all: transactions.length,
      pending,
      success,
      failed,
    };
  }, [transactions]);

  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);

  const refresh = useCallback(() => {
    if (!enabled) return;
    setRefreshing(true);
    setAttempt((value) => value + 1);
  }, [enabled]);

  return {
    transactions,
    counts,
    loading,
    refreshing,
    error,
    retry,
    refresh,
  };
}
