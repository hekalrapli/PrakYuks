import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { ScheduleListItem } from '@/components/attendance/schedule-list-item';
import { AppButton } from '@/components/ui/app-button';
import { DetailScreen } from '@/components/ui/detail-screen';
import { DraggableDetailSheet } from '@/components/ui/draggable-sheet';
import { EmptyState } from '@/components/ui/empty-state';
import { SurfaceGradient } from '@/components/ui/orange-gradient';
import { ErrorState, LoadingState } from '@/components/ui/screen-state';
import {
  SegmentedControl,
  type SegmentOption,
} from '@/components/ui/segmented-control';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { usePracticumDetail } from '@/hooks/use-practicum-detail';
import { useTheme } from '@/hooks/use-theme';
import {
  compareSessions,
  getEffectiveSessionStatus,
  isSessionActiveNow,
} from '@/lib/session-date';
import { isAssistantOfPracticum } from '@/services/scheduleService';
import { useAuth } from '@/store/auth-context';
import type { SessionStatus } from '@/types/attendance';

type ClassTab = 'sesi' | 'peserta';
type SessionFilter = 'all' | 'active' | 'closed';

const STATUS_PRIORITY: Record<SessionStatus, number> = {
  open: 0,
  upcoming: 1,
  closed: 2,
};

function initialsOf(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

/**
 * Detail Kelas milik Asprak (read-only untuk profil kelas & peserta).
 * Asprak fokus melihat daftar sesi, menambah sesi baru, dan membuka detail sesi
 * untuk buka/pantau/tutup presensi. Distribusi peserta dikelola oleh Aslab.
 */
export default function AsistenClassDetailScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { profile } = useAuth();
  const { practicumId } = useLocalSearchParams<{ practicumId: string }>();

  const {
    practicum,
    sessions,
    participants,
    participantsLoading,
    loading,
    error,
    retry,
  } = usePracticumDetail(practicumId);

  const [activeTab, setActiveTab] = useState<ClassTab>('sesi');
  const [sessionFilter, setSessionFilter] = useState<SessionFilter>('all');

  const sortedSessions = useMemo(() => {
    const now = new Date();
    return [...sessions].sort((a, b) => {
      const statusA = getEffectiveSessionStatus(a, now);
      const statusB = getEffectiveSessionStatus(b, now);
      const rankDiff = STATUS_PRIORITY[statusA] - STATUS_PRIORITY[statusB];
      if (rankDiff !== 0) {
        return rankDiff;
      }
      if (statusA === 'closed') {
        return compareSessions(b, a);
      }
      return compareSessions(a, b);
    });
  }, [sessions]);

  const visibleSessions = useMemo(() => {
    if (sessionFilter === 'all') {
      return sortedSessions;
    }
    if (sessionFilter === 'active') {
      return sortedSessions.filter((s) => isSessionActiveNow(s));
    }
    return sortedSessions.filter(
      (s) => getEffectiveSessionStatus(s) === 'closed'
    );
  }, [sortedSessions, sessionFilter]);

  if (!practicumId) {
    return (
      <DetailScreen title="Detail Praktikum">
        <View style={styles.fallback}>
          <EmptyState
            title="Praktikum tidak ditemukan"
            description="Praktikum yang Anda cari tidak tersedia."
            actionLabel="Kembali ke jadwal"
            onAction={() => router.replace('/asisten')}
          />
        </View>
      </DetailScreen>
    );
  }

  if (loading) {
    return (
      <DetailScreen title="Detail Praktikum">
        <View style={styles.fallback}>
          <LoadingState label="Memuat detail praktikum…" />
        </View>
      </DetailScreen>
    );
  }

  if (error) {
    return (
      <DetailScreen title="Detail Praktikum">
        <View style={styles.fallback}>
          <ErrorState message={error} onRetry={retry} />
        </View>
      </DetailScreen>
    );
  }

  if (!practicum) {
    return (
      <DetailScreen title="Detail Praktikum">
        <View style={styles.fallback}>
          <EmptyState
            title="Praktikum tidak ditemukan"
            description="Praktikum tidak tersedia atau sudah dihapus oleh Aslab."
            actionLabel="Kembali ke jadwal"
            onAction={() => router.replace('/asisten')}
          />
        </View>
      </DetailScreen>
    );
  }

  const canManage =
    profile?.role === 'asisten' && isAssistantOfPracticum(practicum, profile.uid);
  if (!canManage) {
    return <Redirect href="/asisten" />;
  }

  const studentIds = practicum.studentIds ?? [];
  const activeCount = sessions.filter((s) => isSessionActiveNow(s)).length;
  const closedCount = sessions.filter(
    (s) => getEffectiveSessionStatus(s) === 'closed'
  ).length;

  const tabOptions: SegmentOption<ClassTab>[] = [
    { value: 'sesi', label: 'Daftar Sesi', count: sessions.length },
    { value: 'peserta', label: 'Peserta', count: studentIds.length },
  ];

  const sessionFilterOptions: SegmentOption<SessionFilter>[] = [
    { value: 'all', label: 'Semua', count: sessions.length },
    { value: 'active', label: 'Aktif', count: activeCount },
    { value: 'closed', label: 'Selesai', count: closedCount },
  ];

  return (
    <DetailScreen title="Detail Praktikum">
      <DraggableDetailSheet>
        <View style={styles.tabsWrap}>
          <SegmentedControl<ClassTab>
            options={tabOptions}
            value={activeTab}
            onChange={setActiveTab}
          />
        </View>

        {activeTab === 'sesi' ? (
          <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
            <View
              style={[
                styles.heroCard,
                Shadow.soft,
                { backgroundColor: theme.surface, borderColor: theme.border },
              ]}>
              <SurfaceGradient borderRadius={Radius.card} variant="softCard" />
              <View
                style={[styles.classPill, { backgroundColor: theme.surface }]}>
                <Text style={[styles.classPillText, { color: theme.primary }]}>
                  Kelas {practicum.className}
                </Text>
              </View>

              <Text style={[styles.title, { color: theme.textPrimary }]}>
                {practicum.name}
              </Text>

              <View
                style={[
                  styles.metricsStrip,
                  { backgroundColor: theme.surface, borderColor: theme.border },
                ]}>
                <MetricCell label="Peserta" value={studentIds.length} />
                <View
                  style={[styles.metricDivider, { backgroundColor: theme.border }]}
                />
                <MetricCell label="Sesi Aktif" value={activeCount} />
                <View
                  style={[styles.metricDivider, { backgroundColor: theme.border }]}
                />
                <MetricCell label="Selesai" value={closedCount} />
              </View>

              <AppButton
                label="Tambah Sesi Baru"
                onPress={() =>
                  router.push({
                    pathname: '/asisten/session/form',
                    params: { practicumId: practicum.id },
                  })
                }
              />
            </View>

            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                Jadwal & Sesi ({sessions.length})
              </Text>

              {sessions.length > 0 ? (
                <SegmentedControl<SessionFilter>
                  onChange={setSessionFilter}
                  options={sessionFilterOptions}
                  value={sessionFilter}
                />
              ) : null}

              {sortedSessions.length === 0 ? (
                <EmptyState
                  title="Belum ada sesi"
                  description="Tambahkan sesi jadwal untuk mulai membuka dan memantau presensi praktikan."
                  actionLabel="Tambah Sesi Baru"
                  onAction={() =>
                    router.push({
                      pathname: '/asisten/session/form',
                      params: { practicumId: practicum.id },
                    })
                  }
                />
              ) : visibleSessions.length === 0 ? (
                <EmptyState
                  title={
                    sessionFilter === 'active'
                      ? 'Tidak ada sesi aktif'
                      : 'Belum ada sesi selesai'
                  }
                  description="Ganti filter untuk melihat sesi lainnya pada praktikum ini."
                  actionLabel="Tampilkan semua sesi"
                  onAction={() => setSessionFilter('all')}
                />
              ) : (
                visibleSessions.map((session) => (
                  <ScheduleListItem
                    key={session.id}
                    practicum={practicum}
                    session={session}
                    assistantName={practicum.assistantName ?? profile?.name}
                    showDate
                    onPress={() =>
                      router.push({
                        pathname: '/asisten/session/[sessionId]',
                        params: {
                          sessionId: session.id,
                          practicumId: practicum.id,
                        },
                      })
                    }
                  />
                ))
              )}
            </View>
          </ScrollView>
        ) : (
          <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
            <View
              style={[
                styles.infoNote,
                { backgroundColor: theme.surfaceSubtle, borderColor: theme.border },
              ]}>
              <Text style={[styles.infoNoteText, { color: theme.textSecondary }]}>
                Daftar peserta praktikum di bawah bersifat baca saja. Penambahan atau
                perpindahan praktikan dikelola oleh Aslab.
              </Text>
            </View>

            <View
              style={[
                styles.card,
                Shadow.soft,
                { backgroundColor: theme.surface, borderColor: theme.border },
              ]}>
              <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                Praktikan Terdaftar ({studentIds.length})
              </Text>

              {participantsLoading ? (
                <LoadingState label="Memuat daftar peserta…" />
              ) : studentIds.length === 0 ? (
                <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                  Belum ada praktikan yang terdaftar di kelas ini.
                </Text>
              ) : (
                <View style={styles.participantList}>
                  {participants.map((student) => (
                    <View
                      key={student.uid}
                      style={[
                        styles.participantRow,
                        {
                          backgroundColor: theme.surfaceSubtle,
                          borderColor: theme.border,
                        },
                      ]}>
                      <View
                        style={[
                          styles.avatar,
                          { backgroundColor: theme.primarySoft },
                        ]}>
                        <Text
                          style={[styles.avatarText, { color: theme.primary }]}>
                          {initialsOf(student.name) || '—'}
                        </Text>
                      </View>
                      <View style={styles.participantInfo}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.participantName,
                            { color: theme.textPrimary },
                          ]}>
                          {student.name}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.participantMeta,
                            { color: theme.textSecondary },
                          ]}>
                          NIM {student.identifier} · {student.email}
                        </Text>
                      </View>
                    </View>
                  ))}
                </View>
              )}
            </View>
          </ScrollView>
        )}
      </DraggableDetailSheet>
    </DetailScreen>
  );
}

function MetricCell({ label, value }: { label: string; value: number }) {
  const theme = useTheme();
  return (
    <View style={styles.metricCell}>
      <Text style={[styles.metricValue, { color: theme.textPrimary }]}>{value}</Text>
      <Text style={[styles.metricLabel, { color: theme.textSecondary }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  fallback: { flex: 1, justifyContent: 'center', padding: Spacing.three },
  tabsWrap: {
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.three,
    paddingBottom: Spacing.two,
    maxWidth: 560,
    alignSelf: 'center',
    width: '100%',
  },
  content: {
    padding: Spacing.three,
    paddingBottom: Spacing.five,
    gap: Spacing.three,
    maxWidth: 560,
    alignSelf: 'center',
    width: '100%',
  },
  heroCard: {
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.three,
    gap: Spacing.three,
  },
  classPill: {
    alignSelf: 'flex-start',
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.two,
    paddingVertical: 4,
  },
  classPillText: {
    ...Typography.caption,
    fontWeight: '700',
  },
  title: { ...Typography.screenTitle, fontSize: 22, lineHeight: 28 },
  metricsStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.md,
    borderWidth: 1,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.one,
  },
  metricCell: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  metricValue: {
    ...Typography.cardTitle,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  metricLabel: {
    ...Typography.caption,
    fontSize: 12,
  },
  metricDivider: {
    width: 1,
    height: 26,
  },
  section: { gap: Spacing.two },
  sectionTitle: { ...Typography.sectionTitle },
  infoNote: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    padding: Spacing.three,
  },
  infoNoteText: { ...Typography.caption },
  card: {
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.three,
    gap: Spacing.three,
  },
  emptyText: { ...Typography.body },
  participantList: { gap: Spacing.two },
  participantRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    padding: Spacing.three,
    borderRadius: Radius.lg,
    borderWidth: 1,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    ...Typography.label,
    fontWeight: '700',
  },
  participantInfo: { flex: 1, minWidth: 0, gap: 2 },
  participantName: { ...Typography.bodyStrong },
  participantMeta: { ...Typography.caption },
});
