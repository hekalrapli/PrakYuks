import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { DraggableModalSheet } from '@/components/ui/draggable-sheet';
import { Radius, Spacing, Typography } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export interface CourseFilterOption {
  name: string;
  count: number;
}

interface CoursePickerModalProps {
  visible: boolean;
  options: CourseFilterOption[];
  selectedCourse: string | null;
  totalCount: number;
  onSelect: (courseName: string | null) => void;
  onClose: () => void;
}

/**
 * Bottom sheet pilihan mata kuliah untuk memfilter daftar laboratorium Aslab.
 */
export function CoursePickerModal({
  visible,
  options,
  selectedCourse,
  totalCount,
  onSelect,
  onClose,
}: CoursePickerModalProps) {
  const theme = useTheme();

  const handleChoose = (courseName: string | null) => {
    onSelect(courseName);
    onClose();
  };

  return (
    <Modal
      animationType="fade"
      onRequestClose={onClose}
      transparent
      visible={visible}>
      <View style={[styles.overlay, { backgroundColor: theme.overlay }]}>
        <Pressable
          accessibilityLabel="Tutup pilihan mata kuliah"
          onPress={onClose}
          style={styles.backdrop}
        />

        <DraggableModalSheet
          maxHeight="78%"
          onClose={onClose}
          style={styles.sheet}
          visible={visible}>
          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.textPrimary }]}>
              Filter Mata Kuliah
            </Text>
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

          <ScrollView
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
            style={styles.list}>
            <OptionRow
              count={totalCount}
              onPress={() => handleChoose(null)}
              selected={selectedCourse === null}
              subtitle="Tampilkan seluruh laboratorium yang dikelola"
              title="Semua mata kuliah"
            />

            {options.map((option) => (
              <OptionRow
                key={option.name}
                count={option.count}
                onPress={() => handleChoose(option.name)}
                selected={selectedCourse === option.name}
                title={option.name}
              />
            ))}
          </ScrollView>
        </DraggableModalSheet>
      </View>
    </Modal>
  );
}

interface OptionRowProps {
  title: string;
  subtitle?: string;
  count: number;
  selected: boolean;
  onPress: () => void;
}

function OptionRow({ title, subtitle, count, selected, onPress }: OptionRowProps) {
  const theme = useTheme();

  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        {
          backgroundColor: selected ? theme.primarySoft : theme.surfaceSubtle,
          borderColor: selected ? theme.primary : theme.border,
          opacity: pressed ? 0.8 : 1,
        },
      ]}>
      <View
        style={[
          styles.radio,
          {
            borderColor: selected ? theme.primary : theme.borderStrong,
          },
        ]}>
        {selected ? (
          <View style={[styles.radioDot, { backgroundColor: theme.primary }]} />
        ) : null}
      </View>

      <View style={styles.rowText}>
        <Text
          numberOfLines={2}
          style={[
            styles.rowTitle,
            { color: selected ? theme.primary : theme.textPrimary },
          ]}>
          {title}
        </Text>
        {subtitle ? (
          <Text
            numberOfLines={1}
            style={[styles.rowSubtitle, { color: theme.textSecondary }]}>
            {subtitle}
          </Text>
        ) : null}
      </View>

      <View
        style={[
          styles.countPill,
          {
            backgroundColor: selected ? theme.surface : theme.background,
          },
        ]}>
        <Text
          style={[
            styles.countText,
            { color: selected ? theme.primary : theme.textSecondary },
          ]}>
          {count} lab
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  sheet: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    maxHeight: '78%',
    borderTopLeftRadius: Radius.sheet,
    borderTopRightRadius: Radius.sheet,
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
    gap: Spacing.two,
  },
  handle: {
    alignSelf: 'center',
    width: 44,
    height: 4,
    borderRadius: Radius.full,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    paddingTop: Spacing.one,
  },
  title: {
    ...Typography.sectionTitle,
    flex: 1,
  },
  closeBtn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: Spacing.one,
  },
  closeLabel: {
    ...Typography.label,
  },
  list: {
    flexGrow: 0,
  },
  listContent: {
    gap: Spacing.two,
    paddingBottom: Spacing.two,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 52,
    borderRadius: Radius.lg,
    borderWidth: 1,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
  },
  radio: {
    width: 20,
    height: 20,
    borderRadius: Radius.full,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioDot: {
    width: 10,
    height: 10,
    borderRadius: Radius.full,
  },
  rowText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  rowTitle: {
    ...Typography.bodyStrong,
  },
  rowSubtitle: {
    ...Typography.caption,
  },
  countPill: {
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.two,
    paddingVertical: 4,
  },
  countText: {
    ...Typography.caption,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
});
