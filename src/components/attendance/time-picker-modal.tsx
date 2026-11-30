import { useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { DraggableModalSheet } from '@/components/ui/draggable-sheet';
import { Radius, Spacing, Typography } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

const HOURS = Array.from({ length: 18 }, (_, i) =>
  String(i + 6).padStart(2, '0')
); // 06..23
const MINUTES = [
  '00',
  '05',
  '10',
  '15',
  '20',
  '25',
  '30',
  '35',
  '40',
  '45',
  '50',
  '55',
] as const;

const DEFAULT_PRESETS = [
  '07:30',
  '08:00',
  '09:40',
  '10:00',
  '11:40',
  '13:00',
  '14:40',
  '15:00',
  '16:40',
] as const;

interface TimePickerModalProps {
  visible: boolean;
  title: string;
  value: string;
  presets?: readonly string[];
  onSelect: (hhmm: string) => void;
  onClose: () => void;
}

function parseInitialTime(value: string): { hour: string; minute: string } {
  const match = /^(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) {
    return { hour: '08', minute: '00' };
  }
  const h = Number(match[1]);
  const m = Number(match[2]);
  const clampedHour = Math.max(6, Math.min(23, Number.isFinite(h) ? h : 8));
  const roundedMin = Math.min(55, Math.round((Number.isFinite(m) ? m : 0) / 5) * 5);
  return {
    hour: String(clampedHour).padStart(2, '0'),
    minute: String(roundedMin).padStart(2, '0'),
  };
}

/**
 * Bottom sheet pemilih jam (HH:mm) murni React Native dengan pegangan tarik-untuk-tutup.
 * Menyediakan preset jam kuliah cepat dan pilihan kolom Jam + Menit.
 */
export function TimePickerModal({
  visible,
  title,
  value,
  presets = DEFAULT_PRESETS,
  onSelect,
  onClose,
}: TimePickerModalProps) {
  const theme = useTheme();

  return (
    <Modal
      animationType="fade"
      onRequestClose={onClose}
      transparent
      visible={visible}>
      <View style={[styles.overlay, { backgroundColor: theme.overlay }]}>
        <Pressable
          accessibilityLabel="Tutup pemilih waktu"
          onPress={onClose}
          style={styles.backdrop}
        />

        {visible ? (
          <TimePickerContent
            onClose={onClose}
            onSelect={onSelect}
            presets={presets}
            title={title}
            value={value}
          />
        ) : null}
      </View>
    </Modal>
  );
}

function TimePickerContent({
  title,
  value,
  presets,
  onSelect,
  onClose,
}: Omit<TimePickerModalProps, 'visible'> & { presets: readonly string[] }) {
  const theme = useTheme();
  const initial = parseInitialTime(value);
  const [hour, setHour] = useState(initial.hour);
  const [minute, setMinute] = useState(initial.minute);

  const formatted = `${hour}:${minute}`;

  const handleConfirm = () => {
    onSelect(formatted);
    onClose();
  };

  const handleQuickPreset = (preset: string) => {
    onSelect(preset);
    onClose();
  };

  return (
    <DraggableModalSheet maxHeight="82%" onClose={onClose} style={styles.sheet}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: theme.textPrimary }]}>{title}</Text>
        <Pressable
          accessibilityLabel="Tutup"
          accessibilityRole="button"
          hitSlop={8}
          onPress={onClose}
          style={styles.closeBtn}>
          <Text style={[styles.closeLabel, { color: theme.textSecondary }]}>
            Tutup
          </Text>
        </Pressable>
      </View>

      <View
        style={[
          styles.previewBox,
          { backgroundColor: theme.primarySoft, borderColor: theme.border },
        ]}>
        <Text style={[styles.previewValue, { color: theme.primary }]}>
          {formatted} WIB
        </Text>
      </View>

      <View style={styles.presetBlock}>
        <Text style={[styles.subLabel, { color: theme.textSecondary }]}>
          Pilihan cepat
        </Text>
        <ScrollView
          contentContainerStyle={styles.presetRow}
          horizontal
          showsHorizontalScrollIndicator={false}>
          {presets.map((preset) => {
            const active = preset === formatted;
            return (
              <Pressable
                key={preset}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => handleQuickPreset(preset)}
                style={({ pressed }) => [
                  styles.presetChip,
                  {
                    backgroundColor: active
                      ? theme.primary
                      : theme.surfaceSubtle,
                    borderColor: active ? theme.primary : theme.border,
                    opacity: pressed ? 0.8 : 1,
                  },
                ]}>
                <Text
                  style={[
                    styles.presetText,
                    { color: active ? theme.onPrimary : theme.textPrimary },
                  ]}>
                  {preset}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <View style={styles.columnsWrap}>
        <View style={styles.column}>
          <Text style={[styles.colHeader, { color: theme.textSecondary }]}>
            Jam
          </Text>
          <ScrollView
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            style={[
              styles.colScroll,
              { backgroundColor: theme.surfaceSubtle, borderColor: theme.border },
            ]}
            contentContainerStyle={styles.colContent}>
            {HOURS.map((h) => {
              const selected = h === hour;
              return (
                <Pressable
                  key={h}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  onPress={() => setHour(h)}
                  style={[
                    styles.colCell,
                    selected && { backgroundColor: theme.primary },
                  ]}>
                  <Text
                    style={[
                      styles.colText,
                      {
                        color: selected ? theme.onPrimary : theme.textPrimary,
                        fontWeight: selected ? '700' : '500',
                      },
                    ]}>
                    {h}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        <View style={styles.column}>
          <Text style={[styles.colHeader, { color: theme.textSecondary }]}>
            Menit
          </Text>
          <ScrollView
            nestedScrollEnabled
            showsVerticalScrollIndicator={false}
            style={[
              styles.colScroll,
              { backgroundColor: theme.surfaceSubtle, borderColor: theme.border },
            ]}
            contentContainerStyle={styles.colContent}>
            {MINUTES.map((m) => {
              const selected = m === minute;
              return (
                <Pressable
                  key={m}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  onPress={() => setMinute(m)}
                  style={[
                    styles.colCell,
                    selected && { backgroundColor: theme.primary },
                  ]}>
                  <Text
                    style={[
                      styles.colText,
                      {
                        color: selected ? theme.onPrimary : theme.textPrimary,
                        fontWeight: selected ? '700' : '500',
                      },
                    ]}>
                    {m}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      </View>

      <AppButton label={`Gunakan ${formatted} WIB`} onPress={handleConfirm} />
    </DraggableModalSheet>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  sheet: {
    gap: Spacing.two,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  title: { ...Typography.sectionTitle, flex: 1 },
  closeBtn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: Spacing.one,
  },
  closeLabel: { ...Typography.label },
  previewBox: {
    borderRadius: Radius.lg,
    borderWidth: 1,
    paddingVertical: Spacing.two,
    alignItems: 'center',
  },
  previewValue: {
    ...Typography.screenTitle,
    fontVariant: ['tabular-nums'],
  },
  presetBlock: {
    gap: Spacing.one,
  },
  subLabel: {
    ...Typography.caption,
  },
  presetRow: {
    gap: Spacing.two,
    paddingVertical: 2,
  },
  presetChip: {
    minHeight: 40,
    minWidth: 64,
    borderRadius: Radius.pill,
    borderWidth: 1,
    paddingHorizontal: Spacing.three,
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetText: {
    ...Typography.label,
    fontVariant: ['tabular-nums'],
  },
  columnsWrap: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  column: {
    flex: 1,
    gap: Spacing.one,
  },
  colHeader: {
    ...Typography.caption,
    fontWeight: '600',
    textAlign: 'center',
  },
  colScroll: {
    maxHeight: 196,
    borderRadius: Radius.lg,
    borderWidth: 1,
  },
  colContent: {
    padding: Spacing.one,
    gap: Spacing.one,
  },
  colCell: {
    minHeight: 42,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colText: {
    ...Typography.bodyStrong,
    fontVariant: ['tabular-nums'],
  },
});
