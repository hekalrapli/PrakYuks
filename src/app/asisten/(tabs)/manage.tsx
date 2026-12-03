import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useMemo } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { EmptyState } from '@/components/ui/empty-state';
import { SurfaceGradient } from '@/components/ui/orange-gradient';
import { ErrorState } from '@/components/ui/screen-state';
import { SkeletonCardList } from '@/components/ui/skeleton';
import { TabScreen } from '@/components/ui/tab-screen';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { usePracticumFeed } from '@/hooks/use-practicum-feed';
import { useTheme } from '@/hooks/use-theme';
import { getEffectiveSessionStatus } from '@/lib/session-date';
import { isAssistantOfPracticum } from '@/services/scheduleService';
import { useAuth } from '@/store/auth-context';
import type { Practicum } from '@/types/attendance';

interface ClassGroupCardData {
  classKey: string;
  className: string;
  practicums: Practicum[];
  openCount: number;
  upcomingCount: number;
  closedCount: number;
}

/**
 * Tab Sesi milik Asprak — Tingkat 1 (Daftar Kelas).
 * Menekan kartu kelas akan masuk ke daftar praktikum di kelas tersebut
 * (`/asisten/class`), lalu masuk lagi ke daftar sesi praktikum (`/asisten/practicum/[practicumId]`).
 */
export default function AsistenSessionsRootScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { profile } = useAuth();

  const {
    practicums,
    sessions,
    loading,
    refreshing,
    error,
    retry,
    refresh,
  } = usePracticumFeed('asisten', profile?.uid);

  const assistantUid = profile?.uid;
  const isAsisten = profile?.role === 'asisten';

  const ownedPracticums = useMemo(() => {
    if (!isAsisten || !assistantUid) {
      return [];
    }
    return practicums
      .filter((item) => isAssistantOfPracticum(item, assistantUid))
      .sort(
        (a, b) =>
          a.className.localeCompare(b.className, 'id', { numeric: true }) ||
          a.name.localeCompare(b.name, 'id')
      );
  }, [isAsisten, practicums, assistantUid]);

  const sessionCountsByPracticum = useMemo(() => {
    const map = new Map<
      string,
      { open: number; upcoming: number; closed: number }
    >();
    sessions.forEach((session) => {
      const curr = map.get(session.practicumId) ?? {
        open: 0,
        upcoming: 0,
        closed: 0,
      };
      const effective = getEffectiveSessionStatus(session);
      if (effective === 'closed') {
        curr.closed += 1;
      } else if (effective === 'open') {
        curr.open += 1;
      } else {
        curr.upcoming += 1;
      }
      map.set(session.practicumId, curr);
    });
    return map;
  }, [sessions]);

  const classGroups = useMemo<ClassGroupCardData[]>(() => {
    const grouped = new Map<string, ClassGroupCardData>();

    ownedPracticums.forEach((practicum) => {
      const displayClassName = practicum.className.trim() || 'Umum';
      const classKey = displayClassName.toLowerCase();
      const counts = sessionCountsByPracticum.get(practicum.id) ?? {
        open: 0,
        upcoming: 0,
        closed: 0,
      };

      const existing = grouped.get(classKey);
      if (existing) {
        existing.practicums.push(practicum);
        existing.openCount += counts.open;
        existing.upcomingCount += counts.upcoming;
        existing.closedCount += counts.closed;
      } else {
        grouped.set(classKey, {
          classKey,
          className: displayClassName,
          practicums: [practicum],
          openCount: counts.open,
          upcomingCount: counts.upcoming,
          closedCount: counts.closed,
        });
      }
    });

    return Array.from(grouped.values()).sort((a, b) =>
      a.className.localeCompare(b.className, 'id', { numeric: true })
    );
  }, [ownedPracticums, sessionCountsByPracticum]);

  const overviewStats = useMemo(() => {
    let openCount = 0;
    let upcomingCount = 0;
    classGroups.forEach((group) => {
      openCount += group.openCount;
      upcomingCount += group.upcomingCount;
    });
    return {
      classCount: classGroups.length,
      practicumCount: ownedPracticums.length,
      activeSessionCount: openCount + upcomingCount,
      hasOpenSession: openCount > 0,
    };
  }, [classGroups, ownedPracticums.length]);

  if (loading) {
    return (
      <TabScreen title="Sesi">
        <View style={styles.loadingWrap}>
          <SkeletonCardList count={3} />
        </View>
      </TabScreen>
    );
  }

  if (error) {
    return (
      <TabScreen title="Sesi">
        <ErrorState message={error} onRetry={retry} />
      </TabScreen>
    );
  }

  return (
    <TabScreen title="Sesi">
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            colors={[theme.primary]}
            onRefresh={refresh}
            refreshing={refreshing}
            tintColor={theme.textSecondary}
          />
        }>
        {/* Ringkasan Tanggung Jawab Asprak */}
        <View
          style={[
            styles.summaryCard,
            Shadow.soft,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}>
          <SurfaceGradient borderRadius={Radius.card} variant="softCard" />
          <StatItem label="Kelas" value={overviewStats.classCount} />
          <View style={[styles.statDivider, { backgroundColor: theme.border }]} />
          <StatItem label="Praktikum" value={overviewStats.practicumCount} />
          <View style={[styles.statDivider, { backgroundColor: theme.border }]} />
          <StatItem
            accentColor={overviewStats.hasOpenSession ? theme.success : undefined}
            label="Sesi Aktif"
            value={overviewStats.activeSessionCount}
          />
        </View>

        {/* Header Daftar Kelas + Pintasan Tambah Sesi */}
        <View style={styles.sectionHeader}>
          <View style={styles.sectionTitleGroup}>
            <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
              Daftar Kelas
            </Text>
            <View
              style={[styles.countBadge, { backgroundColor: theme.surfaceSubtle }]}>
              <Text style={[styles.countText, { color: theme.textSecondary }]}>
                {classGroups.length}
              </Text>
            </View>
          </View>

          {ownedPracticums.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tambah sesi praktikum baru"
              onPress={() => router.push('/asisten/session/form')}
              style={({ pressed }) => [
                styles.addPillBtn,
                {
                  backgroundColor: pressed ? theme.primaryPressed : theme.primary,
                },
              ]}>
              <SymbolView
                name={{ ios: 'plus', android: 'add', web: 'add' }}
                size={16}
                tintColor={theme.onPrimary}
              />
              <Text style={[styles.addPillText, { color: theme.onPrimary }]}>
                Tambah Sesi
              </Text>
            </Pressable>
          ) : null}
        </View>

        {classGroups.length === 0 ? (
          <EmptyState
            title="Belum ada kelas ditugaskan"
            description="Daftar kelas, praktikum, dan sesi yang menjadi tanggung jawab Anda akan tampil di sini setelah diatur oleh Aslab."
          />
        ) : (
          <View style={styles.cardList}>
            {classGroups.map((group) => {
              const activeCount = group.openCount + group.upcomingCount;
              const previewPracticums = group.practicums
                .map((item) => item.name)
                .join(' · ');

              const statusChip =
                group.openCount > 0
                  ? {
                      label: `${group.openCount} dibuka`,
                      bg: theme.successSoft,
                      fg: theme.success,
                      dot: theme.success,
                    }
                  : group.upcomingCount > 0
                    ? {
                        label: `${group.upcomingCount} akan datang`,
                        bg: theme.primarySoft,
                        fg: theme.link,
                        dot: theme.link,
                      }
                    : {
                        label:
                          group.closedCount > 0 ? 'Semua selesai' : 'Belum ada sesi',
                        bg: theme.surfaceSubtle,
                        fg: theme.textSecondary,
                        dot: theme.textTertiary,
                      };

              return (
                <Pressable
                  key={group.classKey}
                  accessibilityRole="button"
                  accessibilityLabel={`Buka Kelas ${group.className}, ${group.practicums.length} praktikum, ${activeCount} sesi aktif`}
                  onPress={() =>
                    router.push({
                      pathname: '/asisten/class',
                      params: { className: group.className },
                    })
                  }
                  style={({ pressed }) => [
                    styles.classCard,
                    Shadow.soft,
                    {
                      backgroundColor: theme.surface,
                      borderColor:
                        group.openCount > 0 ? theme.success : theme.border,
                      opacity: pressed ? 0.9 : 1,
                    },
                  ]}>
                  <View style={styles.cardTopRow}>
                    <View
                      style={[
                        styles.classIconBadge,
                        { backgroundColor: theme.primarySoft },
                      ]}>
                      <SymbolView
                        name={{
                          ios: 'book.closed',
                          android: 'menu_book',
                          web: 'menu_book',
                        }}
                        size={19}
                        tintColor={theme.primary}
                      />
                    </View>

                    <View style={styles.cardTitleGroup}>
                      <Text
                        numberOfLines={1}
                        style={[styles.classTitle, { color: theme.textPrimary }]}>
                        Kelas {group.className}
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.practicumPreview,
                          { color: theme.textSecondary },
                        ]}>
                        {previewPracticums}
                      </Text>
                    </View>

                    <View style={styles.cardTopRight}>
                      <View
                        style={[
                          styles.statusPill,
                          { backgroundColor: statusChip.bg },
                        ]}>
                        <View
                          style={[
                            styles.statusDot,
                            { backgroundColor: statusChip.dot },
                          ]}
                        />
                        <Text
                          numberOfLines={1}
                          style={[styles.statusPillText, { color: statusChip.fg }]}>
                          {statusChip.label}
                        </Text>
                      </View>

                      <SymbolView
                        name={{
                          ios: 'chevron.right',
                          android: 'chevron_right',
                          web: 'chevron_right',
                        }}
                        size={18}
                        tintColor={theme.textTertiary}
                      />
                    </View>
                  </View>

                  <View
                    style={[
                      styles.metricsStrip,
                      { backgroundColor: theme.surfaceSubtle },
                    ]}>
                    <MiniMetric
                      label="Praktikum"
                      value={`${group.practicums.length}`}
                    />
                    <View
                      style={[
                        styles.miniDivider,
                        { backgroundColor: theme.border },
                      ]}
                    />
                    <MiniMetric label="Sesi Aktif" value={`${activeCount}`} />
                    <View
                      style={[
                        styles.miniDivider,
                        { backgroundColor: theme.border },
                      ]}
                    />
                    <MiniMetric label="Selesai" value={`${group.closedCount}`} />
                  </View>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>
    </TabScreen>
  );
}

function StatItem({
  label,
  value,
  accentColor,
}: {
  label: string;
  value: number;
  accentColor?: string;
}) {
  const theme = useTheme();
  return (
    <View style={styles.statItem}>
      <Text style={[styles.statValue, { color: accentColor ?? theme.textPrimary }]}>
        {value}
      </Text>
      <Text
        numberOfLines={1}
        style={[styles.statLabel, { color: theme.textSecondary }]}>
        {label}
      </Text>
    </View>
  );
}

function MiniMetric({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  return (
    <View style={styles.miniItem}>
      <Text style={[styles.miniLabel, { color: theme.textSecondary }]}>{label}</Text>
      <Text style={[styles.miniValue, { color: theme.textPrimary }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  loadingWrap: {
    flex: 1,
    padding: Spacing.three,
  },
  content: {
    padding: Spacing.three,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.five,
    gap: Spacing.three,
    maxWidth: 560,
    alignSelf: 'center',
    width: '100%',
  },
  summaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.card,
    borderWidth: 1,
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.two,
  },
  statItem: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: Spacing.one,
  },
  statValue: {
    ...Typography.sectionTitle,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  statLabel: {
    ...Typography.caption,
  },
  statDivider: {
    width: 1,
    height: 30,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    marginTop: Spacing.one,
  },
  sectionTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    flex: 1,
    minWidth: 0,
  },
  sectionTitle: {
    ...Typography.sectionTitle,
  },
  countBadge: {
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.two,
    paddingVertical: 2,
  },
  countText: {
    ...Typography.caption,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  addPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    minHeight: 40,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
  },
  addPillText: {
    ...Typography.label,
  },
  cardList: {
    gap: Spacing.three,
  },
  classCard: {
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.three,
    gap: Spacing.three,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two + 2,
  },
  classIconBadge: {
    width: 40,
    height: 40,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  cardTitleGroup: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  classTitle: {
    ...Typography.cardTitle,
    fontWeight: '700',
  },
  practicumPreview: {
    ...Typography.caption,
  },
  cardTopRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one + 2,
    flexShrink: 0,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.two,
    paddingVertical: 4,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: Radius.full,
  },
  statusPillText: {
    ...Typography.caption,
    fontSize: 12,
    fontWeight: '700',
  },
  metricsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.md,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.one,
  },
  miniItem: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  miniLabel: {
    ...Typography.caption,
    fontSize: 12,
  },
  miniValue: {
    ...Typography.label,
    fontVariant: ['tabular-nums'],
  },
  miniDivider: {
    width: 1,
    height: 24,
  },
});
