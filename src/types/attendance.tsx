// src/types/attendance.tsx
import type { FieldValue, Timestamp } from 'firebase/firestore';

export type UserRole = 'praktikan' | 'asisten' | 'aslab';
export type SessionStatus = 'upcoming' | 'open' | 'closed';
export type AttendanceStatus = 'present';
export type PunctualityStatus = 'on_time' | 'late';
export type AttendanceVerificationMethod = 'geofence' | 'qr' | 'manual';
export type LeaveStatus = 'pending' | 'approved' | 'rejected';
export type FineStatus = 'unpaid' | 'pending' | 'success' | 'failed';
export type PaymentTransactionStatus = 'pending' | 'success' | 'failed';
export type FirestoreTimestamp =
  | Timestamp
  | FieldValue
  | Date
  | number
  | string
  | { seconds: number; nanoseconds?: number }
  | null;

export interface LeaveClassification {
  category: string; // kategori izin: positif / netral / negatif
  confidence?: number; // 0..1
  model: string; // nama pipeline klasifikasi
  classifiedAt: number; // epoch ms
  state: 'success' | 'failed' | 'timeout';
  /** Sinyal sentimen sekunder dari model-edom (tidak ditampilkan di UI). */
  sentiment?: {
    category: string;
    confidence?: number;
  };
}

export interface LeaveRequest {
  id?: string; // UID praktikan (ID dokumen di Firestore)
  praktikanId: string;
  praktikanName: string;
  praktikanNim: string;
  reason: string;
  status: LeaveStatus;
  ai?: LeaveClassification;
  createdAt: FirestoreTimestamp;
  decidedBy?: string;
  decidedAt?: FirestoreTimestamp;
  reviewNote?: string;
  sessionId?: string;
  practicumId?: string;
  practicumName?: string;
  sessionDate?: string;
}

export interface AttendanceGeofence {
  /** Jarak perangkat ke titik laboratorium saat presensi (meter). */
  distanceMeter: number;
  deviceLat: number;
  deviceLng: number;
  /** true bila koordinat lolos verifikasi radius di sisi klien. */
  isLocationVerified: boolean;
}

export interface AttendanceQrVerification {
  /** Token acak aktif hasil pindai QR sesi. */
  token: string;
}

export interface AttendanceDoc {
  id?: string; // UID praktikan
  praktikanId: string;
  praktikanName: string;
  praktikanNim: string;
  status: AttendanceStatus;
  /** Status ketepatan waktu (FR-S4-P2-03); tidak pernah diubah oleh pembayaran denda. */
  punctualityStatus?: PunctualityStatus;
  /** Jumlah menit keterlambatan (0 bila tepat waktu). */
  lateMinutes?: number;
  recordedAt: FirestoreTimestamp;
  sessionId?: string;
  practicumId?: string;
  practicumName?: string;
  sessionDate?: string;
  /** Metode verifikasi presensi; kosong untuk presensi lama sebelum Sprint 3. */
  verificationMethod?: AttendanceVerificationMethod;
  /** Token QR tervalidasi (hanya terisi bila `verificationMethod === 'qr'`). */
  qrToken?: string;
  /** UID asisten yang mencatat presensi manual (hanya terisi bila `verificationMethod === 'manual'`). */
  recordedBy?: string;
  /** Jejak audit geofence; kosong untuk presensi lama atau verifikasi QR. */
  distanceMeter?: number;
  deviceLat?: number;
  deviceLng?: number;
  isLocationVerified?: boolean;
}

export interface LabPolicy {
  radiusMeter: number;
  gracePeriodMinutes: number;
  lateFineAmount: number;
}

export interface Practicum {
  id: string;
  courseName: string;
  name: string;
  className: string;
  /** Primary assistant UID for backwards compatibility (`assistantIds[0] ?? ''`). */
  assistantId: string;
  /** Multi-Asprak UID list (`assistantIds`). */
  assistantIds: string[];
  /** Nama asisten didenormalisasi agar praktikan dapat menampilkannya. */
  assistantName?: string;
  studentIds: string[];
  /** Optional default Lab Tempat ID. */
  labId?: string;
  managedByAslabId?: string;
  gracePeriodMinutes: number;
  lateFineAmount: number;
  createdAt?: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

export interface Session {
  id: string;
  practicumId: string;
  practicumName?: string;
  date: string;
  startTime: string;
  endTime: string;
  room: string;
  lab_id?: string;
  status: SessionStatus;
  /** Referensi laboratorium untuk validasi geofence (FR-P1-02). */
  labId?: string;
  openedAt?: string;
  closedAt?: string;
}

export interface SessionConflict {
  sessionId: string;
  practicumId: string;
  practicumName: string;
  date: string;
  startTime: string;
  endTime: string;
  room: string;
  labId?: string;
  status: SessionStatus;
}

/** Lab Tempat (lokasi fisik & radius geofence pada koleksi `laboratorium`). */
export interface Laboratory {
  id: string;
  nama: string;
  gedung: string;
  latitude: number;
  longitude: number;
  radius_meter: number;
  managedByAslabId: string;
  updated_at: FirestoreTimestamp;
}

export type BulkInsertKind = 'labs' | 'praktikan' | 'asprak';
export type BulkRowDecision = 'pending' | 'accepted' | 'denied';

export interface BulkLabRowData {
  nama: string;
  kelas: string;
  grace_period_minutes: string;
  late_fine_amount: string;
}

export interface BulkMemberRowData {
  identifier: string; // NIM untuk praktikan, NIP untuk asprak
  email: string;
  nama: string;
}

export interface BulkRowItem<T = BulkLabRowData | BulkMemberRowData> {
  rowId: string;
  rowNumber: number;
  data: T;
  decision: BulkRowDecision;
  errors: Partial<Record<keyof T & string, string>>;
  matchedUserId?: string;
  statusNote?: string;
}

export type BulkParseResult<T> =
  | {
      ok: true;
      fileName: string;
      headers: string[];
      rows: BulkRowItem<T>[];
    }
  | {
      ok: false;
      error: string;
      expectedColumns: string[];
    };

/** Tagihan denda keterlambatan (ID deterministik: `<sessionId>_<praktikanId>`). */
export interface FineDoc {
  id: string;
  praktikanId: string;
  praktikanName: string;
  praktikanNim: string;
  practicumId: string;
  practicumName: string;
  sessionId: string;
  sessionDate: string;
  labId: string;
  labName: string;
  attendanceId: string;
  lateMinutes: number;
  gracePeriodMinutes: number;
  amount: number;
  status: FineStatus;
  latestOrderId?: string;
  createdAt: FirestoreTimestamp;
  paidAt?: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}

/** Catatan transaksi pembayaran Midtrans (ditulis eksklusif oleh Backend Admin SDK). */
export interface PaymentTransactionDoc {
  orderId: string;
  fineId: string;
  praktikanId: string;
  praktikanName: string;
  praktikanNim: string;
  practicumId: string;
  practicumName: string;
  sessionId: string;
  sessionDate: string;
  amount: number;
  status: PaymentTransactionStatus;
  paymentType?: string;
  snapToken?: string;
  redirectUrl?: string;
  gatewayTransactionId?: string;
  gatewayStatus?: string;
  fineCreatedAt: FirestoreTimestamp;
  createdAt: FirestoreTimestamp;
  paidAt?: FirestoreTimestamp;
  updatedAt?: FirestoreTimestamp;
}
