import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

const BRAND_LOGO = require('@/assets/images/brand-logo-transparent.png');

interface BrandLogoProps {
  /** `lg` untuk layar pembuka, `md` untuk header form masuk. */
  size?: 'md' | 'lg';
  /** Dipertahankan untuk kompatibilitas pemanggil lama. */
  shape?: 'rounded' | 'circle';
  /** Dipertahankan untuk kompatibilitas pemanggil lama. */
  showHalo?: boolean;
}

const LOGO_SIZE: Record<'md' | 'lg', number> = {
  md: 88,
  lg: 86,
};

/**
 * Logo resmi PrakYuks berlatar transparan murni tanpa bingkai/kotak placeholder.
 * Warna garis mengikuti `theme.textPrimary` agar menyatu mulus dengan gradasi
 * di mode terang maupun mode gelap.
 */
export function BrandLogo({ size = 'md' }: BrandLogoProps) {
  const theme = useTheme();
  const dimension = LOGO_SIZE[size];

  return (
    <View
      accessible
      accessibilityLabel="Logo PrakYuks"
      accessibilityRole="image"
      style={[styles.wrap, { width: dimension, height: dimension }]}>
      <Image
        contentFit="contain"
        source={BRAND_LOGO}
        style={styles.image}
        tintColor={theme.textPrimary}
        transition={120}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  image: {
    width: '100%',
    height: '100%',
  },
});
