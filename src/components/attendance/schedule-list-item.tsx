import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import {
  formatSessionDateDisplay,
  formatShortDateLabel,
  getEffectiveSessionStatus,
  parseSessionDate,
} from '@/lib/session-date';
import type { Practicum, Session, SessionStatus } from '@/types/attendance';

interface ScheduleListItemProps {
  session: Session;
  practicum: Practicum;
  assistantName?: string;
  /** Sembunyikan baris jam di dalam kartu saat rentang jam sudah tampil di kolom kiri timeline. */
  hideTime?: boolean;
  /** Tampilkan tanggal ringkas sebaris di header kartu (untuk grup lintas tanggal seperti "Sedang dibuka"). */
  showDate?: boolean;
  onPress: () => void;
}

const STATUS_LABEL: Record<SessionStatus, string> = {
  open: 'Dibuka',
  upcoming: 'Belum dibuka',
  closed: 'Ditutup',
};

/**
 * Kartu sesi dengan tinggi & struktur seragam untuk seluruh status (`open`, `upcoming`, `closed`):
 * - Baris 1: info ringkas lokasi/tanggal (1 baris) + badge status semantik berbingkai seragam.
 * - Baris 2: judul praktikum lebar penuh agar pembungkusan teks identik di semua status.
 * - Baris 3 (opsional): rentang jam & nama asisten.
 */
export function ScheduleListItem({
  session,
  practicum,
  assistantName,
  hideTime = false,
  showDate = false,
  onPress,
}: ScheduleListItemProps) {
  const theme = useTheme();
  const effectiveStatus = getEffectiveSessionStatus(session);
  const statusLabel = STATUS_LABEL[effectiveStatus];
  const resolvedAssistant = assistantName ?? practicum.assistantName;

  const isOpen = effectiveStatus === 'open';
  const isClosed = effectiveStatus === 'closed';

  const cardBackground = isClosed ? theme.surfaceSubtle : theme.surface;
  const cardBorderColor = isOpen ? theme.success : theme.border;

  const parsedDateMs = parseSessionDate(session.date);
  const inlineDate = showDate
    ? Number.isFinite(parsedDateMs)
      ? formatShortDateLabel(parsedDateMs)
      : formatSessionDateDisplay(session.date)
    : null;
  const metaTopLine = inlineDate
    ? `${inlineDate} · ${practicum.className} · ${session.room}`
    : `${practicum.className} · ${session.room}`;

  const badgeStyle = isOpen
    ? {
        backgroundColor: theme.successSoft,
        borderColor: 'transparent',
        dotColor: theme.success,
        textColor: theme.success,
      }
    : isClosed
      ? {
          backgroundColor: theme.surface,
          borderColor: theme.borderStrong,
          dotColor: theme.textTertiary,
          textColor: theme.textSecondary,
        }
      : {
          backgroundColor: theme.primarySoft,
          borderColor: 'transparent',
          dotColor: theme.link,
          textColor: theme.link,
        };

  return (
    <Pressable
      accessibilityLabel={`${practicum.name}, ${session.date}, ${session.startTime} sampai ${session.endTime}, asisten ${resolvedAssistant ?? 'tidak diketahui'}, status ${statusLabel}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        !isClosed && Shadow.soft,
        {
          backgroundColor: cardBackground,
          borderColor: cardBorderColor,
          opacity: pressed ? 0.86 : 1,
        },
      ]}>
      <View style={styles.topRow}>
        <Text
          numberOfLines={1}
          style={[styles.metaTop, { color: theme.textSecondary }]}>
          {metaTopLine}
        </Text>

        <View
          style={[
            styles.statusBadge,
            {
              backgroundColor: badgeStyle.backgroundColor,
              borderColor: badgeStyle.borderColor,
            },
          ]}>
          <View
            style={[styles.statusDot, { backgroundColor: badgeStyle.dotColor }]}
          />
          <Text style={[styles.statusText, { color: badgeStyle.textColor }]}>
            {statusLabel}
          </Text>
        </View>
      </View>

      <Text numberOfLines={2} style={[styles.title, { color: theme.textPrimary }]}>
        {practicum.name}
      </Text>

      {!hideTime ? (
        <Text numberOfLines={1} style={[styles.time, { color: theme.textPrimary }]}>
          {session.startTime}–{session.endTime} WIB
        </Text>
      ) : null}

      {resolvedAssistant ? (
        <Text numberOfLines={1} style={[styles.meta, { color: theme.textSecondary }]}>
          Asisten: {resolvedAssistant}
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.three,
    gap: Spacing.one,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  metaTop: {
    ...Typography.caption,
    flex: 1,
    minWidth: 0,
  },
  title: {
    ...Typography.cardTitle,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: Radius.pill,
    borderWidth: 1,
    paddingHorizontal: Spacing.two,
    paddingVertical: 3,
    flexShrink: 0,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: Radius.full,
  },
  statusText: {
    ...Typography.caption,
    fontWeight: '700',
  },
  time: {
    ...Typography.label,
    fontVariant: ['tabular-nums'],
  },
  meta: { ...Typography.caption },
});
