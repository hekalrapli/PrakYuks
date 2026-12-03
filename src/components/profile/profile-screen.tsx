import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { ConfirmModal } from '@/components/ui/confirm-modal';
import { SurfaceGradient } from '@/components/ui/orange-gradient';
import { useToast } from '@/components/ui/toast-provider';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { useLaboratories } from '@/hooks/use-laboratories';
import { usePracticumFeed } from '@/hooks/use-practicum-feed';
import { useAllPracticums } from '@/hooks/use-practicums';
import { useTheme } from '@/hooks/use-theme';
import { isAssistantOfPracticum } from '@/services/scheduleService';
import { useAuth } from '@/store/auth-context';
import type { UserRole } from '@/types/attendance';

interface ProfileScreenProps {
  role: UserRole;
}

/** Batas tampilan awal agar profil tetap ringkas saat praktikum banyak. */
const MAX_VISIBLE_PRACTICUMS = 4;

function initialsOf(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function ProfileScreen({ role }: ProfileScreenProps) {
  const router = useRouter();
  const theme = useTheme();
  const { profile, logout } = useAuth();
  const { showToast } = useToast();
  const { practicums, loading, error } = usePracticumFeed(role, profile?.uid);
  const [confirmLogoutVisible, setConfirmLogoutVisible] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [showAllPracticums, setShowAllPracticums] = useState(false);
  const logoutBusyRef = useRef(false);

  const handleLogout = async () => {
    if (logoutBusyRef.current) {
      return;
    }

    logoutBusyRef.current = true;
    setLeaving(true);
    try {
      await logout();
      setConfirmLogoutVisible(false);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal keluar dari akun. Coba lagi.',
        'error'
      );
    } finally {
      logoutBusyRef.current = false;
      setLeaving(false);
    }
  };

  const isAsisten = role === 'asisten';
  const isAslab = role === 'aslab';
  const version = Constants.expoConfig?.version ?? '1.0.0';
  const sortedPracticums = useMemo(
    () => [...practicums].sort((a, b) => a.name.localeCompare(b.name)),
    [practicums]
  );
  const visiblePracticums = showAllPracticums
    ? sortedPracticums
    : sortedPracticums.slice(0, MAX_VISIBLE_PRACTICUMS);
  const hasHiddenPracticums = sortedPracticums.length > MAX_VISIBLE_PRACTICUMS;

  return (
    <>
      <ScrollView contentContainerStyle={styles.content}>
      <View
        style={[
          styles.card,
          Shadow.soft,
          { backgroundColor: theme.surface, borderColor: theme.border, borderWidth: 1 },
        ]}>
        <SurfaceGradient borderRadius={Radius.card} variant="softCard" />
        <View style={styles.identityRow}>
          <View
            style={[
              styles.avatar,
              Shadow.soft,
              { backgroundColor: theme.surface, borderColor: theme.primarySoft, borderWidth: 1.5 },
            ]}>
            <Text style={[styles.avatarLabel, { color: theme.primary }]}>
              {initialsOf(profile?.name ?? '') || '—'}
            </Text>
          </View>
          <View style={styles.identityInfo}>
            <Text style={[styles.name, { color: theme.textPrimary }]}>
              {profile?.name ?? '—'}
            </Text>
            <Text style={[styles.meta, { color: theme.textSecondary }]}>
              {profile?.identifier ?? '—'}
            </Text>
          </View>
        </View>

        <View style={[styles.divider, { backgroundColor: theme.border }]} />

        <ProfileRow label="Email" value={profile?.email ?? '—'} />
        <ProfileRow
          label="Peran"
          value={
            isAslab
              ? 'Asisten Laboratorium (Aslab)'
              : isAsisten
                ? 'Asisten Praktikum (Asprak)'
                : 'Praktikan'
          }
        />
      </View>

      {!isAslab ? (
        <View style={[styles.card, Shadow.soft, { backgroundColor: theme.surface }]}>
        <View style={styles.sectionHeader}>
          <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
            {isAsisten ? 'Kelas yang Anda ampu' : 'Praktikum yang Anda ikuti'}
          </Text>
          {!loading && !error ? (
            <Text style={[styles.sectionCount, { color: theme.textSecondary }]}>
              {sortedPracticums.length}
            </Text>
          ) : null}
        </View>

        {loading ? (
          <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
            Memuat praktikum…
          </Text>
        ) : error ? (
          <Text style={[styles.emptyText, { color: theme.error }]}>
            Tidak dapat memuat daftar praktikum.
          </Text>
        ) : practicums.length === 0 ? (
          <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
            {isAsisten
              ? 'Belum ada praktikum yang ditugaskan kepada Anda.'
              : 'Belum ada praktikum yang Anda ikuti.'}
          </Text>
        ) : (
          visiblePracticums.map((practicum, index) => {
            const canManagePracticum =
              isAsisten &&
              profile?.role === 'asisten' &&
              isAssistantOfPracticum(practicum, profile.uid);

            const rowContent = (
              <>
                <View style={[styles.dot, { backgroundColor: theme.accent }]} />
                <View style={styles.practicumInfo}>
                  <Text style={[styles.practicumName, { color: theme.textPrimary }]}>
                    {practicum.name}
                  </Text>
                  <Text style={[styles.practicumMeta, { color: theme.textSecondary }]}>
                    {practicum.className}
                    {isAsisten
                      ? ` · ${practicum.studentIds?.length ?? 0} peserta`
                      : practicum.assistantName
                        ? ` · ${practicum.assistantName}`
                        : ''}
                  </Text>
                </View>
                {canManagePracticum ? (
                  <Text style={[styles.manageLabel, { color: theme.link }]}>
                    Lihat
                  </Text>
                ) : null}
              </>
            );

            if (canManagePracticum) {
              return (
                <Pressable
                  key={practicum.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Lihat kelas ${practicum.name}`}
                  onPress={() =>
                    router.push({
                      pathname: '/asisten/practicum/[practicumId]',
                      params: { practicumId: practicum.id },
                    })
                  }
                  style={({ pressed }) => [
                    styles.practicumRow,
                    index > 0 && {
                      borderTopWidth: 1,
                      borderTopColor: theme.border,
                      paddingTop: Spacing.two,
                    },
                    pressed && { opacity: 0.75 },
                  ]}>
                  {rowContent}
                </Pressable>
              );
            }

            return (
              <View
                key={practicum.id}
                style={[
                  styles.practicumRow,
                  index > 0 && {
                    borderTopWidth: 1,
                    borderTopColor: theme.border,
                    paddingTop: Spacing.two,
                  },
                ]}>
                {rowContent}
              </View>
            );
          })
        )}

        {hasHiddenPracticums ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showAllPracticums }}
            onPress={() => setShowAllPracticums((value) => !value)}
            style={({ pressed }) => [
              styles.toggle,
              { borderTopColor: theme.border },
              pressed && { opacity: 0.7 },
            ]}>
            <Text style={[styles.toggleText, { color: theme.link }]}>
              {showAllPracticums
                ? 'Tampilkan lebih sedikit'
                : `Lihat semua (${sortedPracticums.length})`}
            </Text>
          </Pressable>
        ) : null}
        </View>
      ) : null}

      {isAslab ? <AslabSummaryCard /> : null}

      <View style={styles.actions}>
        <AppButton
          label={leaving ? 'Keluar…' : 'Keluar dari akun'}
          loading={leaving}
          onPress={() => setConfirmLogoutVisible(true)}
          variant="destructive"
        />
      </View>

      <Text style={[styles.version, { color: theme.textTertiary }]}>
        PrakYuks · v{version}
      </Text>
    </ScrollView>

      <ConfirmModal
        visible={confirmLogoutVisible}
        destructive
        title="Keluar dari akun?"
        message="Anda perlu masuk kembali untuk mengakses jadwal dan presensi praktikum."
        confirmLabel={leaving ? 'Keluar…' : 'Keluar'}
        onCancel={() => {
          if (!leaving) {
            setConfirmLogoutVisible(false);
          }
        }}
        onConfirm={() => {
          void handleLogout();
        }}
      />
    </>
  );
}

function AslabSummaryCard() {
  const router = useRouter();
  const theme = useTheme();
  const { labs, loading: labsLoading } = useLaboratories();
  const { practicums, loading: practicumsLoading } = useAllPracticums();

  const stats = useMemo(() => {
    const uniqueStudents = new Set<string>();
    const uniqueAssistants = new Set<string>();
    practicums.forEach((prac) => {
      prac.studentIds.forEach((uid) => uniqueStudents.add(uid));
      prac.assistantIds.forEach((uid) => uniqueAssistants.add(uid));
    });
    return {
      practicumCount: practicums.length,
      placeCount: labs.length,
      studentCount: uniqueStudents.size,
      assistantCount: uniqueAssistants.size,
    };
  }, [practicums, labs.length]);

  const loading = labsLoading || practicumsLoading;

  return (
    <View style={[styles.card, Shadow.soft, { backgroundColor: theme.surface }]}>
      <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
        Ringkasan Laboratorium
      </Text>
      {loading ? (
        <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
          Memuat data laboratorium…
        </Text>
      ) : (
        <>
          <View style={[styles.aslabStatStrip, { backgroundColor: theme.surfaceSubtle }]}>
            <View style={styles.aslabStatItem}>
              <Text style={[styles.aslabStatValue, { color: theme.textPrimary }]}>
                {stats.practicumCount}
              </Text>
              <Text style={[styles.aslabStatLabel, { color: theme.textSecondary }]}>
                Praktikum
              </Text>
            </View>
            <View style={[styles.aslabStatDivider, { backgroundColor: theme.border }]} />
            <View style={styles.aslabStatItem}>
              <Text style={[styles.aslabStatValue, { color: theme.textPrimary }]}>
                {stats.placeCount}
              </Text>
              <Text style={[styles.aslabStatLabel, { color: theme.textSecondary }]}>
                Tempat
              </Text>
            </View>
            <View style={[styles.aslabStatDivider, { backgroundColor: theme.border }]} />
            <View style={styles.aslabStatItem}>
              <Text style={[styles.aslabStatValue, { color: theme.textPrimary }]}>
                {stats.assistantCount}
              </Text>
              <Text style={[styles.aslabStatLabel, { color: theme.textSecondary }]}>
                Asprak
              </Text>
            </View>
            <View style={[styles.aslabStatDivider, { backgroundColor: theme.border }]} />
            <View style={styles.aslabStatItem}>
              <Text style={[styles.aslabStatValue, { color: theme.textPrimary }]}>
                {stats.studentCount}
              </Text>
              <Text style={[styles.aslabStatLabel, { color: theme.textSecondary }]}>
                Praktikan
              </Text>
            </View>
          </View>
          <AppButton
            label="Buka Kelola Lab"
            variant="secondary"
            onPress={() => router.navigate('/aslab/labs')}
          />
        </>
      )}
    </View>
  );
}

function ProfileRow({ label, value }: { label: string; value: string }) {
  const theme = useTheme();

  return (
    <View style={styles.detailRow}>
      <Text style={[styles.detailLabel, { color: theme.textSecondary }]}>{label}</Text>
      <Text style={[styles.detailValue, { color: theme.textPrimary }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: Spacing.three,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.five,
    gap: Spacing.three,
    maxWidth: 560,
    alignSelf: 'center',
    width: '100%',
  },
  card: {
    borderRadius: Radius.card,
    padding: Spacing.four,
    gap: Spacing.two,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  avatar: {
    width: 64,
    height: 64,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarLabel: { ...Typography.sectionTitle, fontWeight: '700' },
  identityInfo: { flex: 1, gap: Spacing.half },
  name: { ...Typography.screenTitle, fontSize: 22, lineHeight: 28 },
  meta: { ...Typography.body },
  divider: { height: 1, marginVertical: Spacing.one },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: Spacing.three,
  },
  detailLabel: { ...Typography.body },
  detailValue: {
    ...Typography.bodyStrong,
    flexShrink: 1,
    textAlign: 'right',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  sectionTitle: { ...Typography.cardTitle, flexShrink: 1 },
  sectionCount: { ...Typography.label, fontWeight: '400' },
  emptyText: { ...Typography.body },
  practicumRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: Spacing.two,
    paddingVertical: Spacing.one,
  },
  dot: { width: 8, height: 8, borderRadius: 4, marginTop: 8 },
  practicumInfo: { flex: 1, gap: 2 },
  practicumName: { ...Typography.bodyStrong },
  practicumMeta: { ...Typography.caption },
  manageLabel: { ...Typography.label, alignSelf: 'center' },
  toggle: {
    minHeight: 44,
    justifyContent: 'center',
    borderTopWidth: 1,
    marginTop: Spacing.one,
  },
  toggleText: { ...Typography.label },
  aslabStatStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.md,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.one,
    marginVertical: Spacing.one,
  },
  aslabStatItem: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
  },
  aslabStatValue: {
    ...Typography.sectionTitle,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  aslabStatLabel: { ...Typography.caption },
  aslabStatDivider: {
    width: 1,
    height: 28,
  },
  actions: { marginTop: Spacing.one },
  version: { ...Typography.caption, textAlign: 'center' },
});
