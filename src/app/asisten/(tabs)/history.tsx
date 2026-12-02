import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  SectionList,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { PracticumPickerModal } from '@/components/attendance/practicum-picker-modal';
import { ScheduleListItem } from '@/components/attendance/schedule-list-item';
import { SessionDateHeader } from '@/components/attendance/session-date-header';
import { EmptyState } from '@/components/ui/empty-state';
import { SurfaceGradient } from '@/components/ui/orange-gradient';
import { ErrorState } from '@/components/ui/screen-state';
import { SkeletonCardList } from '@/components/ui/skeleton';
import { TabScreen } from '@/components/ui/tab-screen';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { usePracticumFeed } from '@/hooks/use-practicum-feed';
import { useTheme } from '@/hooks/use-theme';
import type { SchedulePracticumOption } from '@/lib/schedule-organizer';
import { compareSessions, getEffectiveSessionStatus } from '@/lib/session-date';
import { useAuth } from '@/store/auth-context';
import type { Practicum, Session } from '@/types/attendance';

interface HistoryRow {
  session: Session;
  practicum: Practicum;
}

export default function AsistenHistoryScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { profile } = useAuth();
  const { practicums, sessions, loading, refreshing, error, retry, refresh } =
    usePracticumFeed('asisten', profile?.uid);

  const [selectedPracticumId, setSelectedPracticumId] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  const practicumById = useMemo(
    () => new Map(practicums.map((practicum) => [practicum.id, practicum])),
    [practicums]
  );

  const allClosedRows = useMemo<HistoryRow[]>(
    () =>
      sessions
        .filter((session) => getEffectiveSessionStatus(session) === 'closed')
        .flatMap((session) => {
          const practicum = practicumById.get(session.practicumId);
          return practicum ? [{ session, practicum }] : [];
        })
        .sort((a, b) => compareSessions(b.session, a.session)),
    [sessions, practicumById]
  );

  const practicumOptions = useMemo<SchedulePracticumOption[]>(() => {
    const counts = new Map<string, number>();
    allClosedRows.forEach((row) => {
      counts.set(row.practicum.id, (counts.get(row.practicum.id) ?? 0) + 1);
    });
    return practicums
      .filter((p) => (counts.get(p.id) ?? 0) > 0)
      .map((p) => ({
        id: p.id,
        label: p.name,
        fullName: p.name,
        className: p.className,
        count: counts.get(p.id) ?? 0,
      }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'id'));
  }, [allClosedRows, practicums]);

  const activePracticumId =
    selectedPracticumId &&
    practicumOptions.some((opt) => opt.id === selectedPracticumId)
      ? selectedPracticumId
      : null;

  const activePracticum = activePracticumId
    ? practicumById.get(activePracticumId) ?? null
    : null;

  const filteredRows = useMemo(
    () =>
      activePracticumId
        ? allClosedRows.filter((row) => row.practicum.id === activePracticumId)
        : allClosedRows,
    [allClosedRows, activePracticumId]
  );

  const sections = useMemo(() => {
    const grouped = new Map<string, HistoryRow[]>();
    filteredRows.forEach((row) => {
      const existing = grouped.get(row.session.date) ?? [];
      existing.push(row);
      grouped.set(row.session.date, existing);
    });
    return Array.from(grouped, ([date, data]) => ({ title: date, data }));
  }, [filteredRows]);

  if (loading) {
    return (
      <TabScreen title="Riwayat">
        <View style={styles.loadingWrap}>
          <SkeletonCardList count={3} />
        </View>
      </TabScreen>
    );
  }

  if (error) {
    return (
      <TabScreen title="Riwayat">
        <ErrorState message={error} onRetry={retry} />
      </TabScreen>
    );
  }

  return (
    <TabScreen title="Riwayat">
      <SectionList
        sections={sections}
        keyExtractor={(item) => item.session.id}
        style={styles.list}
        contentContainerStyle={styles.content}
        stickySectionHeadersEnabled={false}
        refreshControl={
          <RefreshControl
            colors={[theme.primary]}
            onRefresh={refresh}
            refreshing={refreshing}
            tintColor={theme.textSecondary}
          />
        }
        ListHeaderComponent={
          allClosedRows.length > 0 ? (
            <View style={styles.headerBlock}>
              <View
                style={[
                  styles.summaryCard,
                  Shadow.soft,
                  { backgroundColor: theme.surface, borderColor: theme.border },
                ]}>
                <SurfaceGradient borderRadius={Radius.card} variant="softCard" />
                <View style={styles.summaryRow}>
                  <View style={styles.summaryText}>
                    <Text style={[styles.summaryTitle, { color: theme.textPrimary }]}>
                      {filteredRows.length} Sesi Selesai
                    </Text>
                    <Text style={[styles.summarySub, { color: theme.textSecondary }]}>
                      Ketuk sesi untuk melihat rekap kehadiran praktikan
                    </Text>
                  </View>
                </View>
              </View>

              {practicumOptions.length > 1 ? (
                <View style={styles.filterRow}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Filter riwayat berdasarkan kelas"
                    onPress={() => setPickerOpen(true)}
                    style={({ pressed }) => [
                      styles.filterPill,
                      {
                        backgroundColor: activePracticum
                          ? theme.primarySoft
                          : theme.surface,
                        borderColor: activePracticum
                          ? theme.primary
                          : theme.border,
                        opacity: pressed ? 0.8 : 1,
                      },
                    ]}>
                    <SymbolView
                      name={{
                        ios: 'book.closed',
                        android: 'menu_book',
                        web: 'menu_book',
                      }}
                      size={16}
                      tintColor={
                        activePracticum ? theme.primary : theme.textSecondary
                      }
                    />
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.filterLabel,
                        {
                          color: activePracticum
                            ? theme.primary
                            : theme.textPrimary,
                        },
                      ]}>
                      {activePracticum
                        ? `${activePracticum.name} (${activePracticum.className})`
                        : 'Semua kelas'}
                    </Text>
                    <SymbolView
                      name={{
                        ios: 'chevron.down',
                        android: 'keyboard_arrow_down',
                        web: 'keyboard_arrow_down',
                      }}
                      size={16}
                      tintColor={
                        activePracticum ? theme.primary : theme.textSecondary
                      }
                    />
                  </Pressable>

                  {activePracticum ? (
                    <Pressable
                      accessibilityLabel="Hapus filter kelas"
                      accessibilityRole="button"
                      hitSlop={6}
                      onPress={() => setSelectedPracticumId(null)}
                      style={({ pressed }) => [
                        styles.clearBtn,
                        {
                          backgroundColor: theme.surfaceSubtle,
                          borderColor: theme.border,
                          opacity: pressed ? 0.75 : 1,
                        },
                      ]}>
                      <SymbolView
                        name={{ ios: 'xmark', android: 'close', web: 'close' }}
                        size={15}
                        tintColor={theme.textSecondary}
                      />
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          <EmptyState
            title="Belum ada riwayat sesi"
            description="Sesi yang telah Anda tutup akan muncul di sini beserta rekap kehadirannya."
          />
        }
        renderSectionHeader={({ section }) => (
          <SessionDateHeader date={section.title} />
        )}
        renderItem={({ item }) => (
          <View style={styles.item}>
            <ScheduleListItem
              assistantName={item.practicum.assistantName ?? profile?.name}
              onPress={() =>
                router.push({
                  pathname: '/asisten/session/[sessionId]/recap',
                  params: {
                    sessionId: item.session.id,
                    practicumId: item.practicum.id,
                  },
                })
              }
              practicum={item.practicum}
              session={item.session}
            />
          </View>
        )}
      />

      <PracticumPickerModal
        visible={pickerOpen}
        options={practicumOptions}
        selectedPracticumId={activePracticumId}
        totalCount={allClosedRows.length}
        onSelect={setSelectedPracticumId}
        onClose={() => setPickerOpen(false)}
      />
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1 },
  loadingWrap: {
    flex: 1,
    padding: Spacing.three,
  },
  content: {
    padding: Spacing.three,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.five,
    maxWidth: 560,
    alignSelf: 'center',
    width: '100%',
  },
  headerBlock: {
    gap: Spacing.two,
    marginBottom: Spacing.two,
  },
  summaryCard: {
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.three,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  summaryText: {
    flex: 1,
    gap: 2,
  },
  summaryTitle: {
    ...Typography.cardTitle,
    fontWeight: '700',
  },
  summarySub: {
    ...Typography.caption,
  },
  filterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  filterPill: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: Radius.pill,
    borderWidth: 1,
    paddingHorizontal: Spacing.three,
  },
  filterLabel: {
    ...Typography.label,
    flex: 1,
    minWidth: 0,
  },
  clearBtn: {
    width: 44,
    height: 44,
    borderRadius: Radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  item: { paddingBottom: Spacing.two },
});
