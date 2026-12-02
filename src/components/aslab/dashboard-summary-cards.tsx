import { useRouter, type Href } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { SurfaceGradient } from '@/components/ui/orange-gradient';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type {
  DashboardAlert,
  DashboardSnapshot,
  LabLiveStatus,
  LabLiveStatusItem,
} from '@/services/dashboardService';

interface DashboardHeroCardProps {
  snapshot: DashboardSnapshot;
}

/**
 * Kartu ringkasan tunggal 3 kolom (tanpa nested card) agar tetap ringan dan
 * mudah dipindai pada layar 360px.
 */
export function DashboardHeroCard({ snapshot }: DashboardHeroCardProps) {
  const router = useRouter();
  const theme = useTheme();
  const { summary } = snapshot;
  const totalScheduled = summary.openSessionCount + summary.upcomingSessionCount;

  return (
    <View
      style={[
        styles.heroCard,
        Shadow.soft,
        { backgroundColor: theme.surface, borderColor: theme.border },
      ]}>
      <SurfaceGradient borderRadius={Radius.card} variant="softCard" />

      <Pressable
        accessibilityRole="button"
        onPress={() => router.navigate('/aslab/labs')}
        style={({ pressed }) => [
          styles.heroCol,
          pressed && { opacity: 0.72 },
        ]}>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[styles.heroValue, { color: theme.textPrimary }]}>
          {summary.labCount}
        </Text>
        <Text numberOfLines={1} style={[styles.heroLabel, { color: theme.textSecondary }]}>
          Laboratorium
        </Text>
      </Pressable>

      <View style={[styles.heroDivider, { backgroundColor: theme.border }]} />

      <Pressable
        accessibilityRole="button"
        onPress={() => router.navigate('/aslab/labs')}
        style={({ pressed }) => [
          styles.heroCol,
          pressed && { opacity: 0.72 },
        ]}>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[styles.heroValue, { color: theme.textPrimary }]}>
          {summary.uniqueStudentCount}
        </Text>
        <Text numberOfLines={1} style={[styles.heroLabel, { color: theme.textSecondary }]}>
          Praktikan
        </Text>
      </Pressable>

      <View style={[styles.heroDivider, { backgroundColor: theme.border }]} />

      <View style={styles.heroCol}>
        <Text
          numberOfLines={1}
          adjustsFontSizeToFit
          style={[
            styles.heroValue,
            {
              color:
                summary.openSessionCount > 0
                  ? theme.success
                  : theme.textPrimary,
            },
          ]}>
          {totalScheduled}
        </Text>
        <Text numberOfLines={1} style={[styles.heroLabel, { color: theme.textSecondary }]}>
          {summary.openSessionCount > 0
            ? `${summary.openSessionCount} Berlangsung`
            : 'Jadwal'}
        </Text>
      </View>
    </View>
  );
}

interface DashboardAlertsBannerProps {
  alerts: DashboardAlert[];
}

/**
 * Strip peringatan pintar 1 baris (hanya menampilkan alert prioritas tertinggi)
 * agar bagian atas layar tidak penuh dengan kartu bertumpuk.
 */
export function DashboardAlertsBanner({ alerts }: DashboardAlertsBannerProps) {
  const router = useRouter();
  const theme = useTheme();

  if (alerts.length === 0) {
    return null;
  }

  const primaryAlert = alerts[0];
  const extraCount = alerts.length - 1;
  const isWarning = primaryAlert.tone === 'warning';
  const bg = isWarning ? theme.warningSoft : theme.primarySoft;
  const fg = isWarning ? theme.warning : theme.link;

  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        if (primaryAlert.params) {
          router.push({
            pathname: primaryAlert.route as '/aslab/labs',
            params: primaryAlert.params,
          });
        } else {
          router.navigate(primaryAlert.route as Href);
        }
      }}
      style={({ pressed }) => [
        styles.alertStrip,
        {
          backgroundColor: bg,
          borderColor: theme.border,
          opacity: pressed ? 0.84 : 1,
        },
      ]}>
      <SymbolView
        name={
          isWarning
            ? {
                ios: 'exclamationmark.triangle.fill',
                android: 'warning',
                web: 'warning',
              }
            : {
                ios: 'info.circle.fill',
                android: 'info',
                web: 'info',
              }
        }
        size={16}
        tintColor={fg}
      />

      <Text numberOfLines={1} style={[styles.alertTitle, { color: fg }]}>
        {primaryAlert.title}
        {extraCount > 0 ? ` (+${extraCount} lainnya)` : ''}
      </Text>

      <SymbolView
        name={{
          ios: 'chevron.right',
          android: 'chevron_right',
          web: 'chevron_right',
        }}
        size={15}
        tintColor={fg}
      />
    </Pressable>
  );
}

interface LabStatusStripProps {
  items: LabLiveStatusItem[];
}

function badgePaletteForLab(
  status: LabLiveStatus,
  theme: ReturnType<typeof useTheme>
) {
  if (status === 'open') {
    return { bg: theme.successSoft, fg: theme.success, dot: theme.success };
  }
  if (status === 'upcoming') {
    return { bg: theme.warningSoft, fg: theme.warning, dot: theme.warning };
  }
  return {
    bg: theme.surfaceSubtle,
    fg: theme.textSecondary,
    dot: theme.textTertiary,
  };
}

export function LabStatusStrip({ items }: LabStatusStripProps) {
  const router = useRouter();
  const theme = useTheme();

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.labStripContent}>
      {items.map((item) => {
        const palette = badgePaletteForLab(item.status, theme);

        return (
          <Pressable
            key={item.lab.id}
            accessibilityRole="button"
            onPress={() =>
              router.push({
                pathname: '/aslab/labs/[labId]',
                params: { labId: item.lab.id },
              })
            }
            style={({ pressed }) => [
              styles.labCard,
              Shadow.soft,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
                opacity: pressed ? 0.88 : 1,
              },
            ]}>
            <View style={[styles.statusBadge, { backgroundColor: palette.bg }]}>
              <View style={[styles.statusDot, { backgroundColor: palette.dot }]} />
              <Text style={[styles.statusText, { color: palette.fg }]}>
                {item.statusLabel}
              </Text>
            </View>

            <View style={styles.labMain}>
              <Text
                numberOfLines={1}
                style={[styles.labName, { color: theme.textPrimary }]}>
                {item.lab.nama}
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.labBuilding, { color: theme.textSecondary }]}>
                {item.lab.gedung || item.lab.courseName || 'Lokasi laboratorium'}
              </Text>
            </View>

            <Text
              numberOfLines={1}
              style={[
                styles.labScheduleLine,
                {
                  color: item.activePracticumName
                    ? theme.textPrimary
                    : theme.textTertiary,
                },
              ]}>
              {item.activePracticumName
                ? `${item.activeTimeRange} · ${item.activePracticumName}`
                : 'Belum ada sesi'}
            </Text>

            <Text
              numberOfLines={1}
              style={[styles.labMeta, { color: theme.textTertiary }]}>
              {item.assistantLabel} · {item.studentCount} praktikan
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  heroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.card,
    borderWidth: 1,
    paddingVertical: Spacing.three,
    paddingHorizontal: Spacing.two,
    overflow: 'hidden',
  },
  heroCol: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Spacing.one,
    gap: 2,
  },
  heroValue: {
    ...Typography.screenTitle,
    fontVariant: ['tabular-nums'],
  },
  heroLabel: {
    ...Typography.caption,
    fontSize: 12,
  },
  heroDivider: {
    width: 1,
    height: 34,
  },
  alertStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    minHeight: 44,
    borderRadius: Radius.lg,
    borderWidth: 1,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  alertTitle: {
    ...Typography.caption,
    fontWeight: '700',
    flex: 1,
    minWidth: 0,
  },
  labStripContent: {
    gap: Spacing.two,
    paddingVertical: 2,
  },
  labCard: {
    width: 214,
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.three,
    gap: Spacing.one + 2,
  },
  statusBadge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.two,
    paddingVertical: 4,
    marginBottom: 2,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: Radius.full,
  },
  statusText: {
    ...Typography.caption,
    fontWeight: '700',
    fontSize: 12,
  },
  labMain: {
    gap: 1,
  },
  labName: {
    ...Typography.bodyStrong,
    fontSize: 15,
    lineHeight: 20,
  },
  labBuilding: {
    ...Typography.caption,
    fontSize: 12,
  },
  labScheduleLine: {
    ...Typography.caption,
    fontWeight: '600',
    fontSize: 12,
    marginTop: 2,
  },
  labMeta: {
    ...Typography.caption,
    fontSize: 12,
  },
});
