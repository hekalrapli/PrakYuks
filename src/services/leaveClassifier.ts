/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 5: ADAPTER KLASIFIKASI AI (2 LAPIS)]
 * Peran File     : Menggabungkan analyzeIzinReason() (kategori utama alasan izin) dan
 *                  model-edom LinearSVC on-device (sinyal sentimen sekunder sentiment).
 * Poin Dosen     : Kenapa tidak model-edom saja? Karena kosakata model-edom dilatih dari
 *                  ulasan dosen EDOM sehingga kata seperti "sakit"/"dirawat" tidak dikenal;
 *                  kombinasi 2 lapis menjaga akurasi sekaligus tetap menjalankan LinearSVC.
 * ============================================================================
 */
// src/services/leaveClassifier.ts
import { LeaveClassification } from '../types/attendance';
import {
  createSentimentClassifier,
  EdomClassifyFn,
  EdomSentimentLabel,
} from '../lib/model-edom/sentiment';
import modelEdom from '../lib/model-edom/model';
import { analyzeIzinReason } from './izinAnalyzer';

export { LeaveClassification };

/** Kategori yang dikenali analyzer izin. */
export const LEAVE_CATEGORIES: readonly EdomSentimentLabel[] = ['positif', 'netral', 'negatif'];

/** Nama pipeline yang disimpan ke field `ai.model` di Firestore. */
export const LEAVE_MODEL_NAME = 'model-edom+izin-analyzer';

// Inferensi dijalankan on-device (pure JS, tanpa network call).
// Classifier dibuat satu kali lalu dipakai ulang (bobot model cukup besar).
let classifier: EdomClassifyFn | null = null;

function getClassifier(): EdomClassifyFn {
  // Lazy singleton: buat instance LinearSVC model-edom sekali saja saat pertama dipakai agar startup tetap ringan.
  if (!classifier) {
    classifier = createSentimentClassifier(modelEdom);
  }
  return classifier;
}

// exp() selalu > 0 untuk skor berhingga, sehingga total selalu > 0.
function toConfidence(scores: number[]): number {
  // Terapkan softmax stabil (geser dengan nilai max untuk cegah overflow) guna mengubah skor mentah LinearSVC menjadi probabilitas.
  const max = Math.max(...scores);
  const exps = scores.map((score) => Math.exp(score - max));
  const total = exps.reduce((sum, exp) => sum + exp, 0);
  // Ambil probabilitas kelas dengan skor tertinggi sebagai nilai confidence.
  const bestIndex = scores.indexOf(max);
  return exps[bestIndex] / total;
}

/**
 * Mengklasifikasikan alasan izin secara on-device.
 *
 * Kategori (`positif`/`netral`/`negatif`) ditentukan oleh analyzer izin
 * berbasis kata kunci (lihat izinAnalyzer.ts) karena kosakata model-edom
 * berasal dari review EDOM dan tidak mengenali istilah izin seperti "sakit",
 * "demam", "keluarga", atau "mager". Model-edom tetap dijalankan sebagai
 * sinyal sentimen sekunder yang disimpan di `ai.sentiment` (tidak ditampilkan).
 *
 * Kategori adalah informasi pendukung asisten, bukan vonis terima/tolak
 * (FR-18). Kegagalan tidak melempar error agar pengajuan izin tetap dapat
 * tersimpan.
 */
export async function classifyLeaveReason(reason: string): Promise<LeaveClassification> {
  const now = Date.now();
  const text = typeof reason === 'string' ? reason.trim() : '';

  // Guard input kosong: kembalikan status 'failed' secara aman tanpa melempar error (graceful fallback).
  if (!text) {
    return {
      category: 'Alasan kosong, tidak dapat diklasifikasikan',
      model: LEAVE_MODEL_NAME,
      classifiedAt: now,
      state: 'failed',
    };
  }

  try {
    // Lapis 1 (utama): tentukan kategori kualitas alasan & confidence melalui analyzer rule-based izinAnalyzer.
    const analysis = analyzeIzinReason(text);

    // Sinyal sentimen sekunder dari model-edom. Gagal di sini tidak
    // memengaruhi kategori izin.
    let sentiment: LeaveClassification['sentiment'];
    // Lapis 2 (sekunder): jalankan LinearSVC model-edom on-device dalam try/catch terpisah agar kegagalannya tidak merusak hasil Lapis 1.
    try {
      const result = getClassifier()(text);
      if (result.label && result.scores) {
        sentiment = {
          category: result.label,
          confidence: toConfidence(result.scores),
        };
      }
    } catch {
      sentiment = undefined;
    }

    // Gabungkan hasil kedua lapis; hanya sisipkan key sentiment bila tersedia agar dokumen aman disimpan ke Firestore.
    return {
      category: analysis.category,
      confidence: analysis.confidence,
      model: LEAVE_MODEL_NAME,
      // Jangan sertakan field undefined: Firestore menolak nilai undefined.
      ...(sentiment ? { sentiment } : {}),
      classifiedAt: now,
      state: 'success',
    };
  } catch {
    // Graceful fallback total: kegagalan pipeline AI tidak melempar exception agar alur tinjauan izin tidak terblokir.
    return {
      category: 'Gagal menjalankan analisis AI',
      model: LEAVE_MODEL_NAME,
      classifiedAt: Date.now(),
      state: 'failed',
    };
  }
}
