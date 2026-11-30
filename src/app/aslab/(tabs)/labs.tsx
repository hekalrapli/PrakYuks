import { useRouter } from 'expo-router';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  CoursePickerModal,
  type CourseFilterOption,
} from '@/components/aslab/course-picker-modal';
import { ConfirmModal } from '@/components/ui/confirm-modal';
import { EmptyState } from '@/components/ui/empty-state';
import { SurfaceGradient } from '@/components/ui/orange-gradient';
import { ErrorState } from '@/components/ui/screen-state';
import { SkeletonCardList } from '@/components/ui/skeleton';
import { TabScreen } from '@/components/ui/tab-screen';
import { useToast } from '@/components/ui/toast-provider';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { useLaboratories } from '@/hooks/use-laboratories';
import { useTheme } from '@/hooks/use-theme';
import { deleteLaboratory, formatRupiah } from '@/services/labService';
import type { Laboratory } from '@/types/attendance';

export default function AslabKelolaScreen() {
  const router = useRouter();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { showToast } = useToast();

  const { labs, loading, refreshing, error, retry, refresh } = useLaboratories();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCourse, setSelectedCourse] = useState<string | null>(null);
  const [courseModalOpen, setCourseModalOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<Laboratory | null>(null);
  const [deleting, setDeleting] = useState(false);
  const busyRef = useRef(false);

  const summary = useMemo(() => {
    const uniqueStudents = new Set<string>();
    const uniqueAssistants = new Set<string>();
    labs.forEach((lab) => {
      lab.studentIds.forEach((uid) => uniqueStudents.add(uid));
      lab.assistantIds.forEach((uid) => uniqueAssistants.add(uid));
    });
    return {
      labCount: labs.length,
      studentCount: uniqueStudents.size,
      assistantCount: uniqueAssistants.size,
    };
  }, [labs]);

  const courseOptions = useMemo<CourseFilterOption[]>(() => {
    const counts = new Map<string, number>();
    labs.forEach((lab) => {
      const course = lab.courseName.trim();
      if (!course) return;
      counts.set(course, (counts.get(course) ?? 0) + 1);
    });
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name, 'id'));
  }, [labs]);

  const activeCourse =
    selectedCourse && courseOptions.some((opt) => opt.name === selectedCourse)
      ? selectedCourse
      : null;

  const filteredLabs = useMemo(() => {
    const keyword = searchQuery.trim().toLowerCase();
    return labs.filter((lab) => {
      if (activeCourse && lab.courseName.trim() !== activeCourse) {
        return false;
      }
      if (!keyword) {
        return true;
      }
      return (
        lab.nama.toLowerCase().includes(keyword) ||
        lab.gedung.toLowerCase().includes(keyword) ||
        lab.courseName.toLowerCase().includes(keyword)
      );
    });
  }, [labs, activeCourse, searchQuery]);

  const hasActiveFilter = Boolean(searchQuery.trim() || activeCourse);

  const handleConfirmDelete = async () => {
    if (!pendingDelete || busyRef.current) {
      return;
    }

    busyRef.current = true;
    setDeleting(true);
    try {
      await deleteLaboratory(pendingDelete.id);
      setPendingDelete(null);
      showToast('Laboratorium berhasil dihapus', 'success');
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

  const renderCard = ({ item }: { item: Laboratory }) => {
    const courseTrimmed = item.courseName.trim();
    const fineLabel =
      item.late_fine_amount > 0 ? formatRupiah(item.late_fine_amount) : 'Tanpa denda';

    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Buka detail ${item.nama}`}
        disabled={deleting}
        onPress={() =>
          router.push({
            pathname: '/aslab/labs/[labId]',
            params: { labId: item.id },
          })
        }
        style={({ pressed }) => [
          styles.card,
          Shadow.soft,
          {
            backgroundColor: theme.surface,
            borderColor: theme.border,
            opacity: pressed ? 0.92 : 1,
          },
        ]}>
        <View style={styles.cardTopRow}>
          <View style={styles.cardTitleWrap}>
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
                numberOfLines={1}
                style={[
                  styles.coursePillText,
                  { color: courseTrimmed ? theme.primary : theme.warning },
                ]}>
                {courseTrimmed || 'Mata kuliah belum diatur'}
              </Text>
            </View>

            <Text
              numberOfLines={2}
              style={[styles.cardTitle, { color: theme.textPrimary }]}>
              {item.nama}
            </Text>

            {item.gedung ? (
              <View style={styles.locationRow}>
                <SymbolView
                  name={{
                    ios: 'mappin.and.ellipse',
                    android: 'location_on',
                    web: 'location_on',
                  }}
                  size={14}
                  tintColor={theme.textTertiary}
                />
                <Text
                  numberOfLines={1}
                  style={[styles.locationText, { color: theme.textSecondary }]}>
                  {item.gedung}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={styles.chevronWrap}>
            <SymbolView
              name={{
                ios: 'chevron.right',
                android: 'chevron_right',
                web: 'chevron_right',
              }}
              size={18}
              tintColor={theme.textTertiary}
            />
          </View>
        </View>

        <View style={[styles.policyStrip, { backgroundColor: theme.surfaceSubtle }]}>
          <PolicyStat label="Radius" value={`${item.radius_meter} m`} />
          <View style={[styles.policyDivider, { backgroundColor: theme.border }]} />
          <PolicyStat label="Toleransi" value={`${item.grace_period_minutes} mnt`} />
          <View style={[styles.policyDivider, { backgroundColor: theme.border }]} />
          <PolicyStat label="Denda" value={fineLabel} />
        </View>

        <View style={[styles.cardFooter, { borderTopColor: theme.border }]}>
          <Text
            numberOfLines={1}
            style={[styles.memberSummary, { color: theme.textSecondary }]}>
            {item.assistantIds.length} Asprak · {item.studentIds.length} Praktikan
          </Text>

          <View style={styles.cardActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Ubah ${item.nama}`}
              disabled={deleting}
              hitSlop={4}
              onPress={() =>
                router.push({
                  pathname: '/aslab/labs/form',
                  params: { labId: item.id },
                })
              }
              style={({ pressed }) => [
                styles.miniActionBtn,
                {
                  backgroundColor: theme.surfaceSubtle,
                  borderColor: theme.border,
                  opacity: pressed ? 0.75 : 1,
                },
              ]}>
              <Text style={[styles.miniActionText, { color: theme.textPrimary }]}>
                Ubah
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Hapus ${item.nama}`}
              disabled={deleting}
              hitSlop={4}
              onPress={() => setPendingDelete(item)}
              style={({ pressed }) => [
                styles.miniActionBtn,
                {
                  backgroundColor: theme.errorSoft,
                  borderColor: theme.errorSoft,
                  opacity: pressed ? 0.75 : 1,
                },
              ]}>
              <Text style={[styles.miniActionText, { color: theme.error }]}>
                Hapus
              </Text>
            </Pressable>
          </View>
        </View>
      </Pressable>
    );
  };

  return (
    <TabScreen title="Kelola Lab">
      {loading ? (
        <View style={styles.loadingWrap}>
          <SkeletonCardList count={3} />
        </View>
      ) : error ? (
        <ErrorState message={error} onRetry={retry} />
      ) : (
        <FlatList
          data={filteredLabs}
          keyExtractor={(item) => item.id}
          style={styles.flex}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.content,
            { paddingBottom: Math.max(insets.bottom, Spacing.two) + Spacing.five },
          ]}
          refreshControl={
            <RefreshControl
              colors={[theme.primary]}
              onRefresh={refresh}
              refreshing={refreshing}
              tintColor={theme.textSecondary}
            />
          }
          ListHeaderComponent={
            <View style={styles.headerBlock}>
              {/* 1. Ringkasan singkat distribusi */}
              <View
                style={[
                  styles.summaryCard,
                  Shadow.soft,
                  { backgroundColor: theme.surface, borderColor: theme.border },
                ]}>
                <SurfaceGradient borderRadius={Radius.card} variant="softCard" />
                <SummaryItem label="Laboratorium" value={summary.labCount} />
                <View style={[styles.summaryDivider, { backgroundColor: theme.border }]} />
                <SummaryItem label="Praktikan" value={summary.studentCount} />
                <View style={[styles.summaryDivider, { backgroundColor: theme.border }]} />
                <SummaryItem label="Asprak" value={summary.assistantCount} />
              </View>

              {/* 2. Grid 2x2 Aksi Pengelolaan Aslab */}
              <View style={styles.actionSection}>
                <View style={styles.sectionHeaderRow}>
                  <View style={styles.sectionHeaderText}>
                    <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                      Menu Pengelolaan
                    </Text>
                    <Text style={[styles.sectionSubtitle, { color: theme.textSecondary }]}>
                      Tambah lab, atur anggota per lab, atau pindahkan antar lab
                    </Text>
                  </View>
                </View>

                <View style={styles.actionGrid}>
                  <View style={styles.actionRow}>
                    <QuickActionTile
                      icon={{ ios: 'building.2', android: 'science', web: 'science' }}
                      title="Lab per Matkul"
                      subtitle="Buat lab sesuai matkul"
                      onPress={() => router.push('/aslab/bulk/labs')}
                    />
                    <QuickActionTile
                      icon={{ ios: 'person.badge.plus', android: 'person_add', web: 'person_add' }}
                      title="Praktikan ke Lab"
                      subtitle="Masukkan peserta lab"
                      onPress={() => router.push('/aslab/bulk/praktikan')}
                    />
                  </View>
                  <View style={styles.actionRow}>
                    <QuickActionTile
                      icon={{ ios: 'person.2', android: 'group', web: 'group' }}
                      title="Asprak ke Lab"
                      subtitle="Tugaskan asisten lab"
                      onPress={() => router.push('/aslab/bulk/asprak')}
                    />
                    <QuickActionTile
                      icon={{
                        ios: 'arrow.left.arrow.right',
                        android: 'swap_horiz',
                        web: 'swap_horiz',
                      }}
                      title="Pindah Lab"
                      subtitle={
                        labs.length >= 2 ? 'Pindahkan anggota lab' : 'Perlu min. 2 lab'
                      }
                      disabled={labs.length < 2}
                      onPress={() => router.push('/aslab/labs/transfer')}
                    />
                  </View>
                </View>
              </View>

              {/* 3. Header Daftar Laboratorium + Tombol Tambah + Search & Filter */}
              <View style={styles.listHeaderSection}>
                <View style={styles.listTitleRow}>
                  <View style={styles.listTitleGroup}>
                    <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                      Daftar Laboratorium
                    </Text>
                    <View
                      style={[
                        styles.countBadge,
                        { backgroundColor: theme.surfaceSubtle },
                      ]}>
                      <Text style={[styles.countBadgeText, { color: theme.textSecondary }]}>
                        {filteredLabs.length}
                      </Text>
                    </View>
                  </View>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Tambah laboratorium baru"
                    onPress={() => router.push('/aslab/labs/form')}
                    style={({ pressed }) => [
                      styles.addPillBtn,
                      {
                        backgroundColor: pressed
                          ? theme.primaryPressed
                          : theme.primary,
                      },
                    ]}>
                    <SymbolView
                      name={{ ios: 'plus', android: 'add', web: 'add' }}
                      size={16}
                      tintColor={theme.onPrimary}
                    />
                    <Text style={[styles.addPillText, { color: theme.onPrimary }]}>
                      Tambah Lab
                    </Text>
                  </Pressable>
                </View>

                {labs.length > 0 ? (
                  <View style={styles.filterBlock}>
                    <View
                      style={[
                        styles.searchBar,
                        {
                          backgroundColor: theme.surface,
                          borderColor: theme.border,
                        },
                      ]}>
                      <SymbolView
                        name={{
                          ios: 'magnifyingglass',
                          android: 'search',
                          web: 'search',
                        }}
                        size={18}
                        tintColor={theme.textTertiary}
                      />
                      <TextInput
                        accessibilityLabel="Cari laboratorium"
                        placeholder="Cari nama lab, gedung, atau matkul…"
                        placeholderTextColor={theme.textTertiary}
                        value={searchQuery}
                        onChangeText={setSearchQuery}
                        autoCorrect={false}
                        returnKeyType="search"
                        style={[styles.searchInput, { color: theme.textPrimary }]}
                      />
                      {searchQuery.length > 0 ? (
                        <Pressable
                          accessibilityLabel="Hapus pencarian"
                          accessibilityRole="button"
                          hitSlop={8}
                          onPress={() => setSearchQuery('')}
                          style={styles.clearIconBtn}>
                          <SymbolView
                            name={{ ios: 'xmark', android: 'close', web: 'close' }}
                            size={16}
                            tintColor={theme.textSecondary}
                          />
                        </Pressable>
                      ) : null}
                    </View>

                    {courseOptions.length > 0 ? (
                      <View style={styles.filterChipRow}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Filter berdasarkan mata kuliah"
                          onPress={() => setCourseModalOpen(true)}
                          style={({ pressed }) => [
                            styles.courseFilterPill,
                            {
                              backgroundColor: activeCourse
                                ? theme.primarySoft
                                : theme.surface,
                              borderColor: activeCourse ? theme.primary : theme.border,
                              opacity: pressed ? 0.8 : 1,
                            },
                          ]}>
                          <SymbolView
                            name={{
                              ios: 'book.closed',
                              android: 'menu_book',
                              web: 'menu_book',
                            }}
                            size={16}
                            tintColor={activeCourse ? theme.primary : theme.textSecondary}
                          />
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.courseFilterText,
                              {
                                color: activeCourse
                                  ? theme.primary
                                  : theme.textPrimary,
                              },
                            ]}>
                            {activeCourse ?? 'Semua mata kuliah'}
                          </Text>
                          <SymbolView
                            name={{
                              ios: 'chevron.down',
                              android: 'keyboard_arrow_down',
                              web: 'keyboard_arrow_down',
                            }}
                            size={16}
                            tintColor={activeCourse ? theme.primary : theme.textSecondary}
                          />
                        </Pressable>

                        {activeCourse ? (
                          <Pressable
                            accessibilityLabel="Hapus filter mata kuliah"
                            accessibilityRole="button"
                            hitSlop={6}
                            onPress={() => setSelectedCourse(null)}
                            style={({ pressed }) => [
                              styles.resetChipBtn,
                              {
                                backgroundColor: theme.surfaceSubtle,
                                borderColor: theme.border,
                                opacity: pressed ? 0.75 : 1,
                              },
                            ]}>
                            <SymbolView
                              name={{ ios: 'xmark', android: 'close', web: 'close' }}
                              size={15}
                              tintColor={theme.textSecondary}
                            />
                          </Pressable>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </View>
            </View>
          }
          ListEmptyComponent={
            hasActiveFilter ? (
              <EmptyState
                title="Laboratorium tidak ditemukan"
                description="Tidak ada laboratorium yang cocok dengan pencarian atau filter mata kuliah saat ini."
                actionLabel="Reset filter"
                onAction={() => {
                  setSearchQuery('');
                  setSelectedCourse(null);
                }}
              />
            ) : (
              <EmptyState
                title="Belum ada laboratorium"
                description="Tambahkan laboratorium beserta mata kuliah, cakupan lokasi presensi, batas keterlambatan, dan nominal denda."
                actionLabel="Tambah laboratorium"
                onAction={() => router.push('/aslab/labs/form')}
              />
            )
          }
          renderItem={renderCard}
        />
      )}

      <CoursePickerModal
        visible={courseModalOpen}
        options={courseOptions}
        selectedCourse={activeCourse}
        totalCount={labs.length}
        onSelect={setSelectedCourse}
        onClose={() => setCourseModalOpen(false)}
      />

      <ConfirmModal
        visible={pendingDelete !== null}
        destructive
        title="Hapus laboratorium?"
        message={
          pendingDelete
            ? `Hapus "${pendingDelete.nama}" dari daftar laboratorium? Sesi yang tertaut ke laboratorium ini tidak akan memiliki referensi lokasi sampai ditautkan ulang.`
            : ''
        }
        confirmLabel={deleting ? 'Menghapus…' : 'Hapus'}
        onCancel={() => {
          if (!deleting) {
            setPendingDelete(null);
          }
        }}
        onConfirm={handleConfirmDelete}
      />
    </TabScreen>
  );
}

function SummaryItem({ label, value }: { label: string; value: number }) {
  const theme = useTheme();
  return (
    <View style={styles.summaryItem}>
      <Text style={[styles.summaryValue, { color: theme.textPrimary }]}>{value}</Text>
      <Text
        numberOfLines={1}
        style={[styles.summaryLabel, { color: theme.textSecondary }]}>
        {label}
      </Text>
    </View>
  );
}

function QuickActionTile({
  icon,
  title,
  subtitle,
  disabled = false,
  onPress,
}: {
  icon: SymbolViewProps['name'];
  title: string;
  subtitle: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${title} — ${subtitle}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionTile,
        Shadow.soft,
        {
          backgroundColor: disabled ? theme.surfaceSubtle : theme.surface,
          borderColor: theme.border,
          opacity: disabled ? 0.62 : pressed ? 0.84 : 1,
        },
      ]}>
      <View
        style={[
          styles.actionIconBadge,
          {
            backgroundColor: disabled ? theme.disabledBg : theme.primarySoft,
          },
        ]}>
        <SymbolView
          name={icon}
          size={20}
          tintColor={disabled ? theme.disabledText : theme.primary}
        />
      </View>
      <View style={styles.actionTileText}>
        <Text
          numberOfLines={1}
          style={[
            styles.actionTileTitle,
            { color: disabled ? theme.disabledText : theme.textPrimary },
          ]}>
          {title}
        </Text>
        <Text
          numberOfLines={1}
          style={[
            styles.actionTileSub,
            { color: disabled ? theme.disabledText : theme.textSecondary },
          ]}>
          {subtitle}
        </Text>
      </View>
    </Pressable>
  );
}

function PolicyStat({ label, value }: { label: string; value: string }) {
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

const styles = StyleSheet.create({
  flex: { flex: 1 },
  loadingWrap: {
    flex: 1,
    padding: Spacing.three,
  },
  content: {
    padding: Spacing.three,
    paddingTop: Spacing.two,
    gap: Spacing.three,
    maxWidth: 560,
    alignSelf: 'center',
    width: '100%',
  },
  headerBlock: {
    gap: Spacing.four,
  },
  summaryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.card,
    borderWidth: 1,
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.two,
  },
  summaryItem: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: Spacing.one,
  },
  summaryValue: {
    ...Typography.sectionTitle,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  summaryLabel: {
    ...Typography.caption,
  },
  summaryDivider: {
    width: 1,
    height: 32,
  },
  actionSection: {
    gap: Spacing.two,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  sectionHeaderText: {
    flex: 1,
    gap: 2,
  },
  sectionTitle: {
    ...Typography.sectionTitle,
  },
  sectionSubtitle: {
    ...Typography.caption,
  },
  actionGrid: {
    gap: Spacing.two,
  },
  actionRow: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  actionTile: {
    flex: 1,
    minWidth: 0,
    minHeight: 96,
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.three,
    gap: Spacing.two,
    justifyContent: 'space-between',
  },
  actionIconBadge: {
    width: 38,
    height: 38,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionTileText: {
    gap: 2,
  },
  actionTileTitle: {
    ...Typography.label,
    fontSize: 15,
  },
  actionTileSub: {
    ...Typography.caption,
    fontSize: 12,
  },
  listHeaderSection: {
    gap: Spacing.two,
  },
  listTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  listTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    flex: 1,
    minWidth: 0,
  },
  countBadge: {
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.two,
    paddingVertical: 2,
  },
  countBadgeText: {
    ...Typography.caption,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  addPillBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    minHeight: 40,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
  },
  addPillText: {
    ...Typography.label,
  },
  filterBlock: {
    gap: Spacing.two,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 46,
    borderRadius: Radius.lg,
    borderWidth: 1,
    paddingHorizontal: Spacing.three,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    ...Typography.body,
    fontSize: 15,
    paddingVertical: Spacing.two,
  },
  clearIconBtn: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterChipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  courseFilterPill: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: Radius.pill,
    borderWidth: 1,
    paddingHorizontal: Spacing.three,
  },
  courseFilterText: {
    ...Typography.label,
    flex: 1,
    minWidth: 0,
  },
  resetChipBtn: {
    width: 44,
    height: 44,
    borderRadius: Radius.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.three,
    gap: Spacing.three,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  cardTitleWrap: {
    flex: 1,
    minWidth: 0,
    gap: Spacing.one,
  },
  coursePill: {
    alignSelf: 'flex-start',
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.two,
    paddingVertical: 3,
    maxWidth: '100%',
  },
  coursePillText: {
    ...Typography.caption,
    fontSize: 12,
    fontWeight: '700',
  },
  cardTitle: {
    ...Typography.cardTitle,
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
  },
  locationText: {
    ...Typography.caption,
    flex: 1,
    minWidth: 0,
  },
  chevronWrap: {
    paddingTop: Spacing.one,
  },
  policyStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.md,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.one,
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
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    borderTopWidth: 1,
    paddingTop: Spacing.two,
  },
  memberSummary: {
    ...Typography.caption,
    fontWeight: '600',
    flex: 1,
    minWidth: 0,
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  miniActionBtn: {
    minHeight: 36,
    minWidth: 64,
    borderRadius: Radius.pill,
    borderWidth: 1,
    paddingHorizontal: Spacing.three,
    alignItems: 'center',
    justifyContent: 'center',
  },
  miniActionText: {
    ...Typography.caption,
    fontWeight: '700',
  },
});
