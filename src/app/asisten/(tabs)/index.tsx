import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native';

import { isSessionHappeningNow } from '@/components/attendance/now-marker';
import { ScheduleFilterBar } from '@/components/attendance/schedule-filter-bar';
import { ScheduleTimelineItem } from '@/components/attendance/schedule-timeline-item';
import { SessionDateHeader } from '@/components/attendance/session-date-header';
import { SessionHighlightCard } from '@/components/attendance/session-highlight-card';
import { EmptyState } from '@/components/ui/empty-state';
import { SurfaceGradient } from '@/components/ui/orange-gradient';
import { ErrorState } from '@/components/ui/screen-state';
import { SkeletonCardList } from '@/components/ui/skeleton';
import { TabScreen } from '@/components/ui/tab-screen';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { usePracticumFeed } from '@/hooks/use-practicum-feed';
import { useTheme } from '@/hooks/use-theme';
import {
  organizeSchedule,
  type ScheduleDateRange,
  type ScheduleRow,
  type ScheduleStatusFilter,
} from '@/lib/schedule-organizer';
import {
  formatTimestampDisplay,
  getEffectiveSessionStatus,
  parseSessionDate,
} from '@/lib/session-date';
import { isAssistantOfPracticum } from '@/services/scheduleService';
import { useAuth } from '@/store/auth-context';
import type { Practicum, Session } from '@/types/attendance';

export default function AsistenScheduleScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { profile } = useAuth();
  const { practicums, sessions, loading, refreshing, error, retry, refresh } =
    usePracticumFeed('asisten', profile?.uid);

  const [statusFilter, setStatusFilter] = useState<ScheduleStatusFilter>('active');
  const [dateRange, setDateRange] = useState<ScheduleDateRange>('all');
  const [selectedPracticumId, setSelectedPracticumId] = useState<string | null>(null);
  const [selectedDateMs, setSelectedDateMs] = useState<number | null>(null);

  const handleChangeStatus = (nextStatus: ScheduleStatusFilter) => {
    setStatusFilter(nextStatus);
    if (selectedDateMs === null) {
      if ((nextStatus === 'all' || nextStatus === 'closed') && dateRange === 'all') {
        setDateRange('month');
      } else if (nextStatus === 'active' && dateRange === 'month') {
        setDateRange('all');
      }
    }
  };

  const practicumById = useMemo(
    () => new Map(practicums.map((practicum) => [practicum.id, practicum])),
    [practicums]
  );

  const rows = useMemo<ScheduleRow[]>(
    () =>
      sessions.flatMap((session) => {
        const practicum = practicumById.get(session.practicumId);
        return practicum ? [{ session, practicum }] : [];
      }),
    [sessions, practicumById]
  );

  const activePracticumId =
    selectedPracticumId && practicumById.has(selectedPracticumId)
      ? selectedPracticumId
      : null;

  const organized = useMemo(
    () =>
      organizeSchedule({
        practicums,
        rows,
        statusFilter,
        selectedPracticumId: activePracticumId,
        selectedDateMs,
        dateRange,
      }),
    [practicums, rows, statusFilter, activePracticumId, selectedDateMs, dateRange]
  );

  const scopedCounts = useMemo(() => {
    const scoped = rows.filter((row) => {
      if (activePracticumId && row.practicum.id !== activePracticumId) {
        return false;
      }
      if (selectedDateMs !== null && parseSessionDate(row.session.date) !== selectedDateMs) {
        return false;
      }
      return true;
    });
    return {
      open: scoped.filter(
        (row) => getEffectiveSessionStatus(row.session) === 'open'
      ).length,
      upcoming: scoped.filter(
        (row) => getEffectiveSessionStatus(row.session) === 'upcoming'
      ).length,
      closed: scoped.filter(
        (row) => getEffectiveSessionStatus(row.session) === 'closed'
      ).length,
    };
  }, [rows, activePracticumId, selectedDateMs]);

  const selectedPracticum = activePracticumId
    ? practicumById.get(activePracticumId) ?? null
    : null;

  const isAsisten = profile?.role === 'asisten';
  const ownedPracticums =
    isAsisten && profile?.uid
      ? practicums.filter((item) => isAssistantOfPracticum(item, profile.uid))
      : [];

  if (loading) {
    return (
      <TabScreen title="Jadwal">
        <SkeletonCardList count={4} />
      </TabScreen>
    );
  }

  if (error) {
    return (
      <TabScreen title="Jadwal">
        <ErrorState message={error} onRetry={retry} />
      </TabScreen>
    );
  }

  const openSession = (practicum: Practicum, session: Session) => {
    router.push({
      pathname: '/asisten/session/[sessionId]',
      params: { sessionId: session.id, practicumId: practicum.id },
    });
  };

  const highlight = organized.highlight;
  const now = new Date();

  const renderHeader = () => {
    if (rows.length === 0 || organized.filteredTotalCount === 0) {
      return null;
    }

    return (
      <View style={styles.header}>
        {highlight ? (
          <SessionHighlightCard
            onPress={() => openSession(highlight.practicum, highlight.session)}
            practicum={highlight.practicum}
            session={highlight.session}
          />
        ) : null}

        <View
          style={[
            styles.summaryCard,
            Shadow.soft,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}>
          <SurfaceGradient borderRadius={Radius.card} variant="softCard" />
          <View style={styles.summaryItem}>
            <Text
              style={[
                styles.summaryValue,
                {
                  color:
                    scopedCounts.open > 0 ? theme.success : theme.textPrimary,
                },
              ]}>
              {scopedCounts.open}
            </Text>
            <Text style={[styles.summaryLabel, { color: theme.textSecondary }]}>
              Dibuka
            </Text>
          </View>
          <View style={[styles.summaryDivider, { backgroundColor: theme.border }]} />
          <View style={styles.summaryItem}>
            <Text style={[styles.summaryValue, { color: theme.textPrimary }]}>
              {scopedCounts.upcoming}
            </Text>
            <Text style={[styles.summaryLabel, { color: theme.textSecondary }]}>
              Belum Dibuka
            </Text>
          </View>
          <View style={[styles.summaryDivider, { backgroundColor: theme.border }]} />
          <View style={styles.summaryItem}>
            <Text style={[styles.summaryValue, { color: theme.textPrimary }]}>
              {scopedCounts.closed}
            </Text>
            <Text style={[styles.summaryLabel, { color: theme.textSecondary }]}>
              Selesai
            </Text>
          </View>
        </View>
      </View>
    );
  };

  const renderEmpty = () => {
    if (rows.length === 0) {
      return (
        <EmptyState
          title={
            ownedPracticums.length === 0
              ? 'Belum ada kelas ditugaskan'
              : 'Belum ada jadwal sesi'
          }
          description={
            ownedPracticums.length === 0
              ? 'Kelas praktikum yang menjadi tanggung jawab Anda akan tampil di sini setelah diatur oleh Aslab.'
              : 'Tambahkan sesi baru untuk mulai membuka dan memantau presensi praktikan.'
          }
          actionLabel={
            isAsisten && ownedPracticums.length > 0 ? 'Tambah sesi' : undefined
          }
          onAction={
            isAsisten && ownedPracticums.length > 0
              ? () => router.push('/asisten/session/form')
              : undefined
          }
        />
      );
    }

    if (organized.filteredTotalCount > 0) {
      return null;
    }

    const dateDisplay =
      selectedDateMs !== null ? formatTimestampDisplay(selectedDateMs) : null;
    const scopeSuffix = selectedPracticum ? ` untuk ${selectedPracticum.name}` : '';

    if (dateDisplay && organized.statusCounts.all === 0) {
      return (
        <EmptyState
          title={`Tidak ada praktikum pada ${dateDisplay}`}
          description={
            selectedPracticum
              ? `Tidak ada jadwal ${selectedPracticum.name} pada tanggal ini.`
              : 'Tidak ada jadwal praktikum pada tanggal yang dipilih.'
          }
          actionLabel="Tampilkan semua tanggal"
          onAction={() => setSelectedDateMs(null)}
        />
      );
    }

    if (statusFilter === 'active' && organized.statusCounts.closed > 0) {
      return (
        <EmptyState
          title={
            dateDisplay
              ? `Tidak ada sesi aktif pada ${dateDisplay}`
              : `Tidak ada sesi aktif${scopeSuffix}`
          }
          description={`Terdapat ${organized.statusCounts.closed} sesi yang sudah ditutup. Anda dapat melihatnya pada tab Selesai.`}
          actionLabel={`Lihat sesi selesai (${organized.statusCounts.closed})`}
          onAction={() => handleChangeStatus('closed')}
        />
      );
    }

    if (statusFilter === 'active' && organized.statusCounts.all > 0) {
      return (
        <EmptyState
          title={
            dateDisplay
              ? `Tidak ada sesi aktif pada ${dateDisplay}`
              : `Tidak ada sesi aktif${scopeSuffix}`
          }
          description={`Jadwal sebelumnya sudah melewati waktu saat ini. Anda masih dapat melihat ${organized.statusCounts.all} sesi di tab Semua.`}
          actionLabel={`Lihat semua sesi (${organized.statusCounts.all})`}
          onAction={() => handleChangeStatus('all')}
        />
      );
    }

    if (statusFilter === 'closed' && organized.statusCounts.active > 0) {
      return (
        <EmptyState
          title={
            dateDisplay
              ? `Belum ada sesi selesai pada ${dateDisplay}`
              : `Belum ada sesi selesai${scopeSuffix}`
          }
          description={`Terdapat ${organized.statusCounts.active} sesi aktif pada filter ini. Cek pada tab Aktif.`}
          actionLabel={`Lihat sesi aktif (${organized.statusCounts.active})`}
          onAction={() => handleChangeStatus('active')}
        />
      );
    }

    if (
      selectedDateMs === null &&
      dateRange !== 'all' &&
      organized.rangeCounts.all > 0
    ) {
      const rangeLabel =
        dateRange === 'today'
          ? 'hari ini'
          : dateRange === 'week'
            ? '7 hari'
            : '30 hari';
      return (
        <EmptyState
          title={`Tidak ada sesi dalam rentang ${rangeLabel}`}
          description={`Terdapat ${organized.rangeCounts.all} sesi di luar rentang ${rangeLabel}.`}
          actionLabel={`Tampilkan semua tanggal (${organized.rangeCounts.all})`}
          onAction={() => setDateRange('all')}
        />
      );
    }

    if (activePracticumId !== null) {
      return (
        <EmptyState
          title="Belum ada sesi terjadwal"
          description={`Belum ada sesi${scopeSuffix}.`}
          actionLabel="Tampilkan semua praktikum"
          onAction={() => setSelectedPracticumId(null)}
        />
      );
    }

    return (
      <EmptyState
        title="Tidak ada sesi"
        description="Tidak ada sesi yang sesuai dengan filter yang dipilih."
      />
    );
  };

  return (
    <TabScreen title="Jadwal">
      {rows.length > 0 ? (
        <ScheduleFilterBar
          dateIndicators={organized.dateIndicators}
          dateRange={dateRange}
          onChangeDateRange={setDateRange}
          onChangeStatus={handleChangeStatus}
          onSelectDate={setSelectedDateMs}
          onSelectPracticum={setSelectedPracticumId}
          practicumOptions={organized.practicumOptions}
          rangeCounts={organized.rangeCounts}
          selectedDateMs={selectedDateMs}
          selectedPracticumId={activePracticumId}
          statusCounts={organized.statusCounts}
          statusFilter={statusFilter}
        />
      ) : null}

      <SectionList
        sections={organized.sections}
        keyExtractor={(slot) => slot.key}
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
        ListHeaderComponent={renderHeader}
        ListEmptyComponent={renderEmpty}
        renderSectionHeader={({ section }) => (
          <SessionDateHeader
            count={section.sessionCount}
            date={section.title}
            highlightTone={section.highlightTone}
            relativeLabel={section.relativeLabel}
          />
        )}
        renderItem={({ item, section }) => (
          <ScheduleTimelineItem
            getAssistantName={(row) => row.practicum.assistantName ?? profile?.name}
            isNow={item.rows.some((row) => isSessionHappeningNow(row.session, now))}
            onPressSession={openSession}
            showDate={section.highlightTone === 'open'}
            slot={item}
          />
        )}
      />
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1 },
  content: {
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.five,
    maxWidth: 560,
    alignSelf: 'center',
    width: '100%',
  },
  header: { gap: Spacing.three, marginTop: Spacing.one, marginBottom: Spacing.one },
  summaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.card,
    borderWidth: 1,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.two,
  },
  summaryItem: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
    paddingVertical: Spacing.one,
  },
  summaryValue: {
    ...Typography.cardTitle,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  summaryLabel: {
    ...Typography.caption,
    fontSize: 12,
  },
  summaryDivider: {
    width: 1,
    height: 26,
  },
});
