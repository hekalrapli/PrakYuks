/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 3: LAYAR KHUSUS PRESENSI (GPS & QR)]
 * Peran File     : Halaman presensi terpisah dari detail sesi dengan 2 mode: Lokasi (GPS)
 *                  dan Pindai QR.
 * Alur Utama     :
 *   1. Subscribe detail sesi, laboratorium terkait, posisi GPS live, kehadiran, dan status izin.
 *   2. Jika izin berstatus pending/approved, tombol presensi dikunci & diarahkan ke tab Izin.
 *   3. Pada mode GPS, hitung jarak live Haversine vs radius_meter; tombol hanya aktif jika
 *      sesi open dan jarak <= radius_meter.
 *   4. Saat tombol ditekan, ambil ulang GPS segar (getCurrentCoordinates), validasi ulang
 *      radius, lalu panggil recordAttendance().
 * ============================================================================
 */
// src/app/praktikan/presence/[sessionId].tsx
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { AttendanceSuccessPanel } from '@/components/attendance/attendance-success-panel';
import { LocationStatusPanel } from '@/components/location/location-status-panel';
import { PresenceDistanceCard } from '@/components/location/presence-distance-card';
import { AppButton } from '@/components/ui/app-button';
import { DetailScreen } from '@/components/ui/detail-screen';
import { DraggableDetailSheet } from '@/components/ui/draggable-sheet';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState, LoadingState } from '@/components/ui/screen-state';
import {
  SegmentedControl,
  type SegmentOption,
} from '@/components/ui/segmented-control';
import { StatusBadge } from '@/components/ui/status-badge';
import { useToast } from '@/components/ui/toast-provider';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { useDevicePosition } from '@/hooks/use-device-position';
import { useLaboratories } from '@/hooks/use-laboratories';
import { useSessionAttendance } from '@/hooks/use-session-attendance';
import { useSessionDetail } from '@/hooks/use-session-detail';
import { useSessionLeave } from '@/hooks/use-session-leave';
import { useTheme } from '@/hooks/use-theme';
import { formatDistanceMeters } from '@/lib/format-distance';
import { getEffectiveSessionStatus } from '@/lib/session-date';
import { formatTimestampToTime } from '@/services/attendanceService';
import { formatRupiah } from '@/services/labService';
import { findLaboratoryForSession } from '@/services/laboratoryService';
import {
  distanceToLaboratory,
  getCurrentCoordinates,
  LocationServiceError,
  roundDistanceMeters,
} from '@/services/locationService';
import { useAuth } from '@/store/auth-context';

/**
 * FR-P1-02: layar presensi berbasis lokasi.
 *
 * Presensi hanya dapat dikirim bila keempat syarat terpenuhi:
 *   1. sesi berstatus `open`,
 *   2. perangkat berada dalam `radiusMeter` laboratorium,
 *   3. praktikan belum tercatat pada sesi ini,
 *   4. posisi berasal dari GPS asli (bukan mock) dan izin lokasi diberikan.
 *
 * Posisi dibaca ulang tepat sebelum menulis agar submit tidak memakai jarak
 * yang sudah kedaluwarsa saat pengguna berjalan keluar ruangan.
 */
export default function PraktikanPresenceScreen() {
  const theme = useTheme();
  const { showToast } = useToast();
  const { profile } = useAuth();
  const { sessionId, practicumId } = useLocalSearchParams<{
    sessionId: string;
    practicumId?: string;
  }>();

  // Langganan real-time detail sesi, daftar titik koordinat laboratorium, dan posisi GPS perangkat secara live.
  const { practicum, session, loading, error, retry } = useSessionDetail(
    practicumId,
    sessionId
  );
  const {
    laboratories,
    loading: laboratoriesLoading,
    error: laboratoriesError,
    retry: retryLaboratories,
  } = useLaboratories();
  const {
    position,
    permission,
    issue,
    loading: locationLoading,
    busy: permissionBusy,
    requestPermission,
    refresh,
    openSettings,
  } = useDevicePosition();

  // Langganan status kehadiran milik praktikan sendiri dan status pengajuan izin pada sesi ini (mutual exclusion).
  const {
    myRecord,
    loading: attendanceLoading,
    handleRecordAttendance,
  } = useSessionAttendance(practicumId ?? '', sessionId ?? '', {
    role: 'praktikan',
    userId: profile?.uid,
  });

  const { myLeaveRequest, loading: leaveLoading } = useSessionLeave({
    practicumId: practicumId ?? '',
    sessionId: sessionId ?? '',
    currentUserId: profile?.uid,
    isAsisten: false,
  });

  // Kunci alur presensi bila praktikan memiliki izin approved/pending agar tidak terjadi bentrok status hadir vs izin.
  const hasApprovedLeave = myLeaveRequest?.status === 'approved';
  const hasPendingLeave = myLeaveRequest?.status === 'pending';
  const leaveBlocked = hasApprovedLeave || hasPendingLeave;

  // State proses kirim presensi & pilihan metode verifikasi ('geofence' berbasis GPS atau 'qr' berbasis pemindai).
  const [submitting, setSubmitting] = useState(false);
  const [method, setMethod] = useState<'geofence' | 'qr'>('geofence');

  const methodOptions = useMemo<SegmentOption<'geofence' | 'qr'>[]>(
    () => [
      { value: 'geofence', label: 'Lokasi (GPS)' },
      { value: 'qr', label: 'Pindai QR' },
    ],
    []
  );

  // Cocokkan sesi dengan titik laboratorium lalu hitung jarak live Haversine (meter) antara GPS perangkat dan lab.
  const laboratory = useMemo(
    () => (session ? findLaboratoryForSession(laboratories, session) : null),
    [laboratories, session]
  );

  const distanceMeters = useMemo(
    () =>
      position && laboratory
        ? distanceToLaboratory(position, laboratory)
        : null,
    [position, laboratory]
  );

  // Evaluasi kelayakan geofence: titik lab valid, perangkat di dalam radius, selisih jarak keluar, dan kendala izin/GPS.
  const radiusMeters = laboratory?.radiusMeter ?? 0;
  const hasLaboratoryPoint = Boolean(laboratory) && radiusMeters > 0;
  const insideRadius =
    distanceMeters !== null && hasLaboratoryPoint && distanceMeters <= radiusMeters;
  const outOfRadiusBy =
    distanceMeters !== null && hasLaboratoryPoint && distanceMeters > radiusMeters
      ? distanceMeters - radiusMeters
      : 0;
  const locationBlocked = Boolean(issue) || permission !== 'granted';

  const renderFallback = () => (
    <DetailScreen title="Presensi Sesi">
      <View style={styles.fallback}>
        <EmptyState
          title="Sesi tidak ditemukan"
          description="Sesi yang Anda cari tidak tersedia. Kembali ke jadwal untuk memilih sesi lain."
          actionLabel="Kembali ke jadwal"
          onAction={() => router.replace('/praktikan')}
        />
      </View>
    </DetailScreen>
  );

  // Penjaga fase muat & otorisasi: tampilkan state fallback/loading/error dan alihkan keluar jika bukan peserta praktikum.
  if (!practicumId) {
    return renderFallback();
  }

  if (loading) {
    return (
      <DetailScreen title="Presensi Sesi">
        <View style={styles.fallback}>
          <LoadingState label="Memuat sesi…" />
        </View>
      </DetailScreen>
    );
  }

  if (error) {
    return (
      <DetailScreen title="Presensi Sesi">
        <View style={styles.fallback}>
          <ErrorState message={error} onRetry={retry} />
        </View>
      </DetailScreen>
    );
  }

  if (!practicum || !session) {
    return renderFallback();
  }

  if (!profile || !practicum.studentIds?.includes(profile.uid)) {
    return <Redirect href="/praktikan" />;
  }

  // Hitung status efektif sesi (memadukan status manual asisten dan apakah jadwal sesi sudah lewat tanggal).
  const effectiveStatus = getEffectiveSessionStatus(session);

  // Alur submit presensi GPS: validasi syarat bisnis -> ambil ulang GPS segar -> cek fake GPS & radius -> simpan ke Firestore.
  const handleSubmit = async () => {
    // Guard awal: cegah submit ganda serta pastikan sesi open, belum tercatat hadir, dan tidak diblokir izin.
    if (!profile || !laboratory || submitting) {
      return;
    }

    if (effectiveStatus !== 'open') {
      showToast('Sesi belum dibuka atau sudah ditutup.', 'error');
      return;
    }

    if (myRecord) {
      showToast('Kehadiran sudah dicatat sebelumnya.', 'error');
      return;
    }

    if (hasApprovedLeave) {
      showToast('Pengajuan izin Anda sudah disetujui sehingga tidak perlu presensi.', 'error');
      return;
    }

    if (hasPendingLeave) {
      showToast(
        'Presensi tidak tersedia selama pengajuan izin menunggu keputusan asisten.',
        'error'
      );
      return;
    }

    // Pastikan radius geofence laboratorium valid (> 0 m) sebelum meminta bacaan koordinat GPS.
    if (laboratory.radiusMeter <= 0) {
      showToast('Radius laboratorium belum diatur oleh asisten.', 'error');
      return;
    }

    // Kunci tombol lalu ambil ulang koordinat segar (timeout 12 detik) agar verifikasi memakai posisi terbaru.
    setSubmitting(true);
    try {
      // Baca ulang posisi: jarak yang tampil di layar bisa sudah berubah.
      const fresh = await getCurrentCoordinates({ timeoutMs: 12_000 });

      // Tolak presensi jika OS mendeteksi koordinat berasal dari aplikasi lokasi palsu (fake GPS).
      if (fresh.mocked) {
        throw new Error(
          'Lokasi palsu terdeteksi. Nonaktifkan fake GPS sebelum melakukan presensi.'
        );
      }

      // Hitung ulang jarak Haversine dari koordinat segar dan tolak bila pengguna sudah bergeser keluar radius lab.
      const freshDistance = distanceToLaboratory(fresh, laboratory);

      if (freshDistance > laboratory.radiusMeter) {
        throw new Error(
          `Anda berada ${formatDistanceMeters(
            freshDistance - laboratory.radiusMeter
          )} di luar radius laboratorium.`
        );
      }

      // Kirim presensi beserta bukti audit geofence (jarak dibulatkan, koordinat perangkat, dan status terverifikasi).
      const result = await handleRecordAttendance({
        praktikanId: profile.uid,
        praktikanName: profile.name,
        praktikanNim: profile.identifier,
        geofence: {
          distanceMeter: roundDistanceMeters(freshDistance),
          deviceLat: fresh.latitude,
          deviceLng: fresh.longitude,
          isLocationVerified: true,
        },
      });

      // Tampilkan toast ringkasan hasil presensi (termasuk info terlambat & denda bila ada), lalu kembali ke detail sesi.
      showToast(
        result.fineAmount && result.fineAmount > 0
          ? `Kehadiran dicatat (${result.recordedAtDisplay} WIB · terlambat +${result.lateMinutes} mnt). Tagihan denda ${formatRupiah(result.fineAmount)} diterbitkan.`
          : result.punctualityStatus === 'late' && result.lateMinutes > 0
            ? `Kehadiran dicatat pada pukul ${result.recordedAtDisplay} WIB (terlambat +${result.lateMinutes} mnt)`
            : `Kehadiran berhasil dicatat pada pukul ${result.recordedAtDisplay}`,
        'success'
      );
      router.replace({
        pathname: '/praktikan/session/[sessionId]',
        params: { sessionId: session.id, practicumId: practicum.id },
      });
    } catch (submitError) {
      // Tampilkan pesan kegagalan dan segarkan posisi GPS agar indikator jarak di layar kembali sinkron.
      const message =
        submitError instanceof LocationServiceError || submitError instanceof Error
          ? submitError.message
          : 'Gagal mencatat kehadiran.';
      showToast(message, 'error');
      refresh();
    } finally {
      // Lepas status submitting agar tombol dapat ditekan lagi bila terjadi kegagalan.
      setSubmitting(false);
    }
  };

  // Turunkan label & status disabled tombol GPS berdasarkan urutan prioritas penghalang dari tertinggi ke terendah.
  const buttonState = (): { label: string; disabled: boolean; loading: boolean } => {
    if (attendanceLoading || leaveLoading) {
      return { label: 'Memuat status presensi…', disabled: true, loading: false };
    }
    // Prioritas 1: Blokir jika praktikan sudah hadir atau sedang diblokir izin (approved/pending).
    if (myRecord) {
      return { label: 'Kehadiran sudah dicatat', disabled: true, loading: false };
    }
    if (hasApprovedLeave) {
      return { label: 'Izin Anda sudah diterima', disabled: true, loading: false };
    }
    if (hasPendingLeave) {
      return { label: 'Menunggu keputusan izin', disabled: true, loading: false };
    }
    // Prioritas 2: Blokir bila sesi belum dibuka atau sudah ditutup.
    if (effectiveStatus === 'upcoming') {
      return { label: 'Sesi belum dibuka', disabled: true, loading: false };
    }
    if (effectiveStatus === 'closed') {
      return { label: 'Sesi telah ditutup', disabled: true, loading: false };
    }
    // Prioritas 3: Blokir selama GPS/izin/titik lab belum siap, fake GPS terdeteksi, atau izin lokasi terblokir.
    if (locationLoading || permission === 'checking') {
      return { label: 'Membaca lokasi GPS…', disabled: true, loading: false };
    }
    if (issue === 'mocked') {
      return { label: 'Lokasi palsu terdeteksi', disabled: true, loading: false };
    }
    if (laboratoriesLoading && !hasLaboratoryPoint) {
      return { label: 'Memuat lokasi laboratorium…', disabled: true, loading: false };
    }
    if (!hasLaboratoryPoint) {
      return {
        label: 'Lokasi laboratorium belum diatur',
        disabled: true,
        loading: false,
      };
    }
    if (locationBlocked) {
      return { label: 'Izin lokasi diperlukan', disabled: true, loading: false };
    }
    if (!position) {
      return { label: 'Menunggu lokasi GPS…', disabled: true, loading: false };
    }
    // Prioritas 4: Aktifkan tombol hanya jika jarak live perangkat berada di dalam radius geofence lab.
    if (!insideRadius) {
      return { label: 'Di luar radius laboratorium', disabled: true, loading: false };
    }
    return { label: 'Catat kehadiran', disabled: false, loading: submitting };
  };

  const button = buttonState();

  return (
    <DetailScreen title="Presensi Sesi">
      <DraggableDetailSheet enabled={!submitting}>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
          {/* Ringkasan jadwal sesi, nama praktikum, kelas, ruangan, dan badge status efektif */}
          <View style={styles.summary}>
            <View style={styles.rowBetween}>
              <Text style={[styles.date, { color: theme.textSecondary }]}>
                {session.date} · {session.startTime}–{session.endTime} WIB
              </Text>
              <StatusBadge status={getEffectiveSessionStatus(session)} />
            </View>
            <Text style={[styles.title, { color: theme.textPrimary }]}>
              {practicum.name}
            </Text>
            <Text style={[styles.meta, { color: theme.textSecondary }]}>
              {practicum.className} · {session.room}
            </Text>
          </View>

          {/* Banner pemblokiran presensi saat praktikan memiliki izin pending atau approved */}
          {!myRecord && hasPendingLeave ? (
            <View
              accessibilityRole="alert"
              style={[styles.warning, { backgroundColor: theme.warningSoft }]}>
              <Text style={[styles.warningTitle, { color: theme.warning }]}>
                Menunggu keputusan izin
              </Text>
              <Text style={[styles.body, { color: theme.textSecondary }]}>
                Anda tidak dapat melakukan presensi selama pengajuan izin menunggu
                keputusan asisten. Tunggu keputusan atau batalkan pengajuan izin di
                tab Izin terlebih dahulu bila Anda hadir.
              </Text>
            </View>
          ) : null}

          {!myRecord && hasApprovedLeave ? (
            <View
              accessibilityRole="alert"
              style={[styles.warning, { backgroundColor: theme.successSoft }]}>
              <Text style={[styles.warningTitle, { color: theme.success }]}>
                Izin Anda sudah diterima
              </Text>
              <Text style={[styles.body, { color: theme.textSecondary }]}>
                Anda tidak perlu melakukan presensi karena pengajuan izin pada sesi
                ini telah disetujui asisten.
              </Text>
            </View>
          ) : null}

          {/* Pemilih metode verifikasi (Lokasi GPS vs Pindai QR) selama belum hadir & tidak diblokir izin */}
          {!myRecord && !leaveBlocked ? (
            <SegmentedControl<'geofence' | 'qr'>
              onChange={setMethod}
              options={methodOptions}
              value={method}
            />
          ) : null}

          {/* Konten utama: kartu geofence & jarak live (mode GPS / sudah hadir) atau instruksi pemindaian QR */}
          {method === 'geofence' || myRecord ? (
            <>
              <View
                style={[styles.infoCard, Shadow.soft, { backgroundColor: theme.surface }]}>
                <InfoRow label="Laboratorium" value={laboratory?.name ?? session.room} />
                <InfoRow label="Gedung" value={laboratory?.building || '—'} />
                <InfoRow
                  label="Radius presensi"
                  value={radiusMeters > 0 ? `${radiusMeters} m` : '—'}
                />
                {myRecord ? (
                  <InfoRow
                    label="Dicatat pukul"
                    value={`${formatTimestampToTime(myRecord.recordedAt)} WIB`}
                  />
                ) : null}
              </View>

              {!myRecord && laboratory ? (
                <PresenceDistanceCard
                  accuracyMeters={position?.accuracy ?? null}
                  distanceMeters={distanceMeters}
                  insideRadius={insideRadius}
                  loading={locationLoading || permissionBusy}
                  radiusMeters={radiusMeters}
                />
              ) : null}

              {!myRecord && outOfRadiusBy > 0 ? (
                <View
                  accessibilityRole="alert"
                  style={[styles.warning, { backgroundColor: theme.errorSoft }]}>
                  <Text style={[styles.warningTitle, { color: theme.error }]}>
                    Di luar jangkauan presensi
                  </Text>
                  <Text style={[styles.body, { color: theme.textSecondary }]}>
                    Anda berada {formatDistanceMeters(outOfRadiusBy)} di luar radius
                    laboratorium. Mendekat ke {laboratory?.name ?? 'laboratorium'} atau
                    gunakan tab Pindai QR.
                  </Text>
                </View>
              ) : null}

              {/* Panel panduan kendala lokasi (GPS mati, izin ditolak, timeout, mock) + tombol minta izin/Pengaturan */}
              {!myRecord && issue ? (
                <LocationStatusPanel
                  busy={locationLoading || permissionBusy}
                  onOpenSettings={Platform.OS === 'web' ? undefined : openSettings}
                  onRetry={refresh}
                  state={issue}
                />
              ) : !myRecord && permission === 'undetermined' ? (
                <LocationStatusPanel
                  busy={permissionBusy || locationLoading}
                  onRequestPermission={() => {
                    void requestPermission();
                  }}
                  state="undetermined"
                />
              ) : null}

              {!myRecord && !laboratoriesLoading && !hasLaboratoryPoint ? (
                <View
                  style={[styles.warning, { backgroundColor: theme.warningSoft }]}>
                  <Text style={[styles.warningTitle, { color: theme.warning }]}>
                    Titik laboratorium belum tersedia
                  </Text>
                  <Text style={[styles.body, { color: theme.textSecondary }]}>
                    {laboratoriesError
                      ? 'Data laboratorium gagal dimuat. Periksa koneksi lalu coba lagi.'
                      : `Sesi ini berlangsung di "${session.room}" tanpa titik koordinat laboratorium. Gunakan tab Pindai QR atau minta asisten mencatat kehadiran secara manual.`}
                  </Text>
                  {laboratoriesError ? (
                    <AppButton
                      label="Muat ulang laboratorium"
                      onPress={retryLaboratories}
                      variant="secondary"
                    />
                  ) : null}
                </View>
              ) : null}

              <Text style={[styles.footnote, { color: theme.textTertiary }]}>
                Presensi hanya dapat dilakukan satu kali per sesi dan divalidasi
                terhadap radius laboratorium.
              </Text>
            </>
          ) : (
            <View
              style={[
                styles.qrCard,
                Shadow.soft,
                { backgroundColor: theme.surface, borderColor: theme.border },
              ]}>
              <View
                style={[styles.qrIconWrap, { backgroundColor: theme.primarySoft }]}>
                <SymbolView
                  name={{
                    ios: 'qrcode.viewfinder',
                    android: 'qr_code_scanner',
                    web: 'qr_code_scanner',
                  }}
                  size={34}
                  tintColor={theme.primary}
                />
              </View>
              <Text style={[styles.qrTitle, { color: theme.textPrimary }]}>
                Presensi dengan Kode QR
              </Text>
              <Text style={[styles.qrBody, { color: theme.textSecondary }]}>
                Arahkan kamera ke kode QR dinamis yang ditampilkan asisten di ruang
                praktikum. Kode QR diperbarui otomatis secara berkala.
              </Text>
            </View>
          )}
        </ScrollView>

        <View style={[styles.footer, { borderTopColor: theme.border }]}>
          <View style={styles.footerContent}>
            {/* Aksi footer adaptif: panel sukses hadir -> arahkan ke tab Izin -> buka scanner QR -> submit presensi GPS */}
            {myRecord ? (
              <AttendanceSuccessPanel
                lateMinutes={myRecord.lateMinutes}
                method={myRecord.verificationMethod}
                recordedAt={formatTimestampToTime(myRecord.recordedAt)}
              />
            ) : hasPendingLeave ? (
              <AppButton
                label="Lihat status izin (Menunggu)"
                onPress={() =>
                  router.replace({
                    pathname: '/praktikan/session/[sessionId]',
                    params: {
                      sessionId: session.id,
                      practicumId: practicum.id,
                      tab: 'izin',
                    },
                  })
                }
                variant="secondary"
              />
            ) : hasApprovedLeave ? (
              <AppButton
                disabled
                label="Izin Anda sudah diterima"
                onPress={() => undefined}
                variant="secondary"
              />
            ) : method === 'qr' ? (
              <AppButton
                disabled={effectiveStatus !== 'open'}
                label={
                  effectiveStatus === 'open'
                    ? 'Buka Pemindai QR'
                    : effectiveStatus === 'upcoming'
                      ? 'Sesi belum dibuka'
                      : 'Sesi telah ditutup'
                }
                onPress={() =>
                  router.push({
                    pathname: '/praktikan/qr-scan/[sessionId]',
                    params: { sessionId: session.id, practicumId: practicum.id },
                  })
                }
              />
            ) : (
              <>
                <AppButton
                  disabled={button.disabled}
                  label={button.label}
                  loading={button.loading}
                  onPress={handleSubmit}
                />
                {submitting || permissionBusy ? (
                  <View style={styles.progressRow}>
                    <ActivityIndicator color={theme.textSecondary} />
                    <Text style={[styles.progressLabel, { color: theme.textSecondary }]}>
                      Memverifikasi posisi…
                    </Text>
                  </View>
                ) : null}
              </>
            )}
          </View>
        </View>
      </DraggableDetailSheet>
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
  fallback: { flex: 1, justifyContent: 'center', padding: Spacing.three },
  sheet: {
    flex: 1,
    marginTop: -Spacing.four,
    borderTopLeftRadius: Radius.sheet,
    borderTopRightRadius: Radius.sheet,
    overflow: 'hidden',
  },
  handle: {
    alignSelf: 'center',
    width: 44,
    height: 4,
    borderRadius: Radius.full,
    marginTop: Spacing.two,
  },
  scroll: { flex: 1 },
  content: {
    padding: Spacing.three,
    paddingBottom: Spacing.four,
    gap: Spacing.three,
    maxWidth: 560,
    alignSelf: 'center',
    width: '100%',
  },
  summary: { gap: Spacing.one },
  rowBetween: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: Spacing.two,
  },
  date: { ...Typography.caption, fontWeight: '600', flexShrink: 1 },
  title: { ...Typography.screenTitle },
  meta: { ...Typography.caption },
  infoCard: {
    borderRadius: Radius.card,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.three },
  infoLabel: { ...Typography.body },
  infoValue: { ...Typography.bodyStrong, flexShrink: 1, textAlign: 'right' },
  warning: {
    borderRadius: Radius.card,
    padding: Spacing.three,
    gap: Spacing.one,
  },
  warningTitle: { ...Typography.cardTitle },
  body: { ...Typography.body },
  footnote: { ...Typography.caption, textAlign: 'center' },
  qrCard: {
    borderRadius: Radius.card,
    borderWidth: 1,
    padding: Spacing.four,
    alignItems: 'center',
    gap: Spacing.two,
  },
  qrIconWrap: {
    width: 64,
    height: 64,
    borderRadius: Radius.xl,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: Spacing.one,
  },
  qrTitle: {
    ...Typography.sectionTitle,
    textAlign: 'center',
  },
  qrBody: {
    ...Typography.body,
    textAlign: 'center',
  },
  footer: {
    borderTopWidth: 1,
    padding: Spacing.three,
    alignItems: 'center',
  },
  footerContent: { width: '100%', maxWidth: 560, gap: Spacing.two },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.two,
  },
  progressLabel: { ...Typography.caption },
});
