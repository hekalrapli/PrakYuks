/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 4: LAYAR PETA & BOTTOM SHEET AKTIVITAS LAB]
 * Peran File     : Menghubungkan LabMapView, daftar laboratorium, posisi GPS live,
 *                  dan usePracticumFeed untuk menampilkan aktivitas praktikum per lab.
 * Alur Utama     :
 *   1. Ambil seluruh lab (useLaboratories) + sesi real-time (usePracticumFeed).
 *   2. Saat pengguna mengetuk marker lab, buka bottom sheet menampilkan:
 *      - Sesi yang sedang berlangsung (open / jam sekarang di rentang sesi).
 *      - Sesi berikutnya yang akan datang + tombol "Lihat detail sesi".
 *   3. Perubahan status sesi oleh Asprak langsung memperbarui badge di sheet secara live.
 * ============================================================================
 */
// src/components/maps/lab-map-screen.tsx
import { useCallback, useMemo, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { LoadingState } from '@/components/ui/screen-state';
import { TabScreen } from '@/components/ui/tab-screen';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { useDevicePosition } from '@/hooks/use-device-position';
import { useLaboratories } from '@/hooks/use-laboratories';
import { useTheme } from '@/hooks/use-theme';
import type { Laboratory, LocationIssue } from '@/types/location';
import { LabActivitySheet } from './lab-activity-sheet';
import { LabMapView } from './lab-map-view';

type MapIssue =
  | { kind: 'permission'; action: 'request' | 'settings' }
  | { kind: 'gps'; action: 'retry' | 'settings' }
  | { kind: 'mocked' }
  | { kind: 'timeout' };

const ISSUE_COPY: Record<MapIssue['kind'], string> = {
  permission: 'Lokasi belum aktif. Aktifkan agar posisi Anda tampil di peta.',
  gps: 'GPS tidak aktif atau tidak merespons.',
  mocked: 'Lokasi palsu terdeteksi. Posisi mungkin tidak akurat.',
  timeout: 'Sinyal GPS belum didapat. Coba lagi di area terbuka.',
};

// Memetakan status izin dan kendala GPS menjadi 1 isu banner beserta aksi pemulihannya (request/settings/retry).
function toMapIssue(
  permission: 'granted' | 'denied' | 'undetermined' | 'checking',
  issue: LocationIssue | null
): MapIssue | null {
  // Prioritaskan deteksi lokasi palsu (mock GPS) dan kendala perangkat sebelum status izin dasar.
  if (issue === 'mocked') return { kind: 'mocked' };
  if (issue === 'permission-denied') return { kind: 'permission', action: 'settings' };
  if (issue === 'services-disabled') return { kind: 'gps', action: 'settings' };
  if (issue === 'timeout' || issue === 'unavailable') {
    return { kind: 'timeout' };
  }
  if (permission === 'undetermined') return { kind: 'permission', action: 'request' };
  if (permission === 'denied') return { kind: 'permission', action: 'settings' };
  return null;
}

/**
 * FR-P1-03: layar peta laboratorium untuk kedua peran.
 *
 * Dipakai oleh route `/maps` dan tab "Peta" pada kedua peran. Semua data
 * berasal dari Firestore (`laboratorium`) dengan listener real-time, dan posisi
 * pengguna mengikuti GPS perangkat selama layar aktif.
 */
export function LabMapScreen() {
  const theme = useTheme();
  // Ambil daftar lab real-time dari Firestore dan pantau posisi GPS pengguna secara live.
  const { laboratories, loading, error, retry } = useLaboratories();
  const {
    position,
    permission,
    issue,
    loading: locationLoading,
    requestPermission,
    refresh,
    openSettings,
  } = useDevicePosition();

  // Simpan hanya ID lab terpilih agar objek selectedLaboratory selalu mengikuti pembaruan Firestore terbaru.
  const [selectedLabId, setSelectedLabId] = useState<string | null>(null);

  const selectedLaboratory = useMemo(
    () => laboratories.find((laboratory) => laboratory.id === selectedLabId) ?? null,
    [laboratories, selectedLabId]
  );

  // Callback stabil untuk pilihan marker dari LabMapView maupun saat menutup bottom sheet (null).
  const handleSelect = useCallback((laboratory: Laboratory | null) => {
    setSelectedLabId(laboratory?.id ?? null);
  }, []);

  const mapIssue = toMapIssue(permission, issue);

  // Eksekusi aksi pemulihan pada banner lokasi sesuai kendala: minta izin, buka pengaturan OS, atau refresh GPS.
  const handleIssueAction = () => {
    if (!mapIssue) return;
    if (mapIssue.kind === 'permission' && mapIssue.action === 'request') {
      void requestPermission();
      return;
    }
    if ('action' in mapIssue && mapIssue.action === 'settings') {
      void openSettings();
      return;
    }
    if (mapIssue.kind === 'mocked' || mapIssue.kind === 'timeout') {
      refresh();
    }
  };

  // Tentukan teks tombol aksi banner peringatan sesuai tindakan pemulihan yang tersedia.
  const issueActionLabel = (): string => {
    if (!mapIssue) return '';
    if (mapIssue.kind === 'permission' && mapIssue.action === 'request') {
      return 'Aktifkan';
    }
    if ('action' in mapIssue && mapIssue.action === 'settings') {
      return 'Pengaturan';
    }
    return 'Coba lagi';
  };

  // Browser web tidak mendukung pintasan buka Pengaturan OS, sehingga tombol pengaturan disembunyikan di web.
  const showIssueAction =
    Boolean(mapIssue) && !(Platform.OS === 'web' && mapIssue?.kind === 'permission' && mapIssue.action === 'settings');

  // Guard loading awal: tampilkan indikator muat penuh sampai data laboratorium pertama diterima.
  if (loading) {
    return (
      <TabScreen title="Peta Laboratorium">
        <View style={styles.centered}>
          <LoadingState label="Memuat laboratorium…" />
        </View>
      </TabScreen>
    );
  }

  return (
    <TabScreen title="Peta Laboratorium">
      <View style={styles.container}>
        {/* Banner peringatan lokasi (izin belum aktif, GPS mati, timeout, atau mock GPS) */}
        {mapIssue ? (
          <View style={[styles.banner, { backgroundColor: theme.warningSoft }]}>
            <Text style={[styles.bannerText, { color: theme.warning }]}>
              {ISSUE_COPY[mapIssue.kind]}
            </Text>
            {showIssueAction ? (
              <Pressable
                accessibilityRole="button"
                hitSlop={8}
                onPress={handleIssueAction}
                style={styles.bannerAction}>
                <Text style={[styles.bannerActionLabel, { color: theme.warning }]}>
                  {issueActionLabel()}
                </Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {/* Banner error saat listener Firestore laboratorium gagal memuat data */}
        {error ? (
          <View style={[styles.banner, { backgroundColor: theme.errorSoft }]}>
            <Text style={[styles.bannerText, { color: theme.error }]}>{error}</Text>
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              onPress={retry}
              style={styles.bannerAction}>
              <Text style={[styles.bannerActionLabel, { color: theme.error }]}>
                Muat ulang
              </Text>
            </Pressable>
          </View>
        ) : null}

        {/* Area peta interaktif beserta overlay status kosong dan indikator pembacaan GPS awal */}
        <View style={styles.mapWrap}>
          <LabMapView
            laboratories={laboratories}
            onSelectLaboratory={handleSelect}
            selectedLabId={selectedLabId}
            userPosition={position}
          />

          {/* Kartu informasi jika belum ada satu pun data laboratorium tersimpan di Firestore */}
          {!error && laboratories.length === 0 ? (
            <View style={styles.emptyOverlay} pointerEvents="box-none">
              <View
                style={[
                  styles.emptyCard,
                  Shadow.soft,
                  { backgroundColor: theme.surface },
                ]}>
                <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
                  Belum ada laboratorium
                </Text>
                <Text style={[styles.emptyBody, { color: theme.textSecondary }]}>
                  Titik laboratorium akan muncul otomatis setelah aslab menambahkan
                  data laboratorium.
                </Text>
                <AppButton label="Muat ulang" onPress={retry} variant="secondary" />
              </View>
            </View>
          ) : null}

          {/* Pil indikator ringan selama GPS mencari koordinat pertama tanpa memblokir interaksi peta */}
          {locationLoading && !position ? (
            <View style={styles.loadingOverlay} pointerEvents="none">
              <View style={styles.loadingPill}>
                <Text style={[styles.loadingText, { color: theme.onPrimary }]}>
                  Membaca lokasi…
                </Text>
              </View>
            </View>
          ) : null}
        </View>

        {/* Bottom sheet aktivitas praktikum (sesi berlangsung & berikutnya) untuk marker lab yang dipilih */}
        {selectedLaboratory ? (
          <LabActivitySheet
            laboratories={laboratories}
            laboratory={selectedLaboratory}
            onClose={() => handleSelect(null)}
          />
        ) : null}
      </View>
    </TabScreen>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centered: { flex: 1, justifyContent: 'center', padding: Spacing.three },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingVertical: Spacing.two,
    paddingHorizontal: Spacing.three,
  },
  bannerText: { ...Typography.caption, flex: 1 },
  bannerAction: { paddingVertical: Spacing.one },
  bannerActionLabel: { ...Typography.caption, fontWeight: '700' },
  mapWrap: { flex: 1, minHeight: 240 },
  emptyOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.three,
  },
  emptyCard: {
    width: '100%',
    maxWidth: 380,
    borderRadius: Radius.card,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  emptyTitle: { ...Typography.cardTitle },
  emptyBody: { ...Typography.body },
  loadingOverlay: {
    position: 'absolute',
    top: Spacing.three,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  loadingPill: {
    paddingVertical: Spacing.one,
    paddingHorizontal: Spacing.three,
    borderRadius: Radius.pill,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  loadingText: { ...Typography.caption, fontWeight: '600' },
});
