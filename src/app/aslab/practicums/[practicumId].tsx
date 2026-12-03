import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { ConfirmModal } from '@/components/ui/confirm-modal';
import { DetailScreen } from '@/components/ui/detail-screen';
import { DraggableDetailSheet } from '@/components/ui/draggable-sheet';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState, LoadingState } from '@/components/ui/screen-state';
import { useToast } from '@/components/ui/toast-provider';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { useLaboratories } from '@/hooks/use-laboratories';
import { usePracticum } from '@/hooks/use-practicums';
import { useTheme } from '@/hooks/use-theme';
import { formatRupiah } from '@/services/labService';
import { fetchUsersByIds } from '@/services/labTransferService';
import {
  deletePracticumAslab,
  removePracticumMember,
} from '@/services/practicumService';
import { getPracticumDeleteSummary } from '@/services/scheduleService';
import type { UserProfile } from '@/types/auth';

const EMPTY_PROFILES = new Map<string, UserProfile>();
const MAX_VISIBLE_STUDENTS = 6;

interface PendingRemoveMember {
  kind: 'praktikan' | 'asprak';
  uid: string;
  name: string;
}

export default function AslabPracticumDetailScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { showToast } = useToast();
  const { practicumId } = useLocalSearchParams<{ practicumId?: string }>();

  const { practicum, loading, error, retry } = usePracticum(practicumId);
  const { labs: labPlaces } = useLaboratories();

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteSummary, setDeleteSummary] = useState<{
    sessionCount: number;
    attendanceCount: number;
  } | null>(null);
  const [checkingDelete, setCheckingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [pendingRemove, setPendingRemove] = useState<PendingRemoveMember | null>(null);
  const [removing, setRemoving] = useState(false);
  const [showAllStudents, setShowAllStudents] = useState(false);
  const [profilesState, setProfilesState] = useState<{
    key: string;
    profiles: Map<string, UserProfile>;
  } | null>(null);
  const busyRef = useRef(false);

  const memberIdsKey = useMemo(() => {
    if (!practicum) {
      return '';
    }
    const all = [
      ...practicum.assistantIds,
      ...practicum.studentIds,
      ...(practicum.managedByAslabId ? [practicum.managedByAslabId] : []),
    ];
    return Array.from(new Set(all)).sort().join('|');
  }, [practicum]);

  useEffect(() => {
    if (!memberIdsKey) {
      return;
    }

    const uids = memberIdsKey.split('|');
    let cancelled = false;
    void fetchUsersByIds(uids).then((profiles) => {
      if (!cancelled) {
        setProfilesState({ key: memberIdsKey, profiles });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [memberIdsKey]);

  const profilesByUid =
    profilesState?.key === memberIdsKey ? profilesState.profiles : EMPTY_PROFILES;
  const loadingMembers =
    Boolean(memberIdsKey) && profilesState?.key !== memberIdsKey;

  const practicumLabId = practicum?.labId ?? '';
  const defaultLabPlace = useMemo(
    () =>
      practicumLabId
        ? labPlaces.find((item) => item.id === practicumLabId) ?? null
        : null,
    [labPlaces, practicumLabId]
  );

  const renderNotFound = () => (
    <DetailScreen title="Detail Lab Praktikum">
      <View style={styles.fallback}>
        <EmptyState
          title="Lab praktikum tidak ditemukan"
          description="Data lab praktikum tidak tersedia atau sudah dihapus."
          actionLabel="Kembali ke Kelola"
          onAction={() => router.replace('/aslab/labs')}
        />
      </View>
    </DetailScreen>
  );

  if (!practicumId) {
    return renderNotFound();
  }

  if (loading) {
    return (
      <DetailScreen title="Detail Lab Praktikum">
        <View style={styles.fallback}>
          <LoadingState label="Memuat detail lab praktikum…" />
        </View>
      </DetailScreen>
    );
  }

  if (error) {
    return (
      <DetailScreen title="Detail Lab Praktikum">
        <View style={styles.fallback}>
          <ErrorState message={error} onRetry={retry} />
        </View>
      </DetailScreen>
    );
  }

  if (!practicum) {
    return renderNotFound();
  }

  const busy = deleting || removing || checkingDelete;
  const courseTrimmed = practicum.courseName.trim();
  const fineLabel =
    practicum.lateFineAmount > 0
      ? formatRupiah(practicum.lateFineAmount)
      : 'Tanpa denda';

  const visibleStudentIds = showAllStudents
    ? practicum.studentIds
    : practicum.studentIds.slice(0, MAX_VISIBLE_STUDENTS);
  const hasHiddenStudents = practicum.studentIds.length > MAX_VISIBLE_STUDENTS;

  const handleOpenDeleteConfirm = async () => {
    if (busyRef.current) return;
    setCheckingDelete(true);
    try {
      const summary = await getPracticumDeleteSummary(practicum.id);
      setDeleteSummary(summary);
    } catch {
      setDeleteSummary(null);
    } finally {
      setCheckingDelete(false);
      setConfirmDelete(true);
    }
  };

  const handleConfirmDelete = async () => {
    if (busyRef.current) {
      return;
    }

    busyRef.current = true;
    setDeleting(true);
    try {
      await deletePracticumAslab(practicum.id);
      setConfirmDelete(false);
      showToast('Lab praktikum berhasil dihapus', 'success');
      router.replace('/aslab/labs');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal menghapus lab praktikum.',
        'error'
      );
    } finally {
      busyRef.current = false;
      setDeleting(false);
    }
  };

  const handleConfirmRemoveMember = async () => {
    if (!pendingRemove || busyRef.current) {
      return;
    }

    busyRef.current = true;
    setRemoving(true);
    try {
      await removePracticumMember(
        practicum.id,
        pendingRemove.kind,
        pendingRemove.uid
      );
      const roleLabel = pendingRemove.kind === 'praktikan' ? 'Praktikan' : 'Asprak';
      showToast(
        `${roleLabel} ${pendingRemove.name} dikeluarkan dari ${practicum.name}`,
        'success'
      );
      setPendingRemove(null);
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Gagal mengeluarkan anggota dari lab praktikum.',
        'error'
      );
    } finally {
      busyRef.current = false;
      setRemoving(false);
    }
  };

  const managerProfile = practicum.managedByAslabId
    ? profilesByUid.get(practicum.managedByAslabId)
    : undefined;

  return (
    <DetailScreen title="Detail Lab Praktikum">
      <DraggableDetailSheet enabled={!busy}>
        <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
          {/* Kartu Identitas & Kebijakan */}
          <View
            style={[
              styles.card,
              Shadow.soft,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}>
            <View
              style={[
                styles.coursePill,
                {
                  backgroundColor: courseTrimmed
                    ? theme.primarySoft
                    : theme.warningSoft,
                },
              ]}>
              <Text
                style={[
                  styles.coursePillText,
                  { color: courseTrimmed ? theme.primary : theme.warning },
                ]}>
                {courseTrimmed || 'Mata kuliah belum diatur'}
              </Text>
            </View>

            <Text style={[styles.title, { color: theme.textPrimary }]}>
              {practicum.name}
            </Text>

            <View style={[styles.policyStrip, { backgroundColor: theme.surfaceSubtle }]}>
              <PolicyPill label="Kelas" value={practicum.className || '—'} />
              <View style={[styles.policyDivider, { backgroundColor: theme.border }]} />
              <PolicyPill
                label="Toleransi"
                value={`${practicum.gracePeriodMinutes} mnt`}
              />
              <View style={[styles.policyDivider, { backgroundColor: theme.border }]} />
              <PolicyPill label="Denda" value={fineLabel} />
            </View>

            <InfoRow
              label="Lab tempat default"
              value={
                defaultLabPlace
                  ? `${defaultLabPlace.nama}${defaultLabPlace.gedung ? ` (${defaultLabPlace.gedung})` : ''}`
                  : 'Bebas dipilih per sesi'
              }
            />
            <InfoRow
              label="Penanggung jawab"
              value={
                managerProfile
                  ? managerProfile.name
                  : practicum.managedByAslabId
                    ? loadingMembers
                      ? 'Memuat…'
                      : practicum.managedByAslabId
                    : '—'
              }
            />
          </View>

          {/* Kartu Asprak Bertugas (multi-Asprak) */}
          <View
            style={[
              styles.card,
              Shadow.soft,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                Asprak Bertugas ({practicum.assistantIds.length})
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Tambah asprak ke lab praktikum ini"
                disabled={busy}
                hitSlop={6}
                onPress={() =>
                  router.push({
                    pathname: '/aslab/bulk/asprak',
                    params: { practicumId: practicum.id },
                  })
                }
                style={({ pressed }) => [
                  styles.inlineAddBtn,
                  {
                    backgroundColor: theme.primarySoft,
                    opacity: pressed ? 0.78 : 1,
                  },
                ]}>
                <Text style={[styles.inlineAddText, { color: theme.primary }]}>
                  + Tambah
                </Text>
              </Pressable>
            </View>

            {practicum.assistantIds.length === 0 ? (
              <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                Belum ada asprak ditugaskan pada lab praktikum ini.
              </Text>
            ) : (
              <View style={styles.memberList}>
                {practicum.assistantIds.map((uid) => {
                  const user = profilesByUid.get(uid);
                  const displayName =
                    user?.name || (loadingMembers ? 'Memuat profil…' : uid);
                  return (
                    <View
                      key={uid}
                      style={[
                        styles.memberRow,
                        { backgroundColor: theme.surfaceSubtle },
                      ]}>
                      <View style={styles.memberInfo}>
                        <Text
                          numberOfLines={1}
                          style={[styles.memberName, { color: theme.textPrimary }]}>
                          {displayName}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={[styles.memberMeta, { color: theme.textSecondary }]}>
                          {user
                            ? `NIP ${user.identifier} · ${user.email}`
                            : `UID: ${uid}`}
                        </Text>
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Keluarkan asprak ${displayName}`}
                        disabled={busy}
                        hitSlop={6}
                        onPress={() =>
                          setPendingRemove({
                            kind: 'asprak',
                            uid,
                            name: displayName,
                          })
                        }
                        style={({ pressed }) => [
                          styles.removePill,
                          {
                            backgroundColor: theme.errorSoft,
                            opacity: pressed ? 0.55 : 1,
                          },
                        ]}>
                        <Text style={[styles.removePillText, { color: theme.error }]}>
                          Keluarkan
                        </Text>
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          {/* Kartu Praktikan Terdaftar */}
          <View
            style={[
              styles.card,
              Shadow.soft,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                Praktikan Terdaftar ({practicum.studentIds.length})
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Tambah praktikan ke lab praktikum ini"
                disabled={busy}
                hitSlop={6}
                onPress={() =>
                  router.push({
                    pathname: '/aslab/bulk/praktikan',
                    params: { practicumId: practicum.id },
                  })
                }
                style={({ pressed }) => [
                  styles.inlineAddBtn,
                  {
                    backgroundColor: theme.primarySoft,
                    opacity: pressed ? 0.78 : 1,
                  },
                ]}>
                <Text style={[styles.inlineAddText, { color: theme.primary }]}>
                  + Tambah
                </Text>
              </Pressable>
            </View>

            {practicum.studentIds.length === 0 ? (
              <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                Belum ada praktikan terdaftar pada lab praktikum ini.
              </Text>
            ) : (
              <View style={styles.memberList}>
                {visibleStudentIds.map((uid) => {
                  const user = profilesByUid.get(uid);
                  const displayName =
                    user?.name || (loadingMembers ? 'Memuat profil…' : uid);
                  return (
                    <View
                      key={uid}
                      style={[
                        styles.memberRow,
                        { backgroundColor: theme.surfaceSubtle },
                      ]}>
                      <View style={styles.memberInfo}>
                        <Text
                          numberOfLines={1}
                          style={[styles.memberName, { color: theme.textPrimary }]}>
                          {displayName}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={[styles.memberMeta, { color: theme.textSecondary }]}>
                          {user
                            ? `NIM ${user.identifier} · ${user.email}`
                            : `UID: ${uid}`}
                        </Text>
                      </View>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Keluarkan praktikan ${displayName}`}
                        disabled={busy}
                        hitSlop={6}
                        onPress={() =>
                          setPendingRemove({
                            kind: 'praktikan',
                            uid,
                            name: displayName,
                          })
                        }
                        style={({ pressed }) => [
                          styles.removePill,
                          {
                            backgroundColor: theme.errorSoft,
                            opacity: pressed ? 0.55 : 1,
                          },
                        ]}>
                        <Text style={[styles.removePillText, { color: theme.error }]}>
                          Keluarkan
                        </Text>
                      </Pressable>
                    </View>
                  );
                })}

                {hasHiddenStudents ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: showAllStudents }}
                    onPress={() => setShowAllStudents((v) => !v)}
                    style={({ pressed }) => [
                      styles.toggleBtn,
                      { borderTopColor: theme.border, opacity: pressed ? 0.75 : 1 },
                    ]}>
                    <Text style={[styles.toggleText, { color: theme.link }]}>
                      {showAllStudents
                        ? 'Tampilkan lebih sedikit'
                        : `Lihat semua praktikan (${practicum.studentIds.length})`}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            )}

            <AppButton
              label="Pindah praktikan / asprak antar lab"
              variant="secondary"
              disabled={busy}
              onPress={() =>
                router.push({
                  pathname: '/aslab/labs/transfer',
                  params: { sourcePracticumId: practicum.id },
                })
              }
            />
          </View>
        </ScrollView>

        <View style={[styles.footer, { borderTopColor: theme.border }]}>
          <View style={styles.footerRow}>
            <View style={styles.footerDeleteWrap}>
              <AppButton
                label="Hapus"
                variant="destructive"
                onPress={() => {
                  void handleOpenDeleteConfirm();
                }}
                disabled={removing || deleting}
                loading={checkingDelete || deleting}
              />
            </View>
            <View style={styles.footerEditWrap}>
              <AppButton
                label="Ubah Lab Praktikum"
                onPress={() =>
                  router.push({
                    pathname: '/aslab/practicums/form',
                    params: { practicumId: practicum.id },
                  })
                }
                disabled={busy}
              />
            </View>
          </View>
        </View>
      </DraggableDetailSheet>

      <ConfirmModal
        visible={confirmDelete}
        destructive
        title="Hapus lab praktikum?"
        message={
          deleteSummary
            ? `Hapus "${practicum.name} (${practicum.className})" beserta ${deleteSummary.sessionCount} sesi dan ${deleteSummary.attendanceCount} catatan presensi di dalamnya? Tindakan ini tidak dapat dibatalkan.`
            : `Hapus "${practicum.name} (${practicum.className})" beserta seluruh sesi dan catatan di dalamnya?`
        }
        confirmLabel={deleting ? 'Menghapus…' : 'Hapus'}
        onCancel={() => {
          if (!deleting) {
            setConfirmDelete(false);
          }
        }}
        onConfirm={handleConfirmDelete}
      />

      <ConfirmModal
        visible={pendingRemove !== null}
        destructive
        title={
          pendingRemove?.kind === 'praktikan'
            ? 'Keluarkan praktikan?'
            : 'Keluarkan asprak?'
        }
        message={
          pendingRemove
            ? `Keluarkan ${pendingRemove.name} dari "${practicum.name}"? Jadwal dan sesi praktikum yang sudah ada tidak akan dihapus.`
            : ''
        }
        confirmLabel={removing ? 'Mengeluarkan…' : 'Keluarkan'}
        onCancel={() => {
          if (!removing) {
            setPendingRemove(null);
          }
        }}
        onConfirm={() => {
          void handleConfirmRemoveMember();
        }}
      />
    </DetailScreen>
  );
}

function PolicyPill({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  return (
    <View style={styles.policyItem}>
      <Text
        numberOfLines={1}
        style={[styles.policyLabel, { color: theme.textSecondary }]}>
        {label}
      </Text>
      <Text
        numberOfLines={1}
        style={[styles.policyValue, { color: theme.textPrimary }]}>
        {value}
      </Text>
    </View>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  const theme = useTheme();

  return (
    <View style={styles.infoRow}>
      <Text style={[styles.infoLabel, { color: theme.textSecondary }]}>{label}</Text>
      <Text style={[styles.infoValue, { color: theme.textPrimary }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  fallback: { flex: 1, justifyContent: 'center', padding: Spacing.three },
  content: {
    padding: Spacing.three,
    paddingBottom: Spacing.four,
    gap: Spacing.three,
    maxWidth: 560,
    alignSelf: 'center',
    width: '100%',
  },
  card: {
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  coursePill: {
    alignSelf: 'flex-start',
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.two,
    paddingVertical: 4,
  },
  coursePillText: {
    ...Typography.caption,
    fontWeight: '700',
  },
  title: { ...Typography.screenTitle },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  sectionTitle: { ...Typography.sectionTitle, flex: 1 },
  inlineAddBtn: {
    minHeight: 36,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.three,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineAddText: {
    ...Typography.caption,
    fontWeight: '700',
  },
  policyStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.md,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.one,
    marginVertical: Spacing.one,
  },
  policyItem: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: Spacing.one,
  },
  policyLabel: {
    ...Typography.caption,
    fontSize: 12,
  },
  policyValue: {
    ...Typography.label,
    fontVariant: ['tabular-nums'],
  },
  policyDivider: {
    width: 1,
    height: 26,
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: Spacing.two,
  },
  infoLabel: { ...Typography.body, flexShrink: 0 },
  infoValue: {
    ...Typography.bodyStrong,
    flex: 1,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  emptyText: { ...Typography.caption },
  memberList: { gap: Spacing.two },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    borderRadius: Radius.md,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
  },
  memberInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  memberName: { ...Typography.bodyStrong },
  memberMeta: { ...Typography.caption },
  removePill: {
    minHeight: 34,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.two,
    alignItems: 'center',
    justifyContent: 'center',
  },
  removePillText: {
    ...Typography.caption,
    fontWeight: '700',
  },
  toggleBtn: {
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    borderTopWidth: 1,
    marginTop: Spacing.one,
  },
  toggleText: { ...Typography.label },
  footer: {
    borderTopWidth: 1,
    padding: Spacing.three,
    alignItems: 'center',
  },
  footerRow: {
    width: '100%',
    maxWidth: 560,
    flexDirection: 'row',
    gap: Spacing.two,
  },
  footerDeleteWrap: { flex: 0.85 },
  footerEditWrap: { flex: 1.45 },
});
