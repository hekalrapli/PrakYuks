/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 7: EVENT-DRIVEN PUSH DISPATCHER (CLIENT)]
 * Peran File     : Mengirim notifikasi push berbasis peristiwa ke Expo Push API (batch per 100
 *                  token, timeout 10s, retry per-pesan jika HTTP 400 lintas build) sekaligus
 *                  menyimpan salinan ke kotak masuk users/{uid}/notifications.
 * Event Terdaftar: session_created, session_opened, schedule_modified, leave_submitted,
 *                  leave_decision (tanpa bocorkan reviewNote sebelum diklik), fine_created.
 * ============================================================================
 */
// src/services/pushDispatcher.ts
import { doc, getDoc } from 'firebase/firestore';

import { db } from './firebase';
import { persistInboxNotifications } from './inboxNotificationService';
import { formatRupiah } from './labService';
import {
  DEFAULT_NOTIFICATION_CHANNEL_ID,
  isValidExpoPushToken,
} from './notificationService';

export const EXPO_PUSH_ENDPOINT = 'https://exp.host/--/api/v2/push/send';
export const EXPO_PUSH_MAX_BATCH_SIZE = 100;
export const EXPO_PUSH_TIMEOUT_MS = 10_000;

export type PushEventType =
  | 'session_created'
  | 'session_opened'
  | 'schedule_modified'
  | 'leave_submitted'
  | 'leave_decision'
  | 'fine_created'
  | 'payment_success'
  | 'payment_failed';

export interface ExpoPushMessage {
  to: string;
  title: string;
  body: string;
  sound: 'default';
  channelId: string;
  priority: 'high';
  data: Record<string, string>;
}

export interface PushDispatchSummary {
  attempted: number;
  sent: number;
  failed: number;
  skippedNoToken: number;
  invalidTickets: number;
}

interface ExpoPushTicket {
  status?: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: {
    error?: string;
  };
}

interface ExpoPushApiResponse {
  data?: ExpoPushTicket[];
  errors?: { code?: string; message?: string }[];
}

/**
 * Mengambil token Expo Push yang valid dari koleksi `users/{uid}` untuk daftar UID.
 * - UID dideduplikasi sebelum membaca Firestore.
 * - Penerima tanpa token dilewati tanpa error.
 * - Token dideduplikasi global agar satu perangkat tidak menerima notifikasi ganda.
 */
async function resolveRecipientTokens(
  recipientUids: string[]
): Promise<{ tokens: string[]; skippedNoToken: number }> {
  // Hapus spasi kosong dan duplikat UID agar tiap dokumen user hanya dibaca satu kali dari Firestore.
  const uniqueUids = Array.from(
    new Set(recipientUids.map((uid) => uid.trim()).filter(Boolean))
  );

  if (uniqueUids.length === 0) {
    return { tokens: [], skippedNoToken: 0 };
  }

  // Ambil seluruh dokumen penerima secara paralel agar kegagalan pada satu UID tidak menghentikan yang lain.
  const results = await Promise.allSettled(
    uniqueUids.map((uid) => getDoc(doc(db, 'users', uid)))
  );

  const uniqueTokens = new Set<string>();
  let skippedNoToken = 0;

  // Saring token Expo yang valid dan deduplikasi global dengan Set agar satu perangkat tidak menerima push ganda.
  results.forEach((result, index) => {
    if (result.status !== 'fulfilled') {
      console.warn(
        `[PushDispatcher] Gagal membaca dokumen users/${uniqueUids[index]}:`,
        result.reason instanceof Error ? result.reason.message : result.reason
      );
      skippedNoToken += 1;
      return;
    }

    const snap = result.value;
    if (!snap.exists()) {
      skippedNoToken += 1;
      return;
    }

    const rawTokens = snap.data()?.fcm_tokens;
    const validTokens = Array.isArray(rawTokens)
      ? rawTokens.filter(isValidExpoPushToken)
      : [];

    if (validTokens.length === 0) {
      skippedNoToken += 1;
      return;
    }

    validTokens.forEach((token) => uniqueTokens.add(token));
  });

  return {
    tokens: Array.from(uniqueTokens),
    skippedNoToken,
  };
}

async function postExpoPushChunk(messages: ExpoPushMessage[]): Promise<{
  sent: number;
  failed: number;
  invalidTickets: number;
}> {
  // Pasang timeout 10 detik via AbortController agar request macet tidak menahan alur aplikasi.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), EXPO_PUSH_TIMEOUT_MS);

  try {
    // Kirim satu batch pesan (maks 100 token) ke Expo Push API menggunakan JSON array.
    const response = await fetch(EXPO_PUSH_ENDPOINT, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Accept-Encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(messages),
      signal: controller.signal,
    });

    if (!response.ok) {
      console.warn(
        `[PushDispatcher] Expo Push API merespons HTTP ${response.status}.`
      );
      // Bila batch >1 pesan gagal (mis. PUSH_TOO_MANY_EXPERIENCE_IDS lintas build),
      // kirim ulang satu per satu agar token usang tidak memblokir token yang valid.
      if (messages.length > 1) {
        const singles = await Promise.all(
          messages.map((single) => postExpoPushChunk([single]))
        );
        return singles.reduce(
          (acc, cur) => ({
            sent: acc.sent + cur.sent,
            failed: acc.failed + cur.failed,
            invalidTickets: acc.invalidTickets + cur.invalidTickets,
          }),
          { sent: 0, failed: 0, invalidTickets: 0 }
        );
      }
      return { sent: 0, failed: messages.length, invalidTickets: 0 };
    }

    const body = (await response.json().catch(() => null)) as
      | ExpoPushApiResponse
      | null;

    if (Array.isArray(body?.errors) && body.errors.length > 0) {
      console.warn('[PushDispatcher] Error tingkat request Expo Push API:', body.errors);
    }

    // Evaluasi setiap tiket respons dari Expo untuk menghitung pesan terkirim, gagal, dan token tidak valid.
    const tickets = Array.isArray(body?.data) ? body.data : [];
    if (tickets.length === 0) {
      return { sent: messages.length, failed: 0, invalidTickets: 0 };
    }

    let sent = 0;
    let failed = 0;
    let invalidTickets = 0;

    tickets.forEach((ticket, idx) => {
      if (ticket.status === 'ok') {
        sent += 1;
        return;
      }

      failed += 1;
      const errorCode = ticket.details?.error ?? 'unknown';
      if (
        errorCode === 'DeviceNotRegistered' ||
        errorCode === 'InvalidCredentials'
      ) {
        invalidTickets += 1;
      }
      console.warn(
        `[PushDispatcher] Tiket push gagal (index ${idx}, code=${errorCode}):`,
        ticket.message ?? 'Tanpa pesan detail'
      );
    });

    return { sent, failed, invalidTickets };
  } catch (error) {
    // Tangani timeout (AbortError) maupun error jaringan secara aman tanpa melempar exception.
    const isAbort =
      error instanceof Error && error.name === 'AbortError';
    console.warn(
      isAbort
        ? `[PushDispatcher] Permintaan ke Expo Push API melewati batas waktu ${EXPO_PUSH_TIMEOUT_MS}ms.`
        : '[PushDispatcher] Gagal mengirim batch ke Expo Push API:',
      isAbort ? '' : error instanceof Error ? error.message : error
    );
    return { sent: 0, failed: messages.length, invalidTickets: 0 };
  } finally {
    // Pastikan timer timeout selalu dibersihkan agar tidak membocorkan resource.
    clearTimeout(timer);
  }
}

/**
 * Mengirim push notification ke daftar UID penerima melalui Expo Push API.
 * Memecah permintaan per 100 pesan (batas Expo Push API) dengan timeout 10 detik.
 * Tidak pernah melempar error agar tidak mengganggu aksi bisnis utama.
 */
export async function dispatchExpoPushNotifications(params: {
  recipientUids: string[];
  title: string;
  body: string;
  data: Record<string, string>;
}): Promise<PushDispatchSummary> {
  const emptySummary: PushDispatchSummary = {
    attempted: 0,
    sent: 0,
    failed: 0,
    skippedNoToken: 0,
    invalidTickets: 0,
  };

  try {
    // Simpan juga ke kotak masuk in-app agar riwayat notifikasi selalu tercatat
    // meski penerima belum/tidak punya push token aktif.
    void persistInboxNotifications({
      recipientUids: params.recipientUids,
      type: params.data.type ?? 'general',
      title: params.title,
      body: params.body,
      data: params.data,
    }).catch(() => undefined);

    // Kumpulkan semua token perangkat aktif milik daftar UID penerima.
    const { tokens, skippedNoToken } = await resolveRecipientTokens(
      params.recipientUids
    );

    if (tokens.length === 0) {
      console.info(
        `[PushDispatcher] Tidak ada token valid untuk dikirim (skippedNoToken=${skippedNoToken}).`
      );
      return { ...emptySummary, skippedNoToken };
    }

    // Bentuk payload Expo Push berprioritas tinggi pada channel Android `default` dengan suara aktif.
    const messages: ExpoPushMessage[] = tokens.map((token) => ({
      to: token,
      title: params.title,
      body: params.body,
      sound: 'default',
      channelId: DEFAULT_NOTIFICATION_CHANNEL_ID,
      priority: 'high',
      data: params.data,
    }));

    let sent = 0;
    let failed = 0;
    let invalidTickets = 0;

    // Pecah daftar pesan menjadi potongan maksimal 100 item sesuai batas payload Expo Push API.
    for (
      let offset = 0;
      offset < messages.length;
      offset += EXPO_PUSH_MAX_BATCH_SIZE
    ) {
      const chunk = messages.slice(offset, offset + EXPO_PUSH_MAX_BATCH_SIZE);
      const chunkResult = await postExpoPushChunk(chunk);
      sent += chunkResult.sent;
      failed += chunkResult.failed;
      invalidTickets += chunkResult.invalidTickets;
    }

    const summary: PushDispatchSummary = {
      attempted: messages.length,
      sent,
      failed,
      skippedNoToken,
      invalidTickets,
    };
    console.info('[PushDispatcher] Ringkasan kirim:', summary);
    return summary;
  } catch (error) {
    console.warn(
      '[PushDispatcher] Kegagalan tak terduga saat dispatch notifikasi:',
      error instanceof Error ? error.message : error
    );
    return emptySummary;
  }
}

async function resolveSessionLocationLabel(
  practicumId: string,
  sessionId: string
): Promise<string> {
  try {
    // Baca dokumen sesi untuk mencari referensi `lab_id`/`labId` agar lokasi tampil lebih informatif.
    const sessionSnap = await getDoc(
      doc(db, 'practicums', practicumId, 'sessions', sessionId)
    );
    if (!sessionSnap.exists()) {
      return 'Laboratorium';
    }

    const sessionData = sessionSnap.data();
    const labId =
      typeof sessionData.lab_id === 'string' && sessionData.lab_id.trim()
        ? sessionData.lab_id.trim()
        : typeof sessionData.labId === 'string' && sessionData.labId.trim()
          ? sessionData.labId.trim()
          : '';

    // Prioritaskan nama laboratorium dari koleksi `laboratorium/{labId}`, lalu fallback ke field `room`.
    if (labId) {
      const labSnap = await getDoc(doc(db, 'laboratorium', labId)).catch(
        () => null
      );
      if (labSnap?.exists()) {
        const labData = labSnap.data();
        const labName =
          typeof labData.nama === 'string' && labData.nama.trim()
            ? labData.nama.trim()
            : typeof labData.name === 'string' && labData.name.trim()
              ? labData.name.trim()
              : '';
        if (labName) {
          return labName;
        }
      }
    }

    if (typeof sessionData.room === 'string' && sessionData.room.trim()) {
      return sessionData.room.trim();
    }
  } catch {
    // Fallback ke label default.
  }

  return 'Laboratorium';
}

function extractAssistantUids(practicumData: Record<string, unknown>): string[] {
  // Gabungkan UID asisten dari skema array `assistantIds` maupun field tunggal lama `assistantId` tanpa duplikat.
  const uids = new Set<string>();
  if (Array.isArray(practicumData.assistantIds)) {
    practicumData.assistantIds.forEach((uid: unknown) => {
      if (typeof uid === 'string' && uid.trim()) {
        uids.add(uid.trim());
      }
    });
  }
  if (typeof practicumData.assistantId === 'string' && practicumData.assistantId.trim()) {
    uids.add(practicumData.assistantId.trim());
  }
  return Array.from(uids);
}

/**
 * Event: Jadwal Sesi Baru Ditambahkan (`session_created`).
 * Penerima: seluruh praktikan peserta (`studentIds`) dan asisten pengampu (`assistantIds`/`assistantId`),
 * mengecualikan UID pemicu agar tidak mengirim notifikasi ke dirinya sendiri.
 */
export async function notifySessionCreated(params: {
  practicumId: string;
  sessionId: string;
  date: string;
  startTime: string;
  endTime: string;
  room: string;
  triggeredByUid?: string;
}): Promise<void> {
  try {
    // Ambil data praktikum untuk mengumpulkan seluruh praktikan dan asisten pengampu selain pembuat sesi.
    const practicumSnap = await getDoc(doc(db, 'practicums', params.practicumId));
    if (!practicumSnap.exists()) {
      return;
    }

    const practicumData = practicumSnap.data();
    const practicumName =
      typeof practicumData.name === 'string' && practicumData.name.trim()
        ? practicumData.name.trim()
        : 'Praktikum';
    const studentIds = Array.isArray(practicumData.studentIds)
      ? practicumData.studentIds.filter(
          (uid: unknown): uid is string => typeof uid === 'string'
        )
      : [];
    const assistantUids = extractAssistantUids(practicumData).filter(
      (uid) => uid !== params.triggeredByUid
    );

    const recipients = [...studentIds, ...assistantUids];

    if (recipients.length === 0) {
      return;
    }

    // Rangkai ringkasan tanggal, jam, dan ruangan lalu kirim push + kotak masuk bertipe `session_created`.
    const dateLabel = params.date.trim();
    const timeLabel =
      params.startTime.trim() && params.endTime.trim()
        ? ` (${params.startTime.trim()}–${params.endTime.trim()} WIB)`
        : '';
    const roomLabel = params.room.trim() ? ` di ${params.room.trim()}` : '';
    const scheduleDetail = dateLabel
      ? ` pada ${dateLabel}${timeLabel}${roomLabel}`
      : `${timeLabel}${roomLabel}`;

    await dispatchExpoPushNotifications({
      recipientUids: recipients,
      title: 'Jadwal Sesi Praktikum Baru',
      body: `Sesi baru ${practicumName} telah dijadwalkan${scheduleDetail}.`,
      data: {
        type: 'session_created',
        practicumId: params.practicumId,
        sessionId: params.sessionId,
      },
    });
  } catch (error) {
    console.warn(
      '[PushDispatcher] Gagal memproses notifikasi session_created:',
      error instanceof Error ? error.message : error
    );
  }
}

/**
 * FR-P2-02 Event 1: Sesi Praktikum Dibuka (`session_opened`).
 * Penerima: seluruh praktikan peserta pada `practicums/{practicumId}.studentIds`.
 */
export async function notifySessionOpened(
  practicumId: string,
  sessionId: string
): Promise<void> {
  try {
    // Ambil daftar praktikan peserta dari dokumen praktikum (asisten tidak perlu menerima notifikasi buka sesi).
    const practicumSnap = await getDoc(doc(db, 'practicums', practicumId));
    if (!practicumSnap.exists()) {
      return;
    }

    const practicumData = practicumSnap.data();
    const practicumName =
      typeof practicumData.name === 'string' && practicumData.name.trim()
        ? practicumData.name.trim()
        : 'Praktikum';
    const studentIds = Array.isArray(practicumData.studentIds)
      ? practicumData.studentIds.filter(
          (uid: unknown): uid is string => typeof uid === 'string'
        )
      : [];

    if (studentIds.length === 0) {
      return;
    }

    // Resolusi nama laboratorium/ruangan sesi lalu kirim notifikasi ajakan presensi ke seluruh praktikan.
    const locationLabel = await resolveSessionLocationLabel(
      practicumId,
      sessionId
    );

    await dispatchExpoPushNotifications({
      recipientUids: studentIds,
      title: 'Sesi Praktikum Dibuka!',
      body: `Sesi ${practicumName} di ${locationLabel} telah dibuka. Silakan lakukan presensi di lokasi.`,
      data: {
        type: 'session_opened',
        practicumId,
        sessionId,
      },
    });
  } catch (error) {
    console.warn(
      '[PushDispatcher] Gagal memproses notifikasi session_opened:',
      error instanceof Error ? error.message : error
    );
  }
}

/**
 * FR-P2-02 Event 2: Perubahan Jadwal Praktikum (`schedule_modified`).
 * Penerima: seluruh praktikan peserta (`studentIds`) dan asisten pengampu (`assistantId`),
 * mengecualikan UID pemicu agar tidak mengirim notifikasi ke dirinya sendiri.
 */
export async function notifyScheduleModified(
  practicumId: string,
  sessionId: string,
  triggeredByUid?: string
): Promise<void> {
  try {
    // Kumpulkan semua praktikan dan asisten terdampak, kecuali UID pelaku perubahan jadwal.
    const practicumSnap = await getDoc(doc(db, 'practicums', practicumId));
    if (!practicumSnap.exists()) {
      return;
    }

    const practicumData = practicumSnap.data();
    const practicumName =
      typeof practicumData.name === 'string' && practicumData.name.trim()
        ? practicumData.name.trim()
        : 'Praktikum';
    const studentIds = Array.isArray(practicumData.studentIds)
      ? practicumData.studentIds.filter(
          (uid: unknown): uid is string => typeof uid === 'string'
        )
      : [];
    const assistantUids = extractAssistantUids(practicumData).filter(
      (uid) => uid !== triggeredByUid
    );

    const recipients = [...studentIds, ...assistantUids];

    if (recipients.length === 0) {
      return;
    }

    // Kirim pemberitahuan perubahan jadwal beserta ID praktikum & sesi untuk deep link detail jadwal.
    await dispatchExpoPushNotifications({
      recipientUids: recipients,
      title: 'Perubahan Jadwal Praktikum',
      body: `Jadwal praktikum ${practicumName} mengalami perubahan. Periksa detail sesi terbaru.`,
      data: {
        type: 'schedule_modified',
        practicumId,
        sessionId,
      },
    });
  } catch (error) {
    console.warn(
      '[PushDispatcher] Gagal memproses notifikasi schedule_modified:',
      error instanceof Error ? error.message : error
    );
  }
}

/**
 * Event Pengajuan Izin Baru (`leave_submitted`).
 * Penerima: asisten pengampu (`assistantId`) dari `practicums/{practicumId}`.
 */
export async function notifyLeaveSubmitted(params: {
  practicumId: string;
  sessionId: string;
  praktikanName: string;
  praktikanNim?: string;
}): Promise<void> {
  try {
    // Cari daftar asisten pengampu dari dokumen praktikum agar pengajuan izin segera ditinjau.
    const { practicumId, sessionId, praktikanName, praktikanNim } = params;
    const practicumSnap = await getDoc(doc(db, 'practicums', practicumId));
    if (!practicumSnap.exists()) {
      return;
    }

    const practicumData = practicumSnap.data();
    const assistantUids = extractAssistantUids(practicumData);
    if (assistantUids.length === 0) {
      return;
    }

    // Format identitas praktikan (`Nama (NIM)` bila NIM ada) lalu kirim notifikasi `leave_submitted`.
    const practicumName =
      typeof practicumData.name === 'string' && practicumData.name.trim()
        ? practicumData.name.trim()
        : 'Praktikum';
    const cleanName = praktikanName.trim() || 'Praktikan';
    const cleanNim = praktikanNim?.trim();
    const studentLabel = cleanNim ? `${cleanName} (${cleanNim})` : cleanName;

    await dispatchExpoPushNotifications({
      recipientUids: assistantUids,
      title: 'Pengajuan Izin Baru',
      body: `${studentLabel} mengajukan izin untuk praktikum ${practicumName}. Ketuk notifikasi untuk meninjau.`,
      data: {
        type: 'leave_submitted',
        practicumId,
        sessionId,
      },
    });
  } catch (error) {
    console.warn(
      '[PushDispatcher] Gagal memproses notifikasi leave_submitted:',
      error instanceof Error ? error.message : error
    );
  }
}

/**
 * FR-P2-02 & FR-P2-05 Event 3: Status Pengajuan Izin (`leave_decision`).
 * Penerima: praktikan pengaju izin (`praktikanId`).
 * Catatan asisten sengaja tidak ditampilkan di teks notifikasi; praktikan
 * dapat mengetuk notifikasi untuk langsung membuka tab Izin dan membaca catatannya.
 */
export async function notifyLeaveDecision(params: {
  practicumId: string;
  sessionId: string;
  praktikanId: string;
  decision: 'approved' | 'rejected';
  reviewNote?: string;
}): Promise<void> {
  try {
    // Ambil nama praktikum untuk konteks pesan keputusan izin.
    const { practicumId, sessionId, praktikanId, decision } = params;
    const practicumSnap = await getDoc(doc(db, 'practicums', practicumId));
    const practicumData = practicumSnap.exists() ? practicumSnap.data() : null;
    const practicumName =
      typeof practicumData?.name === 'string' && practicumData.name.trim()
        ? practicumData.name.trim()
        : 'Praktikum';

    // Sengaja tidak menyertakan `reviewNote` di teks push demi privasi & ringkasnya banner; arahkan tap ke tab Izin.
    const statusLabel = decision === 'approved' ? 'Disetujui' : 'Ditolak';
    const body = `Pengajuan izin Anda untuk praktikum ${practicumName} telah ${statusLabel} oleh asisten. Ketuk untuk melihat detail dan catatan.`;

    await dispatchExpoPushNotifications({
      recipientUids: [praktikanId],
      title: 'Status Pengajuan Izin',
      body,
      data: {
        type: 'leave_decision',
        practicumId,
        sessionId,
        decision,
      },
    });
  } catch (error) {
    console.warn(
      '[PushDispatcher] Gagal memproses notifikasi leave_decision:',
      error instanceof Error ? error.message : error
    );
  }
}

/**
 * FR-S4-P3-03 Event 4: Tagihan Denda Keterlambatan Baru Dibuat (`fine_created`).
 * Dipicu saat presensi terlambat menghasilkan dokumen baru pada `fines/{fineId}`.
 */
export async function notifyFineCreated(params: {
  fineId: string;
  praktikanId: string;
  practicumName: string;
  sessionDate: string;
  amount: number;
}): Promise<void> {
  try {
    // Rangkai informasi praktikum, tanggal sesi, dan nominal denda Rupiah lalu kirim ke praktikan bersangkutan.
    const practicumName = params.practicumName.trim() || 'Praktikum';
    const dateSuffix = params.sessionDate.trim() ? ` (${params.sessionDate.trim()})` : '';

    await dispatchExpoPushNotifications({
      recipientUids: [params.praktikanId],
      title: 'Tagihan Denda Keterlambatan',
      body: `Anda tercatat terlambat pada ${practicumName}${dateSuffix}. Tagihan denda sebesar ${formatRupiah(params.amount)} telah dibuat.`,
      data: {
        type: 'fine_created',
        fineId: params.fineId,
      },
    });
  } catch (error) {
    console.warn(
      '[PushDispatcher] Gagal memproses notifikasi fine_created:',
      error instanceof Error ? error.message : error
    );
  }
}
