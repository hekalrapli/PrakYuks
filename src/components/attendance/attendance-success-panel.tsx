import { StyleSheet, Text, View } from 'react-native';

import { Radius, Spacing, Typography } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { AttendanceVerificationMethod } from '@/types/attendance';

interface AttendanceSuccessPanelProps {
  recordedAt: string;
  method?: AttendanceVerificationMethod;
  lateMinutes?: number;
}

const METHOD_LABEL: Record<AttendanceVerificationMethod, string> = {
  geofence: 'Verifikasi lokasi laboratorium',
  qr: 'Pindai kode QR',
  manual: 'Dicatat manual oleh asisten',
};

export function AttendanceSuccessPanel({
  recordedAt,
  method,
  lateMinutes,
}: AttendanceSuccessPanelProps) {
  const theme = useTheme();
  const methodText = method ? METHOD_LABEL[method] : null;
  const isLate = typeof lateMinutes === 'number' && lateMinutes > 0;

  return (
    <View
      accessibilityLabel={`Kehadiran sudah dicatat pukul ${recordedAt}${methodText ? `, ${methodText}` : ''}${isLate ? `, terlambat ${lateMinutes} menit` : ''}`}
      style={[styles.panel, { backgroundColor: theme.successSoft }]}>
      <View style={[styles.check, { backgroundColor: theme.success }]}>
        <Text style={[styles.checkLabel, { color: theme.background }]}>✓</Text>
      </View>
      <View style={styles.body}>
        <Text style={[styles.title, { color: theme.success }]}>
          Kehadiran sudah dicatat
        </Text>
        <Text style={[styles.time, { color: theme.textPrimary }]}>
          Pukul {recordedAt} WIB
        </Text>
        {methodText ? (
          <Text style={[styles.method, { color: theme.textSecondary }]}>
            {methodText}
          </Text>
        ) : null}
        {isLate ? (
          <Text style={[styles.lateNote, { color: theme.warning }]}>
            Tercatat terlambat +{lateMinutes} menit
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    width: '100%',
    borderRadius: Radius.card,
    padding: Spacing.three,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
  },
  check: {
    width: 32,
    height: 32,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkLabel: { fontSize: 18, fontWeight: '700', lineHeight: 22 },
  body: { flex: 1, gap: Spacing.half },
  title: { ...Typography.bodyStrong },
  time: {
    ...Typography.bodyStrong,
    fontVariant: ['tabular-nums'],
  },
  method: {
    ...Typography.caption,
  },
  lateNote: {
    ...Typography.caption,
    fontWeight: '600',
  },
});
