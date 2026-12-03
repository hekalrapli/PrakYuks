import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { AppTextField } from '@/components/ui/app-text-field';
import { DetailScreen } from '@/components/ui/detail-screen';
import { DraggableDetailSheet } from '@/components/ui/draggable-sheet';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState, LoadingState } from '@/components/ui/screen-state';
import { useToast } from '@/components/ui/toast-provider';
import { Radius, Spacing, Typography } from '@/constants/theme';
import { useLaboratories } from '@/hooks/use-laboratories';
import { useAllPracticums, usePracticum } from '@/hooks/use-practicums';
import { useTheme } from '@/hooks/use-theme';
import { formatRupiah, parseIntegerInput } from '@/services/labService';
import {
  createPracticumAslab,
  PRACTICUM_FINE_DEFAULT,
  PRACTICUM_GRACE_PERIOD_DEFAULT,
  PRACTICUM_GRACE_PERIOD_MAX,
  PRACTICUM_GRACE_PERIOD_MIN,
  updatePracticumAslab,
  validatePracticumFormInput,
  type PracticumFieldKey,
} from '@/services/practicumService';
import { useAuth } from '@/store/auth-context';

export default function AslabPracticumFormScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { profile } = useAuth();
  const { showToast } = useToast();
  const { practicumId } = useLocalSearchParams<{ practicumId?: string }>();

  const isEditing = Boolean(practicumId);
  const { practicum, loading, error, retry } = usePracticum(practicumId);
  const { practicums } = useAllPracticums();
  const { labs: labPlaces } = useLaboratories();

  const [courseName, setCourseName] = useState('');
  const [name, setName] = useState('');
  const [className, setClassName] = useState('');
  const [labId, setLabId] = useState('');
  const [gracePeriodMinutes, setGracePeriodMinutes] = useState(
    String(PRACTICUM_GRACE_PERIOD_DEFAULT)
  );
  const [lateFineAmount, setLateFineAmount] = useState(
    String(PRACTICUM_FINE_DEFAULT)
  );
  const [touched, setTouched] = useState<Partial<Record<PracticumFieldKey, boolean>>>({});
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const initializedRef = useRef(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (isEditing && practicum && !initializedRef.current) {
      setCourseName(practicum.courseName);
      setName(practicum.name);
      setClassName(practicum.className);
      setLabId(practicum.labId ?? '');
      setGracePeriodMinutes(String(practicum.gracePeriodMinutes));
      setLateFineAmount(String(practicum.lateFineAmount));
      initializedRef.current = true;
    }
  }, [isEditing, practicum]);

  const existingCourses = useMemo(() => {
    const unique = new Set<string>();
    practicums.forEach((item) => {
      const trimmed = item.courseName.trim();
      if (trimmed) unique.add(trimmed);
    });
    return Array.from(unique).sort((a, b) => a.localeCompare(b, 'id'));
  }, [practicums]);

  const screenTitle = isEditing ? 'Ubah Lab Praktikum' : 'Tambah Lab Praktikum';

  if (isEditing && loading) {
    return (
      <DetailScreen title={screenTitle}>
        <View style={styles.fallback}>
          <LoadingState label="Memuat data lab praktikum…" />
        </View>
      </DetailScreen>
    );
  }

  if (isEditing && error) {
    return (
      <DetailScreen title={screenTitle}>
        <View style={styles.fallback}>
          <ErrorState message={error} onRetry={retry} />
        </View>
      </DetailScreen>
    );
  }

  if (isEditing && !practicum) {
    return (
      <DetailScreen title={screenTitle}>
        <View style={styles.fallback}>
          <EmptyState
            title="Lab praktikum tidak ditemukan"
            description="Data lab praktikum yang ingin Anda ubah tidak tersedia atau sudah dihapus."
            actionLabel="Kembali ke Kelola"
            onAction={() => router.replace('/aslab/labs')}
          />
        </View>
      </DetailScreen>
    );
  }

  const { errors } = validatePracticumFormInput({
    courseName,
    name,
    className,
    labId,
    gracePeriodMinutes,
    lateFineAmount,
  });
  const isValid = Object.keys(errors).length === 0;

  const markTouched = (field: PracticumFieldKey) => {
    setTouched((curr) => ({ ...curr, [field]: true }));
  };

  const handleSubmit = async () => {
    if (savingRef.current) {
      return;
    }

    if (!isValid) {
      setTouched({
        courseName: true,
        name: true,
        className: true,
        gracePeriodMinutes: true,
        lateFineAmount: true,
      });
      return;
    }

    savingRef.current = true;
    setSubmitting(true);
    setFormError(null);

    try {
      const payload = {
        courseName,
        name,
        className,
        labId,
        gracePeriodMinutes,
        lateFineAmount,
      };
      if (isEditing && practicumId) {
        await updatePracticumAslab(practicumId, payload, {
          existing: practicum ?? undefined,
          managedByAslabId: profile?.uid,
        });
        showToast('Lab praktikum berhasil diperbarui', 'success');
      } else {
        await createPracticumAslab(payload, { managedByAslabId: profile?.uid });
        showToast('Lab praktikum berhasil ditambahkan', 'success');
      }
      router.back();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Gagal menyimpan data lab praktikum.'
      );
    } finally {
      savingRef.current = false;
      setSubmitting(false);
    }
  };

  const parsedFinePreview = parseIntegerInput(lateFineAmount);
  const fineHelper =
    parsedFinePreview !== null
      ? parsedFinePreview === 0
        ? 'Nominal 0 = tidak ada denda keterlambatan.'
        : `Denda tetap per keterlambatan: ${formatRupiah(parsedFinePreview)}.`
      : 'Masukkan bilangan bulat >= 0 (Rupiah).';

  return (
    <DetailScreen title={screenTitle}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}>
        <DraggableDetailSheet enabled={!submitting}>
          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled">
            <View style={styles.headerBlock}>
              <Text style={[styles.heading, { color: theme.textPrimary }]}>
                {isEditing
                  ? 'Perbarui Lab Praktikum & Kebijakan'
                  : 'Data Lab Praktikum & Kebijakan'}
              </Text>
              <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
                Atur mata kuliah, nama kelompok/kelas praktikum, ruang default (opsional),
                batasan keterlambatan, dan nominal denda tetap.
              </Text>
            </View>

            <View style={styles.fields}>
              <AppTextField
                label="Mata kuliah"
                placeholder="Contoh: Pemrograman Perangkat Keras"
                value={courseName}
                onChangeText={setCourseName}
                onBlur={() => markTouched('courseName')}
                error={touched.courseName ? errors.courseName : undefined}
                helper="Wajib diisi, maksimal 100 karakter."
                maxLength={100}
                required
                editable={!submitting}
              />

              {existingCourses.length > 0 ? (
                <View style={styles.chipSection}>
                  <Text style={[styles.chipLabel, { color: theme.textSecondary }]}>
                    Atau pilih dari mata kuliah yang sudah ada:
                  </Text>
                  <View style={styles.chipRow}>
                    {existingCourses.map((course) => {
                      const active = courseName.trim() === course;
                      return (
                        <Pressable
                          key={course}
                          accessibilityRole="button"
                          onPress={() => {
                            setCourseName(course);
                            markTouched('courseName');
                          }}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: active
                                ? theme.primarySoft
                                : theme.surfaceSubtle,
                              borderColor: active ? theme.primary : theme.border,
                            },
                          ]}>
                          <Text
                            style={[
                              styles.chipText,
                              { color: active ? theme.primary : theme.textPrimary },
                            ]}>
                            {course}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              <AppTextField
                label="Nama lab praktikum"
                placeholder="Contoh: Praktikum Pemrograman Mobile"
                value={name}
                onChangeText={setName}
                onBlur={() => markTouched('name')}
                error={touched.name ? errors.name : undefined}
                helper="Wajib diisi, maksimal 100 karakter."
                maxLength={100}
                required
                editable={!submitting}
              />

              <AppTextField
                label="Kelas / kelompok"
                placeholder="Contoh: IF-3A"
                value={className}
                onChangeText={setClassName}
                onBlur={() => markTouched('className')}
                error={touched.className ? errors.className : undefined}
                helper="Wajib diisi, maksimal 30 karakter."
                maxLength={30}
                required
                editable={!submitting}
              />

              <View style={styles.chipSection}>
                <Text style={[styles.fieldLabel, { color: theme.textPrimary }]}>
                  Lab Tempat Default (opsional)
                </Text>
                <Text style={[styles.chipLabel, { color: theme.textSecondary }]}>
                  Digunakan sebagai saran awal saat Asprak membuat sesi baru. Asprak tetap
                  bebas memilih ruangan lain per sesi.
                </Text>
                <View style={styles.chipRow}>
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityState={{ selected: !labId }}
                    onPress={() => setLabId('')}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: !labId ? theme.primarySoft : theme.surfaceSubtle,
                        borderColor: !labId ? theme.primary : theme.border,
                      },
                    ]}>
                    <Text
                      style={[
                        styles.chipText,
                        { color: !labId ? theme.primary : theme.textPrimary },
                      ]}>
                      Tidak ditetapkan
                    </Text>
                  </Pressable>
                  {labPlaces.map((place) => {
                    const active = labId === place.id;
                    return (
                      <Pressable
                        key={place.id}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: active }}
                        onPress={() => setLabId(place.id)}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active
                              ? theme.primarySoft
                              : theme.surfaceSubtle,
                            borderColor: active ? theme.primary : theme.border,
                          },
                        ]}>
                        <Text
                          style={[
                            styles.chipText,
                            { color: active ? theme.primary : theme.textPrimary },
                          ]}>
                          {place.nama}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <AppTextField
                label="Batas toleransi terlambat (menit)"
                placeholder="Contoh: 15"
                value={gracePeriodMinutes}
                onChangeText={setGracePeriodMinutes}
                onBlur={() => markTouched('gracePeriodMinutes')}
                error={
                  touched.gracePeriodMinutes ? errors.gracePeriodMinutes : undefined
                }
                helper={`Bilangan bulat ${PRACTICUM_GRACE_PERIOD_MIN}–${PRACTICUM_GRACE_PERIOD_MAX} menit (default 15).`}
                keyboardType="number-pad"
                autoCorrect={false}
                required
                editable={!submitting}
              />

              <AppTextField
                label="Nominal denda keterlambatan (Rp)"
                placeholder="Contoh: 5000"
                value={lateFineAmount}
                onChangeText={setLateFineAmount}
                onBlur={() => markTouched('lateFineAmount')}
                error={touched.lateFineAmount ? errors.lateFineAmount : undefined}
                helper={fineHelper}
                keyboardType="number-pad"
                autoCorrect={false}
                required
                editable={!submitting}
              />
            </View>

            {formError ? (
              <View
                style={[styles.errorPanel, { backgroundColor: theme.errorSoft }]}>
                <Text style={[styles.errorText, { color: theme.error }]}>
                  {formError}
                </Text>
              </View>
            ) : null}
          </ScrollView>

          <View style={[styles.footer, { borderTopColor: theme.border }]}>
            <View style={styles.footerContent}>
              <AppButton
                label={isEditing ? 'Simpan perubahan' : 'Simpan lab praktikum'}
                onPress={handleSubmit}
                disabled={!isValid || submitting}
                loading={submitting}
              />
            </View>
          </View>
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
    paddingBottom: Spacing.four,
    gap: Spacing.four,
    maxWidth: 560,
    alignSelf: 'center',
    width: '100%',
  },
  headerBlock: { gap: Spacing.half },
  heading: { ...Typography.sectionTitle },
  subtitle: { ...Typography.caption },
  fields: { gap: Spacing.three },
  fieldLabel: { ...Typography.label },
  chipSection: { gap: Spacing.one },
  chipLabel: { ...Typography.caption },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  chip: {
    minHeight: 40,
    justifyContent: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
  },
  chipText: { ...Typography.caption, fontWeight: '600' },
  errorPanel: {
    borderRadius: Radius.lg,
    padding: Spacing.three,
  },
  errorText: { ...Typography.body },
  footer: {
    borderTopWidth: 1,
    padding: Spacing.three,
    alignItems: 'center',
  },
  footerContent: { width: '100%', maxWidth: 560 },
});
