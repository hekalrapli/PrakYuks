import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { BulkCsvPanel } from '@/components/aslab/bulk-csv-panel';
import { AppButton } from '@/components/ui/app-button';
import { AppTextField } from '@/components/ui/app-text-field';
import { DetailScreen } from '@/components/ui/detail-screen';
import { DraggableDetailSheet } from '@/components/ui/draggable-sheet';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState, LoadingState } from '@/components/ui/screen-state';
import { SegmentedControl, type SegmentOption } from '@/components/ui/segmented-control';
import { useToast } from '@/components/ui/toast-provider';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { useAllPracticums } from '@/hooks/use-practicums';
import { useTheme } from '@/hooks/use-theme';
import { searchUsersByRoleForLab } from '@/services/labService';
import { addPracticumMember } from '@/services/practicumService';
import type { BulkMemberRowData, BulkParseResult } from '@/types/attendance';
import type { UserProfile } from '@/types/auth';

type InsertMode = 'single' | 'bulk';

interface BulkMemberInsertViewProps {
  kind: 'praktikan' | 'asprak';
}

const COPY = {
  praktikan: {
    title: 'Tambah Praktikan ke Lab',
    targetRole: 'praktikan' as const,
    roleLabel: 'Praktikan',
    idLabel: 'NIM',
    searchLabel: 'NIM atau email praktikan',
    searchPlaceholder: 'Contoh: 2211102034 atau nabila@contoh.com',
    searchBtn: 'Cari praktikan',
    notFound: 'Tidak ditemukan akun praktikan dengan NIM atau email tersebut.',
    addedToast: 'ditambahkan ke lab praktikum',
  },
  asprak: {
    title: 'Tambah Asprak ke Lab',
    targetRole: 'asisten' as const,
    roleLabel: 'Asprak',
    idLabel: 'NIP',
    searchLabel: 'NIP atau email asprak',
    searchPlaceholder: 'Contoh: 2211101008 atau raka@contoh.com',
    searchBtn: 'Cari asprak',
    notFound: 'Tidak ditemukan akun asisten (asprak) dengan NIP atau email tersebut.',
    addedToast: 'ditugaskan ke lab praktikum',
  },
};

const MODE_OPTIONS: SegmentOption<InsertMode>[] = [
  { value: 'single', label: 'Tambah Satu' },
  { value: 'bulk', label: 'Tambah Sekaligus' },
];

export function BulkMemberInsertView({ kind }: BulkMemberInsertViewProps) {
  const router = useRouter();
  const { practicumId: initialPracticumId, labId: legacyLabId } =
    useLocalSearchParams<{ practicumId?: string; labId?: string }>();
  const theme = useTheme();
  const { showToast } = useToast();
  const copy = COPY[kind];

  const { practicums, loading, error, retry } = useAllPracticums();
  const [selectedPracticumId, setSelectedPracticumId] = useState(
    initialPracticumId ?? legacyLabId ?? ''
  );
  const [mode, setMode] = useState<InsertMode>('single');

  const [keyword, setKeyword] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [results, setResults] = useState<UserProfile[]>([]);
  const [addingUid, setAddingUid] = useState<string | null>(null);
  const [parseResult, setParseResult] =
    useState<BulkParseResult<BulkMemberRowData> | null>(null);
  const busyRef = useRef(false);

  const selectedPracticum = useMemo(() => {
    if (practicums.length === 0) {
      return null;
    }
    return (
      practicums.find((item) => item.id === selectedPracticumId) ?? practicums[0]
    );
  }, [practicums, selectedPracticumId]);

  const existingMemberIds = useMemo(() => {
    if (!selectedPracticum) {
      return new Set<string>();
    }
    return new Set(
      kind === 'praktikan'
        ? selectedPracticum.studentIds
        : selectedPracticum.assistantIds
    );
  }, [kind, selectedPracticum]);

  const handleSelectPracticum = (id: string) => {
    setSelectedPracticumId(id);
    setParseResult(null);
  };

  const handleSearch = async () => {
    const trimmed = keyword.trim();
    if (!trimmed) {
      setSearchError(
        `Masukkan ${copy.idLabel} atau email ${copy.roleLabel.toLowerCase()}.`
      );
      return;
    }

    setSearching(true);
    setSearchError(null);
    setHasSearched(true);
    try {
      const found = await searchUsersByRoleForLab(copy.targetRole, trimmed);
      setResults(found);
    } catch (err) {
      setSearchError(
        err instanceof Error
          ? err.message
          : `Gagal mencari akun ${copy.roleLabel.toLowerCase()}.`
      );
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const handleAddMember = async (candidate: UserProfile) => {
    if (!selectedPracticum || busyRef.current) {
      return;
    }

    if (existingMemberIds.has(candidate.uid)) {
      showToast(
        `${copy.roleLabel} ini sudah terdaftar di lab praktikum tujuan.`,
        'error'
      );
      return;
    }

    busyRef.current = true;
    setAddingUid(candidate.uid);
    try {
      await addPracticumMember(selectedPracticum.id, kind, candidate);
      showToast(`${candidate.name} ${copy.addedToast}`, 'success');
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : `Gagal menambahkan ${copy.roleLabel.toLowerCase()}.`,
        'error'
      );
    } finally {
      busyRef.current = false;
      setAddingUid(null);
    }
  };

  if (loading) {
    return (
      <DetailScreen title={copy.title}>
        <View style={styles.fallback}>
          <LoadingState label="Memuat daftar lab praktikum…" />
        </View>
      </DetailScreen>
    );
  }

  if (error) {
    return (
      <DetailScreen title={copy.title}>
        <View style={styles.fallback}>
          <ErrorState message={error} onRetry={retry} />
        </View>
      </DetailScreen>
    );
  }

  if (!selectedPracticum) {
    return (
      <DetailScreen title={copy.title}>
        <View style={styles.fallback}>
          <EmptyState
            title="Belum ada lab praktikum"
            description="Buat lab praktikum terlebih dahulu sebelum memasukkan anggota."
            actionLabel="Tambah lab praktikum"
            onAction={() => router.replace('/aslab/practicums/form')}
          />
        </View>
      </DetailScreen>
    );
  }

  const targetDisplayName = selectedPracticum.className
    ? `${selectedPracticum.name} (${selectedPracticum.className})`
    : selectedPracticum.name;

  return (
    <DetailScreen title={copy.title}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}>
        <DraggableDetailSheet>
          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled">
            <View style={[styles.card, Shadow.soft, { backgroundColor: theme.surface }]}>
              <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                Pilih Lab Praktikum Tujuan
              </Text>
              <Text style={[styles.meta, { color: theme.textSecondary }]}>
                Pilih tepat satu lab praktikum tempat {copy.roleLabel.toLowerCase()} akan
                dimasukkan.
              </Text>

              <View style={styles.labList}>
                {practicums.map((prac) => {
                  const selected = prac.id === selectedPracticum.id;
                  const memberCount =
                    kind === 'praktikan'
                      ? prac.studentIds.length
                      : prac.assistantIds.length;
                  return (
                    <Pressable
                      key={prac.id}
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                      onPress={() => handleSelectPracticum(prac.id)}
                      style={[
                        styles.labOption,
                        {
                          backgroundColor: selected
                            ? theme.primarySoft
                            : theme.surfaceSubtle,
                          borderColor: selected ? theme.primary : theme.border,
                        },
                      ]}>
                      <View style={styles.labOptionTop}>
                        <Text
                          numberOfLines={1}
                          style={[styles.labOptionTitle, { color: theme.textPrimary }]}>
                          {prac.name}
                        </Text>
                        <Text
                          style={[styles.labOptionCount, { color: theme.textSecondary }]}>
                          {memberCount} {copy.roleLabel.toLowerCase()}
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

            <SegmentedControl<InsertMode>
              options={MODE_OPTIONS}
              value={mode}
              onChange={setMode}
            />

            {mode === 'single' ? (
              <View style={[styles.card, Shadow.soft, { backgroundColor: theme.surface }]}>
                <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                  Tambah Satu {copy.roleLabel}
                </Text>
                <Text style={[styles.meta, { color: theme.textSecondary }]}>
                  Tujuan: {targetDisplayName} ({existingMemberIds.size}{' '}
                  {copy.roleLabel.toLowerCase()} terdaftar)
                </Text>

                <AppTextField
                  label={copy.searchLabel}
                  placeholder={copy.searchPlaceholder}
                  value={keyword}
                  onChangeText={(value) => {
                    setKeyword(value);
                    if (searchError) setSearchError(null);
                  }}
                  error={searchError ?? undefined}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="search"
                  onSubmitEditing={handleSearch}
                />

                <AppButton
                  label={copy.searchBtn}
                  variant="secondary"
                  loading={searching}
                  onPress={handleSearch}
                />

                {hasSearched && !searching ? (
                  results.length === 0 ? (
                    <Text style={[styles.meta, { color: theme.textSecondary }]}>
                      {copy.notFound}
                    </Text>
                  ) : (
                    <View style={styles.resultList}>
                      {results.map((candidate) => {
                        const alreadyJoined = existingMemberIds.has(candidate.uid);
                        const isAdding = addingUid === candidate.uid;
                        return (
                          <View
                            key={candidate.uid}
                            style={[
                              styles.resultCard,
                              { backgroundColor: theme.surfaceSubtle },
                            ]}>
                            <View style={styles.resultInfo}>
                              <Text
                                numberOfLines={2}
                                style={[styles.resultName, { color: theme.textPrimary }]}>
                                {candidate.name}
                              </Text>
                              <Text style={[styles.meta, { color: theme.textSecondary }]}>
                                {copy.idLabel} {candidate.identifier} · {candidate.email}
                              </Text>
                            </View>
                            <AppButton
                              label={
                                alreadyJoined
                                  ? 'Sudah terdaftar'
                                  : `Tambahkan ke ${selectedPracticum.name}`
                              }
                              variant={alreadyJoined ? 'secondary' : 'primary'}
                              disabled={alreadyJoined || Boolean(addingUid)}
                              loading={isAdding}
                              onPress={() => handleAddMember(candidate)}
                            />
                          </View>
                        );
                      })}
                    </View>
                  )
                ) : null}
              </View>
            ) : (
              <BulkCsvPanel
                kind={kind}
                contextReady={Boolean(selectedPracticum)}
                contextLabel={`Lab praktikum tujuan: ${targetDisplayName}`}
                contextBlockedHint="Pilih lab praktikum tujuan terlebih dahulu."
                parseResult={parseResult}
                onParsed={setParseResult}
                targetPracticum={selectedPracticum}
              />
            )}
          </ScrollView>
        </DraggableDetailSheet>
      </KeyboardAvoidingView>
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
  card: {
    borderRadius: Radius.card,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  sectionTitle: { ...Typography.sectionTitle },
  meta: { ...Typography.caption },
  labList: { gap: Spacing.two },
  labOption: {
    minHeight: 44,
    borderRadius: Radius.lg,
    borderWidth: 1,
    padding: Spacing.two,
    gap: 2,
  },
  labOptionTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.two,
  },
  labOptionTitle: { ...Typography.bodyStrong, flex: 1, minWidth: 0 },
  labOptionCount: { ...Typography.caption },
  resultList: { gap: Spacing.two, marginTop: Spacing.one },
  resultCard: {
    borderRadius: Radius.lg,
    padding: Spacing.two,
    gap: Spacing.two,
  },
  resultInfo: { gap: 2 },
  resultName: { ...Typography.bodyStrong },
});
