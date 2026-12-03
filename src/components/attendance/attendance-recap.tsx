import { useRouter } from 'expo-router';
import { useMemo } from 'react';

import { DraggableDetailSheet } from '@/components/ui/draggable-sheet';
import { useToast } from '@/components/ui/toast-provider';
import { useLaboratories } from '@/hooks/use-laboratories';
import { usePracticumParticipants } from '@/hooks/use-practicum-participants';
import { useSessionAttendance } from '@/hooks/use-session-attendance';
import { useSessionLeave } from '@/hooks/use-session-leave';
import { buildRecapEntries, type RecapEntry } from '@/lib/recap';
import { getEffectiveSessionStatus } from '@/lib/session-date';
import { recordManualAttendanceByAsprak } from '@/services/attendanceService';
import { formatRupiah } from '@/services/labService';
import { findLaboratoryForSession } from '@/services/laboratoryService';
import { isAssistantOfPracticum } from '@/services/scheduleService';
import { useAuth } from '@/store/auth-context';
import type { Practicum, Session } from '@/types/attendance';
import { SessionRecapList } from './session-recap-list';

interface AttendanceRecapProps {
  practicum: Practicum;
  session: Session;
}

export function AttendanceRecap({ practicum, session }: AttendanceRecapProps) {
  const router = useRouter();
  const { profile } = useAuth();
  const { showToast } = useToast();
  const attendance = useSessionAttendance(practicum.id, session.id, { role: 'asisten' });
  const leave = useSessionLeave({
    practicumId: practicum.id,
    sessionId: session.id,
    isAsisten: true,
    loadClassifications: false,
  });
  const labs = useLaboratories();
  const participantsState = usePracticumParticipants(practicum.studentIds, true);

  const laboratory = useMemo(
    () => findLaboratoryForSession(labs.laboratories, session),
    [labs.laboratories, session]
  );

  const entries = useMemo(
    () =>
      buildRecapEntries(attendance.records, leave.leaveRequests, {
        participants: participantsState.participants,
        studentIds: practicum.studentIds,
        radiusMeter: laboratory?.radiusMeter,
      }),
    [
      attendance.records,
      leave.leaveRequests,
      participantsState.participants,
      practicum.studentIds,
      laboratory?.radiusMeter,
    ]
  );

  const canManageSession =
    profile?.role === 'asisten' && isAssistantOfPracticum(practicum, profile.uid);
  const canManualAttend =
    canManageSession && getEffectiveSessionStatus(session) === 'open';

  const handleManualAttend = async (entry: RecapEntry) => {
    if (!profile?.uid) {
      return;
    }
    try {
      const result = await recordManualAttendanceByAsprak({
        practicumId: practicum.id,
        sessionId: session.id,
        praktikanId: entry.praktikanId,
        praktikanName: entry.name,
        praktikanNim: entry.identifier,
        assistantId: profile.uid,
      });
      showToast(
        result.fineAmount && result.fineAmount > 0
          ? `${entry.name} hadir manual (${result.recordedAtDisplay} WIB · terlambat +${result.lateMinutes} mnt · denda ${formatRupiah(result.fineAmount)})`
          : result.punctualityStatus === 'late' && result.lateMinutes > 0
            ? `${entry.name} tercatat hadir manual (${result.recordedAtDisplay} WIB · terlambat +${result.lateMinutes} mnt)`
            : `${entry.name} tercatat hadir manual (${result.recordedAtDisplay} WIB)`,
        'success'
      );
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : 'Gagal mencatat presensi manual.',
        'error'
      );
    }
  };

  return (
    <DraggableDetailSheet>
      <SessionRecapList
        practicum={practicum}
        session={session}
        entries={entries}
        laboratory={laboratory}
        canManualAttend={canManualAttend}
        onManualAttend={handleManualAttend}
        onShowQr={
          canManualAttend
            ? () =>
                router.push({
                  pathname: '/asisten/session/[sessionId]/qr',
                  params: {
                    sessionId: session.id,
                    practicumId: practicum.id,
                  },
                })
            : undefined
        }
        loading={
          attendance.loading ||
          leave.loading ||
          participantsState.loading ||
          labs.loading
        }
        error={
          attendance.error ??
          leave.error ??
          participantsState.error ??
          labs.error
        }
        onRetry={() => {
          attendance.retry();
          leave.retry();
          participantsState.retry();
          labs.retry();
        }}
      />
    </DraggableDetailSheet>
  );
}
