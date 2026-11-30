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
import { useLaboratory } from '@/hooks/use-laboratories';
import { useTheme } from '@/hooks/use-theme';
import {
  deleteLaboratory,
  formatRupiah,
  removeLabMember,
} from '@/services/labService';
import { fetchUsersByIds } from '@/services/labTransferService';
import type { UserProfile } from '@/types/auth';

const EMPTY_PROFILES = new Map<string, UserProfile>();
const MAX_VISIBLE_STUDENTS = 6;

interface PendingRemoveMember {
  kind: 'praktikan' | 'asprak';
  uid: string;
  name: string;
}

export default function AslabLabDetailScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { showToast } = useToast();
  const { labId } = useLocalSearchParams<{ labId?: string }>();

  const { lab, loading, error, retry } = useLaboratory(labId);
  const [confirmDelete, setConfirmDelete] = useState(false);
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
    if (!lab) {
      return '';
    }
    const all = [
      ...lab.assistantIds,
      ...lab.studentIds,
      ...(lab.managedByAslabId ? [lab.managedByAslabId] : []),
    ];
    return Array.from(new Set(all)).sort().join('|');
  }, [lab]);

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

  const renderNotFound = () => (
    <DetailScreen title="Detail Laboratorium">
      <View style={styles.fallback}>
        <EmptyState
          title="Laboratorium tidak ditemukan"
          description="Data laboratorium tidak tersedia atau sudah dihapus."
          actionLabel="Kembali ke Kelola Lab"
          onAction={() => router.replace('/aslab/labs')}
        />
      </View>
    </DetailScreen>
  );

  if (!labId) {
    return renderNotFound();
  }

  if (loading) {
    return (
      <DetailScreen title="Detail Laboratorium">
        <View style={styles.fallback}>
          <LoadingState label="Memuat detail laboratorium…" />
        </View>
      </DetailScreen>
    );
  }

  if (error) {
    return (
      <DetailScreen title="Detail Laboratorium">
        <View style={styles.fallback}>
          <ErrorState message={error} onRetry={retry} />
        </View>
      </DetailScreen>
    );
  }

  if (!lab) {
    return renderNotFound();
  }

  const busy = deleting || removing;
  const courseTrimmed = lab.courseName.trim();
  const fineLabel =
    lab.late_fine_amount > 0 ? formatRupiah(lab.late_fine_amount) : 'Tanpa denda';

  const visibleStudentIds = showAllStudents
    ? lab.studentIds
    : lab.studentIds.slice(0, MAX_VISIBLE_STUDENTS);
  const hasHiddenStudents = lab.studentIds.length > MAX_VISIBLE_STUDENTS;

  const handleConfirmDelete = async () => {
    if (busyRef.current) {
      return;
    }

    busyRef.current = true;
    setDeleting(true);
    try {
      await deleteLaboratory(lab.id);
      setConfirmDelete(false);
      showToast('Laboratorium berhasil dihapus', 'success');
      router.replace('/aslab/labs');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal menghapus laboratorium.',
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
      await removeLabMember(lab.id, pendingRemove.kind, pendingRemove.uid);
      const roleLabel = pendingRemove.kind === 'praktikan' ? 'Praktikan' : 'Asprak';
      showToast(
        `${roleLabel} ${pendingRemove.name} dikeluarkan dari ${lab.nama}`,
        'success'
      );
      setPendingRemove(null);
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal mengeluarkan anggota dari lab.',
        'error'
      );
    } finally {
      busyRef.current = false;
      setRemoving(false);
    }
  };

  const managerProfile = lab.managedByAslabId
    ? profilesByUid.get(lab.managedByAslabId)
    : undefined;

  return (
    <DetailScreen title="Detail Laboratorium">
      <DraggableDetailSheet enabled={!busy}>
        <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
          {/* Kartu Identitas & Kebijakan Utama */}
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
              {lab.nama}
            </Text>

            <View style={[styles.policyStrip, { backgroundColor: theme.surfaceSubtle }]}>
              <PolicyPill label="Radius" value={`${lab.radius_meter} m`} />
              <View style={[styles.policyDivider, { backgroundColor: theme.border }]} />
              <PolicyPill label="Toleransi" value={`${lab.grace_period_minutes} mnt`} />
              <View style={[styles.policyDivider, { backgroundColor: theme.border }]} />
              <PolicyPill label="Denda" value={fineLabel} />
            </View>

            <InfoRow label="Gedung / lokasi" value={lab.gedung.trim() || '—'} />
            <InfoRow
              label="Penanggung jawab"
              value={
                managerProfile
                  ? managerProfile.name
                  : lab.managedByAslabId
                    ? loadingMembers
                      ? 'Memuat…'
                      : lab.managedByAslabId
                    : '—'
              }
            />
          </View>

          {/* Kartu Koordinat Geofence */}
          <View
            style={[
              styles.card,
              Shadow.soft,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}>
            <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
              Lokasi & Jangkauan Presensi
            </Text>
            <InfoRow label="Latitude" value={String(lab.latitude)} />
            <InfoRow label="Longitude" value={String(lab.longitude)} />
            <InfoRow label="Cakupan presensi" value={`${lab.radius_meter} meter`} />
          </View>

          {/* Kartu Asprak Bertugas */}
          <View
            style={[
              styles.card,
              Shadow.soft,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}>
            <View style={styles.sectionHeaderRow}>
              <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                Asprak Bertugas ({lab.assistantIds.length})
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Tambah asprak ke laboratorium ini"
                disabled={busy}
                hitSlop={6}
                onPress={() =>
                  router.push({
                    pathname: '/aslab/bulk/asprak',
                    params: { labId: lab.id },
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

            {lab.assistantIds.length === 0 ? (
              <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                Belum ada asprak ditugaskan pada laboratorium ini.
              </Text>
            ) : (
              <View style={styles.memberList}>
                {lab.assistantIds.map((uid) => {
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
                        disabled={busy || !courseTrimmed}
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
                            opacity: pressed || !courseTrimmed ? 0.55 : 1,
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
                Praktikan Terdaftar ({lab.studentIds.length})
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Tambah praktikan ke laboratorium ini"
                disabled={busy}
                hitSlop={6}
                onPress={() =>
                  router.push({
                    pathname: '/aslab/bulk/praktikan',
                    params: { labId: lab.id },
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

            {lab.studentIds.length === 0 ? (
              <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                Belum ada praktikan terdaftar pada laboratorium ini.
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
                        disabled={busy || !courseTrimmed}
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
                            opacity: pressed || !courseTrimmed ? 0.55 : 1,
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
                        : `Lihat semua praktikan (${lab.studentIds.length})`}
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
                  params: { sourceLabId: lab.id },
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
                onPress={() => setConfirmDelete(true)}
                disabled={removing}
                loading={deleting}
              />
            </View>
            <View style={styles.footerEditWrap}>
              <AppButton
                label="Ubah Laboratorium"
                onPress={() =>
                  router.push({
                    pathname: '/aslab/labs/form',
                    params: { labId: lab.id },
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
        title="Hapus laboratorium?"
        message={`Hapus "${lab.nama}" secara permanen? Sesi yang tertaut ke laboratorium ini tidak akan memiliki referensi lokasi sampai ditautkan ulang.`}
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
            ? `Keluarkan ${pendingRemove.name} dari "${lab.nama}"? Jadwal dan sesi praktikum yang sudah ada tidak akan dihapus.`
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
  sheet: {
    flex: 1,
    marginTop: -Spacing.four,
    borderTopLeftRadius: Radius.sheet,
    borderTopRightRadius: Radius.sheet,
    overflow: 'hidden',
  },
  handle: {
    alignSelf: 'center',
    width: 44,
    height: 4,
    borderRadius: Radius.full,
    marginTop: Spacing.two,
  },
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
  footerDeleteWrap: {
    flex: 0.85,
  },
  footerEditWrap: {
    flex: 1.45,
  },
});
