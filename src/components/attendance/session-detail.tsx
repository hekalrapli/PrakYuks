import { useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AsistenLeaveReviewPanel } from '@/components/leave/asisten-leave-review-panel';
import { LeaveRequestModal } from '@/components/leave/leave-request-modal';
import { LeaveStatusCard } from '@/components/leave/leave-status-card';
import { AppButton } from '@/components/ui/app-button';
import { ConfirmModal } from '@/components/ui/confirm-modal';
import { DraggableDetailSheet } from '@/components/ui/draggable-sheet';
import { EmptyState } from '@/components/ui/empty-state';
import { LoadingState } from '@/components/ui/screen-state';
import { SegmentedControl, SegmentOption } from '@/components/ui/segmented-control';
import { StatusBadge } from '@/components/ui/status-badge';
import { useToast } from '@/components/ui/toast-provider';
import { Radius, Shadow, Spacing, Typography } from '@/constants/theme';
import { useSessionAttendance } from '@/hooks/use-session-attendance';
import { useSessionLeave } from '@/hooks/use-session-leave';
import { useTheme } from '@/hooks/use-theme';
import { getEffectiveSessionStatus, isSessionOverdue } from '@/lib/session-date';
import { formatTimestampToTime } from '@/services/attendanceService';
import {
  closeSession,
  deleteSessionCascade,
  getSessionAttendanceCount,
  isAssistantOfPracticum,
  openSession,
} from '@/services/scheduleService';
import { useAuth } from '@/store/auth-context';
import type {
  LeaveStatus,
  Practicum,
  Session,
  SessionStatus,
  UserRole,
} from '@/types/attendance';
import { AttendanceSuccessPanel } from './attendance-success-panel';

interface SessionDetailProps {
  role: UserRole;
  practicum: Practicum;
  session: Session;
  initialTab?: SessionTab;
}

type SessionAction = 'open' | 'close';
export type SessionTab = 'ringkasan' | 'izin';

export function SessionDetail({
  role,
  practicum,
  session,
  initialTab,
}: SessionDetailProps) {
  const router = useRouter();
  const theme = useTheme();
  const { profile } = useAuth();
  const { showToast } = useToast();

  const isAsisten = role === 'asisten';
  const canManage = isAsisten && isAssistantOfPracticum(practicum, profile?.uid);
  const assistantName = practicum.assistantName ?? (isAsisten ? profile?.name : undefined);
  const effectiveStatus = getEffectiveSessionStatus(session);
  const wasAutoClosed =
    isSessionOverdue(session) || session.closedAt === 'Otomatis';

  const [tabSelection, setTabSelection] = useState<{
    source: SessionTab | undefined;
    value: SessionTab;
  }>({ source: initialTab, value: initialTab ?? 'ringkasan' });
  const activeTab: SessionTab =
    tabSelection.source === initialTab
      ? tabSelection.value
      : (initialTab ?? 'ringkasan');
  const setActiveTab = (next: SessionTab) => {
    setTabSelection({ source: initialTab, value: next });
  };
  const [pendingAction, setPendingAction] = useState<SessionAction | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isLeaveModalVisible, setIsLeaveModalVisible] = useState(false);
  const [deleteAttendanceCount, setDeleteAttendanceCount] = useState<number | null>(
    null
  );
  const [checkingDeleteSession, setCheckingDeleteSession] = useState(false);
  const [deletingSession, setDeletingSession] = useState(false);
  const savingRef = useRef(false);

  const {
    records,
    myRecord: attendanceRecord,
    loading: attendanceLoading,
    error: attendanceError,
    retry: retryAttendance,
  } = useSessionAttendance(practicum.id, session.id, { role, userId: profile?.uid });

  const {
    leaveRequests,
    myLeaveRequest,
    loading: leaveLoading,
    error: leaveError,
    retry: retryLeave,
    handleSubmitLeave,
    handleUpdateLeave,
    handleCancelLeave,
    handleClassifyLeave,
    handleDecideLeave,
  } = useSessionLeave({
    practicumId: practicum.id,
    sessionId: session.id,
    currentUserId: profile?.uid,
    isAsisten,
  });

  const pendingLeaveCount = leaveRequests.filter(
    (request) => request.status === 'pending'
  ).length;
  const totalParticipants = practicum.studentIds?.length ?? 0;

  const tabOptions: SegmentOption<SessionTab>[] = isAsisten
    ? [
        { value: 'ringkasan', label: 'Ringkasan' },
        { value: 'izin', label: 'Izin', count: pendingLeaveCount },
      ]
    : [
        { value: 'ringkasan', label: 'Ringkasan' },
        { value: 'izin', label: 'Izin', count: myLeaveRequest ? 1 : 0 },
      ];

  const visibleTab: SessionTab = activeTab;

  const handleConfirm = async () => {
    if (!pendingAction || savingRef.current) {
      return;
    }

    if (!canManage) {
      setPendingAction(null);
      showToast(
        'Tidak dapat mengelola sesi. Hanya asisten pengampu yang diizinkan.',
        'error'
      );
      return;
    }

    if (
      (pendingAction === 'open' && session.status !== 'upcoming') ||
      (pendingAction === 'close' && session.status !== 'open')
    ) {
      setPendingAction(null);
      showToast('Status sesi sudah berubah, periksa kembali.', 'error');
      return;
    }

    const action = pendingAction;
    savingRef.current = true;
    setIsSaving(true);

    try {
      if (action === 'open') {
        await openSession(practicum.id, session.id);
      } else {
        await closeSession(practicum.id, session.id);
      }
      showToast(
        action === 'open' ? 'Sesi berhasil dibuka' : 'Sesi berhasil ditutup',
        'success'
      );
      setPendingAction(null);
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Gagal mengubah status sesi.',
        'error'
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleRequestDeleteSession = async () => {
    if (!canManage || checkingDeleteSession || savingRef.current) {
      return;
    }

    setCheckingDeleteSession(true);
    try {
      const count = await getSessionAttendanceCount(practicum.id, session.id);
      setDeleteAttendanceCount(count);
    } catch (error) {
      showToast(
        error instanceof Error
          ? error.message
          : 'Gagal memeriksa data kehadiran sesi.',
        'error'
      );
    } finally {
      setCheckingDeleteSession(false);
    }
  };

  const handleConfirmDeleteSession = async () => {
    if (!canManage || savingRef.current) {
      return;
    }

    savingRef.current = true;
    setDeletingSession(true);
    try {
      await deleteSessionCascade(practicum.id, session.id);
      setDeleteAttendanceCount(null);
      showToast('Sesi berhasil dihapus', 'success');
      router.replace('/asisten');
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Gagal menghapus sesi.',
        'error'
      );
    } finally {
      savingRef.current = false;
      setDeletingSession(false);
    }
  };

  const confirmationCopy =
    pendingAction === 'open'
      ? {
          title: 'Buka sesi?',
          message: `Status ${practicum.name} pada ${session.date} akan berubah menjadi Dibuka.`,
          confirmLabel: 'Buka sesi',
        }
      : {
          title: 'Tutup sesi?',
          message: `Status ${practicum.name} pada ${session.date} akan berubah menjadi Ditutup dan tidak dapat dibuka kembali.`,
          confirmLabel: 'Tutup sesi',
        };

  const showFooter =
    visibleTab === 'ringkasan' && (!isAsisten || canManage);

  return (
    <View style={styles.container}>
      <DraggableDetailSheet>
        <View style={styles.tabsWrap}>
          <SegmentedControl<SessionTab>
            options={tabOptions}
            value={visibleTab}
            onChange={setActiveTab}
          />
        </View>

        {visibleTab === 'ringkasan' ? (
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
            <View style={styles.summary}>
              <View style={styles.rowBetween}>
                <Text style={[styles.date, { color: theme.textSecondary }]}>
                  {session.date}
                </Text>
                <StatusBadge status={effectiveStatus} />
              </View>
              <Text style={[styles.title, { color: theme.textPrimary }]}>
                {practicum.name}
              </Text>
              <Text style={[styles.time, { color: theme.textPrimary }]}>
                {session.startTime}–{session.endTime} WIB
              </Text>
              <Text style={[styles.meta, { color: theme.textSecondary }]}>
                {practicum.className} · {session.room}
              </Text>
            </View>

            <View
              style={[
                styles.infoCard,
                Shadow.soft,
                { backgroundColor: theme.surface },
              ]}>
              <DetailRow label="Asisten" value={assistantName ?? '—'} />
              <DetailRow label="Kelas" value={practicum.className} />
              <DetailRow label="Ruang" value={session.room} />
              {session.openedAt ? (
                <DetailRow label="Dibuka pukul" value={session.openedAt} />
              ) : null}
              {session.closedAt ? (
                <DetailRow label="Ditutup pukul" value={session.closedAt} />
              ) : null}
            </View>

            <StatusGuidance
              role={role}
              status={effectiveStatus}
              autoClosed={wasAutoClosed}
              openedAt={session.openedAt}
              closedAt={session.closedAt}
              hasAttended={Boolean(attendanceRecord)}
              leaveStatus={myLeaveRequest?.status}
            />

            {canManage ? (
              <View
                style={[
                  styles.infoCard,
                  Shadow.soft,
                  { backgroundColor: theme.surface, borderColor: theme.border, borderWidth: 1 },
                ]}>
                <Text style={[styles.manageHeading, { color: theme.textPrimary }]}>
                  Pengaturan Sesi
                </Text>
                <View style={styles.manageRow}>
                  {effectiveStatus !== 'closed' ? (
                    <View style={styles.manageBtnWrap}>
                      <AppButton
                        label="Ubah Jadwal"
                        variant="secondary"
                        onPress={() =>
                          router.push({
                            pathname: '/asisten/session/form',
                            params: {
                              practicumId: practicum.id,
                              sessionId: session.id,
                            },
                          })
                        }
                      />
                    </View>
                  ) : null}
                  <View style={styles.manageBtnWrap}>
                    <AppButton
                      label="Hapus Sesi"
                      variant="destructive"
                      loading={checkingDeleteSession || deletingSession}
                      onPress={handleRequestDeleteSession}
                    />
                  </View>
                </View>
              </View>
            ) : null}

            {attendanceError ? (
              <InlineError message={attendanceError} onRetry={retryAttendance} />
            ) : null}
            {leaveError ? <InlineError message={leaveError} onRetry={retryLeave} /> : null}
          </ScrollView>
        ) : null}

        {visibleTab === 'izin' ? (
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
            {leaveError ? <InlineError message={leaveError} onRetry={retryLeave} /> : null}

            {leaveLoading ? (
              <LoadingState label="Memuat pengajuan izin…" />
            ) : isAsisten ? (
              leaveRequests.length === 0 ? (
                <EmptyState
                  title="Belum ada pengajuan izin"
                  description="Pengajuan izin praktikan akan muncul di sini."
                />
              ) : (
                <AsistenLeaveReviewPanel
                  leaveRequests={leaveRequests}
                  canManage={canManage}
                  onDecide={async (praktikanId, decision, reviewNote) => {
                    if (!profile) return;
                    await handleDecideLeave(
                      praktikanId,
                      profile.uid,
                      decision,
                      reviewNote
                    );
                    showToast(
                      `Izin praktikan berhasil ${
                        decision === 'approved' ? 'diterima' : 'ditolak'
                      }`,
                      'success'
                    );
                  }}
                  onClassify={handleClassifyLeave}
                />
              )
            ) : myLeaveRequest ? (
              <LeaveStatusCard
                leaveRequest={myLeaveRequest}
                sessionTitle={practicum.name}
                onUpdateReason={async (newReason) => {
                  if (!profile) return;
                  await handleUpdateLeave(profile.uid, newReason);
                  showToast('Alasan izin berhasil diperbarui', 'success');
                }}
                onCancelLeave={async () => {
                  if (!profile) return;
                  try {
                    await handleCancelLeave(profile.uid);
                    showToast('Pengajuan izin berhasil dibatalkan', 'success');
                  } catch (error) {
                    showToast(
                      error instanceof Error ? error.message : 'Gagal membatalkan izin.',
                      'error'
                    );
                  }
                }}
              />
            ) : attendanceRecord ? (
              <EmptyState
                title="Kehadiran sudah tercatat"
                description="Anda sudah tercatat hadir pada sesi ini sehingga tidak perlu mengajukan izin."
              />
            ) : (
              <EmptyState
                title="Belum ada pengajuan izin"
                description={
                  effectiveStatus === 'closed'
                    ? 'Sesi sudah ditutup.'
                    : 'Ajukan izin bila berhalangan hadir.'
                }
                actionLabel={effectiveStatus === 'closed' ? undefined : 'Ajukan izin'}
                onAction={
                  effectiveStatus === 'closed'
                    ? undefined
                    : () => setIsLeaveModalVisible(true)
                }
              />
            )}
          </ScrollView>
        ) : null}

        {showFooter ? (
          <View style={[styles.footer, { borderTopColor: theme.border }]}>
            <View style={styles.footerContent}>
              {isAsisten ? (
                <View style={styles.actionStack}>
                  {canManage && effectiveStatus === 'upcoming' ? (
                    <AppButton
                      label="Buka sesi"
                      onPress={() => setPendingAction('open')}
                      loading={isSaving && pendingAction === 'open'}
                    />
                  ) : null}
                  {canManage && effectiveStatus === 'open' ? (
                    <>
                      <AppButton
                        label={
                          totalParticipants > 0
                            ? `Kelola Presensi (${records.length}/${totalParticipants})`
                            : 'Kelola Presensi'
                        }
                        onPress={() =>
                          router.push({
                            pathname: '/asisten/session/[sessionId]/recap',
                            params: {
                              sessionId: session.id,
                              practicumId: practicum.id,
                            },
                          })
                        }
                      />
                      <AppButton
                        label="Tutup sesi"
                        onPress={() => setPendingAction('close')}
                        variant="secondary"
                        loading={isSaving && pendingAction === 'close'}
                      />
                    </>
                  ) : null}
                  {canManage && effectiveStatus === 'closed' ? (
                    <AppButton
                      label="Lihat Rekap Kehadiran"
                      variant="secondary"
                      onPress={() =>
                        router.push({
                          pathname: '/asisten/session/[sessionId]/recap',
                          params: {
                            sessionId: session.id,
                            practicumId: practicum.id,
                          },
                        })
                      }
                    />
                  ) : null}
                </View>
              ) : (
                <>
                  {attendanceLoading || leaveLoading ? (
                    <AppButton
                      label="Memuat status presensi…"
                      onPress={() => undefined}
                      disabled
                    />
                  ) : null}

                  {!attendanceLoading && !leaveLoading && attendanceRecord ? (
                    <AttendanceSuccessPanel
                      lateMinutes={attendanceRecord.lateMinutes}
                      method={attendanceRecord.verificationMethod}
                      recordedAt={formatTimestampToTime(attendanceRecord.recordedAt)}
                    />
                  ) : null}

                  {!attendanceLoading &&
                  !leaveLoading &&
                  !attendanceRecord &&
                  myLeaveRequest?.status === 'approved' ? (
                    <AppButton
                      label="Izin Anda sudah diterima"
                      onPress={() => undefined}
                      disabled
                      variant="secondary"
                    />
                  ) : null}

                  {!attendanceLoading &&
                  !leaveLoading &&
                  !attendanceRecord &&
                  myLeaveRequest?.status === 'pending' ? (
                    <AppButton
                      label="Menunggu keputusan izin · Lihat"
                      onPress={() => setActiveTab('izin')}
                      variant="secondary"
                    />
                  ) : null}

                  {!attendanceLoading &&
                  !leaveLoading &&
                  !attendanceRecord &&
                  myLeaveRequest?.status !== 'approved' &&
                  myLeaveRequest?.status !== 'pending' &&
                  effectiveStatus === 'open' ? (
                    <AppButton
                      label="Buka Halaman Presensi"
                      onPress={() =>
                        router.push({
                          pathname: '/praktikan/presence/[sessionId]',
                          params: {
                            sessionId: session.id,
                            practicumId: practicum.id,
                          },
                        })
                      }
                    />
                  ) : null}

                  {!attendanceLoading &&
                  !leaveLoading &&
                  !attendanceRecord &&
                  myLeaveRequest?.status !== 'approved' &&
                  myLeaveRequest?.status !== 'pending' &&
                  effectiveStatus === 'upcoming' ? (
                    <AppButton
                      label="Presensi belum tersedia"
                      onPress={() => undefined}
                      disabled
                    />
                  ) : null}

                  {!attendanceLoading &&
                  !leaveLoading &&
                  !attendanceRecord &&
                  myLeaveRequest?.status !== 'approved' &&
                  myLeaveRequest?.status !== 'pending' &&
                  effectiveStatus === 'closed' ? (
                    <AppButton
                      label="Sesi telah ditutup"
                      onPress={() => undefined}
                      disabled
                    />
                  ) : null}
                </>
              )}
            </View>
          </View>
        ) : null}
      </DraggableDetailSheet>

      {!isAsisten && profile ? (
        <LeaveRequestModal
          visible={isLeaveModalVisible}
          sessionTitle={practicum.name}
          onClose={() => setIsLeaveModalVisible(false)}
          onSubmit={async (reason) => {
            await handleSubmitLeave({
              praktikanId: profile.uid,
              praktikanName: profile.name,
              praktikanNim: profile.identifier,
              reason,
            });
            showToast('Pengajuan izin berhasil dikirim', 'success');
          }}
        />
      ) : null}

      <ConfirmModal
        destructive={pendingAction === 'close'}
        message={confirmationCopy.message}
        onCancel={() => setPendingAction(null)}
        onConfirm={handleConfirm}
        confirmLabel={confirmationCopy.confirmLabel}
        title={confirmationCopy.title}
        visible={pendingAction !== null}
      />

      <ConfirmModal
        destructive
        title="Hapus sesi?"
        message={
          deleteAttendanceCount && deleteAttendanceCount > 0
            ? `PERINGATAN: Sesi ${practicum.name} (${session.date}) sudah memiliki ${deleteAttendanceCount} data kehadiran tercatat. Menghapus sesi ini akan ikut menghapus data kehadiran terkait secara permanen.`
            : `Sesi ${practicum.name} pada ${session.date} (${session.startTime}–${session.endTime}) akan dihapus secara permanen.`
        }
        confirmLabel={deletingSession ? 'Menghapus…' : 'Hapus sesi'}
        onCancel={() => {
          if (!deletingSession) {
            setDeleteAttendanceCount(null);
          }
        }}
        onConfirm={handleConfirmDeleteSession}
        visible={deleteAttendanceCount !== null}
      />
    </View>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  const theme = useTheme();

  return (
    <View style={styles.detailRow}>
      <Text style={[styles.detailLabel, { color: theme.textSecondary }]}>{label}</Text>
      <Text style={[styles.detailValue, { color: theme.textPrimary }]}>{value}</Text>
    </View>
  );
}

function InlineError({ message, onRetry }: { message: string; onRetry: () => void }) {
  const theme = useTheme();

  return (
    <View style={[styles.inlineError, { backgroundColor: theme.errorSoft }]}>
      <Text style={[styles.inlineErrorText, { color: theme.error }]}>{message}</Text>
      <Pressable accessibilityRole="button" hitSlop={8} onPress={onRetry}>
        <Text style={[styles.inlineErrorAction, { color: theme.error }]}>Coba lagi</Text>
      </Pressable>
    </View>
  );
}

function StatusGuidance({
  role,
  status,
  autoClosed,
  openedAt,
  closedAt,
  hasAttended,
  leaveStatus,
}: {
  role: UserRole;
  status: SessionStatus;
  autoClosed?: boolean;
  openedAt?: string;
  closedAt?: string;
  hasAttended: boolean;
  leaveStatus?: LeaveStatus;
}) {
  const theme = useTheme();

  if (role === 'praktikan' && !hasAttended && leaveStatus === 'pending' && status !== 'closed') {
    return (
      <View style={[styles.guidance, { backgroundColor: theme.warningSoft }]}>
        <Text style={[styles.guidanceTitle, { color: theme.warning }]}>
          Pengajuan izin sedang menunggu
        </Text>
        <Text style={[styles.body, { color: theme.textSecondary }]}>
          Presensi dinonaktifkan sementara hingga asisten memutuskan izin Anda. Bila Anda jadi hadir, batalkan pengajuan izin di tab Izin terlebih dahulu.
        </Text>
      </View>
    );
  }

  if (status === 'open') {
    return (
      <View style={[styles.guidance, { backgroundColor: theme.successSoft }]}>
        <Text style={[styles.guidanceTitle, { color: theme.success }]}>
          Sesi sedang dibuka
        </Text>
        <Text style={[styles.body, { color: theme.textSecondary }]}>
          {hasAttended
            ? `Kehadiran Anda sudah tercatat${openedAt ? ` pukul ${openedAt}` : ''}.`
            : 'Presensi tersedia sampai asisten menutup sesi.'}
        </Text>
      </View>
    );
  }

  if (status === 'closed') {
    const closeSuffix = autoClosed
      ? ' Ditutup otomatis karena tanggal jadwal telah lewat.'
      : closedAt
        ? ` Ditutup pukul ${closedAt}.`
        : '';

    return (
      <View style={[styles.guidance, { backgroundColor: theme.surfaceSubtle }]}>
        <Text style={[styles.guidanceTitle, { color: theme.textPrimary }]}>
          Sesi telah ditutup
        </Text>
        <Text style={[styles.body, { color: theme.textSecondary }]}>
          {hasAttended ? 'Kehadiran Anda tetap tercatat.' : 'Presensi tidak lagi diterima.'}
          {closeSuffix}
        </Text>
      </View>
    );
  }

  return (
    <View style={[styles.guidance, { backgroundColor: theme.surfaceSubtle }]}>
      <Text style={[styles.guidanceTitle, { color: theme.textPrimary }]}>
        Sesi belum dibuka
      </Text>
      <Text style={[styles.body, { color: theme.textSecondary }]}>
        {role === 'asisten'
          ? 'Buka sesi agar presensi dapat dicatat.'
          : 'Presensi tersedia setelah asisten membuka sesi.'}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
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
  tabsWrap: {
    paddingHorizontal: Spacing.three,
    paddingTop: Spacing.three,
    paddingBottom: Spacing.two,
    maxWidth: 560,
    alignSelf: 'center',
    width: '100%',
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
  time: { ...Typography.bodyStrong, fontVariant: ['tabular-nums'] },
  meta: { ...Typography.caption },
  infoCard: {
    borderRadius: Radius.card,
    padding: Spacing.three,
    gap: Spacing.two,
  },
  manageHeading: { ...Typography.cardTitle, marginBottom: Spacing.half },
  manageRow: { flexDirection: 'row', gap: Spacing.two },
  manageBtnWrap: { flex: 1 },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.three },
  detailLabel: { ...Typography.body },
  detailValue: {
    ...Typography.bodyStrong,
    flexShrink: 1,
    textAlign: 'right',
  },
  guidance: {
    borderRadius: Radius.card,
    padding: Spacing.four,
    gap: Spacing.two,
  },
  guidanceTitle: { ...Typography.sectionTitle },
  body: { ...Typography.body },
  inlineError: {
    borderRadius: Radius.lg,
    padding: Spacing.three,
    gap: Spacing.one,
  },
  inlineErrorText: { ...Typography.label, fontWeight: '400' },
  inlineErrorAction: { ...Typography.label },
  footer: {
    borderTopWidth: 1,
    padding: Spacing.three,
    alignItems: 'center',
  },
  footerContent: { width: '100%', maxWidth: 560, gap: Spacing.two },
  actionStack: { gap: Spacing.two },
});
