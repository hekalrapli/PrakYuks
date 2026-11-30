import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { useEffect, useMemo, useState } from 'react';
import {
  Animated,
  PanResponder,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Radius, Shadow, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

interface UseDraggableSheetOptions {
  onDismiss: () => void;
  /** Jarak tarikan ke bawah (px) untuk menutup sheet. Default 105. */
  dismissThreshold?: number;
  /** Jarak maksimal tarikan elastis ke atas (px). Default 22. */
  maxUpwardPull?: number;
  /** Aktifkan/nonaktifkan gestur drag. Default true. */
  enabled?: boolean;
  /** Nilai kunci yang me-reset posisi translateY ke 0 saat berubah (mis. `visible`). */
  resetKey?: boolean | string | number;
}

/**
 * Hook gestur tarik vertikal pada handle bar sheet/modal:
 * - Tarik ke bawah mengikuti jari 1:1; lewat ambang batas (atau flick cepat) -> tutup.
 * - Tarik ke atas -> efek elastis lembut lalu memantul kembali ke posisi semula.
 * - Hanya dipasang pada area pegangan atas sehingga tidak bentrok dengan ScrollView di dalam.
 */
export function useDraggableSheet({
  onDismiss,
  dismissThreshold = 105,
  maxUpwardPull = 22,
  enabled = true,
  resetKey,
}: UseDraggableSheetOptions) {
  const [translateY] = useState(() => new Animated.Value(0));
  const [grabbed, setGrabbed] = useState(false);

  useEffect(() => {
    translateY.setValue(0);
  }, [resetKey, translateY]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => enabled,
        onMoveShouldSetPanResponder: (_, gesture) =>
          enabled &&
          Math.abs(gesture.dy) > 3 &&
          Math.abs(gesture.dy) >= Math.abs(gesture.dx),
        onPanResponderGrant: () => {
          setGrabbed(true);
        },
        onPanResponderMove: (_, gesture) => {
          if (gesture.dy >= 0) {
            translateY.setValue(gesture.dy);
          } else {
            const dampened = Math.max(-maxUpwardPull, gesture.dy * 0.22);
            translateY.setValue(dampened);
          }
        },
        onPanResponderRelease: (_, gesture) => {
          setGrabbed(false);
          const shouldDismiss =
            gesture.dy > dismissThreshold ||
            (gesture.dy > 40 && gesture.vy > 0.65);

          if (shouldDismiss) {
            Animated.timing(translateY, {
              toValue: 460,
              duration: 185,
              useNativeDriver: true,
            }).start(({ finished }) => {
              if (finished) {
                onDismiss();
              }
            });
          } else {
            Animated.spring(translateY, {
              toValue: 0,
              tension: 120,
              friction: 14,
              useNativeDriver: true,
            }).start();
          }
        },
        onPanResponderTerminate: () => {
          setGrabbed(false);
          Animated.spring(translateY, {
            toValue: 0,
            tension: 120,
            friction: 14,
            useNativeDriver: true,
          }).start();
        },
      }),
    [translateY, enabled, maxUpwardPull, dismissThreshold, onDismiss]
  );

  return {
    translateY,
    grabbed,
    panHandlers: panResponder.panHandlers,
  };
}

interface DraggableDetailSheetProps {
  children: ReactNode;
  /** Override aksi saat ditarik ke bawah untuk menutup (default `router.back()`). */
  onDismiss?: () => void;
  /** Tambahan padding bawah; default mengikuti safe area bottom. */
  paddingBottom?: number;
  /** Aktifkan gestur drag. Default true. */
  enabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Sheet layar detail (di bawah DetailHeader) dengan pegangan atas yang bisa ditarik:
 * tarik ke bawah untuk menutup layar (kembali ke layar sebelumnya) dengan animasi halus.
 */
export function DraggableDetailSheet({
  children,
  onDismiss,
  paddingBottom,
  enabled = true,
  style,
}: DraggableDetailSheetProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  const handleDismiss = () => {
    if (onDismiss) {
      onDismiss();
      return;
    }
    if (router.canGoBack()) {
      router.back();
    }
  };

  const { translateY, grabbed, panHandlers } = useDraggableSheet({
    onDismiss: handleDismiss,
    dismissThreshold: 115,
    enabled,
  });

  return (
    <Animated.View
      style={[
        styles.detailSheet,
        {
          backgroundColor: theme.background,
          paddingBottom: paddingBottom ?? Math.max(insets.bottom, Spacing.two),
          transform: [{ translateY }],
        },
        style,
      ]}>
      <View
        {...panHandlers}
        accessibilityHint="Tarik ke bawah untuk menutup layar"
        accessibilityLabel="Pegangan layar"
        style={styles.handleZone}>
        <View
          style={[
            styles.handleBar,
            {
              backgroundColor: grabbed ? theme.primary : theme.borderStrong,
              width: grabbed ? 58 : 44,
            },
          ]}
        />
      </View>
      {children}
    </Animated.View>
  );
}

interface DraggableModalSheetProps {
  children: ReactNode;
  onClose: () => void;
  /** Warna latar sheet (default `theme.surface`). */
  backgroundColor?: string;
  /** Reset posisi saat modal dibuka kembali. */
  visible?: boolean;
  /** Tinggi maksimum sheet (mis. `'82%'`). */
  maxHeight?: ViewStyle['maxHeight'];
  /** Padding horizontal konten sheet. */
  paddingHorizontal?: number;
  /** Aktifkan gestur drag. Default true. */
  enabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Bottom sheet modal dengan pegangan atas yang bisa ditarik ke bawah untuk menutup.
 */
export function DraggableModalSheet({
  children,
  onClose,
  backgroundColor,
  visible = true,
  maxHeight,
  paddingHorizontal = Spacing.three,
  enabled = true,
  style,
}: DraggableModalSheetProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();

  const { translateY, grabbed, panHandlers } = useDraggableSheet({
    onDismiss: onClose,
    dismissThreshold: 95,
    enabled,
    resetKey: visible,
  });

  return (
    <Animated.View
      accessibilityViewIsModal
      style={[
        styles.modalSheet,
        Shadow.sheet,
        {
          backgroundColor: backgroundColor ?? theme.surface,
          paddingBottom: Math.max(insets.bottom, Spacing.three),
          paddingHorizontal,
          maxHeight,
          transform: [{ translateY }],
        },
        style,
      ]}>
      <View
        {...panHandlers}
        accessibilityHint="Tarik ke bawah untuk menutup panel"
        accessibilityLabel="Pegangan panel"
        style={styles.handleZone}>
        <View
          style={[
            styles.handleBar,
            {
              backgroundColor: grabbed ? theme.primary : theme.borderStrong,
              width: grabbed ? 58 : 44,
            },
          ]}
        />
      </View>
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  detailSheet: {
    flex: 1,
    marginTop: -Spacing.four,
    borderTopLeftRadius: Radius.sheet,
    borderTopRightRadius: Radius.sheet,
    overflow: 'hidden',
  },
  modalSheet: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    borderTopLeftRadius: Radius.sheet,
    borderTopRightRadius: Radius.sheet,
    overflow: 'hidden',
  },
  handleZone: {
    width: '100%',
    minHeight: 30,
    paddingTop: Spacing.two,
    paddingBottom: Spacing.two,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handleBar: {
    height: 4,
    borderRadius: Radius.full,
  },
});
