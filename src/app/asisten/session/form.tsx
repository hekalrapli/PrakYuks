import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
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

import { CalendarDateModal } from '@/components/attendance/calendar-date-modal';
import { TimePickerModal } from '@/components/attendance/time-picker-modal';
import { AppButton } from '@/components/ui/app-button';
import { AppTextField } from '@/components/ui/app-text-field';
import { DetailScreen } from '@/components/ui/detail-screen';
import { DraggableDetailSheet } from '@/components/ui/draggable-sheet';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState, LoadingState } from '@/components/ui/screen-state';
import { useToast } from '@/components/ui/toast-provider';
import { Radius, Spacing, Typography } from '@/constants/theme';
import { useLaboratories } from '@/hooks/use-laboratories';
import { usePracticumFeed } from '@/hooks/use-practicum-feed';
import { useSessionDetail } from '@/hooks/use-session-detail';
import { useTheme } from '@/hooks/use-theme';
import type { ScheduleDateIndicator } from '@/lib/schedule-organizer';
import { formatTimestampDisplay, parseSessionDate } from '@/lib/session-date';
import {
  createSession,
  updateSession,
  validateSessionInput,
  type SessionInput,
} from '@/services/scheduleService';
import { useAuth } from '@/store/auth-context';

type FieldKey = keyof SessionInput;

const DEFAULT_SESSION_DURATION_MINUTES = 100; // 1 jam 40 menit (standar 2 SKS praktikum)

function addMinutesToTime(hhmm: string, deltaMinutes: number): string {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) {
    return '09:40';
  }
  const total = Number(match[1]) * 60 + Number(match[2]) + deltaMinutes;
  const clamped = Math.min(23 * 60 + 55, Math.max(0, total));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export default function SessionFormScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { profile } = useAuth();
  const { showToast } = useToast();
  const { practicumId: initialPracticumId, sessionId } = useLocalSearchParams<{
    practicumId?: string;
    sessionId?: string;
  }>();

  const isEditing = Boolean(sessionId);
  const feed = usePracticumFeed('asisten', profile?.uid);
  const labsFeed = useLaboratories();
  const [selectedPracticumId, setSelectedPracticumId] = useState(
    initialPracticumId ?? ''
  );

  const activePracticumId = isEditing
    ? initialPracticumId
    : selectedPracticumId || initialPracticumId || feed.practicums[0]?.id;

  const detail = useSessionDetail(
    isEditing ? activePracticumId : undefined,
    isEditing ? sessionId : undefined
  );

  const [date, setDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [room, setRoom] = useState('');
  const [labId, setLabId] = useState('');
  const [touched, setTouched] = useState<Partial<Record<FieldKey, boolean>>>({});
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [activeTimePicker, setActiveTimePicker] = useState<'start' | 'end' | null>(
    null
  );
  const initializedRef = useRef(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (isEditing && detail.session && !initializedRef.current) {
      setDate(detail.session.date);
      setStartTime(detail.session.startTime);
      setEndTime(detail.session.endTime);
      setRoom(detail.session.room);
      setLabId(detail.session.lab_id ?? '');
      initializedRef.current = true;
    }
  }, [isEditing, detail.session]);

  // Penanda tanggal yang sudah memiliki jadwal agar Asprak mudah menghindari bentrok.
  const sessionDateIndicators = useMemo(() => {
    const indicators: Record<number, ScheduleDateIndicator> = {};
    feed.sessions.forEach((session) => {
      const ms = parseSessionDate(session.date);
      if (!Number.isFinite(ms)) {
        return;
      }
      const prev = indicators[ms];
      if (session.status === 'open' || !prev) {
        indicators[ms] = session.status;
      } else if (session.status === 'upcoming' && prev === 'closed') {
        indicators[ms] = 'upcoming';
      }
    });
    return indicators;
  }, [feed.sessions]);

  const selectedDateMs = useMemo(() => {
    if (!date.trim()) {
      return null;
    }
    const parsed = parseSessionDate(date);
    return Number.isFinite(parsed) ? parsed : null;
  }, [date]);

  const screenTitle = isEditing ? 'Ubah Sesi' : 'Tambah Sesi';

  if ((isEditing && detail.loading) || (!isEditing && feed.loading)) {
    return (
      <DetailScreen title={screenTitle}>
        <View style={styles.fallback}>
          <LoadingState label="Memuat data sesi…" />
        </View>
      </DetailScreen>
    );
  }

  const loadError = isEditing ? detail.error : feed.error;
  if (loadError) {
    return (
      <DetailScreen title={screenTitle}>
        <View style={styles.fallback}>
          <ErrorState
            message={loadError}
            onRetry={isEditing ? detail.retry : feed.retry}
          />
        </View>
      </DetailScreen>
    );
  }

  if (isEditing && (!detail.practicum || !detail.session)) {
    return (
      <DetailScreen title={screenTitle}>
        <View style={styles.fallback}>
          <EmptyState
            title="Sesi tidak ditemukan"
            description="Sesi yang ingin Anda ubah tidak tersedia."
            actionLabel="Kembali ke jadwal"
            onAction={() => router.replace('/asisten')}
          />
        </View>
      </DetailScreen>
    );
  }

  if (isEditing && detail.practicum && detail.practicum.assistantId !== profile?.uid) {
    return <Redirect href="/asisten" />;
  }

  if (isEditing && detail.session?.status === 'closed') {
    return (
      <DetailScreen title={screenTitle}>
        <View style={styles.fallback}>
          <EmptyState
            title="Sesi telah ditutup"
            description="Sesi yang sudah berstatus Ditutup tidak dapat diubah."
            actionLabel="Kembali"
            onAction={() => router.back()}
          />
        </View>
      </DetailScreen>
    );
  }

  if (!isEditing && feed.practicums.length === 0) {
    return (
      <DetailScreen title={screenTitle}>
        <View style={styles.fallback}>
          <EmptyState
            title="Belum ada kelas ditugaskan"
            description="Anda belum ditugaskan pada kelas praktikum mana pun. Hubungi Aslab untuk penugasan kelas."
            actionLabel="Kembali ke jadwal"
            onAction={() => router.replace('/asisten')}
          />
        </View>
      </DetailScreen>
    );
  }

  const selectedPracticum = isEditing
    ? detail.practicum
    : feed.practicums.find((item) => item.id === activePracticumId);

  if (selectedPracticum && selectedPracticum.assistantId !== profile?.uid) {
    return <Redirect href="/asisten" />;
  }

  const errors = validateSessionInput({
    date,
    startTime,
    endTime,
    room,
    lab_id: labId || undefined,
  });
  const isValid = Boolean(activePracticumId) && Object.keys(errors).length === 0;

  const markTouched = (field: FieldKey) => {
    setTouched((curr) => ({ ...curr, [field]: true }));
  };

  const handleSelectDateFromCalendar = (midnightMs: number | null) => {
    if (midnightMs !== null) {
      setDate(formatTimestampDisplay(midnightMs));
      markTouched('date');
    }
  };

  const handleSelectStartTime = (picked: string) => {
    setStartTime(picked);
    markTouched('startTime');
    if (!endTime || endTime <= picked) {
      setEndTime(addMinutesToTime(picked, DEFAULT_SESSION_DURATION_MINUTES));
      markTouched('endTime');
    }
  };

  const handleSelectEndTime = (picked: string) => {
    setEndTime(picked);
    markTouched('endTime');
  };

  const handleSubmit = async () => {
    if (savingRef.current || !activePracticumId) {
      return;
    }

    if (!isValid) {
      setTouched({ date: true, startTime: true, endTime: true, room: true });
      return;
    }

    savingRef.current = true;
    setSubmitting(true);
    setFormError(null);

    try {
      if (isEditing && sessionId) {
        await updateSession(activePracticumId, sessionId, {
          date,
          startTime,
          endTime,
          room,
          lab_id: labId || undefined,
        });
        showToast('Jadwal sesi berhasil diperbarui', 'success');
        router.back();
      } else {
        const createdId = await createSession(activePracticumId, {
          date,
          startTime,
          endTime,
          room,
          lab_id: labId || undefined,
        });
        showToast('Sesi baru berhasil ditambahkan', 'success');
        router.replace({
          pathname: '/asisten/session/[sessionId]',
          params: { sessionId: createdId, practicumId: activePracticumId },
        });
      }
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Gagal menyimpan jadwal sesi.'
      );
    } finally {
      savingRef.current = false;
      setSubmitting(false);
    }
  };

  const dateError = touched.date ? errors.date : undefined;
  const startError = touched.startTime ? errors.startTime : undefined;
  const endError = touched.endTime ? errors.endTime : undefined;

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
            {!isEditing && !initialPracticumId ? (
              <View style={styles.practicumPicker}>
                <Text style={[styles.pickerLabel, { color: theme.textPrimary }]}>
                  Pilih praktikum *
                </Text>
                <View style={styles.pickerList}>
                  {feed.practicums.map((item) => {
                    const selected = item.id === activePracticumId;
                    return (
                      <Pressable
                        key={item.id}
                        accessibilityRole="radio"
                        accessibilityState={{ selected }}
                        onPress={() => setSelectedPracticumId(item.id)}
                        style={[
                          styles.pickerItem,
                          {
                            backgroundColor: selected
                              ? theme.primarySoft
                              : theme.surface,
                            borderColor: selected ? theme.primary : theme.border,
                          },
                        ]}>
                        <Text
                          style={[
                            styles.pickerTitle,
                            { color: theme.textPrimary },
                          ]}>
                          {item.name}
                        </Text>
                        <Text
                          style={[
                            styles.pickerSub,
                            { color: theme.textSecondary },
                          ]}>
                          Kelas {item.className}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : selectedPracticum ? (
              <View style={styles.headerBlock}>
                <Text style={[styles.heading, { color: theme.textPrimary }]}>
                  {selectedPracticum.name}
                </Text>
                <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
                  Kelas {selectedPracticum.className}
                </Text>
              </View>
            ) : null}

            <View style={styles.fields}>
              {/* Tanggal sesi — pilih dari kalender */}
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textPrimary }]}>
                  Tanggal sesi *
                </Text>
                <Pressable
                  accessibilityLabel="Pilih tanggal sesi dari kalender"
                  accessibilityRole="button"
                  disabled={submitting}
                  onPress={() => {
                    markTouched('date');
                    setCalendarOpen(true);
                  }}
                  style={({ pressed }) => [
                    styles.selectorField,
                    {
                      backgroundColor: theme.surface,
                      borderColor: dateError
                        ? theme.error
                        : date
                          ? theme.borderStrong
                          : theme.border,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}>
                  <SymbolView
                    name={{
                      ios: 'calendar',
                      android: 'calendar_today',
                      web: 'calendar_today',
                    }}
                    size={19}
                    tintColor={date ? theme.primary : theme.textTertiary}
                  />
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.selectorText,
                      {
                        color: date ? theme.textPrimary : theme.textTertiary,
                        fontWeight: date ? '600' : '400',
                      },
                    ]}>
                    {date || 'Pilih tanggal di kalender'}
                  </Text>
                  <SymbolView
                    name={{
                      ios: 'chevron.down',
                      android: 'keyboard_arrow_down',
                      web: 'keyboard_arrow_down',
                    }}
                    size={18}
                    tintColor={theme.textSecondary}
                  />
                </Pressable>
                {dateError ? (
                  <Text style={[styles.fieldError, { color: theme.error }]}>
                    {dateError}
                  </Text>
                ) : (
                  <Text style={[styles.fieldHelper, { color: theme.textSecondary }]}>
                    Ketuk untuk membuka kalender dan memilih tanggal sesi.
                  </Text>
                )}
              </View>

              {/* Jam mulai & Jam selesai — pilih dari TimePickerModal */}
              <View style={styles.timeRow}>
                <View style={[styles.flex, styles.fieldGroup]}>
                  <Text style={[styles.fieldLabel, { color: theme.textPrimary }]}>
                    Jam mulai *
                  </Text>
                  <Pressable
                    accessibilityLabel="Pilih jam mulai sesi"
                    accessibilityRole="button"
                    disabled={submitting}
                    onPress={() => {
                      markTouched('startTime');
                      setActiveTimePicker('start');
                    }}
                    style={({ pressed }) => [
                      styles.selectorField,
                      {
                        backgroundColor: theme.surface,
                        borderColor: startError
                          ? theme.error
                          : startTime
                            ? theme.borderStrong
                            : theme.border,
                        opacity: pressed ? 0.85 : 1,
                      },
                    ]}>
                    <SymbolView
                      name={{
                        ios: 'clock',
                        android: 'schedule',
                        web: 'schedule',
                      }}
                      size={18}
                      tintColor={startTime ? theme.primary : theme.textTertiary}
                    />
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.selectorText,
                        styles.timeValue,
                        {
                          color: startTime ? theme.textPrimary : theme.textTertiary,
                          fontWeight: startTime ? '600' : '400',
                        },
                      ]}>
                      {startTime || '08:00'}
                    </Text>
                  </Pressable>
                  {startError ? (
                    <Text style={[styles.fieldError, { color: theme.error }]}>
                      {startError}
                    </Text>
                  ) : (
                    <Text style={[styles.fieldHelper, { color: theme.textSecondary }]}>
                      Waktu WIB
                    </Text>
                  )}
                </View>

                <View style={[styles.flex, styles.fieldGroup]}>
                  <Text style={[styles.fieldLabel, { color: theme.textPrimary }]}>
                    Jam selesai *
                  </Text>
                  <Pressable
                    accessibilityLabel="Pilih jam selesai sesi"
                    accessibilityRole="button"
                    disabled={submitting}
                    onPress={() => {
                      markTouched('endTime');
                      setActiveTimePicker('end');
                    }}
                    style={({ pressed }) => [
                      styles.selectorField,
                      {
                        backgroundColor: theme.surface,
                        borderColor: endError
                          ? theme.error
                          : endTime
                            ? theme.borderStrong
                            : theme.border,
                        opacity: pressed ? 0.85 : 1,
                      },
                    ]}>
                    <SymbolView
                      name={{
                        ios: 'clock',
                        android: 'schedule',
                        web: 'schedule',
                      }}
                      size={18}
                      tintColor={endTime ? theme.primary : theme.textTertiary}
                    />
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.selectorText,
                        styles.timeValue,
                        {
                          color: endTime ? theme.textPrimary : theme.textTertiary,
                          fontWeight: endTime ? '600' : '400',
                        },
                      ]}>
                      {endTime || '09:40'}
                    </Text>
                  </Pressable>
                  {endError ? (
                    <Text style={[styles.fieldError, { color: theme.error }]}>
                      {endError}
                    </Text>
                  ) : (
                    <Text style={[styles.fieldHelper, { color: theme.textSecondary }]}>
                      Harus {'>'} jam mulai
                    </Text>
                  )}
                </View>
              </View>

              <AppTextField
                label="Ruang"
                placeholder="Contoh: Lab Mobile 2"
                value={room}
                onChangeText={setRoom}
                onBlur={() => markTouched('room')}
                error={touched.room ? errors.room : undefined}
                helper="Maksimal 60 karakter."
                maxLength={60}
                required
                editable={!submitting}
              />

              <View style={styles.practicumPicker}>
                <View style={styles.labPickerHeader}>
                  <Text style={[styles.pickerLabel, { color: theme.textPrimary }]}>
                    Lokasi laboratorium (opsional)
                  </Text>
                </View>

                {labsFeed.loading ? (
                  <Text style={[styles.pickerSub, { color: theme.textSecondary }]}>
                    Memuat daftar lokasi lab…
                  </Text>
                ) : labsFeed.error ? (
                  <View style={styles.labErrorRow}>
                    <Text style={[styles.pickerSub, { color: theme.error }]}>
                      {labsFeed.error}
                    </Text>
                    <Pressable
                      accessibilityRole="button"
                      hitSlop={8}
                      onPress={labsFeed.retry}>
                      <Text style={[styles.labManageLink, { color: theme.link }]}>
                        Coba lagi
                      </Text>
                    </Pressable>
                  </View>
                ) : (
                  <View style={styles.pickerList}>
                    {labId && !labsFeed.labs.some((item) => item.id === labId) ? (
                      <View
                        style={[
                          styles.danglingNote,
                          { backgroundColor: theme.warningSoft },
                        ]}>
                        <Text
                          style={[styles.pickerSub, { color: theme.warning }]}>
                          Lab sebelumnya tidak ditemukan (mungkin sudah dihapus).
                          Pilih lab lain atau lepaskan tautan di bawah.
                        </Text>
                      </View>
                    ) : null}

                    <Pressable
                      accessibilityRole="radio"
                      accessibilityState={{ selected: labId === '' }}
                      disabled={submitting}
                      onPress={() => setLabId('')}
                      style={[
                        styles.pickerItem,
                        {
                          backgroundColor:
                            labId === '' ? theme.primarySoft : theme.surface,
                          borderColor:
                            labId === '' ? theme.primary : theme.border,
                        },
                      ]}>
                      <Text
                        style={[
                          styles.pickerTitle,
                          { color: theme.textPrimary },
                        ]}>
                        Tanpa lokasi lab
                      </Text>
                      <Text
                        style={[
                          styles.pickerSub,
                          { color: theme.textSecondary },
                        ]}>
                        Sesi tidak ditautkan ke lokasi laboratorium tertentu
                      </Text>
                    </Pressable>

                    {labsFeed.labs.map((lab) => {
                      const selected = lab.id === labId;
                      return (
                        <Pressable
                          key={lab.id}
                          accessibilityRole="radio"
                          accessibilityState={{ selected }}
                          disabled={submitting}
                          onPress={() => {
                            setLabId(lab.id);
                            if (!room.trim()) {
                              setRoom(lab.nama.slice(0, 60));
                            }
                          }}
                          style={[
                            styles.pickerItem,
                            {
                              backgroundColor: selected
                                ? theme.primarySoft
                                : theme.surface,
                              borderColor: selected
                                ? theme.primary
                                : theme.border,
                            },
                          ]}>
                          <Text
                            style={[
                              styles.pickerTitle,
                              { color: theme.textPrimary },
                            ]}>
                            {lab.nama}
                          </Text>
                          <Text
                            style={[
                              styles.pickerSub,
                              { color: theme.textSecondary },
                            ]}>
                            {lab.gedung ? `${lab.gedung} · ` : ''}Radius{' '}
                            {lab.radius_meter} m
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </View>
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
                label={isEditing ? 'Simpan perubahan' : 'Tambah sesi'}
                onPress={handleSubmit}
                disabled={!isValid || submitting}
                loading={submitting}
              />
            </View>
          </View>
        </DraggableDetailSheet>
      </KeyboardAvoidingView>

      <CalendarDateModal
        visible={calendarOpen}
        mode="pick"
        title="Pilih Tanggal Sesi"
        selectedDateMs={selectedDateMs}
        dateIndicators={sessionDateIndicators}
        onSelectDate={handleSelectDateFromCalendar}
        onClose={() => setCalendarOpen(false)}
      />

      <TimePickerModal
        visible={activeTimePicker === 'start'}
        title="Pilih Jam Mulai"
        value={startTime || '08:00'}
        onSelect={handleSelectStartTime}
        onClose={() => setActiveTimePicker(null)}
      />

      <TimePickerModal
        visible={activeTimePicker === 'end'}
        title="Pilih Jam Selesai"
        value={endTime || (startTime ? addMinutesToTime(startTime, DEFAULT_SESSION_DURATION_MINUTES) : '09:40')}
        onSelect={handleSelectEndTime}
        onClose={() => setActiveTimePicker(null)}
      />
    </DetailScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  fallback: { flex: 1, justifyContent: 'center', padding: Spacing.three },
  content: {
    padding: Spacing.three,
    paddingTop: Spacing.one,
    paddingBottom: Spacing.four,
    gap: Spacing.four,
    maxWidth: 560,
    alignSelf: 'center',
    width: '100%',
  },
  headerBlock: { gap: Spacing.half },
  heading: { ...Typography.sectionTitle },
  subtitle: { ...Typography.caption },
  practicumPicker: { gap: Spacing.two },
  pickerLabel: { ...Typography.label },
  pickerList: { gap: Spacing.two },
  pickerItem: {
    padding: Spacing.three,
    borderRadius: Radius.lg,
    borderWidth: 1,
    gap: 2,
  },
  pickerTitle: { ...Typography.bodyStrong },
  pickerSub: { ...Typography.caption },
  labPickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  labManageLink: { ...Typography.label },
  labErrorRow: { gap: Spacing.one },
  danglingNote: {
    borderRadius: Radius.md,
    padding: Spacing.two,
  },
  fields: { gap: Spacing.three },
  fieldGroup: { gap: Spacing.one },
  fieldLabel: { ...Typography.label },
  selectorField: {
    minHeight: 52,
    borderRadius: Radius.lg,
    borderWidth: 1,
    paddingHorizontal: Spacing.three,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  selectorText: {
    ...Typography.body,
    flex: 1,
    minWidth: 0,
  },
  timeValue: {
    fontVariant: ['tabular-nums'],
  },
  fieldHelper: { ...Typography.caption },
  fieldError: { ...Typography.caption, fontWeight: '600' },
  timeRow: { flexDirection: 'row', gap: Spacing.two },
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
