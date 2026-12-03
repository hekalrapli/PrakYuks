import { useLocalSearchParams, useRouter } from 'expo-router';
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

import { DetailScreen } from '@/components/ui/detail-screen';
import { DraggableDetailSheet } from '@/components/ui/draggable-sheet';
import { EmptyState } from '@/components/ui/empty-state';
import { SurfaceGradient } from '@/components/ui/orange-gradient';
import { ErrorState, LoadingState } from '@/components/ui/screen-state';
import { getPracticumPalette } from '@/constants/pastel';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { usePracticumFeed } from '@/hooks/use-practicum-feed';
import { useTheme } from '@/hooks/use-theme';
import { getEffectiveSessionStatus } from '@/lib/session-date';
import { isAssistantOfPracticum } from '@/services/scheduleService';
import { useAuth } from '@/store/auth-context';
import { useThemeMode } from '@/store/theme-context';

/**
 * Tingkat 2 navigasi Sesi Asprak: Daftar Praktikum di dalam satu Kelas.
 * Menekan kartu praktikum akan masuk ke daftar sesi & peserta praktikum tersebut.
 */
export default function AsistenClassPracticumsScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { scheme } = useThemeMode();
  const { profile } = useAuth();
  const { className } = useLocalSearchParams<{ className?: string }>();

  const targetClassName = (className ?? '').trim();
  const normalizedTarget = (targetClassName || 'Umum').toLowerCase();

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

  const classPracticums = useMemo(() => {
    if (!isAsisten || !assistantUid) {
      return [];
    }
    return practicums
      .filter((item) => {
        if (!isAssistantOfPracticum(item, assistantUid)) {
          return false;
        }
        const itemClass = (item.className.trim() || 'Umum').toLowerCase();
        return itemClass === normalizedTarget;
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'id'));
  }, [isAsisten, assistantUid, practicums, normalizedTarget]);

  const sessionStatsByPracticum = useMemo(() => {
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

  const classSummary = useMemo(() => {
    const uniqueStudents = new Set<string>();
    let openCount = 0;
    let upcomingCount = 0;

    classPracticums.forEach((item) => {
      (item.studentIds ?? []).forEach((uid) => uniqueStudents.add(uid));
      const stats = sessionStatsByPracticum.get(item.id);
      if (stats) {
        openCount += stats.open;
        upcomingCount += stats.upcoming;
      }
    });

    return {
      practicumCount: classPracticums.length,
      activeCount: openCount + upcomingCount,
      hasOpen: openCount > 0,
      studentCount: uniqueStudents.size,
    };
  }, [classPracticums, sessionStatsByPracticum]);

  const displayClassTitle = targetClassName
    ? `Kelas ${targetClassName}`
    : 'Daftar Praktikum';

  if (loading) {
    return (
      <DetailScreen title={displayClassTitle}>
        <View style={styles.fallback}>
          <LoadingState label="Memuat daftar praktikum…" />
        </View>
      </DetailScreen>
    );
  }

  if (error) {
    return (
      <DetailScreen title={displayClassTitle}>
        <View style={styles.fallback}>
          <ErrorState message={error} onRetry={retry} />
        </View>
      </DetailScreen>
    );
  }

  const handleAddSession = () => {
    if (classPracticums.length === 1) {
      router.push({
        pathname: '/asisten/session/form',
        params: { practicumId: classPracticums[0].id },
      });
      return;
    }
    router.push({
      pathname: '/asisten/session/form',
      params: targetClassName ? { className: targetClassName } : undefined,
    });
  };

  return (
    <DetailScreen title={displayClassTitle}>
      <DraggableDetailSheet>
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              colors={[theme.primary]}
              onRefresh={refresh}
              refreshing={refreshing}
              tintColor={theme.textSecondary}
            />
          }>
          {/* Ringkasan Kelas */}
          <View
            style={[
              styles.summaryCard,
              Shadow.soft,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}>
            <SurfaceGradient borderRadius={Radius.card} variant="softCard" />
            <StatItem label="Praktikum" value={classSummary.practicumCount} />
            <View style={[styles.statDivider, { backgroundColor: theme.border }]} />
            <StatItem
              accentColor={classSummary.hasOpen ? theme.success : undefined}
              label="Sesi Aktif"
              value={classSummary.activeCount}
            />
            <View style={[styles.statDivider, { backgroundColor: theme.border }]} />
            <StatItem label="Peserta" value={classSummary.studentCount} />
          </View>

          {/* Header Daftar Praktikum */}
          <View style={styles.sectionHeader}>
            <View style={styles.sectionTitleGroup}>
              <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                Daftar Praktikum
              </Text>
              <View
                style={[
                  styles.countBadge,
                  { backgroundColor: theme.surfaceSubtle },
                ]}>
                <Text style={[styles.countText, { color: theme.textSecondary }]}>
                  {classPracticums.length}
                </Text>
              </View>
            </View>

            {classPracticums.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Tambah sesi baru pada kelas ini"
                onPress={handleAddSession}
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

          {classPracticums.length === 0 ? (
            <EmptyState
              title="Belum ada praktikum di kelas ini"
              description="Praktikum pada kelas yang Anda ampu akan tampil di sini setelah diatur oleh Aslab."
              actionLabel="Kembali ke daftar kelas"
              onAction={() => router.back()}
            />
          ) : (
            <View style={styles.cardList}>
              {classPracticums.map((item) => {
                const palette = getPracticumPalette(item.id, scheme);
                const stats = sessionStatsByPracticum.get(item.id) ?? {
                  open: 0,
                  upcoming: 0,
                  closed: 0,
                };
                const activeCount = stats.open + stats.upcoming;
                const participantCount = item.studentIds?.length ?? 0;

                const statusChip =
                  stats.open > 0
                    ? {
                        label: 'Sedang dibuka',
                        bg: theme.successSoft,
                        fg: theme.success,
                        dot: theme.success,
                      }
                    : stats.upcoming > 0
                      ? {
                          label: `${stats.upcoming} akan datang`,
                          bg: theme.primarySoft,
                          fg: theme.link,
                          dot: theme.link,
                        }
                      : {
                          label:
                            stats.closed > 0 ? 'Semua selesai' : 'Belum ada sesi',
                          bg: theme.surfaceSubtle,
                          fg: theme.textSecondary,
                          dot: theme.textTertiary,
                        };

                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityLabel={`Buka daftar sesi ${item.name}, ${activeCount} sesi aktif`}
                    onPress={() =>
                      router.push({
                        pathname: '/asisten/practicum/[practicumId]',
                        params: { practicumId: item.id },
                      })
                    }
                    style={({ pressed }) => [
                      styles.practicumCard,
                      Shadow.soft,
                      {
                        backgroundColor: theme.surface,
                        borderColor:
                          stats.open > 0 ? theme.success : theme.border,
                        opacity: pressed ? 0.9 : 1,
                      },
                    ]}>
                    <View style={styles.cardTopRow}>
                      <View style={styles.pillRow}>
                        <View
                          style={[
                            styles.colorTag,
                            { backgroundColor: palette.surface },
                          ]}>
                          <View
                            style={[
                              styles.colorDot,
                              { backgroundColor: palette.accent },
                            ]}
                          />
                          <Text
                            numberOfLines={1}
                            style={[styles.colorTagText, { color: palette.accent }]}>
                            Praktikum
                          </Text>
                        </View>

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
                            style={[
                              styles.statusPillText,
                              { color: statusChip.fg },
                            ]}>
                            {statusChip.label}
                          </Text>
                        </View>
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

                    <Text
                      numberOfLines={2}
                      style={[styles.practicumName, { color: theme.textPrimary }]}>
                      {item.name}
                    </Text>

                    <View
                      style={[
                        styles.metricsStrip,
                        { backgroundColor: theme.surfaceSubtle },
                      ]}>
                      <MiniMetric label="Peserta" value={`${participantCount}`} />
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
                      <MiniMetric label="Selesai" value={`${stats.closed}`} />
                    </View>
                  </Pressable>
                );
              })}
            </View>
          )}
        </ScrollView>
      </DraggableDetailSheet>
    </DetailScreen>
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
  flex: { flex: 1 },
  fallback: { flex: 1, justifyContent: 'center', padding: Spacing.three },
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
  statLabel: { ...Typography.caption },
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
  sectionTitle: { ...Typography.sectionTitle },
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
  addPillText: { ...Typography.label },
  cardList: { gap: Spacing.three },
  practicumCard: {
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.three,
    gap: Spacing.two + 2,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: Spacing.one + 2,
    flex: 1,
    minWidth: 0,
  },
  colorTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.two,
    paddingVertical: 4,
  },
  colorDot: {
    width: 7,
    height: 7,
    borderRadius: Radius.full,
  },
  colorTagText: {
    ...Typography.caption,
    fontSize: 12,
    fontWeight: '700',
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
  practicumName: {
    ...Typography.cardTitle,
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
