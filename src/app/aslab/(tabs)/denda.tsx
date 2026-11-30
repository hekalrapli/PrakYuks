import { useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { PaymentStatusBadge } from '@/components/payments/payment-status-badge';
import { EmptyState } from '@/components/ui/empty-state';
import { SurfaceGradient } from '@/components/ui/orange-gradient';
import { ErrorState } from '@/components/ui/screen-state';
import {
  SegmentedControl,
  type SegmentOption,
} from '@/components/ui/segmented-control';
import { SkeletonCardList } from '@/components/ui/skeleton';
import { TabScreen } from '@/components/ui/tab-screen';
import { useToast } from '@/components/ui/toast-provider';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import {
  useAslabFines,
  useAslabPaymentHistory,
} from '@/hooks/use-aslab-fines';
import { useTheme } from '@/hooks/use-theme';
import { formatRupiah } from '@/services/labService';
import { verifyPaymentOrderStatus } from '@/services/paymentApi';
import {
  formatPaymentMethodLabel,
  formatTimestampDate,
  formatTimestampDateTimeWib,
} from '@/services/paymentDataService';
import { useAuth } from '@/store/auth-context';
import type { FineDoc, PaymentTransactionDoc } from '@/types/attendance';

type AslabDendaSection = 'fines' | 'payments';
type FineFilter = 'all' | 'active' | 'success';
type PaymentFilter = 'all' | 'success' | 'pending' | 'failed';

/**
 * Tab Denda khusus Aslab: menampilkan rekap kas denda keterlambatan,
 * daftar seluruh tagihan praktikan, dan riwayat transaksi pembayaran Midtrans
 * secara real-time, lengkap dengan sinkronisasi status transaksi tertunda.
 */
export default function AslabDendaTabScreen() {
  const theme = useTheme();
  const { showToast } = useToast();
  const { profile } = useAuth();
  const { tab } = useLocalSearchParams<{ tab?: string }>();

  const isAslab = profile?.role === 'aslab';
  const finesFeed = useAslabFines(isAslab);
  const paymentsFeed = useAslabPaymentHistory(isAslab);

  const [sectionOverride, setSectionOverride] = useState<{
    tabParam?: string;
    value: AslabDendaSection;
  } | null>(null);
  const [fineFilter, setFineFilter] = useState<FineFilter>('all');
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [syncingOrderId, setSyncingOrderId] = useState<string | null>(null);

  const section: AslabDendaSection =
    sectionOverride && sectionOverride.tabParam === tab
      ? sectionOverride.value
      : tab === 'payments'
        ? 'payments'
        : 'fines';

  const handleSectionChange = (next: AslabDendaSection) => {
    setSectionOverride({ tabParam: tab, value: next });
  };

  const sectionOptions = useMemo<SegmentOption<AslabDendaSection>[]>(
    () => [
      { value: 'fines', label: 'Tagihan', count: finesFeed.fines.length },
      {
        value: 'payments',
        label: 'Riwayat Bayar',
        count: paymentsFeed.transactions.length,
      },
    ],
    [finesFeed.fines.length, paymentsFeed.transactions.length]
  );

  const fineFilterOptions = useMemo<
    { value: FineFilter; label: string; count: number }[]
  >(
    () => [
      { value: 'all', label: 'Semua', count: finesFeed.fines.length },
      {
        value: 'active',
        label: 'Belum Lunas',
        count: finesFeed.summary.actionableCount,
      },
      { value: 'success', label: 'Lunas', count: finesFeed.summary.successCount },
    ],
    [
      finesFeed.fines.length,
      finesFeed.summary.actionableCount,
      finesFeed.summary.successCount,
    ]
  );

  const paymentFilterOptions = useMemo<
    { value: PaymentFilter; label: string; count: number }[]
  >(
    () => [
      { value: 'all', label: 'Semua', count: paymentsFeed.counts.all },
      { value: 'success', label: 'Berhasil', count: paymentsFeed.counts.success },
      { value: 'pending', label: 'Menunggu', count: paymentsFeed.counts.pending },
      { value: 'failed', label: 'Gagal', count: paymentsFeed.counts.failed },
    ],
    [
      paymentsFeed.counts.all,
      paymentsFeed.counts.success,
      paymentsFeed.counts.pending,
      paymentsFeed.counts.failed,
    ]
  );

  const keyword = searchQuery.trim().toLowerCase();

  const filteredFines = useMemo(() => {
    return finesFeed.fines.filter((fine) => {
      if (fineFilter === 'active' && fine.status === 'success') {
        return false;
      }
      if (fineFilter === 'success' && fine.status !== 'success') {
        return false;
      }
      if (!keyword) {
        return true;
      }
      return (
        fine.praktikanName.toLowerCase().includes(keyword) ||
        fine.praktikanNim.toLowerCase().includes(keyword) ||
        fine.practicumName.toLowerCase().includes(keyword) ||
        fine.labName.toLowerCase().includes(keyword)
      );
    });
  }, [finesFeed.fines, fineFilter, keyword]);

  const filteredTransactions = useMemo(() => {
    return paymentsFeed.transactions.filter((tx) => {
      if (paymentFilter !== 'all' && tx.status !== paymentFilter) {
        return false;
      }
      if (!keyword) {
        return true;
      }
      return (
        tx.praktikanName.toLowerCase().includes(keyword) ||
        tx.praktikanNim.toLowerCase().includes(keyword) ||
        tx.practicumName.toLowerCase().includes(keyword) ||
        tx.orderId.toLowerCase().includes(keyword)
      );
    });
  }, [paymentsFeed.transactions, paymentFilter, keyword]);

  const handleVerifyOrder = async (orderId: string) => {
    if (!orderId || syncingOrderId) {
      return;
    }
    setSyncingOrderId(orderId);
    try {
      const result = await verifyPaymentOrderStatus(orderId);
      if (result.status === 'success') {
        showToast('Status pembayaran terverifikasi: Lunas.', 'success');
      } else if (result.status === 'failed') {
        showToast('Status pembayaran terverifikasi: Gagal / Kedaluwarsa.', 'error');
      } else {
        showToast('Pembayaran masih menunggu penyelesaian dari praktikan.', 'success');
      }
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Gagal memeriksa status pembayaran ke Midtrans.',
        'error'
      );
    } finally {
      setSyncingOrderId(null);
    }
  };

  const activeLoading =
    section === 'fines' ? finesFeed.loading : paymentsFeed.loading;
  const activeError =
    section === 'fines' ? finesFeed.error : paymentsFeed.error;
  const activeRetry =
    section === 'fines' ? finesFeed.retry : paymentsFeed.retry;

  const renderTopHeader = () => (
    <View style={styles.headerBlock}>
      {/* Ringkasan Kas Denda Laboratorium */}
      <View
        style={[
          styles.summaryCard,
          Shadow.soft,
          { backgroundColor: theme.surface, borderColor: theme.border },
        ]}>
        <SurfaceGradient borderRadius={Radius.card} variant="softCard" />
        <View style={styles.metricRow}>
          <View style={styles.metricCol}>
            <Text style={[styles.metricLabel, { color: theme.textSecondary }]}>
              Denda terkumpul
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[styles.metricAmount, { color: theme.success }]}>
              {formatRupiah(finesFeed.summary.totalCollectedAmount)}
            </Text>
          </View>
          <View
            style={[styles.metricDivider, { backgroundColor: theme.border }]}
          />
          <View style={styles.metricCol}>
            <Text style={[styles.metricLabel, { color: theme.textSecondary }]}>
              Belum lunas
            </Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[
                styles.metricAmount,
                {
                  color:
                    finesFeed.summary.totalOutstandingAmount > 0
                      ? theme.link
                      : theme.textPrimary,
                },
              ]}>
              {formatRupiah(finesFeed.summary.totalOutstandingAmount)}
            </Text>
          </View>
        </View>
        <Text style={[styles.summaryMeta, { color: theme.textSecondary }]}>
          {finesFeed.summary.totalCount > 0
            ? `${finesFeed.summary.successCount} lunas · ${finesFeed.summary.actionableCount} belum lunas (${finesFeed.summary.pendingCount} menunggu, ${finesFeed.summary.failedCount} gagal)`
            : 'Belum ada catatan denda keterlambatan'}
        </Text>
      </View>

      {/* Kolom Pencarian */}
      <View
        style={[
          styles.searchBar,
          {
            backgroundColor: theme.surface,
            borderColor: theme.border,
          },
        ]}>
        <SymbolView
          name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
          size={17}
          tintColor={theme.textTertiary}
        />
        <TextInput
          accessibilityLabel="Cari praktikan, NIM, praktikum, atau nomor transaksi"
          autoCorrect={false}
          onChangeText={setSearchQuery}
          placeholder="Cari nama, NIM, praktikum, atau lab…"
          placeholderTextColor={theme.textTertiary}
          returnKeyType="search"
          style={[styles.searchInput, { color: theme.textPrimary }]}
          value={searchQuery}
        />
        {searchQuery.length > 0 ? (
          <Pressable
            accessibilityLabel="Hapus pencarian"
            accessibilityRole="button"
            hitSlop={8}
            onPress={() => setSearchQuery('')}>
            <SymbolView
              name={{ ios: 'xmark', android: 'close', web: 'close' }}
              size={16}
              tintColor={theme.textSecondary}
            />
          </Pressable>
        ) : null}
      </View>

      <SegmentedControl<AslabDendaSection>
        onChange={handleSectionChange}
        options={sectionOptions}
        surface="elevated"
        value={section}
      />

      {section === 'fines' && finesFeed.fines.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}>
          {fineFilterOptions.map((option) => {
            const active = fineFilter === option.value;
            return (
              <Pressable
                key={option.value}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setFineFilter(option.value)}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: active ? theme.primary : theme.surface,
                    borderColor: active ? theme.primary : theme.border,
                  },
                ]}>
                <Text
                  style={[
                    styles.filterChipText,
                    { color: active ? theme.onPrimary : theme.textSecondary },
                  ]}>
                  {option.label} ({option.count})
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {section === 'payments' && paymentsFeed.transactions.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}>
          {paymentFilterOptions.map((option) => {
            const active = paymentFilter === option.value;
            return (
              <Pressable
                key={option.value}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setPaymentFilter(option.value)}
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: active ? theme.primary : theme.surface,
                    borderColor: active ? theme.primary : theme.border,
                  },
                ]}>
                <Text
                  style={[
                    styles.filterChipText,
                    { color: active ? theme.onPrimary : theme.textSecondary },
                  ]}>
                  {option.label} ({option.count})
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
    </View>
  );

  if (activeLoading) {
    return (
      <TabScreen title="Denda">
        <View style={styles.stateWrap}>
          <SkeletonCardList count={3} />
        </View>
      </TabScreen>
    );
  }

  if (activeError) {
    return (
      <TabScreen title="Denda">
        <ErrorState message={activeError} onRetry={activeRetry} />
      </TabScreen>
    );
  }

  return (
    <TabScreen title="Denda">
      {section === 'fines' ? (
        <FlatList<FineDoc>
          data={filteredFines}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          style={styles.flex}
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              colors={[theme.primary]}
              onRefresh={finesFeed.refresh}
              refreshing={finesFeed.refreshing}
              tintColor={theme.textSecondary}
            />
          }
          ListHeaderComponent={renderTopHeader}
          ListEmptyComponent={
            finesFeed.fines.length === 0 ? (
              <EmptyState
                title="Belum ada tagihan denda"
                description="Tagihan denda keterlambatan praktikan akan tercatat otomatis di sini beserta status pembayarannya."
              />
            ) : (
              <EmptyState
                title="Tidak ada tagihan yang cocok"
                description="Ubah kata kunci pencarian atau pilih kategori filter lain untuk melihat seluruh tagihan."
                actionLabel="Reset filter"
                onAction={() => {
                  setFineFilter('all');
                  setSearchQuery('');
                }}
              />
            )
          }
          renderItem={({ item }) => {
            const canSync =
              item.status === 'pending' && Boolean(item.latestOrderId);
            const isSyncing =
              Boolean(item.latestOrderId) &&
              syncingOrderId === item.latestOrderId;

            return (
              <View
                style={[
                  styles.card,
                  Shadow.soft,
                  {
                    backgroundColor: theme.surface,
                    borderColor:
                      item.status === 'failed'
                        ? theme.error
                        : item.status === 'success'
                          ? theme.border
                          : theme.borderStrong,
                  },
                ]}>
                <View style={styles.rowBetween}>
                  <View style={styles.identityWrap}>
                    <Text
                      numberOfLines={1}
                      style={[styles.cardTitle, { color: theme.textPrimary }]}>
                      {item.praktikanName}
                    </Text>
                    {item.praktikanNim ? (
                      <Text
                        numberOfLines={1}
                        style={[styles.nim, { color: theme.textSecondary }]}>
                        {item.praktikanNim}
                      </Text>
                    ) : null}
                  </View>
                  <PaymentStatusBadge status={item.status} />
                </View>

                <Text
                  numberOfLines={2}
                  style={[styles.practicumName, { color: theme.textPrimary }]}>
                  {item.practicumName}
                </Text>

                <Text
                  numberOfLines={1}
                  style={[styles.meta, { color: theme.textSecondary }]}>
                  {item.sessionDate || formatTimestampDate(item.createdAt)}
                  {item.labName ? ` · ${item.labName}` : ''}
                </Text>

                <Text style={[styles.meta, { color: theme.textSecondary }]}>
                  Terlambat +{item.lateMinutes} menit (toleransi{' '}
                  {item.gracePeriodMinutes} mnt)
                </Text>

                <View
                  style={[styles.cardFooter, { borderTopColor: theme.border }]}>
                  <Text style={[styles.amount, { color: theme.textPrimary }]}>
                    {formatRupiah(item.amount)}
                  </Text>

                  {item.status === 'success' && item.paidAt ? (
                    <Text
                      numberOfLines={1}
                      style={[styles.paidMeta, { color: theme.success }]}>
                      Lunas · {formatTimestampDateTimeWib(item.paidAt)}
                    </Text>
                  ) : canSync && item.latestOrderId ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={Boolean(syncingOrderId)}
                      onPress={() => void handleVerifyOrder(item.latestOrderId!)}
                      style={({ pressed }) => [
                        styles.syncBtn,
                        {
                          backgroundColor: theme.primarySoft,
                          borderColor: theme.primary,
                          opacity: pressed || syncingOrderId ? 0.72 : 1,
                        },
                      ]}>
                      {isSyncing ? (
                        <ActivityIndicator size="small" color={theme.link} />
                      ) : (
                        <Text
                          style={[styles.syncBtnText, { color: theme.link }]}>
                          Periksa status
                        </Text>
                      )}
                    </Pressable>
                  ) : (
                    <Text
                      numberOfLines={1}
                      style={[styles.meta, { color: theme.textTertiary }]}>
                      Dibuat {formatTimestampDate(item.createdAt)}
                    </Text>
                  )}
                </View>
              </View>
            );
          }}
        />
      ) : (
        <FlatList<PaymentTransactionDoc>
          data={filteredTransactions}
          keyExtractor={(item) => item.orderId}
          keyboardShouldPersistTaps="handled"
          style={styles.flex}
          contentContainerStyle={styles.content}
          refreshControl={
            <RefreshControl
              colors={[theme.primary]}
              onRefresh={paymentsFeed.refresh}
              refreshing={paymentsFeed.refreshing}
              tintColor={theme.textSecondary}
            />
          }
          ListHeaderComponent={renderTopHeader}
          ListEmptyComponent={
            paymentsFeed.transactions.length === 0 ? (
              <EmptyState
                title="Belum ada transaksi pembayaran"
                description="Riwayat pembayaran denda praktikan melalui Midtrans akan tercatat otomatis di sini."
                actionLabel="Lihat daftar tagihan"
                onAction={() => handleSectionChange('fines')}
              />
            ) : (
              <EmptyState
                title="Tidak ada transaksi yang cocok"
                description="Ubah kata kunci pencarian atau pilih status lain untuk melihat seluruh riwayat pembayaran."
                actionLabel="Reset filter"
                onAction={() => {
                  setPaymentFilter('all');
                  setSearchQuery('');
                }}
              />
            )
          }
          renderItem={({ item }) => {
            const isSyncing = syncingOrderId === item.orderId;

            return (
              <View
                style={[
                  styles.card,
                  Shadow.soft,
                  {
                    backgroundColor: theme.surface,
                    borderColor:
                      item.status === 'failed'
                        ? theme.error
                        : theme.border,
                  },
                ]}>
                <View style={styles.rowBetween}>
                  <View style={styles.identityWrap}>
                    <Text
                      numberOfLines={1}
                      style={[styles.cardTitle, { color: theme.textPrimary }]}>
                      {item.praktikanName}
                    </Text>
                    {item.praktikanNim ? (
                      <Text
                        numberOfLines={1}
                        style={[styles.nim, { color: theme.textSecondary }]}>
                        {item.praktikanNim}
                      </Text>
                    ) : null}
                  </View>
                  <PaymentStatusBadge status={item.status} />
                </View>

                <InfoLine label="Praktikum" value={item.practicumName} />
                <InfoLine label="Sesi" value={item.sessionDate || '—'} />
                <InfoLine
                  label="Waktu"
                  value={formatTimestampDateTimeWib(
                    item.paidAt ?? item.createdAt
                  )}
                />
                <InfoLine
                  label="Metode / Order"
                  value={`${formatPaymentMethodLabel(item.paymentType)} · ${item.orderId}`}
                />

                <View
                  style={[styles.cardFooter, { borderTopColor: theme.border }]}>
                  <Text style={[styles.amount, { color: theme.textPrimary }]}>
                    {formatRupiah(item.amount)}
                  </Text>

                  {item.status === 'pending' ? (
                    <Pressable
                      accessibilityRole="button"
                      disabled={Boolean(syncingOrderId)}
                      onPress={() => void handleVerifyOrder(item.orderId)}
                      style={({ pressed }) => [
                        styles.syncBtn,
                        {
                          backgroundColor: theme.primarySoft,
                          borderColor: theme.primary,
                          opacity: pressed || syncingOrderId ? 0.72 : 1,
                        },
                      ]}>
                      {isSyncing ? (
                        <ActivityIndicator size="small" color={theme.link} />
                      ) : (
                        <Text
                          style={[styles.syncBtnText, { color: theme.link }]}>
                          Periksa status
                        </Text>
                      )}
                    </Pressable>
                  ) : (
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.meta,
                        {
                          color:
                            item.status === 'success'
                              ? theme.success
                              : theme.error,
                          fontWeight: '600',
                        },
                      ]}>
                      {item.status === 'success'
                        ? 'Terverifikasi lunas'
                        : 'Pembayaran tidak berhasil'}
                    </Text>
                  )}
                </View>
              </View>
            );
          }}
        />
      )}
    </TabScreen>
  );
}

function InfoLine({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  return (
    <View style={styles.infoRow}>
      <Text style={[styles.infoLabel, { color: theme.textSecondary }]}>
        {label}
      </Text>
      <Text
        numberOfLines={1}
        style={[styles.infoValue, { color: theme.textPrimary }]}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  stateWrap: {
    flex: 1,
    padding: Spacing.three,
  },
  content: {
    padding: Spacing.three,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.five,
    gap: Spacing.three,
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
  },
  headerBlock: { gap: Spacing.three },
  summaryCard: {
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.three + 2,
    gap: Spacing.two,
  },
  metricRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  metricCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  metricDivider: {
    width: 1,
    alignSelf: 'stretch',
  },
  metricLabel: { ...Typography.caption },
  metricAmount: {
    ...Typography.screenTitle,
    fontSize: 22,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  summaryMeta: { ...Typography.caption },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderWidth: 1,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.three,
    minHeight: 44,
  },
  searchInput: {
    ...Typography.body,
    flex: 1,
    paddingVertical: Spacing.two,
  },
  chipRow: {
    flexDirection: 'row',
    gap: Spacing.two,
  },
  filterChip: {
    borderRadius: Radius.pill,
    borderWidth: 1,
    paddingVertical: Spacing.one + 2,
    paddingHorizontal: Spacing.three,
  },
  filterChipText: {
    ...Typography.caption,
    fontWeight: '600',
  },
  card: {
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.three,
    gap: Spacing.one,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  identityWrap: {
    flex: 1,
    minWidth: 0,
  },
  cardTitle: {
    ...Typography.cardTitle,
  },
  nim: {
    ...Typography.caption,
    fontVariant: ['tabular-nums'],
  },
  practicumName: {
    ...Typography.bodyStrong,
    marginTop: 2,
  },
  meta: { ...Typography.caption },
  paidMeta: {
    ...Typography.caption,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right',
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.two,
  },
  infoLabel: { ...Typography.caption, flexShrink: 0 },
  infoValue: {
    ...Typography.caption,
    fontWeight: '600',
    flex: 1,
    textAlign: 'right',
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
    borderTopWidth: StyleSheet.hairlineWidth,
    marginTop: Spacing.two,
    paddingTop: Spacing.two,
  },
  amount: {
    ...Typography.sectionTitle,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  syncBtn: {
    borderWidth: 1,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one + 1,
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncBtnText: {
    ...Typography.caption,
    fontWeight: '700',
  },
});
