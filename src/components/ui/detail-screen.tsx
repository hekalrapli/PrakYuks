import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/hooks/use-theme';
import { DetailHeader } from './detail-header';
import { SurfaceGradient } from './orange-gradient';

/**
 * Kerangka layar detail: latar gradasi oranye-koral + header + area konten.
 * Sheet milik layar menimpa bagian bawah header dan dapat ditarik ke bawah untuk menutup.
 */
export function DetailScreen({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const theme = useTheme();

  return (
    <View style={[styles.container, { backgroundColor: theme.primary }]}>
      <SurfaceGradient variant="header" />
      <DetailHeader title={title} />
      <View style={styles.body}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  body: { flex: 1 },
});
