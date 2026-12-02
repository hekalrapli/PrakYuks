import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  DashboardAlertsBanner,
  DashboardHeroCard,
  LabStatusStrip,
} from '@/components/aslab/dashboard-summary-cards';
import { FinanceSummaryCard } from '@/components/aslab/finance-summary-card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/screen-state';
import {
  SegmentedControl,
  type SegmentOption,
} from '@/components/ui/segmented-control';
import { SkeletonCardList } from '@/components/ui/skeleton';
import { TabScreen } from '@/components/ui/tab-screen';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { useAslabDashboard } from '@/hooks/use-aslab-dashboard';
import { useTheme } from '@/hooks/use-theme';
import {
  formatTimestampDisplay,
  getStartOfDayTimestamp,
} from '@/lib/session-date';
import type {
  DashboardClosedSessionItem,
  DashboardPeriod,
  DashboardSessionItem,
} from '@/services/dashboardService';
import { formatRupiah } from '@/services/labService';
import { useAuth } from '@/store/auth-context';

type DashboardDetailTab = 'schedule' | 'history' | 'finance';

const PERIOD_OPTIONS: SegmentOption<DashboardPeriod>[] = [
  { value: 'day', label: 'Hari ini' },
  { value: 'week', label: 'Minggu ini' },
  { value: 'month', label: 'Bulan ini' },
];

const MAX_VISIBLE_SESSIONS = 5;

function ActiveSessionRow({ item }: { item: DashboardSessionItem }) {
  const router = useRouter();
  const theme = useTheme();
  const isOpen = item.session.status === 'open';
  const badgeBg = item.isOverdueOpen
    ? theme.warningSoft
    : isOpen
      ? theme.successSoft
      : theme.primarySoft;
  const badgeFg = item.isOverdueOpen
    ? theme.warning
    : isOpen
      ? theme.success
      : theme.link;
  const badgeLabel = item.isOverdueOpen
    ? 'Melewati Jam'
    : isOpen
      ? 'Berlangsung'
      : 'Akan Datang';

  return (
    <Pressable
      accessibilityRole="button"
      disabled={!item.labId}
      onPress={() => {
        if (!item.labId) return;
        router.push({
          pathname: '/aslab/labs/[labId]',
          params: { labId: item.labId },
        });
      }}
      style={({ pressed }) => [
        styles.sessionCard,
        Shadow.soft,
        {
          backgroundColor: theme.surface,
          borderColor: theme.border,
          opacity: pressed && item.labId ? 0.88 : 1,
        },
      ]}>
      <View style={styles.sessionTop}>
        <Text
          numberOfLines={1}
          style={[styles.sessionTitle, { color: theme.textPrimary }]}>
          {item.practicumName}
        </Text>
        <View style={[styles.statusPill, { backgroundColor: badgeBg }]}>
          <View style={[styles.statusDot, { backgroundColor: badgeFg }]} />
          <Text style={[styles.statusText, { color: badgeFg }]}>
            {badgeLabel}
          </Text>
        </View>
      </View>

      <Text
        numberOfLines={1}
        style={[styles.sessionLine, { color: theme.textSecondary }]}>
        {item.session.date} · {item.session.startTime}–{item.session.endTime} ·{' '}
        {item.labName}
      </Text>

      <Text
        numberOfLines={1}
        style={[styles.sessionSubLine, { color: theme.textTertiary }]}>
        {item.className ? `Kelas ${item.className} · ` : ''}
        {item.assistantName}
      </Text>
    </Pressable>
  );
}

function ClosedSessionRow({
  item,
  metricsLoading,
}: {
  item: DashboardClosedSessionItem;
  metricsLoading: boolean;
}) {
  const router = useRouter();
  const theme = useTheme();

  return (
    <Pressable
      accessibilityRole="button"
      disabled={!item.labId}
      onPress={() => {
        if (!item.labId) return;
        router.push({
          pathname: '/aslab/labs/[labId]',
          params: { labId: item.labId },
        });
      }}
      style={({ pressed }) => [
        styles.sessionCard,
        Shadow.soft,
        {
          backgroundColor: theme.surface,
          borderColor: theme.border,
          opacity: pressed && item.labId ? 0.88 : 1,
        },
      ]}>
      <View style={styles.sessionTop}>
        <Text
          numberOfLines={1}
          style={[styles.sessionTitle, { color: theme.textPrimary }]}>
          {item.practicumName}
        </Text>
        <View
          style={[styles.statusPill, { backgroundColor: theme.surfaceSubtle }]}>
          <Text style={[styles.statusText, { color: theme.textSecondary }]}>
            Selesai
          </Text>
        </View>
      </View>

      <Text
        numberOfLines={1}
        style={[styles.sessionLine, { color: theme.textSecondary }]}>
        {item.session.date} · {item.session.startTime}–{item.session.endTime} ·{' '}
        {item.labName}
      </Text>

      {item.metrics ? (
        <View style={styles.metricsRow}>
          <Text style={[styles.metricInline, { color: theme.success }]}>
            {item.metrics.presentOnTime} tepat waktu
          </Text>
          <Text style={[styles.metricDot, { color: theme.textTertiary }]}>·</Text>
          <Text
            style={[
              styles.metricInline,
              {
                color:
                  item.metrics.presentLate > 0
                    ? theme.warning
                    : theme.textSecondary,
              },
            ]}>
            {item.metrics.presentLate} terlambat
          </Text>
          <Text style={[styles.metricDot, { color: theme.textTertiary }]}>·</Text>
          <Text style={[styles.metricInline, { color: theme.link }]}>
            {item.metrics.excusedLeave} izin
          </Text>
        </View>
      ) : metricsLoading ? (
        <Text style={[styles.sessionSubLine, { color: theme.textTertiary }]}>
          Memuat ringkasan kehadiran…
        </Text>
      ) : (
        <Text style={[styles.sessionSubLine, { color: theme.textTertiary }]}>
          {item.fineCount > 0
            ? `${item.fineCount} denda keterlambatan (${formatRupiah(item.fineTotalAmount)})`
            : 'Tidak ada catatan keterlambatan'}
        </Text>
      )}
    </Pressable>
  );
}

/**
 * FR-S4-P2-02: Dashboard Keberlangsungan Laboratorium & Keuangan Denda untuk Aslab.
 * Tata letak ringkas: filter periode, 1 strip alert prioritas, 1 kartu KPI datar,
 * status live per lab, serta sub-tab fokus (Jadwal · Riwayat · Denda).
 */
export default function AslabDashboardTab() {
  const router = useRouter();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { profile } = useAuth();

  const isAslab = profile?.role === 'aslab';
  const {
    period,
    setPeriod,
    snapshot,
    loading,
    metricsLoading,
    metricsPermissionNotice,
    refreshing,
    error,
    retry,
    refresh,
  } = useAslabDashboard(isAslab);

  const [detailTab, setDetailTab] = useState<DashboardDetailTab>('schedule');

  const firstName = useMemo(() => {
    const raw = profile?.name?.trim() ?? '';
    return raw ? raw.split(/\s+/)[0] : 'Aslab';
  }, [profile?.name]);

  const todayLabel = useMemo(
    () => formatTimestampDisplay(getStartOfDayTimestamp()),
    []
  );

  const detailTabs = useMemo<
    { key: DashboardDetailTab; label: string; count?: number }[]
  >(
    () => [
      {
        key: 'schedule',
        label: 'Jadwal',
        count: snapshot.activeSessions.length,
      },
      {
        key: 'history',
        label: 'Riwayat',
        count: snapshot.closedSessions.length,
      },
      {
        key: 'finance',
        label: 'Denda',
        count: snapshot.finance.lateIncidentCount,
      },
    ],
    [
      snapshot.activeSessions.length,
      snapshot.closedSessions.length,
      snapshot.finance.lateIncidentCount,
    ]
  );

  const visibleActiveSessions = snapshot.activeSessions.slice(
    0,
    MAX_VISIBLE_SESSIONS
  );
  const visibleClosedSessions = snapshot.closedSessions.slice(
    0,
    MAX_VISIBLE_SESSIONS
  );

  return (
    <TabScreen title="Dashboard">
      {loading ? (
        <View style={styles.loadingWrap}>
          <SkeletonCardList count={4} />
        </View>
      ) : error ? (
        <ErrorState message={error} onRetry={retry} />
      ) : (
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[
            styles.content,
            { paddingBottom: Math.max(insets.bottom, Spacing.two) + Spacing.six },
          ]}
          refreshControl={
            <RefreshControl
              colors={[theme.primary]}
              onRefresh={refresh}
              refreshing={refreshing}
              tintColor={theme.textSecondary}
            />
          }
          showsVerticalScrollIndicator={false}>
          {/* 1. Header ringkas + Filter Periode */}
          <View style={styles.topStack}>
            <View style={styles.greetingRow}>
              <Text
                numberOfLines={1}
                style={[styles.greetingTitle, { color: theme.textPrimary }]}>
                Halo, {firstName}
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.greetingDate, { color: theme.textSecondary }]}>
                {todayLabel}
              </Text>
            </View>

            <SegmentedControl<DashboardPeriod>
              onChange={setPeriod}
              options={PERIOD_OPTIONS}
              surface="elevated"
              value={period}
            />
          </View>

          {/* 2. Maksimal 1 strip alert prioritas (hilang otomatis jika aman) */}
          <DashboardAlertsBanner alerts={snapshot.alerts} />

          {/* 3. Kartu Ringkasan KPI datar tanpa nested card */}
          <DashboardHeroCard snapshot={snapshot} />

          {/* 4. Status Live per Laboratorium */}
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                Status Laboratorium
              </Text>
              <Pressable
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => router.navigate('/aslab/labs')}
                style={({ pressed }) => [{ opacity: pressed ? 0.72 : 1 }]}>
                <Text style={[styles.sectionAction, { color: theme.link }]}>
                  Kelola
                </Text>
              </Pressable>
            </View>

            {snapshot.labStatuses.length > 0 ? (
              <LabStatusStrip items={snapshot.labStatuses} />
            ) : (
              <EmptyState
                title="Belum ada laboratorium"
                description="Tambahkan laboratorium pertama melalui tab Kelola."
                actionLabel="Tambah laboratorium"
                onAction={() => router.push('/aslab/labs/form')}
              />
            )}
          </View>

          {/* 5. Konten Fokus Berbasis Sub-Tab (Jadwal · Riwayat · Denda) */}
          <View style={styles.section}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.tabRow}>
              {detailTabs.map((tab) => {
                const active = detailTab === tab.key;
                const label =
                  tab.count && tab.count > 0
                    ? `${tab.label} (${tab.count})`
                    : tab.label;

                return (
                  <Pressable
                    key={tab.key}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    onPress={() => setDetailTab(tab.key)}
                    style={({ pressed }) => [
                      styles.tabChip,
                      {
                        backgroundColor: active ? theme.primary : theme.surface,
                        borderColor: active ? theme.primary : theme.border,
                        opacity: pressed ? 0.8 : 1,
                      },
                    ]}>
                    <Text
                      style={[
                        styles.tabChipText,
                        { color: active ? theme.onPrimary : theme.textSecondary },
                      ]}>
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>

            {detailTab === 'schedule' ? (
              visibleActiveSessions.length > 0 ? (
                <View style={styles.listStack}>
                  {visibleActiveSessions.map((item) => (
                    <ActiveSessionRow
                      key={`${item.session.practicumId}_${item.session.id}`}
                      item={item}
                    />
                  ))}
                </View>
              ) : (
                <View
                  style={[
                    styles.inlineEmpty,
                    {
                      backgroundColor: theme.surface,
                      borderColor: theme.border,
                    },
                  ]}>
                  <Text
                    style={[
                      styles.inlineEmptyText,
                      { color: theme.textSecondary },
                    ]}>
                    Tidak ada sesi berlangsung atau akan datang pada periode{' '}
                    {snapshot.bounds.label.toLowerCase()}.
                  </Text>
                </View>
              )
            ) : null}

            {detailTab === 'history' ? (
              <View style={styles.listStack}>
                {metricsPermissionNotice ? (
                  <View
                    style={[
                      styles.noticeBox,
                      {
                        backgroundColor: theme.warningSoft,
                        borderColor: theme.border,
                      },
                    ]}>
                    <Text style={[styles.noticeText, { color: theme.warning }]}>
                      Rincian hadir/izin per sesi memerlukan aturan Firestore
                      terbaru (`firestore.rules`) untuk peran Aslab.
                    </Text>
                  </View>
                ) : null}

                {visibleClosedSessions.length > 0 ? (
                  visibleClosedSessions.map((item) => (
                    <ClosedSessionRow
                      key={`${item.session.practicumId}_${item.session.id}`}
                      item={item}
                      metricsLoading={metricsLoading}
                    />
                  ))
                ) : (
                  <View
                    style={[
                      styles.inlineEmpty,
                      {
                        backgroundColor: theme.surface,
                        borderColor: theme.border,
                      },
                    ]}>
                    <Text
                      style={[
                        styles.inlineEmptyText,
                        { color: theme.textSecondary },
                      ]}>
                      Belum ada kegiatan laboratorium yang selesai pada periode{' '}
                      {snapshot.bounds.label.toLowerCase()}.
                    </Text>
                  </View>
                )}
              </View>
            ) : null}

            {detailTab === 'finance' ? (
              <FinanceSummaryCard
                periodLabel={snapshot.bounds.label}
                finance={snapshot.finance}
              />
            ) : null}
          </View>
        </ScrollView>
      )}
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  loadingWrap: {
    flex: 1,
    padding: Spacing.three,
  },
  content: {
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.one,
    gap: Spacing.four,
  },
  topStack: {
    gap: Spacing.two,
  },
  greetingRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  greetingTitle: {
    ...Typography.sectionTitle,
    fontWeight: '700',
    flexShrink: 1,
  },
  greetingDate: {
    ...Typography.caption,
    flexShrink: 0,
  },
  section: {
    gap: Spacing.two + 2,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  sectionTitle: {
    ...Typography.cardTitle,
  },
  sectionAction: {
    ...Typography.label,
  },
  tabRow: {
    gap: Spacing.two,
    paddingVertical: 2,
  },
  tabChip: {
    minHeight: 38,
    borderRadius: Radius.pill,
    borderWidth: 1,
    paddingHorizontal: Spacing.three,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabChipText: {
    ...Typography.caption,
    fontWeight: '700',
  },
  listStack: {
    gap: Spacing.two,
  },
  sessionCard: {
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.three,
    gap: Spacing.one + 2,
  },
  sessionTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  sessionTitle: {
    ...Typography.bodyStrong,
    fontSize: 15,
    lineHeight: 20,
    flex: 1,
    minWidth: 0,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.two,
    paddingVertical: 4,
    flexShrink: 0,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: Radius.full,
  },
  statusText: {
    ...Typography.caption,
    fontWeight: '700',
    fontSize: 12,
  },
  sessionLine: {
    ...Typography.caption,
  },
  sessionSubLine: {
    ...Typography.caption,
    fontSize: 12,
  },
  metricsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: Spacing.one + 2,
    marginTop: 2,
  },
  metricInline: {
    ...Typography.caption,
    fontWeight: '700',
    fontSize: 12,
  },
  metricDot: {
    ...Typography.caption,
    fontSize: 12,
  },
  inlineEmpty: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    padding: Spacing.three,
  },
  inlineEmptyText: {
    ...Typography.caption,
    lineHeight: 19,
  },
  noticeBox: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    padding: Spacing.two + 4,
  },
  noticeText: {
    ...Typography.caption,
    fontSize: 12,
    lineHeight: 17,
  },
});
