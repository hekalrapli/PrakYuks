import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { ConfirmModal } from '@/components/ui/confirm-modal';
import { DetailScreen } from '@/components/ui/detail-screen';
import { DraggableDetailSheet } from '@/components/ui/draggable-sheet';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState, LoadingState } from '@/components/ui/screen-state';
import { SegmentedControl, type SegmentOption } from '@/components/ui/segmented-control';
import { useToast } from '@/components/ui/toast-provider';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { useAllPracticums } from '@/hooks/use-practicums';
import { useTheme } from '@/hooks/use-theme';
import {
  fetchAslabUsers,
  fetchUsersByIds,
  reassignLabManager,
  transferLabMembers,
  type TransferMemberKind,
} from '@/services/labTransferService';
import type { UserProfile } from '@/types/auth';

const EMPTY_PROFILES = new Map<string, UserProfile>();
const EMPTY_ASLABS: UserProfile[] = [];

const MODE_OPTIONS: SegmentOption<TransferMemberKind>[] = [
  { value: 'praktikan', label: 'Pindah Praktikan' },
  { value: 'asprak', label: 'Pindah Asprak / Aslab' },
];

export default function AslabLabTransferScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { showToast } = useToast();
  const params = useLocalSearchParams<{
    sourcePracticumId?: string;
    sourceLabId?: string;
    mode?: string;
  }>();

  const { practicums, loading, refreshing, error, retry, refresh } =
    useAllPracticums();

  const initialMode: TransferMemberKind =
    params.mode === 'asprak' ? 'asprak' : 'praktikan';
  const [mode, setMode] = useState<TransferMemberKind>(initialMode);
  const [sourceId, setSourceId] = useState(
    params.sourcePracticumId ?? params.sourceLabId ?? ''
  );
  const [targetId, setTargetId] = useState('');
  const [selectedUids, setSelectedUids] = useState<string[]>([]);

  const [profilesState, setProfilesState] = useState<{
    key: string;
    profiles: Map<string, UserProfile>;
  } | null>(null);

  const [aslabAttempt, setAslabAttempt] = useState(0);
  const [aslabState, setAslabState] = useState<{
    attempt: number;
    users: UserProfile[];
  } | null>(null);
  const [nextManagerUid, setNextManagerUid] = useState('');

  const [confirmTransfer, setConfirmTransfer] = useState(false);
  const [confirmReassign, setConfirmReassign] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const busyRef = useRef(false);

  const sourcePracticum = useMemo(() => {
    if (practicums.length === 0) {
      return null;
    }
    return practicums.find((item) => item.id === sourceId) ?? practicums[0];
  }, [practicums, sourceId]);

  const targetCandidates = useMemo(
    () => practicums.filter((item) => item.id !== sourcePracticum?.id),
    [practicums, sourcePracticum?.id]
  );

  const targetPracticum = useMemo(() => {
    if (targetCandidates.length === 0) {
      return null;
    }
    return (
      targetCandidates.find((item) => item.id === targetId) ?? targetCandidates[0]
    );
  }, [targetCandidates, targetId]);

  const sourceMemberUids = useMemo(() => {
    if (!sourcePracticum) {
      return [];
    }
    return mode === 'praktikan'
      ? sourcePracticum.studentIds
      : sourcePracticum.assistantIds;
  }, [mode, sourcePracticum]);

  const sourceManagerUid = sourcePracticum?.managedByAslabId ?? '';

  const memberIdsKey = useMemo(
    () =>
      [
        ...sourceMemberUids,
        ...(sourceManagerUid ? [sourceManagerUid] : []),
      ]
        .sort()
        .join('|'),
    [sourceMemberUids, sourceManagerUid]
  );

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
  const loadingProfiles =
    Boolean(memberIdsKey) && profilesState?.key !== memberIdsKey;

  useEffect(() => {
    if (mode !== 'asprak') {
      return;
    }

    let cancelled = false;
    void fetchAslabUsers()
      .then((users) => {
        if (!cancelled) {
          setAslabState({ attempt: aslabAttempt, users });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAslabState({ attempt: aslabAttempt, users: EMPTY_ASLABS });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [mode, aslabAttempt]);

  const aslabUsers =
    aslabState?.attempt === aslabAttempt ? aslabState.users : EMPTY_ASLABS;
  const loadingAslabs =
    mode === 'asprak' && aslabState?.attempt !== aslabAttempt;

  const activeSelectedUids = useMemo(() => {
    const validSet = new Set(sourceMemberUids);
    return selectedUids.filter((uid) => validSet.has(uid));
  }, [selectedUids, sourceMemberUids]);

  const otherAslabCandidates = useMemo(
    () =>
      aslabUsers.filter(
        (item) => item.uid !== sourcePracticum?.managedByAslabId
      ),
    [aslabUsers, sourcePracticum?.managedByAslabId]
  );

  const selectedNextManager = useMemo(() => {
    if (otherAslabCandidates.length === 0) {
      return null;
    }
    return (
      otherAslabCandidates.find((item) => item.uid === nextManagerUid) ??
      otherAslabCandidates[0]
    );
  }, [otherAslabCandidates, nextManagerUid]);

  const handleChangeMode = (nextMode: TransferMemberKind) => {
    setMode(nextMode);
    setSelectedUids([]);
  };

  const handleSelectSource = (id: string) => {
    setSourceId(id);
    setSelectedUids([]);
    if (targetId === id) {
      setTargetId('');
    }
  };

  const toggleMember = (uid: string) => {
    setSelectedUids((prev) =>
      prev.includes(uid) ? prev.filter((item) => item !== uid) : [...prev, uid]
    );
  };

  const handleToggleSelectAll = () => {
    if (activeSelectedUids.length === sourceMemberUids.length) {
      setSelectedUids([]);
    } else {
      setSelectedUids([...sourceMemberUids]);
    }
  };

  const handleConfirmTransfer = async () => {
    if (
      !sourcePracticum ||
      !targetPracticum ||
      activeSelectedUids.length === 0 ||
      busyRef.current
    ) {
      return;
    }

    busyRef.current = true;
    setSubmitting(true);
    try {
      const result = await transferLabMembers({
        kind: mode,
        sourcePracticumId: sourcePracticum.id,
        targetPracticumId: targetPracticum.id,
        memberUids: activeSelectedUids,
      });
      setConfirmTransfer(false);
      setSelectedUids([]);
      const label = mode === 'praktikan' ? 'praktikan' : 'asprak';
      showToast(
        `${result.movedCount} ${label} dipindahkan dari ${result.sourceName} ke ${result.targetName}`,
        'success'
      );
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Gagal memindahkan anggota lab praktikum.',
        'error'
      );
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  };

  const handleConfirmReassign = async () => {
    if (!sourcePracticum || !selectedNextManager || busyRef.current) {
      return;
    }

    busyRef.current = true;
    setSubmitting(true);
    try {
      const result = await reassignLabManager({
        practicumId: sourcePracticum.id,
        nextAslabUid: selectedNextManager.uid,
      });
      setConfirmReassign(false);
      showToast(
        `Penanggung jawab ${result.practicumName} dialihkan ke ${selectedNextManager.name}`,
        'success'
      );
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Gagal mengalihkan penanggung jawab aslab.',
        'error'
      );
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <DetailScreen title="Pindah Lab Praktikum">
        <View style={styles.fallback}>
          <LoadingState label="Memuat daftar lab praktikum…" />
        </View>
      </DetailScreen>
    );
  }

  if (error) {
    return (
      <DetailScreen title="Pindah Lab Praktikum">
        <View style={styles.fallback}>
          <ErrorState message={error} onRetry={retry} />
        </View>
      </DetailScreen>
    );
  }

  if (practicums.length < 2 || !sourcePracticum) {
    return (
      <DetailScreen title="Pindah Lab Praktikum">
        <View style={styles.fallback}>
          <EmptyState
            title="Minimal 2 lab praktikum diperlukan"
            description="Tambahkan minimal dua lab praktikum terlebih dahulu agar praktikan atau asprak dapat dipindahkan."
            actionLabel="Tambah lab praktikum"
            onAction={() => router.replace('/aslab/practicums/form')}
          />
        </View>
      </DetailScreen>
    );
  }

  const roleLabel = mode === 'praktikan' ? 'praktikan' : 'asprak';
  const idLabel = mode === 'praktikan' ? 'NIM' : 'NIP';
  const canTransfer =
    Boolean(targetPracticum) && activeSelectedUids.length > 0 && !submitting;

  const selectedNamesPreview = activeSelectedUids
    .slice(0, 3)
    .map((uid) => profilesByUid.get(uid)?.name || uid)
    .join(', ');
  const extraCount = Math.max(0, activeSelectedUids.length - 3);
  const transferSummaryNames =
    extraCount > 0
      ? `${selectedNamesPreview}, +${extraCount} lainnya`
      : selectedNamesPreview;

  const currentManager = sourcePracticum.managedByAslabId
    ? profilesByUid.get(sourcePracticum.managedByAslabId)
    : undefined;

  return (
    <DetailScreen title="Pindah Lab Praktikum">
      <DraggableDetailSheet enabled={!submitting}>
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              colors={[theme.primary]}
              onRefresh={() => {
                refresh();
                if (mode === 'asprak') {
                  setAslabAttempt((value) => value + 1);
                }
              }}
              refreshing={refreshing}
              tintColor={theme.textSecondary}
            />
          }>
          <View style={[styles.infoBanner, { backgroundColor: theme.surfaceSubtle }]}>
            <Text style={[styles.infoBannerText, { color: theme.textSecondary }]}>
              Perpindahan hanya memindahkan keanggotaan praktikan dan asprak/aslab antar
              lab praktikum. Jadwal serta sesi di kedua lab praktikum tetap utuh.
            </Text>
          </View>

          <SegmentedControl<TransferMemberKind>
            options={MODE_OPTIONS}
            value={mode}
            onChange={handleChangeMode}
          />

          <View style={[styles.card, Shadow.soft, { backgroundColor: theme.surface }]}>
            <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
              1. Pilih Lab Praktikum Asal
            </Text>
            <View style={styles.optionList}>
              {practicums.map((prac) => {
                const selected = prac.id === sourcePracticum.id;
                const count =
                  mode === 'praktikan'
                    ? prac.studentIds.length
                    : prac.assistantIds.length;
                return (
                  <Pressable
                    key={prac.id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    onPress={() => handleSelectSource(prac.id)}
                    style={[
                      styles.labOption,
                      {
                        backgroundColor: selected
                          ? theme.primarySoft
                          : theme.surfaceSubtle,
                        borderColor: selected ? theme.primary : theme.border,
                      },
                    ]}>
                    <View style={styles.rowBetween}>
                      <Text
                        numberOfLines={1}
                        style={[styles.optionTitle, { color: theme.textPrimary }]}>
                        {prac.name}
                      </Text>
                      <Text style={[styles.optionCount, { color: theme.textSecondary }]}>
                        {count} {roleLabel}
                      </Text>
                    </View>
                    <Text
                      numberOfLines={1}
                      style={[styles.meta, { color: theme.textSecondary }]}>
                      {prac.courseName.trim() || 'Mata kuliah belum diatur'}
                      {prac.className ? ` · Kelas ${prac.className}` : ''}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={[styles.card, Shadow.soft, { backgroundColor: theme.surface }]}>
            <View style={styles.rowBetween}>
              <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                2. Pilih {mode === 'praktikan' ? 'Praktikan' : 'Asprak'} (
                {sourceMemberUids.length})
              </Text>
              {sourceMemberUids.length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={handleToggleSelectAll}
                  style={styles.inlineLinkBtn}>
                  <Text style={[styles.inlineLink, { color: theme.link }]}>
                    {activeSelectedUids.length === sourceMemberUids.length
                      ? 'Batal pilih'
                      : 'Pilih semua'}
                  </Text>
                </Pressable>
              ) : null}
            </View>

            {sourceMemberUids.length === 0 ? (
              <Text style={[styles.meta, { color: theme.textSecondary }]}>
                Belum ada {roleLabel} terdaftar pada {sourcePracticum.name}.
              </Text>
            ) : (
              <View style={styles.optionList}>
                {sourceMemberUids.map((uid) => {
                  const user = profilesByUid.get(uid);
                  const checked = activeSelectedUids.includes(uid);
                  return (
                    <Pressable
                      key={uid}
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked }}
                      onPress={() => toggleMember(uid)}
                      style={[
                        styles.memberRow,
                        {
                          backgroundColor: checked
                            ? theme.primarySoft
                            : theme.surfaceSubtle,
                          borderColor: checked ? theme.primary : theme.border,
                        },
                      ]}>
                      <View
                        style={[
                          styles.checkbox,
                          {
                            borderColor: checked ? theme.primary : theme.borderStrong,
                            backgroundColor: checked ? theme.primary : theme.surface,
                          },
                        ]}>
                        {checked ? (
                          <Text style={[styles.checkmark, { color: theme.onPrimary }]}>
                            ✓
                          </Text>
                        ) : null}
                      </View>
                      <View style={styles.memberInfo}>
                        <Text
                          numberOfLines={1}
                          style={[styles.optionTitle, { color: theme.textPrimary }]}>
                          {user?.name || (loadingProfiles ? 'Memuat profil…' : uid)}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={[styles.meta, { color: theme.textSecondary }]}>
                          {user
                            ? `${idLabel} ${user.identifier} · ${user.email}`
                            : `UID: ${uid}`}
                        </Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>

          <View style={[styles.card, Shadow.soft, { backgroundColor: theme.surface }]}>
            <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
              3. Pilih Lab Praktikum Tujuan
            </Text>
            <View style={styles.optionList}>
              {targetCandidates.map((prac) => {
                const selected = prac.id === targetPracticum?.id;
                const count =
                  mode === 'praktikan'
                    ? prac.studentIds.length
                    : prac.assistantIds.length;
                return (
                  <Pressable
                    key={prac.id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    onPress={() => setTargetId(prac.id)}
                    style={[
                      styles.labOption,
                      {
                        backgroundColor: selected
                          ? theme.primarySoft
                          : theme.surfaceSubtle,
                        borderColor: selected ? theme.primary : theme.border,
                      },
                    ]}>
                    <View style={styles.rowBetween}>
                      <Text
                        numberOfLines={1}
                        style={[styles.optionTitle, { color: theme.textPrimary }]}>
                        {prac.name}
                      </Text>
                      <Text style={[styles.optionCount, { color: theme.textSecondary }]}>
                        {count} {roleLabel}
                      </Text>
                    </View>
                    <Text
                      numberOfLines={1}
                      style={[styles.meta, { color: theme.textSecondary }]}>
                      {prac.courseName.trim() || 'Mata kuliah belum diatur'}
                      {prac.className ? ` · Kelas ${prac.className}` : ''}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <AppButton
              label={
                activeSelectedUids.length > 0
                  ? `Pindahkan ${activeSelectedUids.length} ${roleLabel}`
                  : `Pilih ${roleLabel} untuk dipindahkan`
              }
              disabled={!canTransfer}
              loading={submitting}
              onPress={() => setConfirmTransfer(true)}
            />
          </View>

          {mode === 'asprak' ? (
            <View style={[styles.card, Shadow.soft, { backgroundColor: theme.surface }]}>
              <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                Alihkan Penanggung Jawab Aslab
              </Text>
              <Text style={[styles.meta, { color: theme.textSecondary }]}>
                Penanggung jawab {sourcePracticum.name} saat ini:{' '}
                {currentManager
                  ? `${currentManager.name} (${currentManager.identifier})`
                  : sourcePracticum.managedByAslabId || 'Belum diatur'}
              </Text>

              {loadingAslabs ? (
                <Text style={[styles.meta, { color: theme.textSecondary }]}>
                  Memuat daftar akun aslab…
                </Text>
              ) : otherAslabCandidates.length === 0 ? (
                <Text style={[styles.meta, { color: theme.textSecondary }]}>
                  Belum ada akun aslab lain yang terdaftar untuk pengalihan.
                </Text>
              ) : (
                <>
                  <View style={styles.optionList}>
                    {otherAslabCandidates.map((candidate) => {
                      const selected = candidate.uid === selectedNextManager?.uid;
                      return (
                        <Pressable
                          key={candidate.uid}
                          accessibilityRole="radio"
                          accessibilityState={{ selected }}
                          onPress={() => setNextManagerUid(candidate.uid)}
                          style={[
                            styles.labOption,
                            {
                              backgroundColor: selected
                                ? theme.primarySoft
                                : theme.surfaceSubtle,
                              borderColor: selected ? theme.primary : theme.border,
                            },
                          ]}>
                          <Text
                            numberOfLines={1}
                            style={[styles.optionTitle, { color: theme.textPrimary }]}>
                            {candidate.name}
                          </Text>
                          <Text
                            numberOfLines={1}
                            style={[styles.meta, { color: theme.textSecondary }]}>
                            NIP {candidate.identifier} · {candidate.email}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <AppButton
                    label="Alihkan penanggung jawab"
                    variant="secondary"
                    disabled={!selectedNextManager || submitting}
                    loading={submitting}
                    onPress={() => setConfirmReassign(true)}
                  />
                </>
              )}
            </View>
          ) : null}
        </ScrollView>
      </DraggableDetailSheet>

      <ConfirmModal
        visible={confirmTransfer}
        title={`Pindahkan ${activeSelectedUids.length} ${roleLabel}?`}
        message={
          targetPracticum
            ? `Pindahkan ${transferSummaryNames} dari "${sourcePracticum.name}" ke "${targetPracticum.name}"? Jadwal dan sesi praktikum di keduanya tidak dipindahkan.`
            : ''
        }
        confirmLabel={submitting ? 'Memindahkan…' : 'Pindahkan'}
        onCancel={() => {
          if (!submitting) {
            setConfirmTransfer(false);
          }
        }}
        onConfirm={() => {
          void handleConfirmTransfer();
        }}
      />

      <ConfirmModal
        visible={confirmReassign}
        title="Alihkan penanggung jawab Aslab?"
        message={
          selectedNextManager
            ? `Alihkan penanggung jawab "${sourcePracticum.name}" ke ${selectedNextManager.name} (${selectedNextManager.email})? Jadwal praktikum tetap utuh.`
            : ''
        }
        confirmLabel={submitting ? 'Mengalihkan…' : 'Alihkan'}
        onCancel={() => {
          if (!submitting) {
            setConfirmReassign(false);
          }
        }}
        onConfirm={() => {
          void handleConfirmReassign();
        }}
      />
    </DetailScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  fallback: { flex: 1, justifyContent: 'center', padding: Spacing.three },
  content: {
    padding: Spacing.three,
    paddingBottom: Spacing.five,
    gap: Spacing.three,
    maxWidth: 560,
    alignSelf: 'center',
    width: '100%',
  },
  infoBanner: {
    borderRadius: Radius.lg,
    padding: Spacing.three,
  },
  infoBannerText: { ...Typography.caption },
  card: {
    borderRadius: Radius.card,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  sectionTitle: { ...Typography.cardTitle, flexShrink: 1 },
  meta: { ...Typography.caption },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  inlineLinkBtn: {
    minHeight: 44,
    justifyContent: 'center',
  },
  inlineLink: { ...Typography.label },
  optionList: { gap: Spacing.two },
  labOption: {
    minHeight: 52,
    borderRadius: Radius.lg,
    borderWidth: 1,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
    gap: 2,
    justifyContent: 'center',
  },
  optionTitle: { ...Typography.bodyStrong, flex: 1, minWidth: 0 },
  optionCount: { ...Typography.caption },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 56,
    borderRadius: Radius.lg,
    borderWidth: 1,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: Radius.xs,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkmark: {
    fontSize: 13,
    fontWeight: '700',
  },
  memberInfo: { flex: 1, minWidth: 0, gap: 2 },
});
