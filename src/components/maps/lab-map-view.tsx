/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 4: KOMPONEN PETA OPENSTREETMAP (WEBVIEW)]
 * Peran File     : Merender peta interaktif Leaflet + tile OpenStreetMap di dalam WebView
 *                  (Android/iOS) tanpa membutuhkan Google Maps API Key.
 * Alur Utama     :
 *   1. Menyuntikkan HTML Leaflet berisi seluruh marker lab, lingkaran radius geofence,
 *      dan titik biru lokasi GPS pengguna secara live.
 *   2. Komunikasi dua arah: React Native -> WebView via injectJavaScript (update marker/fokus);
 *      WebView -> React Native via onMessage (ketika marker lab diketuk pengguna).
 * Poin Dosen     : Kenapa pakai OSM WebView bukan react-native-maps? Bebas biaya API Key
 *                  Google Cloud, ringan, dan konsisten tampil di semua perangkat Android.
 * ============================================================================
 */
// src/components/maps/lab-map-view.tsx
import { SymbolView } from 'expo-symbols';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { ErrorState, LoadingState } from '@/components/ui/screen-state';
import { Radius, Shadow, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { withAlpha } from '@/lib/color';
import { useThemeMode } from '@/store/theme-context';
import type { LabMapViewProps } from './lab-map-view.types';
import {
  buildOsmMapHtml,
  OSM_MAP_BASE_URL,
  serializeForWebView,
  type OsmMapInitialView,
  type OsmMapMessage,
  type OsmMapStatePayload,
  type OsmMapThemeColors,
} from './osm-map-html';

/** Titik tengah area kampus bila belum ada data laboratorium/posisi. */
const FALLBACK_COORDINATES = {
  latitude: -7.0498,
  longitude: 110.4391,
};

const FALLBACK_ZOOM = 14;
const INITIAL_FOCUS_ZOOM = 16;
const RECENTER_ZOOM = 17;

// Parser defensif untuk pesan JSON dari WebView (postMessage) agar payload asing tidak menyebabkan crash.
function parseOsmMessage(raw: string): OsmMapMessage | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    // Guard: pastikan payload berupa objek valid yang memiliki properti 'type'.
    if (!parsed || typeof parsed !== 'object' || !('type' in parsed)) {
      return null;
    }

    // Petakan 3 jenis pesan resmi dari skrip Leaflet: 'ready', 'selectLab', dan 'scriptError'.
    const type = (parsed as { type: unknown }).type;
    if (type === 'ready') {
      return { type: 'ready' };
    }
    if (type === 'selectLab') {
      const labId = (parsed as { labId?: unknown }).labId;
      return {
        type: 'selectLab',
        labId: typeof labId === 'string' ? labId : null,
      };
    }
    if (type === 'scriptError') {
      const message = (parsed as { message?: unknown }).message;
      return {
        type: 'scriptError',
        message:
          typeof message === 'string' && message.trim()
            ? message
            : 'Gagal memuat peta OpenStreetMap.',
      };
    }
    return null;
  } catch {
    // Abaikan pesan non-JSON (mis. pesan internal browser/skrip lain) tanpa mengganggu aplikasi.
    return null;
  }
}

/**
 * FR-P1-03: peta interaktif laboratorium berbasis OpenStreetMap (Leaflet + WebView).
 *
 * - Berjalan seragam di Expo Go, EAS Development Build, dan APK Android/iOS
 *   tanpa memerlukan Google Maps SDK maupun Google Maps API Key.
 * - Menampilkan marker tiap laboratorium, lingkaran radius geofence, posisi GPS
 *   live pengguna + lingkaran akurasi, kontrol zoom, dan tombol pusatkan lokasi.
 * - Mengetuk marker laboratorium membuka `LabActivitySheet` melalui `onSelectLaboratory`.
 *
 * Catatan: implementasi web ada di `lab-map-view.web.tsx`.
 */
export function LabMapView({
  laboratories,
  selectedLabId,
  userPosition,
  onSelectLaboratory,
}: LabMapViewProps) {
  const theme = useTheme();
  const { scheme } = useThemeMode();
  const webViewRef = useRef<WebView<object> | null>(null);

  // webViewKey memaksa remount WebView saat retry/crash; mapStatus melacak status muat untuk generasi key aktif.
  const [webViewKey, setWebViewKey] = useState(0);
  const [mapStatus, setMapStatus] = useState<{
    key: number;
    status: 'loading' | 'ready' | 'error';
    errorMessage?: string;
  }>({ key: 0, status: 'loading' });

  // Konversi token tema aplikasi (light/dark) agar styling Leaflet, popup, dan halo GPS ikut konsisten.
  const mapColors = useMemo<OsmMapThemeColors>(
    () => ({
      scheme,
      background: theme.background,
      surface: theme.surface,
      textPrimary: theme.textPrimary,
      textSecondary: theme.textSecondary,
      border: theme.border,
      primary: theme.primary,
      secondary: theme.secondary,
      onPrimary: theme.onPrimary,
      link: theme.link,
      userHalo: withAlpha(theme.link, 0.28),
    }),
    [scheme, theme]
  );

  // HTML statis dibuat sekali saat mount (dan saat user menekan Muat ulang),
  // sedangkan seluruh pembaruan data & tema dikirim via `injectJavaScript`.
  const [initialHtml] = useState<string>(() => {
    // Prioritas kamera awal peta: lokasi GPS pengguna -> lab pertama -> koordinat fallback kampus.
    const initialView: OsmMapInitialView = userPosition
      ? {
          latitude: userPosition.latitude,
          longitude: userPosition.longitude,
          zoom: INITIAL_FOCUS_ZOOM,
          hasInitialFocus: true,
        }
      : laboratories[0]
        ? {
            latitude: laboratories[0].latitude,
            longitude: laboratories[0].longitude,
            zoom: INITIAL_FOCUS_ZOOM,
            hasInitialFocus: true,
          }
        : {
            latitude: FALLBACK_COORDINATES.latitude,
            longitude: FALLBACK_COORDINATES.longitude,
            zoom: FALLBACK_ZOOM,
            hasInitialFocus: false,
          };

    return buildOsmMapHtml(initialView, mapColors);
  });

  // Cocokkan mapStatus.key === webViewKey agar status dari instance WebView lama tidak bocor setelah retry.
  const isReady = mapStatus.key === webViewKey && mapStatus.status === 'ready';
  const isLoading = mapStatus.key !== webViewKey || mapStatus.status === 'loading';
  const loadError =
    mapStatus.key === webViewKey && mapStatus.status === 'error'
      ? mapStatus.errorMessage ?? 'Gagal memuat peta OpenStreetMap.'
      : null;

  // Kemas data lab, marker terpilih, lokasi GPS, dan warna tema menjadi 1 payload untuk disinkronkan ke WebView.
  const statePayload = useMemo<OsmMapStatePayload>(
    () => ({
      laboratories: laboratories.map((lab) => ({
        id: lab.id,
        name: lab.name,
        building: lab.building,
        latitude: lab.latitude,
        longitude: lab.longitude,
        radiusMeter: lab.radiusMeter,
      })),
      selectedLabId,
      userPosition: userPosition
        ? {
            latitude: userPosition.latitude,
            longitude: userPosition.longitude,
            accuracy: userPosition.accuracy ?? null,
          }
        : null,
      colors: mapColors,
    }),
    [laboratories, selectedLabId, userPosition, mapColors]
  );

  // Bridge React Native -> WebView: kirim pembaruan marker, GPS, & tema via injectJavaScript tanpa reload HTML.
  useEffect(() => {
    // Guard: tunda injeksi sampai skrip Leaflet mengirim event 'ready' agar __PRAKYUKS_MAP__ sudah tersedia.
    if (!isReady) {
      return;
    }

    const serialized = serializeForWebView(statePayload);
    webViewRef.current?.injectJavaScript(
      `window.__PRAKYUKS_MAP__ && window.__PRAKYUKS_MAP__.setState(${serialized}); true;`
    );
  }, [isReady, statePayload]);

  // Bridge WebView -> React Native: terima event 'ready', 'scriptError', atau 'selectLab' saat marker diketuk.
  const handleMessage = (event: WebViewMessageEvent) => {
    const message = parseOsmMessage(event.nativeEvent.data);
    if (!message) {
      return;
    }

    if (message.type === 'ready') {
      setMapStatus({ key: webViewKey, status: 'ready' });
      return;
    }

    if (message.type === 'scriptError') {
      setMapStatus({
        key: webViewKey,
        status: 'error',
        errorMessage: message.message,
      });
      return;
    }

    // Petakan labId dari WebView kembali ke objek Laboratory terbaru sebelum diteruskan ke layar induk.
    if (message.type === 'selectLab') {
      if (!message.labId) {
        onSelectLaboratory(null);
        return;
      }
      const matched = laboratories.find((item) => item.id === message.labId) ?? null;
      onSelectLaboratory(matched);
    }
  };

  // Remount WebView dengan menaikkan key saat pengguna menekan coba ulang atau proses render OS crash.
  const handleRetry = () => {
    setWebViewKey((current) => current + 1);
  };

  // Kirim perintah focusPoint ke Leaflet via injectJavaScript untuk memusatkan peta ke titik GPS pengguna.
  const recenterToUser = () => {
    if (!userPosition || !isReady) {
      return;
    }
    webViewRef.current?.injectJavaScript(
      `window.__PRAKYUKS_MAP__ && window.__PRAKYUKS_MAP__.focusPoint(${userPosition.latitude}, ${userPosition.longitude}, ${RECENTER_ZOOM}); true;`
    );
  };

  // Memoize source HTML agar re-render komponen tidak memicu WebView memuat ulang halaman peta dari awal.
  const webViewSource = useMemo(
    () => ({ html: initialHtml, baseUrl: OSM_MAP_BASE_URL }),
    [initialHtml]
  );

  return (
    <View style={[styles.container, { backgroundColor: theme.background }]}>
      {/* WebView merender peta Leaflet + OpenStreetMap; remount otomatis jika proses render OS terhenti */}
      <WebView<object>
        key={webViewKey}
        ref={webViewRef}
        applicationNameForUserAgent="PrakYuks/1.0.0"
        bounces={false}
        domStorageEnabled
        javaScriptEnabled
        onContentProcessDidTerminate={handleRetry}
        onError={() =>
          setMapStatus({
            key: webViewKey,
            status: 'error',
            errorMessage:
              'Gagal memuat peta OpenStreetMap. Periksa koneksi internet Anda lalu coba lagi.',
          })
        }
        onMessage={handleMessage}
        onRenderProcessGone={handleRetry}
        onShouldStartLoadWithRequest={(request) => {
          const url = request.url;
          // Izinkan hanya halaman awal peta; tautan eksternal (mis. atribusi OSM) dibuka di browser OS.
          if (!url || url === 'about:blank' || url.startsWith(OSM_MAP_BASE_URL)) {
            return true;
          }
          if (url.startsWith('https://') || url.startsWith('http://')) {
            void Linking.openURL(url).catch(() => undefined);
          }
          return false;
        }}
        originWhitelist={['https://*', 'about:*']}
        overScrollMode="never"
        scrollEnabled={false}
        setSupportMultipleWindows={false}
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        source={webViewSource}
        style={[styles.webView, { backgroundColor: theme.background }]}
      />

      {/* Overlay loading menutup WebView sementara Leaflet dan tile peta awal sedang diinisialisasi */}
      {isLoading ? (
        <View
          pointerEvents="none"
          style={[styles.overlay, { backgroundColor: theme.background }]}>
          <LoadingState label="Memuat peta OpenStreetMap…" />
        </View>
      ) : null}

      {/* Overlay error menampilkan pesan kegagalan koneksi peta beserta tombol muat ulang */}
      {loadError ? (
        <View style={[styles.overlay, { backgroundColor: theme.background }]}>
          <ErrorState message={loadError} onRetry={handleRetry} />
        </View>
      ) : null}

      {/* Tombol mengambang untuk memusatkan kamera peta kembali ke koordinat GPS pengguna */}
      {userPosition && isReady ? (
        <Pressable
          accessibilityLabel="Pusatkan peta ke lokasi saya"
          accessibilityRole="button"
          onPress={recenterToUser}
          style={({ pressed }) => [
            styles.recenter,
            Shadow.floating,
            {
              backgroundColor: theme.surface,
              opacity: pressed ? 0.85 : 1,
            },
          ]}>
          <SymbolView
            name={{ ios: 'location.fill', android: 'my_location', web: 'my_location' }}
            size={22}
            tintColor={theme.primary}
          />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, overflow: 'hidden' },
  webView: { flex: 1 },
  overlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing.three,
  },
  recenter: {
    position: 'absolute',
    right: Spacing.three,
    bottom: Spacing.three,
    width: 48,
    height: 48,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
