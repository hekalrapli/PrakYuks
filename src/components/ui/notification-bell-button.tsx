import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { Radius } from '@/constants/theme';
import { useNotificationsInbox } from '@/hooks/use-notifications-inbox';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/store/auth-context';
import { CircleButton } from './circle-button';

/**
 * Tombol lonceng notifikasi di app bar setiap tab (Praktikan, Asprak, Aslab)
 * dengan lencana jumlah notifikasi yang belum dibaca secara real-time.
 */
export function NotificationBellButton() {
  const router = useRouter();
  const theme = useTheme();
  const { profile } = useAuth();
  const { unreadCount } = useNotificationsInbox(profile?.uid);

  const badgeLabel = unreadCount > 9 ? '9+' : String(unreadCount);

  return (
    <View style={styles.wrap}>
      <CircleButton
        accessibilityLabel={
          unreadCount > 0
            ? `Notifikasi, ${unreadCount} belum dibaca`
            : 'Buka notifikasi'
        }
        onPress={() => router.push('/notifications')}
        symbol={{
          ios: unreadCount > 0 ? 'bell.badge.fill' : 'bell',
          android: unreadCount > 0 ? 'notifications_active' : 'notifications',
          web: unreadCount > 0 ? 'notifications_active' : 'notifications',
        }}
      />
      {unreadCount > 0 ? (
        <View
          pointerEvents="none"
          style={[
            styles.badge,
            {
              backgroundColor: theme.primary,
              borderColor: theme.surface,
            },
          ]}>
          <Text style={[styles.badgeText, { color: theme.onPrimary }]}>
            {badgeLabel}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'relative',
  },
  badge: {
    position: 'absolute',
    top: 1,
    right: 1,
    minWidth: 18,
    height: 18,
    borderRadius: Radius.full,
    borderWidth: 1.5,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    fontSize: 10,
    lineHeight: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});
