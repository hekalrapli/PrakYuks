import { useId } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, {
  Defs,
  Ellipse,
  LinearGradient,
  RadialGradient,
  Rect,
  Stop,
} from 'react-native-svg';

import { Gradients } from '@/constants/theme';
import { useThemeMode } from '@/store/theme-context';

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '');
}

interface AmbientTopGlowProps {
  /** Tinggi area gradasi lembut dari tepi atas layar. Default 280. */
  height?: number;
}

/**
 * Lapisan gradasi oranye-persik lembut di bagian atas layar yang memudar
 * mulus ke warna latar utama (mendukung Light & Dark mode tanpa native module baru).
 */
export function AmbientTopGlow({ height = 280 }: AmbientTopGlowProps) {
  const { scheme } = useThemeMode();
  const palette = Gradients[scheme];
  const uid = sanitizeId(useId());

  const washId = `amb-wash-${uid}`;
  const orbAId = `amb-orba-${uid}`;
  const orbBId = `amb-orbb-${uid}`;

  return (
    <View pointerEvents="none" style={[styles.ambientWrap, { height }]}>
      <Svg
        height="100%"
        preserveAspectRatio="none"
        viewBox="0 0 360 280"
        width="100%">
        <Defs>
          <LinearGradient id={washId} x1="0%" x2="0%" y1="0%" y2="100%">
            <Stop
              offset="0%"
              stopColor={palette.ambientTop}
              stopOpacity={palette.ambientTopOpacity}
            />
            <Stop
              offset="32%"
              stopColor={palette.ambientMid}
              stopOpacity={palette.ambientMidOpacity}
            />
            <Stop
              offset="66%"
              stopColor={palette.ambientMid}
              stopOpacity={palette.ambientMidOpacity * 0.34}
            />
            <Stop
              offset="88%"
              stopColor={palette.ambientFade}
              stopOpacity={palette.ambientMidOpacity * 0.08}
            />
            <Stop offset="100%" stopColor={palette.ambientFade} stopOpacity={0} />
          </LinearGradient>

          <RadialGradient
            cx="74%"
            cy="14%"
            fx="74%"
            fy="14%"
            id={orbAId}
            rx="60%"
            ry="54%">
            <Stop
              offset="0%"
              stopColor={palette.ambientOrbPrimary}
              stopOpacity={palette.ambientOrbPrimaryOpacity}
            />
            <Stop
              offset="52%"
              stopColor={palette.ambientMid}
              stopOpacity={palette.ambientMidOpacity * 0.42}
            />
            <Stop
              offset="82%"
              stopColor={palette.ambientFade}
              stopOpacity={palette.ambientMidOpacity * 0.08}
            />
            <Stop
              offset="100%"
              stopColor={palette.ambientFade}
              stopOpacity={0}
            />
          </RadialGradient>

          <RadialGradient
            cx="18%"
            cy="18%"
            fx="18%"
            fy="18%"
            id={orbBId}
            rx="50%"
            ry="48%">
            <Stop
              offset="0%"
              stopColor={palette.ambientOrbSecondary}
              stopOpacity={palette.ambientOrbSecondaryOpacity}
            />
            <Stop
              offset="58%"
              stopColor={palette.ambientMid}
              stopOpacity={palette.ambientMidOpacity * 0.25}
            />
            <Stop
              offset="100%"
              stopColor={palette.ambientFade}
              stopOpacity={0}
            />
          </RadialGradient>
        </Defs>

        <Rect fill={`url(#${washId})`} height="280" width="360" x="0" y="0" />
        <Ellipse cx="266" cy="39" fill={`url(#${orbAId})`} rx="216" ry="151" />
        <Ellipse cx="64" cy="50" fill={`url(#${orbBId})`} rx="180" ry="134" />
      </Svg>
    </View>
  );
}

export type SurfaceGradientVariant = 'header' | 'hero' | 'pill' | 'softCard';

interface SurfaceGradientProps {
  variant: SurfaceGradientVariant;
  borderRadius?: number;
}

/**
 * Latar gradasi oranye-koral untuk header detail, kartu sorotan,
 * kartu ringkasan lembut, dan bottom navigation pill.
 */
export function SurfaceGradient({
  variant,
  borderRadius = 0,
}: SurfaceGradientProps) {
  const { scheme } = useThemeMode();
  const palette = Gradients[scheme];
  const uid = sanitizeId(useId());

  const linearId = `surf-lin-${variant}-${uid}`;
  const glowId = `surf-glow-${variant}-${uid}`;

  if (variant === 'softCard') {
    return (
      <View
        pointerEvents="none"
        style={[styles.fill, { borderRadius, overflow: 'hidden' }]}>
        <Svg
          height="100%"
          preserveAspectRatio="none"
          viewBox="0 0 320 140"
          width="100%">
          <Defs>
            <LinearGradient id={linearId} x1="0%" x2="100%" y1="0%" y2="100%">
              <Stop offset="0%" stopColor={palette.softCardStart} stopOpacity={1} />
              <Stop offset="100%" stopColor={palette.softCardEnd} stopOpacity={1} />
            </LinearGradient>
            <RadialGradient cx="86%" cy="18%" id={glowId} rx="55%" ry="75%">
              <Stop
                offset="0%"
                stopColor={palette.softCardGlow}
                stopOpacity={palette.softCardGlowOpacity}
              />
              <Stop
                offset="100%"
                stopColor={palette.softCardEnd}
                stopOpacity={0}
              />
            </RadialGradient>
          </Defs>
          <Rect fill={`url(#${linearId})`} height="140" width="320" x="0" y="0" />
          <Ellipse cx="275" cy="25" fill={`url(#${glowId})`} rx="170" ry="105" />
        </Svg>
      </View>
    );
  }

  if (variant === 'pill') {
    return (
      <View
        pointerEvents="none"
        style={[styles.fill, { borderRadius, overflow: 'hidden' }]}>
        <Svg
          height="100%"
          preserveAspectRatio="none"
          viewBox="0 0 360 64"
          width="100%">
          <Defs>
            <LinearGradient id={linearId} x1="0%" x2="100%" y1="0%" y2="100%">
              <Stop offset="0%" stopColor={palette.pillStart} stopOpacity={1} />
              <Stop offset="52%" stopColor={palette.pillMid} stopOpacity={1} />
              <Stop offset="100%" stopColor={palette.pillEnd} stopOpacity={1} />
            </LinearGradient>
          </Defs>
          <Rect fill={`url(#${linearId})`} height="64" width="360" x="0" y="0" />
        </Svg>
      </View>
    );
  }

  if (variant === 'header') {
    return (
      <View
        pointerEvents="none"
        style={[styles.fill, { borderRadius, overflow: 'hidden' }]}>
        <Svg
          height="100%"
          preserveAspectRatio="none"
          viewBox="0 0 360 120"
          width="100%">
          <Defs>
            <LinearGradient id={linearId} x1="0%" x2="100%" y1="0%" y2="100%">
              <Stop offset="0%" stopColor={palette.headerStart} stopOpacity={1} />
              <Stop offset="55%" stopColor={palette.headerMid} stopOpacity={1} />
              <Stop offset="100%" stopColor={palette.headerEnd} stopOpacity={1} />
            </LinearGradient>
            <RadialGradient cx="82%" cy="15%" id={glowId} rx="48%" ry="78%">
              <Stop offset="0%" stopColor={palette.headerGlow} stopOpacity={0.28} />
              <Stop offset="100%" stopColor={palette.headerEnd} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect fill={`url(#${linearId})`} height="120" width="360" x="0" y="0" />
          <Ellipse cx="295" cy="18" fill={`url(#${glowId})`} rx="170" ry="92" />
        </Svg>
      </View>
    );
  }

  // variant === 'hero'
  return (
    <View
      pointerEvents="none"
      style={[styles.fill, { borderRadius, overflow: 'hidden' }]}>
      <Svg
        height="100%"
        preserveAspectRatio="none"
        viewBox="0 0 340 190"
        width="100%">
        <Defs>
          <LinearGradient id={linearId} x1="0%" x2="100%" y1="0%" y2="100%">
            <Stop offset="0%" stopColor={palette.heroStart} stopOpacity={1} />
            <Stop offset="50%" stopColor={palette.heroMid} stopOpacity={1} />
            <Stop offset="100%" stopColor={palette.heroEnd} stopOpacity={1} />
          </LinearGradient>
          <RadialGradient cx="86%" cy="16%" id={glowId} rx="56%" ry="70%">
            <Stop
              offset="0%"
              stopColor={palette.heroGlow}
              stopOpacity={scheme === 'dark' ? 0.22 : 0.42}
            />
            <Stop offset="100%" stopColor={palette.heroEnd} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect fill={`url(#${linearId})`} height="190" width="340" x="0" y="0" />
        <Ellipse cx="292" cy="30" fill={`url(#${glowId})`} rx="190" ry="130" />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  ambientWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  fill: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
});
