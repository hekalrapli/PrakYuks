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
import { SegmentedControl, type SegmentOption } from '@/components/ui/segmented-control';
import { useToast } from '@/components/ui/toast-provider';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { useLaboratories } from '@/hooks/use-laboratories';
import { useAllPracticums } from '@/hooks/use-practicums';
import { useTheme } from '@/hooks/use-theme';
import { formatRupiah, parseIntegerInput } from '@/services/labService';
import {
  createPracticumAslab,
  PRACTICUM_FINE_DEFAULT,
  PRACTICUM_GRACE_PERIOD_DEFAULT,
  PRACTICUM_GRACE_PERIOD_MAX,
  PRACTICUM_GRACE_PERIOD_MIN,
  validatePracticumFormInput,
  type PracticumFieldKey,
} from '@/services/practicumService';
import { useAuth } from '@/store/auth-context';
import type { BulkLabRowData, BulkParseResult } from '@/types/attendance';

type InsertMode = 'single' | 'bulk';

const MODE_OPTIONS: SegmentOption<InsertMode>[] = [
  { value: 'single', label: 'Tambah Satu' },
  { value: 'bulk', label: 'Tambah Sekaligus' },
];

export default function AslabBulkLabsScreen() {
  const theme = useTheme();
  const { profile } = useAuth();
  const { showToast } = useToast();
  const { practicums } = useAllPracticums();
  const { labs: labPlaces } = useLaboratories();

  const [courseName, setCourseName] = useState('');
  const [courseTouched, setCourseTouched] = useState(false);
  const [defaultLabId, setDefaultLabId] = useState('');
  const [mode, setMode] = useState<InsertMode>('single');

  const [name, setName] = useState('');
  const [className, setClassName] = useState('');
  const [gracePeriodMinutes, setGracePeriodMinutes] = useState(
    String(PRACTICUM_GRACE_PERIOD_DEFAULT)
  );
  const [lateFineAmount, setLateFineAmount] = useState(
    String(PRACTICUM_FINE_DEFAULT)
  );
  const [touched, setTouched] = useState<Partial<Record<PracticumFieldKey, boolean>>>({});
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [parseResult, setParseResult] =
    useState<BulkParseResult<BulkLabRowData> | null>(null);
  const savingRef = useRef(false);

  const existingCourses = useMemo(() => {
    const unique = new Set<string>();
    practicums.forEach((item) => {
      const trimmed = item.courseName.trim();
      if (trimmed) unique.add(trimmed);
    });
    return Array.from(unique).sort((a, b) => a.localeCompare(b, 'id'));
  }, [practicums]);

  const trimmedCourse = courseName.trim();
  const courseError = !trimmedCourse
    ? 'Mata kuliah wajib dipilih atau diisi terlebih dahulu.'
    : trimmedCourse.length > 100
      ? 'Mata kuliah maksimal 100 karakter.'
      : undefined;
  const courseReady = !courseError;

  const { errors } = validatePracticumFormInput({
    courseName,
    name,
    className,
    labId: defaultLabId,
    gracePeriodMinutes,
    lateFineAmount,
  });
  const isSingleValid = Object.keys(errors).length === 0;

  const markTouched = (field: PracticumFieldKey) => {
    setTouched((curr) => ({ ...curr, [field]: true }));
  };

  const handleSingleSubmit = async () => {
    if (savingRef.current) {
      return;
    }

    if (!isSingleValid) {
      setCourseTouched(true);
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
      await createPracticumAslab(
        {
          courseName,
          name,
          className,
          labId: defaultLabId,
          gracePeriodMinutes,
          lateFineAmount,
        },
        { managedByAslabId: profile?.uid }
      );
      showToast(
        `Lab praktikum "${name.trim()} (${className.trim()})" berhasil ditambahkan`,
        'success'
      );
      setName('');
      setClassName('');
      setTouched({});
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
    <DetailScreen title="Lab Praktikum per Matkul">
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.flex}>
        <DraggableDetailSheet enabled={!submitting}>
          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled">
            <View style={[styles.card, Shadow.soft, { backgroundColor: theme.surface }]}>
              <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                1. Pilih Mata Kuliah Induk
              </Text>
              <Text style={[styles.meta, { color: theme.textSecondary }]}>
                Isi satu mata kuliah yang menjadi induk seluruh lab praktikum pada alur
                ini.
              </Text>

              <AppTextField
                label="Mata kuliah"
                placeholder="Contoh: Pemrograman Perangkat Keras"
                value={courseName}
                onChangeText={setCourseName}
                onBlur={() => setCourseTouched(true)}
                error={courseTouched || touched.courseName ? courseError : undefined}
                helper="Wajib diisi sebelum menambahkan lab praktikum."
                maxLength={100}
                required
                editable={!submitting}
              />

              {existingCourses.length > 0 ? (
                <View style={styles.chipSection}>
                  <Text style={[styles.meta, { color: theme.textSecondary }]}>
                    Atau pilih dari mata kuliah yang sudah ada:
                  </Text>
                  <View style={styles.chipRow}>
                    {existingCourses.map((course) => {
                      const active = trimmedCourse === course;
                      return (
                        <Pressable
                          key={course}
                          accessibilityRole="button"
                          onPress={() => {
                            setCourseName(course);
                            setCourseTouched(true);
                          }}
                          style={[
                            styles.courseChip,
                            {
                              backgroundColor: active
                                ? theme.primarySoft
                                : theme.surfaceSubtle,
                              borderColor: active ? theme.primary : theme.border,
                            },
                          ]}>
                          <Text
                            style={[
                              styles.courseChipText,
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

              {labPlaces.length > 0 ? (
                <View style={styles.chipSection}>
                  <Text style={[styles.meta, { color: theme.textSecondary }]}>
                    Lab Tempat default (opsional):
                  </Text>
                  <View style={styles.chipRow}>
                    <Pressable
                      accessibilityRole="radio"
                      accessibilityState={{ selected: !defaultLabId }}
                      onPress={() => setDefaultLabId('')}
                      style={[
                        styles.courseChip,
                        {
                          backgroundColor: !defaultLabId
                            ? theme.primarySoft
                            : theme.surfaceSubtle,
                          borderColor: !defaultLabId ? theme.primary : theme.border,
                        },
                      ]}>
                      <Text
                        style={[
                          styles.courseChipText,
                          { color: !defaultLabId ? theme.primary : theme.textPrimary },
                        ]}>
                        Bebas per sesi
                      </Text>
                    </Pressable>
                    {labPlaces.map((place) => {
                      const active = defaultLabId === place.id;
                      return (
                        <Pressable
                          key={place.id}
                          accessibilityRole="radio"
                          accessibilityState={{ selected: active }}
                          onPress={() => setDefaultLabId(place.id)}
                          style={[
                            styles.courseChip,
                            {
                              backgroundColor: active
                                ? theme.primarySoft
                                : theme.surfaceSubtle,
                              borderColor: active ? theme.primary : theme.border,
                            },
                          ]}>
                          <Text
                            style={[
                              styles.courseChipText,
                              { color: active ? theme.primary : theme.textPrimary },
                            ]}>
                            {place.nama}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}
            </View>

            <SegmentedControl<InsertMode>
              options={MODE_OPTIONS}
              value={mode}
              onChange={setMode}
            />

            {mode === 'single' ? (
              <View style={[styles.card, Shadow.soft, { backgroundColor: theme.surface }]}>
                <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                  Tambah Satu Lab Praktikum
                </Text>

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

                <AppTextField
                  label="Batas toleransi terlambat (menit)"
                  placeholder="Contoh: 15"
                  value={gracePeriodMinutes}
                  onChangeText={setGracePeriodMinutes}
                  onBlur={() => markTouched('gracePeriodMinutes')}
                  error={
                    touched.gracePeriodMinutes ? errors.gracePeriodMinutes : undefined
                  }
                  helper={`Bilangan bulat ${PRACTICUM_GRACE_PERIOD_MIN}–${PRACTICUM_GRACE_PERIOD_MAX} menit.`}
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

                {formError ? (
                  <View
                    style={[styles.errorPanel, { backgroundColor: theme.errorSoft }]}>
                    <Text style={[styles.errorText, { color: theme.error }]}>
                      {formError}
                    </Text>
                  </View>
                ) : null}

                <AppButton
                  label="Simpan lab praktikum"
                  disabled={!isSingleValid || submitting}
                  loading={submitting}
                  onPress={handleSingleSubmit}
                />
              </View>
            ) : (
              <BulkCsvPanel
                kind="labs"
                contextReady={courseReady}
                contextLabel={`Mata kuliah terpilih: ${trimmedCourse}`}
                contextBlockedHint="Isi mata kuliah di atas terlebih dahulu sebelum menambahkan daftar lab praktikum."
                parseResult={parseResult}
                onParsed={setParseResult}
                courseName={trimmedCourse}
                defaultLabId={defaultLabId}
                existingPracticums={practicums}
                managedByAslabId={profile?.uid}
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
  chipSection: { gap: Spacing.one },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.two,
  },
  courseChip: {
    minHeight: 40,
    justifyContent: 'center',
    borderRadius: Radius.pill,
    borderWidth: 1,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
  },
  courseChipText: { ...Typography.caption, fontWeight: '600' },
  errorPanel: {
    borderRadius: Radius.lg,
    padding: Spacing.three,
  },
  errorText: { ...Typography.body },
});
