import { useRouter, type Href } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { PaymentStatusBadge } from '@/components/payments/payment-status-badge';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { DashboardFinanceSummary } from '@/services/dashboardService';
import { formatRupiah } from '@/services/labService';
import { formatPaymentMethodLabel } from '@/services/paymentDataService';

interface FinanceSummaryCardProps {
  periodLabel: string;
  finance: DashboardFinanceSummary;
}

export function FinanceSummaryCard({
  periodLabel,
  finance,
}: FinanceSummaryCardProps) {
  const router = useRouter();
  const theme = useTheme();

  return (
    <View
      style={[
        styles.card,
        Shadow.soft,
        { backgroundColor: theme.surface, borderColor: theme.border },
      ]}>
      <View style={styles.topRow}>
        <View style={styles.amountCol}>
          <Text style={[styles.label, { color: theme.textSecondary }]}>
            Terkumpul ({periodLabel})
          </Text>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[styles.amount, { color: theme.success }]}>
            {formatRupiah(finance.collectedAmount)}
          </Text>
        </View>
        <View style={[styles.divider, { backgroundColor: theme.border }]} />
        <View style={styles.amountCol}>
          <Text style={[styles.label, { color: theme.textSecondary }]}>
            Belum Lunas
          </Text>
          <Text
            numberOfLines={1}
            adjustsFontSizeToFit
            style={[
              styles.amount,
              {
                color:
                  finance.outstandingAmount > 0
                    ? theme.link
                    : theme.textPrimary,
              },
            ]}>
            {formatRupiah(finance.outstandingAmount)}
          </Text>
        </View>
      </View>

      <View style={styles.progressSection}>
        <View style={[styles.progressTrack, { backgroundColor: theme.surfaceSubtle }]}>
          <View
            style={[
              styles.progressFill,
              {
                backgroundColor: theme.success,
                width: `${Math.min(100, Math.max(0, finance.collectionRate))}%`,
              },
            ]}
          />
        </View>
        <Text style={[styles.summaryMeta, { color: theme.textSecondary }]}>
          {finance.lateIncidentCount > 0
            ? `${finance.lateIncidentCount} kejadian keterlambatan · ${finance.paidCount} lunas (${finance.collectionRate}%) · ${finance.unpaidCount + finance.pendingCount + finance.failedCount} belum selesai`
            : `Belum ada tagihan atau transaksi denda pada periode ${periodLabel.toLowerCase()}.`}
        </Text>
      </View>

      {finance.recentActivities.length > 0 ? (
        <View style={[styles.activityList, { borderTopColor: theme.border }]}>
          {finance.recentActivities.map((item) => (
            <View key={item.id} style={styles.activityRow}>
              <View style={styles.activityText}>
                <Text
                  numberOfLines={1}
                  style={[styles.activityTitle, { color: theme.textPrimary }]}>
                  {item.praktikanName}
                  {item.praktikanNim ? ` · ${item.praktikanNim}` : ''}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.activitySub, { color: theme.textSecondary }]}>
                  {item.practicumName}
                  {item.methodLabel
                    ? ` · ${formatPaymentMethodLabel(item.methodLabel)}`
                    : item.labName
                      ? ` · ${item.labName}`
                      : ''}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.activityTime, { color: theme.textTertiary }]}>
                  {item.timestampLabel}
                </Text>
              </View>

              <View style={styles.activityRight}>
                <Text
                  style={[styles.activityAmount, { color: theme.textPrimary }]}>
                  {formatRupiah(item.amount)}
                </Text>
                <PaymentStatusBadge status={item.status} />
              </View>
            </View>
          ))}
        </View>
      ) : null}

      <View style={[styles.footerActions, { borderTopColor: theme.border }]}>
        <Pressable
          accessibilityRole="button"
          hitSlop={6}
          onPress={() => router.navigate('/aslab/denda' as Href)}
          style={({ pressed }) => [
            styles.footerBtn,
            {
              backgroundColor: theme.primarySoft,
              opacity: pressed ? 0.8 : 1,
            },
          ]}>
          <Text style={[styles.footerBtnText, { color: theme.link }]}>
            Lihat semua tagihan
          </Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          hitSlop={6}
          onPress={() =>
            router.push({
              pathname: '/aslab/denda' as '/aslab/labs',
              params: { tab: 'payments' },
            })
          }
          style={({ pressed }) => [
            styles.footerBtn,
            {
              backgroundColor: theme.surfaceSubtle,
              borderColor: theme.border,
              borderWidth: 1,
              opacity: pressed ? 0.8 : 1,
            },
          ]}>
          <Text style={[styles.footerBtnText, { color: theme.textPrimary }]}>
            Riwayat Bayar
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.three,
    gap: Spacing.three,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.three,
  },
  amountCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  label: {
    ...Typography.caption,
  },
  amount: {
    ...Typography.cardTitle,
    fontSize: 19,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  divider: {
    width: 1,
    alignSelf: 'stretch',
  },
  progressSection: {
    gap: Spacing.one + 2,
  },
  progressTrack: {
    height: 6,
    borderRadius: Radius.pill,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: Radius.pill,
  },
  summaryMeta: {
    ...Typography.caption,
    fontSize: 12,
    lineHeight: 17,
  },
  activityList: {
    borderTopWidth: 1,
    paddingTop: Spacing.two + 2,
    gap: Spacing.two + 4,
  },
  activityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  activityText: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  activityTitle: {
    ...Typography.label,
  },
  activitySub: {
    ...Typography.caption,
    fontSize: 12,
  },
  activityTime: {
    ...Typography.caption,
    fontSize: 11,
  },
  activityRight: {
    alignItems: 'flex-end',
    gap: 4,
    flexShrink: 0,
  },
  activityAmount: {
    ...Typography.label,
    fontVariant: ['tabular-nums'],
  },
  footerActions: {
    borderTopWidth: 1,
    paddingTop: Spacing.two + 2,
    flexDirection: 'row',
    gap: Spacing.two,
  },
  footerBtn: {
    flex: 1,
    minHeight: 40,
    borderRadius: Radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.two,
  },
  footerBtnText: {
    ...Typography.caption,
    fontWeight: '700',
  },
});
