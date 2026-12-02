import { Redirect, useRouter } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { DetailScreen } from '@/components/ui/detail-screen';
import { DraggableDetailSheet } from '@/components/ui/draggable-sheet';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/screen-state';
import { SkeletonCardList } from '@/components/ui/skeleton';
import { useToast } from '@/components/ui/toast-provider';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { useNotificationsInbox } from '@/hooks/use-notifications-inbox';
import { resolveNotificationNavigation } from '@/hooks/use-push-notifications';
import { useTheme } from '@/hooks/use-theme';
import {
  formatNotificationTime,
  type AppNotificationItem,
} from '@/services/inboxNotificationService';
import {
  dismissAllPresentedNotifications,
  dismissPresentedNotificationsMatching,
} from '@/services/notificationService';
import { useAuth } from '@/store/auth-context';

type InboxFilter = 'all' | 'unread';

function resolveIconForType(type: string): {
  symbol: SymbolViewProps['name'];
  tone: 'primary' | 'success' | 'warning' | 'error';
} {
  if (type === 'payment_success') {
    return {
      symbol: {
        ios: 'checkmark.seal.fill',
        android: 'verified',
        web: 'verified',
      },
      tone: 'success',
    };
  }
  if (type === 'payment_failed') {
    return {
      symbol: {
        ios: 'exclamationmark.triangle.fill',
        android: 'error',
        web: 'error',
      },
      tone: 'error',
    };
  }
  if (type === 'fine_created') {
    return {
      symbol: {
        ios: 'creditcard.fill',
        android: 'receipt_long',
        web: 'receipt_long',
      },
      tone: 'warning',
    };
  }
  if (type === 'leave_submitted' || type === 'leave_decision') {
    return {
      symbol: {
        ios: 'doc.text.fill',
        android: 'description',
        web: 'description',
      },
      tone: 'primary',
    };
  }
  return {
    symbol: {
      ios: 'calendar',
      android: 'event',
      web: 'event',
    },
    tone: 'primary',
  };
}

export default function NotificationsInboxScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { showToast } = useToast();
  const { profile, initializing, profileLoading } = useAuth();
  const {
    notifications,
    unreadCount,
    loading,
    refreshing,
    error,
    retry,
    refresh,
    markRead,
    markAllRead,
  } = useNotificationsInbox(profile?.uid);

  const [filter, setFilter] = useState<InboxFilter>('all');
  const [markingAll, setMarkingAll] = useState(false);

  const visibleNotifications = useMemo(() => {
    if (filter === 'unread') {
      return notifications.filter((item) => !item.read);
    }
    return notifications;
  }, [notifications, filter]);

  useEffect(() => {
    if (!profile?.uid || loading || error) {
      return;
    }
    if (unreadCount === 0) {
      void dismissAllPresentedNotifications();
    }
  }, [profile?.uid, loading, error, unreadCount]);

  if (!initializing && !profileLoading && !profile) {
    return <Redirect href="/login" />;
  }

  const handleMarkAllRead = async () => {
    if (markingAll || unreadCount === 0) {
      return;
    }
    setMarkingAll(true);
    try {
      await markAllRead();
      await dismissAllPresentedNotifications();
      showToast('Semua notifikasi ditandai sudah dibaca', 'success');
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Gagal menandai notifikasi sebagai dibaca.',
        'error'
      );
    } finally {
      setMarkingAll(false);
    }
  };

  const handleOpenNotification = (item: AppNotificationItem) => {
    if (!profile) {
      return;
    }
    const remainingUnreadCount = item.read
      ? unreadCount
      : Math.max(0, unreadCount - 1);
    if (!item.read) {
      void markRead(item.id);
    }
    void dismissPresentedNotificationsMatching(
      {
        title: item.title,
        body: item.body,
        data: item.data,
      },
      { remainingUnreadCount }
    );

    const destination = resolveNotificationNavigation(item.data, profile.role);
    if (destination.kind === 'session') {
      router.push({
        pathname: destination.pathname,
        params: destination.params,
      });
    } else if (destination.kind === 'fine-detail') {
      router.push({
        pathname: destination.pathname,
        params: destination.params,
      });
    } else if (destination.kind === 'aslab-fines') {
      router.push({
        pathname: destination.pathname,
        params: destination.params,
      });
    } else if (
      destination.kind === 'fines-list' ||
      destination.kind === 'payments-history'
    ) {
      router.push(destination.pathname);
    } else if (destination.kind === 'history') {
      router.push({
        pathname: destination.pathname,
        params: destination.params,
      });
    } else {
      router.replace(destination.pathname);
    }
  };

  const listHeader = (
    <View style={styles.toolbar}>
      <View style={styles.chipRow}>
        {(
          [
            { value: 'all', label: `Semua (${notifications.length})` },
            { value: 'unread', label: `Belum dibaca (${unreadCount})` },
          ] as const
        ).map((option) => {
          const active = filter === option.value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => setFilter(option.value)}
              style={[
                styles.chip,
                {
                  backgroundColor: active ? theme.primary : theme.surface,
                  borderColor: active ? theme.primary : theme.border,
                },
              ]}>
              <Text
                style={[
                  styles.chipText,
                  { color: active ? theme.onPrimary : theme.textSecondary },
                ]}>
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {unreadCount > 0 ? (
        <Pressable
          accessibilityRole="button"
          disabled={markingAll}
          hitSlop={6}
          onPress={() => void handleMarkAllRead()}
          style={({ pressed }) => ({ opacity: pressed || markingAll ? 0.65 : 1 })}>
          <Text style={[styles.markAllText, { color: theme.link }]}>
            {markingAll ? 'Menyimpan…' : 'Tandai dibaca'}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );

  return (
    <DetailScreen title="Notifikasi">
      <DraggableDetailSheet>
        {loading ? (
          <View style={styles.stateWrap}>
            <SkeletonCardList count={4} />
          </View>
        ) : error ? (
          <View style={styles.stateWrap}>
            <ErrorState message={error} onRetry={retry} />
          </View>
        ) : (
          <FlatList<AppNotificationItem>
            data={visibleNotifications}
            keyExtractor={(item) => item.id}
            style={styles.flex}
            contentContainerStyle={styles.content}
            refreshControl={
              <RefreshControl
                colors={[theme.primary]}
                onRefresh={refresh}
                refreshing={refreshing}
                tintColor={theme.textSecondary}
              />
            }
            ListHeaderComponent={notifications.length > 0 ? listHeader : undefined}
            ListEmptyComponent={
              notifications.length === 0 ? (
                <EmptyState
                  title="Belum ada notifikasi"
                  description="Pemberitahuan jadwal sesi, pengajuan izin, tagihan denda, dan status pembayaran akan tersimpan di sini."
                />
              ) : (
                <EmptyState
                  title="Semua notifikasi sudah dibaca"
                  description="Tidak ada notifikasi baru yang belum dibaca saat ini."
                  actionLabel="Tampilkan semua"
                  onAction={() => setFilter('all')}
                />
              )
            }
            renderItem={({ item }) => {
              const visual = resolveIconForType(item.type);
              const iconBg =
                visual.tone === 'success'
                  ? theme.successSoft
                  : visual.tone === 'error'
                    ? theme.errorSoft
                    : visual.tone === 'warning'
                      ? theme.warningSoft
                      : theme.primarySoft;
              const iconColor =
                visual.tone === 'success'
                  ? theme.success
                  : visual.tone === 'error'
                    ? theme.error
                    : visual.tone === 'warning'
                      ? theme.warning
                      : theme.primary;

              return (
                <Pressable
                  accessibilityLabel={`${item.title}. ${item.body}`}
                  accessibilityRole="button"
                  onPress={() => handleOpenNotification(item)}
                  style={({ pressed }) => [
                    styles.card,
                    Shadow.soft,
                    {
                      backgroundColor: item.read
                        ? theme.surface
                        : theme.surfaceWarm,
                      borderColor: item.read
                        ? theme.border
                        : theme.borderStrong,
                      opacity: pressed ? 0.86 : 1,
                    },
                  ]}>
                  <View style={[styles.iconWrap, { backgroundColor: iconBg }]}>
                    <SymbolView
                      name={visual.symbol}
                      size={18}
                      tintColor={iconColor}
                    />
                  </View>

                  <View style={styles.textCol}>
                    <View style={styles.titleRow}>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.itemTitle,
                          {
                            color: theme.textPrimary,
                            fontWeight: item.read ? '600' : '700',
                          },
                        ]}>
                        {item.title}
                      </Text>
                      {!item.read ? (
                        <View
                          style={[
                            styles.unreadDot,
                            { backgroundColor: theme.primary },
                          ]}
                        />
                      ) : null}
                    </View>

                    {item.body ? (
                      <Text
                        style={[
                          styles.itemBody,
                          { color: theme.textSecondary },
                        ]}>
                        {item.body}
                      </Text>
                    ) : null}

                    <Text style={[styles.itemTime, { color: theme.textTertiary }]}>
                      {formatNotificationTime(item.createdAt)}
                    </Text>
                  </View>
                </Pressable>
              );
            }}
          />
        )}
      </DraggableDetailSheet>
    </DetailScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  stateWrap: {
    flex: 1,
    padding: Spacing.three,
  },
  content: {
    padding: Spacing.three,
    paddingBottom: Spacing.five,
    gap: Spacing.two + 2,
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    marginBottom: Spacing.one,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    flexShrink: 1,
  },
  chip: {
    borderRadius: Radius.pill,
    borderWidth: 1,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one + 1,
  },
  chipText: {
    ...Typography.caption,
    fontWeight: '600',
  },
  markAllText: {
    ...Typography.caption,
    fontWeight: '700',
  },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.three,
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.three,
  },
  iconWrap: {
    width: 38,
    height: 38,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 2,
  },
  textCol: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  itemTitle: {
    ...Typography.label,
    flex: 1,
    minWidth: 0,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: Radius.full,
    flexShrink: 0,
  },
  itemBody: {
    ...Typography.caption,
    lineHeight: 19,
  },
  itemTime: {
    ...Typography.caption,
    fontSize: 12,
    marginTop: 2,
  },
});
