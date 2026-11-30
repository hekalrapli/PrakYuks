import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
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
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { usePaymentHistory } from '@/hooks/use-payment-history';
import { usePraktikanFines } from '@/hooks/use-praktikan-fines';
import { useTheme } from '@/hooks/use-theme';
import { formatRupiah } from '@/services/labService';
import {
  formatPaymentMethodLabel,
  formatTimestampDate,
  formatTimestampDateTimeWib,
} from '@/services/paymentDataService';
import { useAuth } from '@/store/auth-context';
import type { FineDoc, PaymentTransactionDoc } from '@/types/attendance';

type DendaSection = 'fines' | 'payments';
type FineFilter = 'all' | 'active' | 'success';
type PaymentFilter = 'all' | 'pending' | 'success' | 'failed';

/**
 * Tab Denda khusus Praktikan: menyatukan daftar tagihan denda keterlambatan
 * beserta pembayaran Midtrans dan riwayat transaksi dalam satu tempat yang
 * terpisah bersih dari tab Riwayat Kehadiran/Izin.
 */
export default function PraktikanDendaTabScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { profile } = useAuth();

  const finesFeed = usePraktikanFines(profile?.uid);
  const paymentsFeed = usePaymentHistory(profile?.uid);

  const [section, setSection] = useState<DendaSection>('fines');
  const [fineFilter, setFineFilter] = useState<FineFilter>('all');
  const [paymentFilter, setPaymentFilter] = useState<PaymentFilter>('all');

  const sectionOptions = useMemo<SegmentOption<DendaSection>[]>(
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

  const fineFilterOptions = useMemo<{ value: FineFilter; label: string; count: number }[]>(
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
      { value: 'pending', label: 'Menunggu', count: paymentsFeed.counts.pending },
      { value: 'success', label: 'Berhasil', count: paymentsFeed.counts.success },
      { value: 'failed', label: 'Gagal', count: paymentsFeed.counts.failed },
    ],
    [
      paymentsFeed.counts.all,
      paymentsFeed.counts.pending,
      paymentsFeed.counts.success,
      paymentsFeed.counts.failed,
    ]
  );

  const filteredFines = useMemo(() => {
    if (fineFilter === 'active') {
      return finesFeed.fines.filter((fine) => fine.status !== 'success');
    }
    if (fineFilter === 'success') {
      return finesFeed.fines.filter((fine) => fine.status === 'success');
    }
    return finesFeed.fines;
  }, [finesFeed.fines, fineFilter]);

  const filteredTransactions = useMemo(() => {
    if (paymentFilter === 'all') {
      return paymentsFeed.transactions;
    }
    return paymentsFeed.transactions.filter((tx) => tx.status === paymentFilter);
  }, [paymentsFeed.transactions, paymentFilter]);

  const openFineDetail = (fineId: string) => {
    router.push({
      pathname: '/praktikan/fines/[fineId]',
      params: { fineId },
    });
  };

  const activeLoading =
    section === 'fines' ? finesFeed.loading : paymentsFeed.loading;
  const activeError =
    section === 'fines' ? finesFeed.error : paymentsFeed.error;
  const activeRetry =
    section === 'fines' ? finesFeed.retry : paymentsFeed.retry;

  const renderTopHeader = () => (
    <View style={styles.headerBlock}>
      {/* Ringkasan Total Tagihan Denda */}
      <View
        style={[
          styles.summaryCard,
          Shadow.soft,
          { backgroundColor: theme.surface, borderColor: theme.border },
        ]}>
        <SurfaceGradient borderRadius={Radius.card} variant="softCard" />
        <Text style={[styles.summaryLabel, { color: theme.textSecondary }]}>
          Total denda belum lunas
        </Text>
        <Text
          style={[
            styles.summaryAmount,
            {
              color:
                finesFeed.summary.totalOutstandingAmount > 0
                  ? theme.link
                  : theme.success,
            },
          ]}>
          {formatRupiah(finesFeed.summary.totalOutstandingAmount)}
        </Text>
        <Text style={[styles.summaryMeta, { color: theme.textSecondary }]}>
          {finesFeed.summary.actionableCount > 0
            ? `${finesFeed.summary.actionableCount} tagihan perlu diselesaikan · ${finesFeed.summary.successCount} lunas`
            : finesFeed.summary.successCount > 0
              ? `Seluruh ${finesFeed.summary.successCount} tagihan denda telah lunas`
              : 'Tidak ada tagihan denda keterlambatan'}
        </Text>
      </View>

      <SegmentedControl<DendaSection>
        onChange={setSection}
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
                description="Tagihan denda keterlambatan akan muncul otomatis di sini apabila Anda presensi melewati batas keterlambatan."
              />
            ) : (
              <EmptyState
                title={
                  fineFilter === 'active'
                    ? 'Tidak ada tagihan belum lunas'
                    : 'Belum ada tagihan lunas'
                }
                description={
                  fineFilter === 'active'
                    ? 'Seluruh tagihan denda Anda sudah lunas.'
                    : 'Selesaikan pembayaran tagihan aktif untuk melihat daftar denda lunas.'
                }
                actionLabel="Tampilkan semua tagihan"
                onAction={() => setFineFilter('all')}
              />
            )
          }
          renderItem={({ item }) => (
            <Pressable
              accessibilityLabel={`Tagihan ${item.practicumName}, nominal ${formatRupiah(item.amount)}`}
              accessibilityRole="button"
              onPress={() => openFineDetail(item.id)}
              style={({ pressed }) => [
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
                  opacity: pressed ? 0.86 : 1,
                },
              ]}>
              <View style={styles.rowBetween}>
                <Text
                  numberOfLines={2}
                  style={[styles.cardTitle, { color: theme.textPrimary }]}>
                  {item.practicumName}
                </Text>
                <PaymentStatusBadge status={item.status} />
              </View>

              <Text numberOfLines={1} style={[styles.meta, { color: theme.textSecondary }]}>
                {item.sessionDate || formatTimestampDate(item.createdAt)}
                {item.labName ? ` · ${item.labName}` : ''}
              </Text>

              <Text style={[styles.meta, { color: theme.textSecondary }]}>
                Terlambat +{item.lateMinutes} menit (toleransi {item.gracePeriodMinutes} mnt)
              </Text>

              <View style={[styles.cardFooter, { borderTopColor: theme.border }]}>
                <Text style={[styles.amount, { color: theme.textPrimary }]}>
                  {formatRupiah(item.amount)}
                </Text>
                <View style={styles.ctaRow}>
                  <Text style={[styles.ctaLabel, { color: theme.link }]}>
                    {item.status === 'success'
                      ? 'Lihat rincian'
                      : item.status === 'failed'
                        ? 'Bayar ulang'
                        : item.status === 'pending'
                          ? 'Cek status'
                          : 'Bayar sekarang'}
                  </Text>
                  <SymbolView
                    name={{
                      ios: 'chevron.right',
                      android: 'chevron_right',
                      web: 'chevron_right',
                    }}
                    size={16}
                    tintColor={theme.link}
                  />
                </View>
              </View>
            </Pressable>
          )}
        />
      ) : (
        <FlatList<PaymentTransactionDoc>
          data={filteredTransactions}
          keyExtractor={(item) => item.orderId}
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
                title="Belum ada riwayat pembayaran"
                description="Seluruh transaksi pembayaran denda akan tersimpan permanen di sini."
                actionLabel="Lihat tagihan denda"
                onAction={() => setSection('fines')}
              />
            ) : (
              <EmptyState
                title="Tidak ada transaksi pada kategori ini"
                description="Pilih status lain untuk melihat seluruh riwayat pembayaran."
                actionLabel="Tampilkan semua"
                onAction={() => setPaymentFilter('all')}
              />
            )
          }
          renderItem={({ item }) => (
            <Pressable
              accessibilityLabel={`Transaksi ${item.practicumName}, ${formatRupiah(item.amount)}`}
              accessibilityRole="button"
              onPress={() => {
                if (item.fineId) {
                  openFineDetail(item.fineId);
                }
              }}
              style={({ pressed }) => [
                styles.card,
                Shadow.soft,
                {
                  backgroundColor: theme.surface,
                  borderColor: theme.border,
                  opacity: pressed ? 0.86 : 1,
                },
              ]}>
              <View style={styles.rowBetween}>
                <Text
                  numberOfLines={2}
                  style={[styles.cardTitle, { color: theme.textPrimary }]}>
                  {item.practicumName}
                </Text>
                <PaymentStatusBadge status={item.status} />
              </View>

              <InfoLine label="Sesi praktikum" value={item.sessionDate || '—'} />
              <InfoLine
                label="Waktu transaksi"
                value={formatTimestampDateTimeWib(item.paidAt ?? item.createdAt)}
              />
              <InfoLine
                label="Metode / Order"
                value={`${formatPaymentMethodLabel(item.paymentType)} · ${item.orderId}`}
              />

              <View style={[styles.cardFooter, { borderTopColor: theme.border }]}>
                <Text style={[styles.amount, { color: theme.textPrimary }]}>
                  {formatRupiah(item.amount)}
                </Text>
                {item.fineId ? (
                  <View style={styles.ctaRow}>
                    <Text style={[styles.ctaLabel, { color: theme.link }]}>
                      {item.status === 'failed'
                        ? 'Bayar ulang'
                        : item.status === 'pending'
                          ? 'Periksa status'
                          : 'Detail tagihan'}
                    </Text>
                    <SymbolView
                      name={{
                        ios: 'chevron.right',
                        android: 'chevron_right',
                        web: 'chevron_right',
                      }}
                      size={16}
                      tintColor={theme.link}
                    />
                  </View>
                ) : null}
              </View>
            </Pressable>
          )}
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
    padding: Spacing.four,
    gap: Spacing.one,
  },
  summaryLabel: { ...Typography.caption },
  summaryAmount: {
    ...Typography.display,
    fontVariant: ['tabular-nums'],
  },
  summaryMeta: { ...Typography.caption },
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
  cardTitle: {
    ...Typography.cardTitle,
    flex: 1,
    minWidth: 0,
  },
  meta: { ...Typography.caption },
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
  ctaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  ctaLabel: { ...Typography.label },
});
