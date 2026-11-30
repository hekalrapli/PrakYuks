import { SymbolView } from 'expo-symbols';
import { useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { DraggableModalSheet } from '@/components/ui/draggable-sheet';
import { getPracticumPalette } from '@/constants/pastel';
import { Radius, Spacing, Typography } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { formatRupiah } from '@/services/labService';
import { useThemeMode } from '@/store/theme-context';
import type { Laboratory, Practicum } from '@/types/attendance';

interface SessionPracticumPickerModalProps {
  visible: boolean;
  practicums: Practicum[];
  selectedPracticumId: string;
  preferredClassName?: string;
  onSelect: (practicumId: string) => void;
  onClose: () => void;
}

/**
 * Bottom-sheet dropdown untuk memilih praktikum saat Tambah Sesi.
 * Dilengkapi pencarian otomatis saat daftar praktikum banyak agar tetap ringkas.
 */
export function SessionPracticumPickerModal({
  visible,
  practicums,
  selectedPracticumId,
  preferredClassName,
  onSelect,
  onClose,
}: SessionPracticumPickerModalProps) {
  const theme = useTheme();
  const { scheme } = useThemeMode();
  const [query, setQuery] = useState('');

  const showSearch = practicums.length > 4;

  const filteredPracticums = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    const preferred = preferredClassName?.trim().toLowerCase() ?? '';

    return practicums
      .filter((item) => {
        if (!keyword) {
          return true;
        }
        return (
          item.name.toLowerCase().includes(keyword) ||
          item.className.toLowerCase().includes(keyword)
        );
      })
      .sort((a, b) => {
        if (preferred) {
          const aMatch = (a.className.trim() || 'umum').toLowerCase() === preferred;
          const bMatch = (b.className.trim() || 'umum').toLowerCase() === preferred;
          if (aMatch !== bMatch) {
            return aMatch ? -1 : 1;
          }
        }
        return (
          a.className.localeCompare(b.className, 'id', { numeric: true }) ||
          a.name.localeCompare(b.name, 'id')
        );
      });
  }, [practicums, query, preferredClassName]);

  const handleClose = () => {
    setQuery('');
    onClose();
  };

  const handleChoose = (practicumId: string) => {
    setQuery('');
    onSelect(practicumId);
    onClose();
  };

  return (
    <Modal
      animationType="fade"
      onRequestClose={handleClose}
      transparent
      visible={visible}>
      <View style={[styles.overlay, { backgroundColor: theme.overlay }]}>
        <Pressable
          accessibilityLabel="Tutup pilihan praktikum"
          onPress={handleClose}
          style={StyleSheet.absoluteFill}
        />

        <DraggableModalSheet
          maxHeight="80%"
          onClose={handleClose}
          style={styles.sheet}
          visible={visible}>
          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.textPrimary }]}>
              Pilih Praktikum
            </Text>
            <Pressable
              accessibilityLabel="Tutup"
              accessibilityRole="button"
              hitSlop={8}
              onPress={handleClose}
              style={styles.closeBtn}>
              <Text style={[styles.closeLabel, { color: theme.textSecondary }]}>
                Tutup
              </Text>
            </Pressable>
          </View>

          {showSearch ? (
            <View
              style={[
                styles.searchBar,
                {
                  backgroundColor: theme.surfaceSubtle,
                  borderColor: theme.border,
                },
              ]}>
              <SymbolView
                name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
                size={17}
                tintColor={theme.textTertiary}
              />
              <TextInput
                accessibilityLabel="Cari praktikum atau kelas"
                autoCorrect={false}
                onChangeText={setQuery}
                placeholder="Cari nama praktikum atau kelas…"
                placeholderTextColor={theme.textTertiary}
                returnKeyType="search"
                style={[styles.searchInput, { color: theme.textPrimary }]}
                value={query}
              />
              {query.length > 0 ? (
                <Pressable
                  accessibilityLabel="Hapus pencarian"
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => setQuery('')}>
                  <SymbolView
                    name={{ ios: 'xmark', android: 'close', web: 'close' }}
                    size={16}
                    tintColor={theme.textSecondary}
                  />
                </Pressable>
              ) : null}
            </View>
          ) : null}

          <ScrollView
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={styles.list}>
            {filteredPracticums.length === 0 ? (
              <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                Tidak ada praktikum yang cocok dengan pencarian &ldquo;{query.trim()}&rdquo;.
              </Text>
            ) : (
              filteredPracticums.map((item) => {
                const selected = item.id === selectedPracticumId;
                const palette = getPracticumPalette(item.id, scheme);
                const participantCount = item.studentIds?.length ?? 0;

                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    onPress={() => handleChoose(item.id)}
                    style={({ pressed }) => [
                      styles.row,
                      {
                        backgroundColor: selected
                          ? theme.primarySoft
                          : theme.surfaceSubtle,
                        borderColor: selected ? theme.link : theme.border,
                        opacity: pressed ? 0.86 : 1,
                      },
                    ]}>
                    <View
                      style={[
                        styles.colorDot,
                        { backgroundColor: palette.accent },
                      ]}
                    />

                    <View style={styles.rowTextWrap}>
                      <Text
                        numberOfLines={2}
                        style={[
                          styles.rowTitle,
                          { color: selected ? theme.link : theme.textPrimary },
                        ]}>
                        {item.name}
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={[styles.rowSub, { color: theme.textSecondary }]}>
                        Kelas {item.className} · {participantCount} peserta
                      </Text>
                    </View>

                    {selected ? (
                      <View
                        style={[
                          styles.checkCircle,
                          { backgroundColor: theme.primary },
                        ]}>
                        <Text
                          style={[styles.checkMark, { color: theme.onPrimary }]}>
                          ✓
                        </Text>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        </DraggableModalSheet>
      </View>
    </Modal>
  );
}

export type SessionLocationMode = 'none' | 'lab' | 'custom';

interface SessionLocationPickerModalProps {
  visible: boolean;
  labs: Laboratory[];
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  selectedMode: SessionLocationMode;
  selectedLabId: string;
  onSelectLab: (lab: Laboratory) => void;
  onSelectCustom: () => void;
  onClose: () => void;
}

/**
 * Bottom-sheet dropdown lokasi praktikum (wajib):
 * - Pilihan laboratorium terdaftar (otomatis menautkan lokasi & radius presensi).
 * - Opsi "Ketik lokasi / ruang lain" bila seluruh laboratorium sedang terpakai.
 */
export function SessionLocationPickerModal({
  visible,
  labs,
  loading = false,
  error,
  onRetry,
  selectedMode,
  selectedLabId,
  onSelectLab,
  onSelectCustom,
  onClose,
}: SessionLocationPickerModalProps) {
  const theme = useTheme();
  const [query, setQuery] = useState('');

  const showSearch = labs.length > 4;

  const filteredLabs = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return labs.filter((lab) => {
      if (!keyword) {
        return true;
      }
      return (
        lab.nama.toLowerCase().includes(keyword) ||
        lab.gedung.toLowerCase().includes(keyword) ||
        lab.courseName.toLowerCase().includes(keyword)
      );
    });
  }, [labs, query]);

  const handleClose = () => {
    setQuery('');
    onClose();
  };

  const handleChooseLab = (lab: Laboratory) => {
    setQuery('');
    onSelectLab(lab);
    onClose();
  };

  const handleChooseCustom = () => {
    setQuery('');
    onSelectCustom();
    onClose();
  };

  const isCustomSelected = selectedMode === 'custom';

  return (
    <Modal
      animationType="fade"
      onRequestClose={handleClose}
      transparent
      visible={visible}>
      <View style={[styles.overlay, { backgroundColor: theme.overlay }]}>
        <Pressable
          accessibilityLabel="Tutup pilihan lokasi praktikum"
          onPress={handleClose}
          style={StyleSheet.absoluteFill}
        />

        <DraggableModalSheet
          maxHeight="82%"
          onClose={handleClose}
          style={styles.sheet}
          visible={visible}>
          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.textPrimary }]}>
              Pilih Lokasi Praktikum
            </Text>
            <Pressable
              accessibilityLabel="Tutup"
              accessibilityRole="button"
              hitSlop={8}
              onPress={handleClose}
              style={styles.closeBtn}>
              <Text style={[styles.closeLabel, { color: theme.textSecondary }]}>
                Tutup
              </Text>
            </Pressable>
          </View>

          {showSearch ? (
            <View
              style={[
                styles.searchBar,
                {
                  backgroundColor: theme.surfaceSubtle,
                  borderColor: theme.border,
                },
              ]}>
              <SymbolView
                name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
                size={17}
                tintColor={theme.textTertiary}
              />
              <TextInput
                accessibilityLabel="Cari laboratorium atau gedung"
                autoCorrect={false}
                onChangeText={setQuery}
                placeholder="Cari nama laboratorium atau gedung…"
                placeholderTextColor={theme.textTertiary}
                returnKeyType="search"
                style={[styles.searchInput, { color: theme.textPrimary }]}
                value={query}
              />
              {query.length > 0 ? (
                <Pressable
                  accessibilityLabel="Hapus pencarian"
                  accessibilityRole="button"
                  hitSlop={8}
                  onPress={() => setQuery('')}>
                  <SymbolView
                    name={{ ios: 'xmark', android: 'close', web: 'close' }}
                    size={16}
                    tintColor={theme.textSecondary}
                  />
                </Pressable>
              ) : null}
            </View>
          ) : null}

          <ScrollView
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={styles.list}>
            {/* Opsi ketik lokasi manual (jika lab lain sedang terpakai) */}
            <Pressable
              accessibilityRole="radio"
              accessibilityState={{ selected: isCustomSelected }}
              onPress={handleChooseCustom}
              style={({ pressed }) => [
                styles.row,
                styles.customRow,
                {
                  backgroundColor: isCustomSelected
                    ? theme.primarySoft
                    : theme.surface,
                  borderColor: isCustomSelected ? theme.link : theme.borderStrong,
                  opacity: pressed ? 0.86 : 1,
                },
              ]}>
              <View
                style={[
                  styles.iconBadge,
                  {
                    backgroundColor: isCustomSelected
                      ? theme.surface
                      : theme.primarySoft,
                  },
                ]}>
                <SymbolView
                  name={{ ios: 'pencil', android: 'edit', web: 'edit' }}
                  size={16}
                  tintColor={theme.primary}
                />
              </View>

              <View style={styles.rowTextWrap}>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.rowTitle,
                    { color: isCustomSelected ? theme.link : theme.textPrimary },
                  ]}>
                  Ketik lokasi / ruang lain
                </Text>
                <Text
                  numberOfLines={2}
                  style={[styles.rowSub, { color: theme.textSecondary }]}>
                  Untuk ruang pengganti bila laboratorium sedang terpakai
                </Text>
              </View>

              {isCustomSelected ? (
                <View
                  style={[styles.checkCircle, { backgroundColor: theme.primary }]}>
                  <Text style={[styles.checkMark, { color: theme.onPrimary }]}>
                    ✓
                  </Text>
                </View>
              ) : null}
            </Pressable>

            <Text
              style={[styles.groupLabel, { color: theme.textSecondary }]}>
              Daftar Laboratorium ({filteredLabs.length})
            </Text>

            {loading ? (
              <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                Memuat daftar laboratorium…
              </Text>
            ) : error ? (
              <View
                style={[styles.errorBox, { backgroundColor: theme.errorSoft }]}>
                <Text style={[styles.errorText, { color: theme.error }]}>
                  {error}
                </Text>
                {onRetry ? (
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={onRetry}>
                    <Text style={[styles.retryText, { color: theme.link }]}>
                      Coba lagi
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : labs.length === 0 ? (
              <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                Belum ada laboratorium terdaftar. Pilih &ldquo;Ketik lokasi / ruang lain&rdquo; di atas untuk mengisi lokasi secara manual.
              </Text>
            ) : filteredLabs.length === 0 ? (
              <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                Tidak ada laboratorium yang cocok dengan &ldquo;{query.trim()}&rdquo;. Anda tetap dapat memilih &ldquo;Ketik lokasi / ruang lain&rdquo; di atas.
              </Text>
            ) : (
              filteredLabs.map((lab) => {
                const selected =
                  selectedMode === 'lab' && lab.id === selectedLabId;

                return (
                  <Pressable
                    key={lab.id}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    onPress={() => handleChooseLab(lab)}
                    style={({ pressed }) => [
                      styles.row,
                      {
                        backgroundColor: selected
                          ? theme.primarySoft
                          : theme.surfaceSubtle,
                        borderColor: selected ? theme.link : theme.border,
                        opacity: pressed ? 0.86 : 1,
                      },
                    ]}>
                    <View
                      style={[
                        styles.iconBadge,
                        {
                          backgroundColor: selected
                            ? theme.surface
                            : theme.surface,
                        },
                      ]}>
                      <SymbolView
                        name={{
                          ios: 'mappin.and.ellipse',
                          android: 'location_on',
                          web: 'location_on',
                        }}
                        size={16}
                        tintColor={selected ? theme.link : theme.textSecondary}
                      />
                    </View>

                    <View style={styles.rowTextWrap}>
                      <Text
                        numberOfLines={2}
                        style={[
                          styles.rowTitle,
                          { color: selected ? theme.link : theme.textPrimary },
                        ]}>
                        {lab.nama}
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={[styles.rowSub, { color: theme.textSecondary }]}>
                        {lab.gedung ? `${lab.gedung} · ` : ''}Radius{' '}
                        {lab.radius_meter} m
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.rowSub,
                          {
                            color:
                              lab.late_fine_amount > 0
                                ? theme.link
                                : theme.textTertiary,
                          },
                        ]}>
                        {lab.late_fine_amount > 0
                          ? `Toleransi ${lab.grace_period_minutes} mnt · Denda ${formatRupiah(lab.late_fine_amount)}`
                          : `Toleransi ${lab.grace_period_minutes} mnt · Tanpa denda`}
                      </Text>
                    </View>

                    {selected ? (
                      <View
                        style={[
                          styles.checkCircle,
                          { backgroundColor: theme.primary },
                        ]}>
                        <Text
                          style={[styles.checkMark, { color: theme.onPrimary }]}>
                          ✓
                        </Text>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })
            )}
          </ScrollView>
        </DraggableModalSheet>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  sheet: {
    width: '100%',
    maxWidth: 560,
    borderTopLeftRadius: Radius.sheet,
    borderTopRightRadius: Radius.sheet,
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.two,
    gap: Spacing.two,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  title: { ...Typography.sectionTitle, flexShrink: 1 },
  closeBtn: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: Spacing.one,
  },
  closeLabel: { ...Typography.label },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 44,
    borderRadius: Radius.lg,
    borderWidth: 1,
    paddingHorizontal: Spacing.three,
  },
  searchInput: {
    ...Typography.body,
    fontSize: 15,
    flex: 1,
    minWidth: 0,
    paddingVertical: Spacing.one,
  },
  list: { flexGrow: 0 },
  listContent: { gap: Spacing.two, paddingBottom: Spacing.three },
  groupLabel: {
    ...Typography.caption,
    fontWeight: '700',
    marginTop: Spacing.one,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two + 2,
    minHeight: 58,
    borderRadius: Radius.lg,
    borderWidth: 1,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  customRow: {
    borderStyle: 'dashed',
  },
  colorDot: {
    width: 10,
    height: 10,
    borderRadius: Radius.full,
    flexShrink: 0,
  },
  iconBadge: {
    width: 34,
    height: 34,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  rowTextWrap: { flex: 1, minWidth: 0, gap: 2 },
  rowTitle: { ...Typography.bodyStrong, fontSize: 15, lineHeight: 20 },
  rowSub: { ...Typography.caption },
  checkCircle: {
    width: 22,
    height: 22,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  checkMark: { fontSize: 12, fontWeight: '700' },
  emptyText: {
    ...Typography.caption,
    paddingVertical: Spacing.two,
    lineHeight: 19,
  },
  errorBox: {
    borderRadius: Radius.md,
    padding: Spacing.three,
    gap: Spacing.one,
  },
  errorText: { ...Typography.caption },
  retryText: { ...Typography.label },
});
