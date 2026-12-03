import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { ConfirmModal } from '@/components/ui/confirm-modal';
import { DetailScreen } from '@/components/ui/detail-screen';
import { DraggableDetailSheet } from '@/components/ui/draggable-sheet';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState, LoadingState } from '@/components/ui/screen-state';
import { useToast } from '@/components/ui/toast-provider';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { useLaboratory } from '@/hooks/use-laboratories';
import { useTheme } from '@/hooks/use-theme';
import { deleteLaboratory } from '@/services/labService';
import { fetchUsersByIds } from '@/services/labTransferService';
import type { UserProfile } from '@/types/auth';

const EMPTY_PROFILES = new Map<string, UserProfile>();

export default function AslabLabDetailScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { showToast } = useToast();
  const { labId } = useLocalSearchParams<{ labId?: string }>();

  const { lab, loading, error, retry } = useLaboratory(labId);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [profilesState, setProfilesState] = useState<{
    key: string;
    profiles: Map<string, UserProfile>;
  } | null>(null);
  const busyRef = useRef(false);

  const managerUid = lab?.managedByAslabId?.trim() ?? '';

  useEffect(() => {
    if (!managerUid) {
      return;
    }

    let cancelled = false;
    void fetchUsersByIds([managerUid]).then((profiles) => {
      if (!cancelled) {
        setProfilesState({ key: managerUid, profiles });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [managerUid]);

  const profilesByUid = useMemo(
    () => (profilesState?.key === managerUid ? profilesState.profiles : EMPTY_PROFILES),
    [profilesState, managerUid]
  );
  const loadingManager = Boolean(managerUid) && profilesState?.key !== managerUid;

  const renderNotFound = () => (
    <DetailScreen title="Detail Lab Tempat">
      <View style={styles.fallback}>
        <EmptyState
          title="Lab tempat tidak ditemukan"
          description="Data lab tempat tidak tersedia atau sudah dihapus."
          actionLabel="Kembali ke Kelola"
          onAction={() => router.replace('/aslab/labs')}
        />
      </View>
    </DetailScreen>
  );

  if (!labId) {
    return renderNotFound();
  }

  if (loading) {
    return (
      <DetailScreen title="Detail Lab Tempat">
        <View style={styles.fallback}>
          <LoadingState label="Memuat detail lab tempat…" />
        </View>
      </DetailScreen>
    );
  }

  if (error) {
    return (
      <DetailScreen title="Detail Lab Tempat">
        <View style={styles.fallback}>
          <ErrorState message={error} onRetry={retry} />
        </View>
      </DetailScreen>
    );
  }

  if (!lab) {
    return renderNotFound();
  }

  const handleConfirmDelete = async () => {
    if (busyRef.current) {
      return;
    }

    busyRef.current = true;
    setDeleting(true);
    try {
      await deleteLaboratory(lab.id);
      setConfirmDelete(false);
      showToast('Lab tempat berhasil dihapus', 'success');
      router.replace('/aslab/labs');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal menghapus lab tempat.',
        'error'
      );
    } finally {
      busyRef.current = false;
      setDeleting(false);
    }
  };

  const managerProfile = managerUid ? profilesByUid.get(managerUid) : undefined;

  return (
    <DetailScreen title="Detail Lab Tempat">
      <DraggableDetailSheet enabled={!deleting}>
        <ScrollView style={styles.flex} contentContainerStyle={styles.content}>
          <View
            style={[
              styles.card,
              Shadow.soft,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}>
            <View style={[styles.typePill, { backgroundColor: theme.primarySoft }]}>
              <Text style={[styles.typePillText, { color: theme.primary }]}>
                Lab Tempat (Fisik & Geofence)
              </Text>
            </View>

            <Text style={[styles.title, { color: theme.textPrimary }]}>{lab.nama}</Text>

            <InfoRow label="Gedung / lokasi" value={lab.gedung.trim() || '—'} />
            <InfoRow
              label="Penanggung jawab"
              value={
                managerProfile
                  ? managerProfile.name
                  : managerUid
                    ? loadingManager
                      ? 'Memuat…'
                      : managerUid
                    : '—'
              }
            />
          </View>

          <View
            style={[
              styles.card,
              Shadow.soft,
              { backgroundColor: theme.surface, borderColor: theme.border },
            ]}>
            <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
              Koordinat & Cakupan Presensi
            </Text>
            <InfoRow label="Latitude" value={String(lab.latitude)} />
            <InfoRow label="Longitude" value={String(lab.longitude)} />
            <InfoRow label="Radius presensi" value={`${lab.radius_meter} meter`} />
          </View>

          <View style={[styles.infoBanner, { backgroundColor: theme.surfaceSubtle }]}>
            <Text style={[styles.infoBannerText, { color: theme.textSecondary }]}>
              Lab tempat ini dipakai oleh peta (Maps) dan dapat dipilih oleh Asprak pada
              saat membuat atau mengubah sesi praktikum. Pengaturan peserta, Asprak,
              batas keterlambatan, dan denda dikelola pada tab Lab Praktikum.
            </Text>
          </View>
        </ScrollView>

        <View style={[styles.footer, { borderTopColor: theme.border }]}>
          <View style={styles.footerRow}>
            <View style={styles.footerDeleteWrap}>
              <AppButton
                label="Hapus"
                variant="destructive"
                onPress={() => setConfirmDelete(true)}
                disabled={deleting}
                loading={deleting}
              />
            </View>
            <View style={styles.footerEditWrap}>
              <AppButton
                label="Ubah Lab Tempat"
                onPress={() =>
                  router.push({
                    pathname: '/aslab/labs/form',
                    params: { labId: lab.id },
                  })
                }
                disabled={deleting}
              />
            </View>
          </View>
        </View>
      </DraggableDetailSheet>

      <ConfirmModal
        visible={confirmDelete}
        destructive
        title="Hapus lab tempat?"
        message={`Hapus "${lab.nama}" secara permanen? Sesi yang tertaut ke ruangan ini tidak akan memiliki titik lokasi geofence sampai ditautkan ulang.`}
        confirmLabel={deleting ? 'Menghapus…' : 'Hapus'}
        onCancel={() => {
          if (!deleting) {
            setConfirmDelete(false);
          }
        }}
        onConfirm={handleConfirmDelete}
      />
    </DetailScreen>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  const theme = useTheme();

  return (
    <View style={styles.infoRow}>
      <Text style={[styles.infoLabel, { color: theme.textSecondary }]}>{label}</Text>
      <Text style={[styles.infoValue, { color: theme.textPrimary }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  fallback: { flex: 1, justifyContent: 'center', padding: Spacing.three },
  content: {
    padding: Spacing.three,
    paddingBottom: Spacing.four,
    gap: Spacing.three,
    maxWidth: 560,
    alignSelf: 'center',
    width: '100%',
  },
  card: {
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  typePill: {
    alignSelf: 'flex-start',
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.two,
    paddingVertical: 4,
  },
  typePillText: {
    ...Typography.caption,
    fontWeight: '700',
  },
  title: { ...Typography.screenTitle },
  sectionTitle: { ...Typography.sectionTitle },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: Spacing.two,
  },
  infoLabel: { ...Typography.body, flexShrink: 0 },
  infoValue: {
    ...Typography.bodyStrong,
    flex: 1,
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
  infoBanner: {
    borderRadius: Radius.lg,
    padding: Spacing.three,
  },
  infoBannerText: { ...Typography.caption, lineHeight: 18 },
  footer: {
    borderTopWidth: 1,
    padding: Spacing.three,
    alignItems: 'center',
  },
  footerRow: {
    width: '100%',
    maxWidth: 560,
    flexDirection: 'row',
    gap: Spacing.two,
  },
  footerDeleteWrap: { flex: 0.85 },
  footerEditWrap: { flex: 1.45 },
});
