// src/hooks/use-notifications-inbox.ts
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  deleteUserNotification,
  markAllNotificationsAsRead,
  markNotificationAsRead,
  subscribeUserNotifications,
  type AppNotificationItem,
} from '@/services/inboxNotificationService';
import {
  dismissAllPresentedNotifications,
  syncAppBadgeCount,
} from '@/services/notificationService';

interface InboxState {
  key: string;
  items: AppNotificationItem[];
  error: string | null;
}

const EMPTY_ITEMS: AppNotificationItem[] = [];

export function useNotificationsInbox(uid?: string) {
  const [attempt, setAttempt] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [state, setState] = useState<InboxState | null>(null);
  const key = `${uid ?? ''}|${attempt}`;

  useEffect(() => {
    if (!uid) {
      return;
    }

    return subscribeUserNotifications(
      uid,
      (items) => {
        setState({ key, items, error: null });
        setRefreshing(false);
      },
      (message) => {
        setState({ key, items: EMPTY_ITEMS, error: message });
        setRefreshing(false);
      }
    );
  }, [uid, key]);

  const loaded = state?.key === key ? state : null;
  const notifications = loaded?.items ?? EMPTY_ITEMS;
  const loading = Boolean(uid) && !loaded;
  const error = loaded?.error ?? null;

  const unreadIds = useMemo(
    () => notifications.filter((item) => !item.read).map((item) => item.id),
    [notifications]
  );

  const prevUidRef = useRef<string | undefined>(uid);
  const prevUnreadCountRef = useRef(0);

  useEffect(() => {
    if (prevUidRef.current !== uid) {
      prevUidRef.current = uid;
      prevUnreadCountRef.current = 0;
    }

    if (!uid || loading || error) {
      return;
    }

    const nextUnread = unreadIds.length;
    const prevUnread = prevUnreadCountRef.current;
    prevUnreadCountRef.current = nextUnread;

    if (prevUnread > 0 && nextUnread === 0) {
      void dismissAllPresentedNotifications();
      return;
    }

    void syncAppBadgeCount(nextUnread);
  }, [uid, loading, error, unreadIds.length]);

  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);

  const refresh = useCallback(() => {
    if (!uid) return;
    setRefreshing(true);
    setAttempt((value) => value + 1);
  }, [uid]);

  const markRead = useCallback(
    async (notificationId: string) => {
      if (!uid) return;
      await markNotificationAsRead(uid, notificationId);
    },
    [uid]
  );

  const markAllRead = useCallback(async () => {
    if (!uid || unreadIds.length === 0) return;
    await markAllNotificationsAsRead(uid, unreadIds);
  }, [uid, unreadIds]);

  const removeNotification = useCallback(
    async (notificationId: string) => {
      if (!uid) return;
      await deleteUserNotification(uid, notificationId);
    },
    [uid]
  );

  return {
    notifications,
    unreadCount: unreadIds.length,
    loading,
    refreshing,
    error,
    retry,
    refresh,
    markRead,
    markAllRead,
    removeNotification,
  };
}
