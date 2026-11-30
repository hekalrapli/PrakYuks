import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useMemo, useState } from 'react';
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
import {
  SegmentedControl,
  type SegmentOption,
} from '@/components/ui/segmented-control';
import { SkeletonCardList } from '@/components/ui/skeleton';
import { TabScreen } from '@/components/ui/tab-screen';
import { getPracticumPalette } from '@/constants/pastel';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { usePracticumFeed } from '@/hooks/use-practicum-feed';
import { useTheme } from '@/hooks/use-theme';
import {
  compareSessions,
  formatSessionDateDisplay,
  getRelativeDateLabel,
} from '@/lib/session-date';
import { useAuth } from '@/store/auth-context';
import { useThemeMode } from '@/store/theme-context';
import type { Practicum, Session, SessionStatus } from '@/types/attendance';

type SessionFilter = 'all' | 'active' | 'closed';

const STATUS_PRIORITY: Record<SessionStatus, number> = {
  open: 0,
  upcoming: 1,
  closed: 2,
};

const STATUS_LABEL: Record<SessionStatus, string> = {
  open: 'Dibuka',
  upcoming: 'Belum dibuka',
  closed: 'Ditutup',
};

interface PracticumBranch {
  practicum: Practicum;
  visibleSessions: Session[];
  openCount: number;
  upcomingCount: number;
  closedCount: number;
}

interface ClassHierarchyGroup {
  classKey: string;
  className: string;
  practicums: PracticumBranch[];
  totalVisibleSessions: number;
  openCount: number;
}

function sortSessionsForHierarchy(list: Session[]): Session[] {
  return [...list].sort((a, b) => {
    const rankDiff = STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status];
    if (rankDiff !== 0) {
      return rankDiff;
    }
    if (a.status === 'closed') {
      return compareSessions(b, a);
    }
    return compareSessions(a, b);
  });
}

function matchesFilter(session: Session, filter: SessionFilter): boolean {
  if (filter === 'all') {
    return true;
  }
  if (filter === 'active') {
    return session.status === 'open' || session.status === 'upcoming';
  }
  return session.status === 'closed';
}

/**
 * Tab Sesi milik Asprak dengan struktur hierarkis 3 tingkat:
 * Kelas → Praktikum → Daftar Sesi (dengan tinggi kartu sesi seragam
 * untuk seluruh status: Dibuka, Belum dibuka, maupun Ditutup).
 */
export default function AsistenSessionsHierarchyScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { scheme } = useThemeMode();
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

  const [statusFilter, setStatusFilter] = useState<SessionFilter>('all');
  const [collapsedClasses, setCollapsedClasses] = useState<Record<string, boolean>>({});
  const [collapsedPracticums, setCollapsedPracticums] = useState<Record<string, boolean>>({});

  const assistantUid = profile?.uid;
  const isAsisten = profile?.role === 'asisten';

  const ownedPracticums = useMemo(() => {
    if (!isAsisten || !assistantUid) {
      return [];
    }
    return practicums
      .filter((item) => item.assistantId === assistantUid)
      .sort(
        (a, b) =>
          a.className.localeCompare(b.className, 'id', { numeric: true }) ||
          a.name.localeCompare(b.name, 'id')
      );
  }, [isAsisten, practicums, assistantUid]);

  const ownedPracticumIds = useMemo(
    () => new Set(ownedPracticums.map((item) => item.id)),
    [ownedPracticums]
  );

  const ownedSessions = useMemo(
    () => sessions.filter((session) => ownedPracticumIds.has(session.practicumId)),
    [sessions, ownedPracticumIds]
  );

  const sessionsByPracticum = useMemo(() => {
    const map = new Map<string, Session[]>();
    ownedSessions.forEach((session) => {
      const bucket = map.get(session.practicumId);
      if (bucket) {
        bucket.push(session);
      } else {
        map.set(session.practicumId, [session]);
      }
    });
    map.forEach((list, id) => {
      map.set(id, sortSessionsForHierarchy(list));
    });
    return map;
  }, [ownedSessions]);

  const statusCounts = useMemo(() => {
    let open = 0;
    let upcoming = 0;
    let closed = 0;
    ownedSessions.forEach((session) => {
      if (session.status === 'open') {
        open += 1;
      } else if (session.status === 'upcoming') {
        upcoming += 1;
      } else {
        closed += 1;
      }
    });
    return {
      all: ownedSessions.length,
      active: open + upcoming,
      open,
      upcoming,
      closed,
    };
  }, [ownedSessions]);

  const totalClassCount = useMemo(() => {
    const keys = new Set<string>();
    ownedPracticums.forEach((item) => {
      keys.add((item.className.trim() || 'Umum').toLowerCase());
    });
    return keys.size;
  }, [ownedPracticums]);

  const classGroups = useMemo<ClassHierarchyGroup[]>(() => {
    const grouped = new Map<
      string,
      { className: string; practicums: PracticumBranch[] }
    >();

    ownedPracticums.forEach((practicum) => {
      const allForPracticum = sessionsByPracticum.get(practicum.id) ?? [];
      const visibleSessions = allForPracticum.filter((session) =>
        matchesFilter(session, statusFilter)
      );

      // Saat filter aktif/selesai dipilih, hanya tampilkan praktikum yang memiliki sesi cocok.
      if (statusFilter !== 'all' && visibleSessions.length === 0) {
        return;
      }

      let openCount = 0;
      let upcomingCount = 0;
      let closedCount = 0;
      allForPracticum.forEach((session) => {
        if (session.status === 'open') openCount += 1;
        else if (session.status === 'upcoming') upcomingCount += 1;
        else closedCount += 1;
      });

      const displayClassName = practicum.className.trim() || 'Umum';
      const classKey = displayClassName.toLowerCase();
      const branch: PracticumBranch = {
        practicum,
        visibleSessions,
        openCount,
        upcomingCount,
        closedCount,
      };

      const existing = grouped.get(classKey);
      if (existing) {
        existing.practicums.push(branch);
      } else {
        grouped.set(classKey, {
          className: displayClassName,
          practicums: [branch],
        });
      }
    });

    return Array.from(grouped.entries())
      .map(([classKey, value]) => ({
        classKey,
        className: value.className,
        practicums: value.practicums,
        totalVisibleSessions: value.practicums.reduce(
          (sum, branch) => sum + branch.visibleSessions.length,
          0
        ),
        openCount: value.practicums.reduce((sum, branch) => sum + branch.openCount, 0),
      }))
      .sort((a, b) =>
        a.className.localeCompare(b.className, 'id', { numeric: true })
      );
  }, [ownedPracticums, sessionsByPracticum, statusFilter]);

  const filterOptions = useMemo<SegmentOption<SessionFilter>[]>(
    () => [
      { value: 'all', label: 'Semua', count: statusCounts.all },
      { value: 'active', label: 'Aktif', count: statusCounts.active },
      { value: 'closed', label: 'Selesai', count: statusCounts.closed },
    ],
    [statusCounts.all, statusCounts.active, statusCounts.closed]
  );

  const toggleClass = (classKey: string) => {
    setCollapsedClasses((prev) => ({ ...prev, [classKey]: !prev[classKey] }));
  };

  const togglePracticum = (practicumId: string) => {
    setCollapsedPracticums((prev) => ({
      ...prev,
      [practicumId]: !prev[practicumId],
    }));
  };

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
        {/* Ringkasan Hierarki: Kelas → Praktikum → Sesi Aktif */}
        <View
          style={[
            styles.summaryCard,
            Shadow.soft,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}>
          <SurfaceGradient borderRadius={Radius.card} variant="softCard" />
          <StatItem label="Kelas" value={totalClassCount} />
          <View style={[styles.statDivider, { backgroundColor: theme.border }]} />
          <StatItem label="Praktikum" value={ownedPracticums.length} />
          <View style={[styles.statDivider, { backgroundColor: theme.border }]} />
          <StatItem
            accentColor={statusCounts.open > 0 ? theme.success : undefined}
            label="Sesi Aktif"
            value={statusCounts.active}
          />
        </View>

        {ownedPracticums.length > 0 ? (
          <SegmentedControl<SessionFilter>
            onChange={setStatusFilter}
            options={filterOptions}
            surface="elevated"
            value={statusFilter}
          />
        ) : null}

        {/* Header Daftar + Pintasan Tambah Sesi */}
        <View style={styles.sectionHeader}>
          <View style={styles.sectionTitleGroup}>
            <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
              Kelas & Sesi
            </Text>
            <View
              style={[styles.countBadge, { backgroundColor: theme.surfaceSubtle }]}>
              <Text style={[styles.countText, { color: theme.textSecondary }]}>
                {classGroups.length} kelas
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

        {ownedPracticums.length === 0 ? (
          <EmptyState
            title="Belum ada kelas ditugaskan"
            description="Daftar kelas, praktikum, dan sesi yang menjadi tanggung jawab Anda akan tampil di sini setelah diatur oleh Aslab."
          />
        ) : classGroups.length === 0 ? (
          <EmptyState
            title={
              statusFilter === 'active'
                ? 'Tidak ada sesi aktif'
                : 'Belum ada sesi selesai'
            }
            description={
              statusFilter === 'active'
                ? 'Seluruh sesi pada kelas yang Anda ampu sudah ditutup atau belum dijadwalkan.'
                : 'Sesi yang telah Anda tutup akan tampil pada filter ini.'
            }
            actionLabel="Tampilkan semua sesi"
            onAction={() => setStatusFilter('all')}
          />
        ) : (
          <View style={styles.classList}>
            {classGroups.map((group) => {
              const isClassExpanded = !collapsedClasses[group.classKey];

              return (
                <View
                  key={group.classKey}
                  style={[
                    styles.classCard,
                    Shadow.soft,
                    {
                      backgroundColor: theme.surface,
                      borderColor: theme.border,
                    },
                  ]}>
                  {/* Level 1: Header Kelas */}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: isClassExpanded }}
                    accessibilityLabel={`Kelas ${group.className}, ${group.practicums.length} praktikum, ${group.totalVisibleSessions} sesi`}
                    onPress={() => toggleClass(group.classKey)}
                    style={({ pressed }) => [
                      styles.classHeader,
                      pressed && { opacity: 0.78 },
                    ]}>
                    <View
                      style={[
                        styles.classIconWrap,
                        { backgroundColor: theme.primarySoft },
                      ]}>
                      <SymbolView
                        name={{
                          ios: 'book.closed',
                          android: 'menu_book',
                          web: 'menu_book',
                        }}
                        size={18}
                        tintColor={theme.primary}
                      />
                    </View>

                    <View style={styles.classHeaderText}>
                      <Text
                        numberOfLines={1}
                        style={[styles.classTitle, { color: theme.textPrimary }]}>
                        Kelas {group.className}
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={[styles.classMeta, { color: theme.textSecondary }]}>
                        {group.practicums.length} praktikum ·{' '}
                        {group.totalVisibleSessions} sesi
                      </Text>
                    </View>

                    <View style={styles.classHeaderRight}>
                      {group.openCount > 0 ? (
                        <View
                          style={[
                            styles.livePill,
                            { backgroundColor: theme.successSoft },
                          ]}>
                          <View
                            style={[
                              styles.liveDot,
                              { backgroundColor: theme.success },
                            ]}
                          />
                          <Text
                            style={[styles.livePillText, { color: theme.success }]}>
                            {group.openCount} dibuka
                          </Text>
                        </View>
                      ) : null}

                      <SymbolView
                        name={{
                          ios: isClassExpanded ? 'chevron.up' : 'chevron.down',
                          android: isClassExpanded
                            ? 'keyboard_arrow_up'
                            : 'keyboard_arrow_down',
                          web: isClassExpanded
                            ? 'keyboard_arrow_up'
                            : 'keyboard_arrow_down',
                        }}
                        size={20}
                        tintColor={theme.textSecondary}
                      />
                    </View>
                  </Pressable>

                  {/* Level 2: Daftar Praktikum di dalam Kelas */}
                  {isClassExpanded ? (
                    <View
                      style={[
                        styles.practicumContainer,
                        { borderTopColor: theme.border },
                      ]}>
                      {group.practicums.map((branch, branchIndex) => {
                        const { practicum, visibleSessions } = branch;
                        const isPracticumExpanded =
                          !collapsedPracticums[practicum.id];
                        const palette = getPracticumPalette(practicum.id, scheme);
                        const participantCount = practicum.studentIds?.length ?? 0;

                        return (
                          <View
                            key={practicum.id}
                            style={[
                              styles.practicumBranch,
                              branchIndex > 0 && {
                                borderTopWidth: StyleSheet.hairlineWidth,
                                borderTopColor: theme.border,
                                paddingTop: Spacing.three,
                              },
                            ]}>
                            <View style={styles.practicumHeaderRow}>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityState={{ expanded: isPracticumExpanded }}
                                accessibilityLabel={`${practicum.name}, ${visibleSessions.length} sesi`}
                                onPress={() => togglePracticum(practicum.id)}
                                style={({ pressed }) => [
                                  styles.practicumToggle,
                                  pressed && { opacity: 0.76 },
                                ]}>
                                <View
                                  style={[
                                    styles.practicumDot,
                                    { backgroundColor: palette.accent },
                                  ]}
                                />
                                <View style={styles.practicumTitleWrap}>
                                  <Text
                                    numberOfLines={2}
                                    style={[
                                      styles.practicumTitle,
                                      { color: theme.textPrimary },
                                    ]}>
                                    {practicum.name}
                                  </Text>
                                  <Text
                                    numberOfLines={1}
                                    style={[
                                      styles.practicumMeta,
                                      { color: theme.textSecondary },
                                    ]}>
                                    {participantCount} peserta ·{' '}
                                    {visibleSessions.length} sesi
                                  </Text>
                                </View>
                                <SymbolView
                                  name={{
                                    ios: isPracticumExpanded
                                      ? 'chevron.up'
                                      : 'chevron.down',
                                    android: isPracticumExpanded
                                      ? 'keyboard_arrow_up'
                                      : 'keyboard_arrow_down',
                                    web: isPracticumExpanded
                                      ? 'keyboard_arrow_up'
                                      : 'keyboard_arrow_down',
                                  }}
                                  size={18}
                                  tintColor={theme.textTertiary}
                                />
                              </Pressable>

                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={`Lihat peserta ${practicum.name}`}
                                hitSlop={4}
                                onPress={() =>
                                  router.push({
                                    pathname: '/asisten/practicum/[practicumId]',
                                    params: { practicumId: practicum.id },
                                  })
                                }
                                style={({ pressed }) => [
                                  styles.rosterChip,
                                  {
                                    backgroundColor: theme.surfaceSubtle,
                                    borderColor: theme.border,
                                    opacity: pressed ? 0.75 : 1,
                                  },
                                ]}>
                                <SymbolView
                                  name={{
                                    ios: 'person.2',
                                    android: 'group',
                                    web: 'group',
                                  }}
                                  size={14}
                                  tintColor={theme.textSecondary}
                                />
                                <Text
                                  style={[
                                    styles.rosterChipText,
                                    { color: theme.textPrimary },
                                  ]}>
                                  Peserta
                                </Text>
                              </Pressable>
                            </View>

                            {/* Level 3: Daftar Sesi Seragam di dalam Praktikum */}
                            {isPracticumExpanded ? (
                              <View
                                style={[
                                  styles.sessionTree,
                                  { borderLeftColor: theme.border },
                                ]}>
                                {visibleSessions.length === 0 ? (
                                  <Text
                                    style={[
                                      styles.noSessionText,
                                      { color: theme.textTertiary },
                                    ]}>
                                    Belum ada sesi terjadwal untuk praktikum ini.
                                  </Text>
                                ) : (
                                  visibleSessions.map((session) => (
                                    <UniformSessionRow
                                      key={session.id}
                                      onPress={() =>
                                        router.push({
                                          pathname: '/asisten/session/[sessionId]',
                                          params: {
                                            sessionId: session.id,
                                            practicumId: practicum.id,
                                          },
                                        })
                                      }
                                      session={session}
                                    />
                                  ))
                                )}

                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityLabel={`Tambah sesi untuk ${practicum.name}`}
                                  onPress={() =>
                                    router.push({
                                      pathname: '/asisten/session/form',
                                      params: { practicumId: practicum.id },
                                    })
                                  }
                                  style={({ pressed }) => [
                                    styles.addSessionInline,
                                    {
                                      borderColor: theme.borderStrong,
                                      backgroundColor: pressed
                                        ? theme.surfaceSubtle
                                        : 'transparent',
                                    },
                                  ]}>
                                  <SymbolView
                                    name={{ ios: 'plus', android: 'add', web: 'add' }}
                                    size={15}
                                    tintColor={theme.primary}
                                  />
                                  <Text
                                    style={[
                                      styles.addSessionInlineText,
                                      { color: theme.primary },
                                    ]}>
                                    Tambah sesi
                                  </Text>
                                </Pressable>
                              </View>
                            ) : null}
                          </View>
                        );
                      })}
                    </View>
                  ) : null}
                </View>
              );
            })}
          </View>
        )}
      </ScrollView>
    </TabScreen>
  );
}

/**
 * Baris sesi Level 3 dengan tinggi, batas, dan tata letak 100% seragam
 * untuk status `Dibuka`, `Belum dibuka`, maupun `Ditutup`.
 */
function UniformSessionRow({
  session,
  onPress,
}: {
  session: Session;
  onPress: () => void;
}) {
  const theme = useTheme();
  const isOpen = session.status === 'open';
  const isClosed = session.status === 'closed';
  const statusLabel = STATUS_LABEL[session.status];

  const displayDate = formatSessionDateDisplay(session.date);
  const relative = getRelativeDateLabel(session.date);
  const dateText = relative ? `${relative} · ${displayDate}` : displayDate;

  const accentBarColor = isOpen
    ? theme.success
    : isClosed
      ? theme.borderStrong
      : theme.primary;

  const badgeStyle = isOpen
    ? {
        bg: theme.successSoft,
        border: 'transparent',
        dot: theme.success,
        fg: theme.success,
      }
    : isClosed
      ? {
          bg: theme.surface,
          border: theme.borderStrong,
          dot: theme.textTertiary,
          fg: theme.textSecondary,
        }
      : {
          bg: theme.primarySoft,
          border: 'transparent',
          dot: theme.link,
          fg: theme.link,
        };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Sesi ${dateText}, pukul ${session.startTime} sampai ${session.endTime}, ruang ${session.room}, status ${statusLabel}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.sessionRow,
        {
          backgroundColor: isClosed ? theme.surfaceSubtle : theme.surface,
          borderColor: isOpen ? theme.success : theme.border,
          opacity: pressed ? 0.84 : 1,
        },
      ]}>
      <View style={[styles.sessionAccentBar, { backgroundColor: accentBarColor }]} />

      <View style={styles.sessionBody}>
        <View style={styles.sessionLineTop}>
          <Text
            numberOfLines={1}
            style={[styles.sessionDate, { color: theme.textPrimary }]}>
            {dateText}
          </Text>

          <View
            style={[
              styles.sessionBadge,
              {
                backgroundColor: badgeStyle.bg,
                borderColor: badgeStyle.border,
              },
            ]}>
            <View
              style={[styles.sessionBadgeDot, { backgroundColor: badgeStyle.dot }]}
            />
            <Text style={[styles.sessionBadgeText, { color: badgeStyle.fg }]}>
              {statusLabel}
            </Text>
          </View>
        </View>

        <View style={styles.sessionLineBottom}>
          <Text
            numberOfLines={1}
            style={[styles.sessionMeta, { color: theme.textSecondary }]}>
            {session.startTime}–{session.endTime} WIB · {session.room}
          </Text>
          <SymbolView
            name={{
              ios: 'chevron.right',
              android: 'chevron_right',
              web: 'chevron_right',
            }}
            size={15}
            tintColor={theme.textTertiary}
          />
        </View>
      </View>
    </Pressable>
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
  classList: {
    gap: Spacing.three,
  },
  classCard: {
    borderRadius: Radius.card,
    borderWidth: 1,
  },
  classHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two + 2,
    padding: Spacing.three,
    minHeight: 68,
  },
  classIconWrap: {
    width: 38,
    height: 38,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  classHeaderText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  classTitle: {
    ...Typography.cardTitle,
    fontWeight: '700',
  },
  classMeta: {
    ...Typography.caption,
  },
  classHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    flexShrink: 0,
  },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.two,
    paddingVertical: 4,
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: Radius.full,
  },
  livePillText: {
    ...Typography.caption,
    fontSize: 12,
    fontWeight: '700',
  },
  practicumContainer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.three,
    paddingBottom: Spacing.three,
    gap: Spacing.three,
  },
  practicumBranch: {
    gap: Spacing.two,
  },
  practicumHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  practicumToggle: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: 2,
  },
  practicumDot: {
    width: 10,
    height: 10,
    borderRadius: Radius.full,
    flexShrink: 0,
  },
  practicumTitleWrap: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  practicumTitle: {
    ...Typography.bodyStrong,
    fontSize: 15,
    lineHeight: 20,
  },
  practicumMeta: {
    ...Typography.caption,
    fontSize: 12,
  },
  rosterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 34,
    borderRadius: Radius.pill,
    borderWidth: 1,
    paddingHorizontal: Spacing.two + 2,
    flexShrink: 0,
  },
  rosterChipText: {
    ...Typography.caption,
    fontSize: 12,
    fontWeight: '600',
  },
  sessionTree: {
    marginLeft: 4,
    borderLeftWidth: 2,
    paddingLeft: Spacing.two + 4,
    gap: Spacing.two,
  },
  noSessionText: {
    ...Typography.caption,
    paddingVertical: Spacing.one,
  },
  sessionRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    minHeight: 66,
    borderRadius: Radius.md,
    borderWidth: 1,
    overflow: 'hidden',
  },
  sessionAccentBar: {
    width: 4,
    flexShrink: 0,
  },
  sessionBody: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 10,
    paddingHorizontal: Spacing.two + 4,
    justifyContent: 'center',
    gap: 4,
  },
  sessionLineTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  sessionDate: {
    ...Typography.label,
    flex: 1,
    minWidth: 0,
  },
  sessionBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: Radius.pill,
    borderWidth: 1,
    paddingHorizontal: Spacing.two,
    paddingVertical: 2,
    flexShrink: 0,
  },
  sessionBadgeDot: {
    width: 6,
    height: 6,
    borderRadius: Radius.full,
  },
  sessionBadgeText: {
    ...Typography.caption,
    fontSize: 12,
    fontWeight: '700',
  },
  sessionLineBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  sessionMeta: {
    ...Typography.caption,
    flex: 1,
    minWidth: 0,
    fontVariant: ['tabular-nums'],
  },
  addSessionInline: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.one,
    minHeight: 38,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  addSessionInlineText: {
    ...Typography.caption,
    fontWeight: '700',
  },
});
