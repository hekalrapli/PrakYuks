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
import {
  SessionLocationPickerModal,
  SessionPracticumPickerModal,
  type SessionLocationMode,
} from '@/components/attendance/session-form-pickers';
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
import {
  formatTimestampDisplay,
  getEffectiveSessionStatus,
  parseSessionDate,
} from '@/lib/session-date';
import {
  createSession,
  isAssistantOfPracticum,
  updateSession,
  validateSessionInput,
  type SessionInput,
  type SessionSavePhase,
} from '@/services/scheduleService';
import { useAuth } from '@/store/auth-context';
import type { Laboratory, Practicum } from '@/types/attendance';

type FieldKey = keyof SessionInput | 'practicum';

const DEFAULT_SESSION_DURATION_MINUTES = 100; // 1 jam 40 menit (standar 2 SKS praktikum)

function formatPracticumLabel(practicum?: Practicum | null): string {
  if (!practicum) {
    return '';
  }
  const name = practicum.name.trim();
  const className = practicum.className.trim();
  const label = className ? `${name} (${className})` : name;
  return label.slice(0, 140);
}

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
  const {
    practicumId: initialPracticumId,
    sessionId,
    className: preferredClassName,
  } = useLocalSearchParams<{
    practicumId?: string;
    sessionId?: string;
    className?: string;
  }>();

  const isEditing = Boolean(sessionId);
  const feed = usePracticumFeed('asisten', profile?.uid);
  const labsFeed = useLaboratories();

  const [selectedPracticumId, setSelectedPracticumId] = useState(
    initialPracticumId ?? ''
  );

  // Saat hanya ada 1 praktikum yang diampu, otomatis terpilih agar lebih ringkas.
  const activePracticumId = isEditing
    ? (initialPracticumId ?? '')
    : selectedPracticumId ||
      initialPracticumId ||
      (feed.practicums.length === 1 ? feed.practicums[0].id : '');

  const detail = useSessionDetail(
    isEditing ? activePracticumId : undefined,
    isEditing ? sessionId : undefined
  );

  const [date, setDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [room, setRoom] = useState('');
  const [labId, setLabId] = useState('');
  const [locationMode, setLocationMode] = useState<SessionLocationMode>('none');
  const [touched, setTouched] = useState<Partial<Record<FieldKey, boolean>>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitPhase, setSubmitPhase] = useState<'idle' | SessionSavePhase>('idle');
  const [formError, setFormError] = useState<string | null>(null);

  const [practicumModalOpen, setPracticumModalOpen] = useState(false);
  const [locationModalOpen, setLocationModalOpen] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [activeTimePicker, setActiveTimePicker] = useState<'start' | 'end' | null>(
    null
  );

  const initializedRef = useRef(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (isEditing && detail.session && !initializedRef.current) {
      const existingLabId = detail.session.lab_id ?? detail.session.labId ?? '';
      const existingRoom = detail.session.room ?? '';
      setDate(detail.session.date);
      setStartTime(detail.session.startTime);
      setEndTime(detail.session.endTime);
      setRoom(existingRoom);
      setLabId(existingLabId);
      setLocationMode(
        existingLabId ? 'lab' : existingRoom.trim() ? 'custom' : 'none'
      );
      initializedRef.current = true;
    }
  }, [isEditing, detail.session]);

  const activePracticum = useMemo(
    () => feed.practicums.find((item) => item.id === activePracticumId) ?? null,
    [feed.practicums, activePracticumId]
  );

  const prefilledLab = useMemo(() => {
    if (isEditing || locationMode !== 'none' || !activePracticum?.labId) {
      return null;
    }
    return labsFeed.labs.find((item) => item.id === activePracticum.labId) ?? null;
  }, [isEditing, locationMode, activePracticum, labsFeed.labs]);

  const effectiveLocationMode: SessionLocationMode = prefilledLab
    ? 'lab'
    : locationMode;
  const effectiveLabId = prefilledLab ? prefilledLab.id : labId;
  const effectiveRoom = prefilledLab ? prefilledLab.nama.slice(0, 60) : room;

  const selectedLab = useMemo(
    () =>
      effectiveLabId
        ? labsFeed.labs.find((item) => item.id === effectiveLabId) ?? null
        : null,
    [effectiveLabId, labsFeed.labs]
  );

  const hasDanglingLab =
    effectiveLocationMode === 'lab' &&
    Boolean(effectiveLabId) &&
    !labsFeed.loading &&
    !labsFeed.error &&
    selectedLab === null;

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

  const knownPracticumNames = useMemo(() => {
    const map: Record<string, string> = {};
    feed.practicums.forEach((item) => {
      const label = formatPracticumLabel(item);
      if (label) {
        map[item.id] = label;
      }
    });
    if (detail.practicum) {
      const label = formatPracticumLabel(detail.practicum);
      if (label) {
        map[detail.practicum.id] = label;
      }
    }
    return map;
  }, [feed.practicums, detail.practicum]);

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

  if (isEditing && detail.practicum && !isAssistantOfPracticum(detail.practicum, profile?.uid)) {
    return <Redirect href="/asisten" />;
  }

  if (isEditing && detail.session && getEffectiveSessionStatus(detail.session) === 'closed') {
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

  if (selectedPracticum && !isAssistantOfPracticum(selectedPracticum, profile?.uid)) {
    return <Redirect href="/asisten" />;
  }

  const errors = validateSessionInput({
    date,
    startTime,
    endTime,
    room: effectiveRoom,
    lab_id: effectiveLabId || undefined,
  });
  const practicumError =
    !isEditing && touched.practicum && !activePracticumId
      ? 'Praktikum wajib dipilih.'
      : undefined;
  const isValid =
    Boolean(activePracticumId) &&
    effectiveLocationMode !== 'none' &&
    Object.keys(errors).length === 0;

  const markTouched = (field: FieldKey) => {
    setTouched((curr) => ({ ...curr, [field]: true }));
  };

  const handleSelectPracticum = (id: string) => {
    setSelectedPracticumId(id);
    setFormError(null);
    markTouched('practicum');
  };

  const handleSelectDateFromCalendar = (midnightMs: number | null) => {
    if (midnightMs !== null) {
      setDate(formatTimestampDisplay(midnightMs));
      setFormError(null);
      markTouched('date');
    }
  };

  const handleSelectStartTime = (picked: string) => {
    setStartTime(picked);
    setFormError(null);
    markTouched('startTime');
    if (!endTime || endTime <= picked) {
      setEndTime(addMinutesToTime(picked, DEFAULT_SESSION_DURATION_MINUTES));
      markTouched('endTime');
    }
  };

  const handleSelectEndTime = (picked: string) => {
    setEndTime(picked);
    setFormError(null);
    markTouched('endTime');
  };

  const handleSelectLab = (lab: Laboratory) => {
    setLocationMode('lab');
    setLabId(lab.id);
    setRoom(lab.nama.slice(0, 60));
    setFormError(null);
    markTouched('room');
  };

  const handleSelectCustomLocation = () => {
    const switchingFromLab = effectiveLocationMode === 'lab';
    setLocationMode('custom');
    setLabId('');
    if (switchingFromLab) {
      setRoom('');
    }
    setFormError(null);
    markTouched('room');
  };

  const handleSubmit = async () => {
    if (savingRef.current) {
      return;
    }

    if (!isValid || !activePracticumId) {
      setTouched({
        practicum: true,
        date: true,
        startTime: true,
        endTime: true,
        room: true,
      });
      return;
    }

    savingRef.current = true;
    setSubmitting(true);
    setSubmitPhase('saving');
    setFormError(null);

    try {
      const resolvedLabId =
        effectiveLocationMode === 'lab' && !hasDanglingLab
          ? effectiveLabId
          : undefined;
      const practicumName = formatPracticumLabel(selectedPracticum) || undefined;
      const saveOptions = {
        onPhaseChange: setSubmitPhase,
        knownPracticumNames,
      };

      if (isEditing && sessionId) {
        await updateSession(
          activePracticumId,
          sessionId,
          {
            date,
            startTime,
            endTime,
            room: effectiveRoom,
            lab_id: resolvedLabId,
            practicumName,
          },
          saveOptions
        );
        showToast('Jadwal sesi berhasil diperbarui', 'success');
        router.back();
      } else {
        const createdId = await createSession(
          activePracticumId,
          {
            date,
            startTime,
            endTime,
            room: effectiveRoom,
            lab_id: resolvedLabId,
            practicumName,
          },
          saveOptions
        );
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
      setSubmitPhase('idle');
    }
  };

  const dateError = touched.date ? errors.date : undefined;
  const startError = touched.startTime ? errors.startTime : undefined;
  const endError = touched.endTime ? errors.endTime : undefined;
  const locationError = touched.room ? errors.room : undefined;

  const locationDisplayTitle =
    effectiveLocationMode === 'lab'
      ? (selectedLab?.nama ?? (effectiveRoom || 'Memuat laboratorium…'))
      : effectiveLocationMode === 'custom'
        ? 'Lokasi / ruang lain (ketik manual)'
        : '';

  const locationDisplaySub =
    effectiveLocationMode === 'lab' && selectedLab
      ? `${selectedLab.gedung ? `${selectedLab.gedung} · ` : ''}Radius ${selectedLab.radius_meter} m`
      : effectiveLocationMode === 'custom'
        ? 'Isi nama ruang pengganti di bawah'
        : undefined;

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
            {/* 1. Praktikum — Dropdown saat Tambah Sesi, info tetap saat Ubah Sesi */}
            {isEditing && selectedPracticum ? (
              <View style={styles.headerBlock}>
                <Text style={[styles.heading, { color: theme.textPrimary }]}>
                  {selectedPracticum.name}
                </Text>
                <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
                  Kelas {selectedPracticum.className}
                </Text>
              </View>
            ) : (
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textPrimary }]}>
                  Praktikum *
                </Text>
                <Pressable
                  accessibilityLabel="Pilih praktikum"
                  accessibilityRole="button"
                  disabled={submitting}
                  onPress={() => {
                    markTouched('practicum');
                    setPracticumModalOpen(true);
                  }}
                  style={({ pressed }) => [
                    styles.selectorField,
                    styles.selectorFieldTall,
                    {
                      backgroundColor: theme.surface,
                      borderColor: practicumError
                        ? theme.error
                        : selectedPracticum
                          ? theme.borderStrong
                          : theme.border,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}>
                  <SymbolView
                    name={{
                      ios: 'book.closed',
                      android: 'menu_book',
                      web: 'menu_book',
                    }}
                    size={19}
                    tintColor={selectedPracticum ? theme.primary : theme.textTertiary}
                  />
                  <View style={styles.selectorTextGroup}>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.selectorText,
                        {
                          color: selectedPracticum
                            ? theme.textPrimary
                            : theme.textTertiary,
                          fontWeight: selectedPracticum ? '600' : '400',
                        },
                      ]}>
                      {selectedPracticum?.name ?? 'Pilih praktikum'}
                    </Text>
                    {selectedPracticum ? (
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.selectorSubText,
                          { color: theme.textSecondary },
                        ]}>
                        Kelas {selectedPracticum.className}
                      </Text>
                    ) : null}
                  </View>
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
                {practicumError ? (
                  <Text style={[styles.fieldError, { color: theme.error }]}>
                    {practicumError}
                  </Text>
                ) : (
                  <Text style={[styles.fieldHelper, { color: theme.textSecondary }]}>
                    Ketuk untuk memilih mata kuliah praktikum dan kelas.
                  </Text>
                )}
              </View>
            )}

            <View style={styles.fields}>
              {/* 2. Tanggal sesi — Kalender */}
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
                      styles.selectorTextFlex,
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

              {/* 3. Jam mulai & Jam selesai */}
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
                        styles.selectorTextFlex,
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
                        styles.selectorTextFlex,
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

              {/* 4. Lokasi praktikum (WAJIB) — Dropdown Lab + Opsi Ketik Manual */}
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textPrimary }]}>
                  Lokasi praktikum *
                </Text>

                {hasDanglingLab ? (
                  <View
                    style={[
                      styles.danglingNote,
                      { backgroundColor: theme.warningSoft },
                    ]}>
                    <Text style={[styles.danglingText, { color: theme.warning }]}>
                      Laboratorium sebelumnya sudah dihapus. Pilih laboratorium lain
                      atau ketik nama ruang pengganti.
                    </Text>
                  </View>
                ) : null}

                <Pressable
                  accessibilityLabel="Pilih lokasi praktikum"
                  accessibilityRole="button"
                  disabled={submitting}
                  onPress={() => {
                    markTouched('room');
                    setLocationModalOpen(true);
                  }}
                  style={({ pressed }) => [
                    styles.selectorField,
                    locationDisplaySub ? styles.selectorFieldTall : null,
                    {
                      backgroundColor: theme.surface,
                      borderColor:
                        locationError && effectiveLocationMode !== 'custom'
                          ? theme.error
                          : effectiveLocationMode !== 'none'
                            ? theme.borderStrong
                            : theme.border,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}>
                  <SymbolView
                    name={
                      effectiveLocationMode === 'custom'
                        ? { ios: 'pencil', android: 'edit', web: 'edit' }
                        : {
                            ios: 'mappin.and.ellipse',
                            android: 'location_on',
                            web: 'location_on',
                          }
                    }
                    size={19}
                    tintColor={
                      effectiveLocationMode !== 'none'
                        ? theme.primary
                        : theme.textTertiary
                    }
                  />
                  <View style={styles.selectorTextGroup}>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.selectorText,
                        {
                          color: locationDisplayTitle
                            ? theme.textPrimary
                            : theme.textTertiary,
                          fontWeight: locationDisplayTitle ? '600' : '400',
                        },
                      ]}>
                      {locationDisplayTitle ||
                        'Pilih laboratorium atau ketik lokasi lain'}
                    </Text>
                    {locationDisplaySub ? (
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.selectorSubText,
                          { color: theme.textSecondary },
                        ]}>
                        {locationDisplaySub}
                      </Text>
                    ) : null}
                  </View>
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

                {effectiveLocationMode !== 'custom' ? (
                  locationError ? (
                    <Text style={[styles.fieldError, { color: theme.error }]}>
                      {locationError}
                    </Text>
                  ) : (
                    <Text
                      style={[styles.fieldHelper, { color: theme.textSecondary }]}>
                      Pilih dari daftar laboratorium, atau pilih opsi ketik manual
                      bila laboratorium sedang terpakai.
                    </Text>
                  )
                ) : null}
              </View>

              {effectiveLocationMode === 'custom' ? (
                <AppTextField
                  label="Nama ruang / lokasi pengganti"
                  placeholder="Contoh: Ruang Kuliah 302, Gedung B"
                  value={room}
                  onChangeText={(text) => {
                    setRoom(text);
                    setFormError(null);
                  }}
                  onBlur={() => markTouched('room')}
                  error={locationError}
                  helper="Maksimal 60 karakter."
                  maxLength={60}
                  required
                  editable={!submitting}
                />
              ) : null}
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
              {submitting ? (
                <Text style={[styles.submittingHint, { color: theme.textSecondary }]}>
                  {submitPhase === 'checking'
                    ? 'Memeriksa bentrok jadwal lintas praktikum…'
                    : 'Menyimpan jadwal sesi…'}
                </Text>
              ) : null}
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

      <SessionPracticumPickerModal
        visible={practicumModalOpen}
        practicums={feed.practicums}
        selectedPracticumId={activePracticumId}
        preferredClassName={preferredClassName}
        onSelect={handleSelectPracticum}
        onClose={() => setPracticumModalOpen(false)}
      />

      <SessionLocationPickerModal
        visible={locationModalOpen}
        labs={labsFeed.labs}
        loading={labsFeed.loading}
        error={labsFeed.error}
        onRetry={labsFeed.retry}
        selectedMode={effectiveLocationMode}
        selectedLabId={effectiveLabId}
        onSelectLab={handleSelectLab}
        onSelectCustom={handleSelectCustomLocation}
        onClose={() => setLocationModalOpen(false)}
      />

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
        value={
          endTime ||
          (startTime
            ? addMinutesToTime(startTime, DEFAULT_SESSION_DURATION_MINUTES)
            : '09:40')
        }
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
    gap: Spacing.three,
    maxWidth: 560,
    alignSelf: 'center',
    width: '100%',
  },
  headerBlock: { gap: Spacing.half },
  heading: { ...Typography.sectionTitle },
  subtitle: { ...Typography.caption },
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
  selectorFieldTall: {
    minHeight: 58,
    paddingVertical: Spacing.two,
  },
  selectorTextGroup: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  selectorText: {
    ...Typography.body,
    flexShrink: 1,
  },
  selectorTextFlex: {
    flex: 1,
    minWidth: 0,
  },
  selectorSubText: {
    ...Typography.caption,
    fontSize: 12,
  },
  timeValue: {
    fontVariant: ['tabular-nums'],
  },
  fieldHelper: { ...Typography.caption },
  fieldError: { ...Typography.caption, fontWeight: '600' },
  timeRow: { flexDirection: 'row', gap: Spacing.two },
  danglingNote: {
    borderRadius: Radius.md,
    padding: Spacing.two,
  },
  danglingText: { ...Typography.caption },
  errorPanel: {
    borderRadius: Radius.lg,
    padding: Spacing.three,
  },
  errorText: { ...Typography.body },
  footer: {
    borderTopWidth: 1,
    padding: Spacing.three,
  },
  footerContent: {
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
  },
  submittingHint: {
    ...Typography.caption,
    textAlign: 'center',
    marginBottom: Spacing.one,
  },
});
