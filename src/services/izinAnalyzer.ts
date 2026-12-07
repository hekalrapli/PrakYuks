/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 5: LAYER 1 AI — ANALYZER ALASAN IZIN]
 * Peran File     : Menganalisis teks alasan izin secara on-device menggunakan kamus kata kunci
 *                  berbobot untuk mengklasifikasikan kualitas alasan: positif (kuat/darurat),
 *                  netral (umum/ambigu), atau negatif (indikasi menghindar/bolos).
 * Poin Dosen     : Hasil AI bersifat HANYA informasi pendukung ("Prediksi otomatis, bukan
 *                  keputusan") — tidak ada satu pun baris kode yang otomatis memutus izin.
 * ============================================================================
 */
// src/services/izinAnalyzer.ts
//
// Analisis alasan izin berbasis aturan kata kunci (rule-based NLP).
// Model-edom (sentimen review EDOM) tidak mengenali kosakata izin seperti
// "sakit", "demam", "keluarga", "mager", sehingga kategori izin ditentukan
// oleh analyzer ini. Model-edom tetap dijalankan sebagai sinyal sentimen
// sekunder di leaveClassifier.ts.
//
// Kategori (kualitas alasan izin, bukan nada review):
// - positif : alasan kuat, spesifik, dapat diverifikasi (sakit, rumah sakit,
//             keluarga meninggal, lomba/seminar resmi, bencana).
// - netral  : alasan umum/ambigu (keperluan/acara keluarga, urusan mendadak).
// - negatif : terindikasi menghindar/tidak serius (mager, malas, bolos,
//             nongkrong, main game, tidur, tidak mood).

export type IzinCategory = 'positif' | 'netral' | 'negatif';

export interface IzinAnalysis {
  category: IzinCategory;
  confidence: number;
  /** Kata/frasa kuat yang cocok (untuk audit/debug). */
  strongMatches: string[];
  /** Kata/frasa menghindar yang cocok (untuk audit/debug). */
  negativeMatches: string[];
}

// Normalisasi kata gaul/singkatan yang umum di alasan izin.
const SLANG_EXPANSIONS: Record<string, string> = {
  mager: 'malas',
  males: 'malas',
  mls: 'malas',
  mlas: 'malas',
  ogah: 'malas',
  ga: 'tidak',
  gak: 'tidak',
  gk: 'tidak',
  nggak: 'tidak',
  enggak: 'tidak',
  tdk: 'tidak',
  gpp: 'tidak apa apa',
  gapapa: 'tidak apa apa',
  dateng: 'datang',
  skit: 'sakit',
  skt: 'sakit',
  sakitt: 'sakit',
  rmh: 'rumah',
  rs: 'rumah sakit',
  ortu: 'orang tua',
  nyokap: 'orang tua',
  bokap: 'orang tua',
  kluarga: 'keluarga',
  kelg: 'keluarga',
  klg: 'keluarga',
  acr: 'acara',
  krn: 'karena',
  karna: 'karena',
  dgn: 'dengan',
  yg: 'yang',
  utk: 'untuk',
  udh: 'sudah',
  udah: 'sudah',
  sdh: 'sudah',
  jg: 'juga',
  aja: 'saja',
  bgt: 'banget',
  mabar: 'main game',
  nongkrong: 'nongkrong',
  kopdar: 'nongkrong',
  ngopi: 'nongkrong',
  healing: 'liburan',
  jalan2: 'jalan jalan',
  turing: 'jalan jalan',
  gamed: 'main game',
  gaming: 'main game',
};

// Frasa alasan kuat (spesifik & dapat diverifikasi).
const STRONG_PHRASES = [
  // Kesehatan
  'sakit',
  'demam',
  'panas',
  'flu',
  'batuk',
  'pilek',
  'pusing',
  'mual',
  'muntah',
  'diare',
  'tipus',
  'tipes',
  'dbd',
  'demam berdarah',
  'rumah sakit',
  'rawat inap',
  'opname',
  'operasi',
  'dokter',
  'klinik',
  'puskesmas',
  'kecelakaan',
  'patah',
  'luka',
  'hamil',
  'melahirkan',
  'keguguran',
  'covid',
  'isolasi',
  'karantina',
  'vaksin',
  'infus',
  'rawat',
  // Keluarga & keadaan darurat
  'meninggal',
  'wafat',
  'duka',
  'pemakaman',
  'jenazah',
  'menjenguk',
  'mendampingi',
  'rumah duka',
  'banjir',
  'kebakaran',
  'gempa',
  'bencana',
  'evakuasi',
  'musibah',
  // Akademik/resmi
  'lomba',
  'kompetisi',
  'olimpiade',
  'seminar',
  'konferensi',
  'workshop',
  'dinas',
  'tugas kampus',
  'mewakili kampus',
  'delegasi',
  'sidang',
  'yudisium',
  'ujian susulan',
  'kegiatan wajib kampus',
] as const;

// Frasa terindikasi menghindar / tidak serius.
const NEGATIVE_PHRASES = [
  'malas',
  'bolos',
  'nongkrong',
  'main game',
  'game',
  'mabar',
  'tidur',
  'ketiduran',
  'kesiangan',
  'telat bangun',
  'tidak mood',
  'mood',
  'skip',
  'nanti saja',
  'tidak niat',
  'lelah',
  'capek',
  'kantuk',
  'ngantuk',
  'bosan',
  'jenuh',
  'jalan jalan',
  'liburan',
  'nonton',
  'bioskop',
  'konser',
  'kencan',
  'pacar',
  'gebetan',
] as const;

// Frasa netral/umum (hanya menaikkan keyakinan kategori netral).
const NEUTRAL_PHRASES = [
  'keperluan',
  'urusan',
  'kegiatan',
  'acara',
  'kepentingan',
  'pribadi',
  'keluarga',
  'mendadak',
  'izin',
  'tanggungan',
] as const;

function normalizeText(text: string): string {
  // Seragamkan teks: huruf kecil, buang tanda baca, pangkas huruf berulang berlebihan,
  // lalu ekspansi kata gaul/singkatan lewat kamus SLANG_EXPANSIONS.
  const words = text
    .toLowerCase()
    // buang tanda baca & karakter non-alfanumerik
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    // rapikan huruf berulang berlebihan (mis. "sakittt" -> "sakit")
    .map((word) => word.replace(/([a-z])\1{2,}/g, '$1'))
    .map((word) => SLANG_EXPANSIONS[word] ?? word)
    .join(' ');

  // ganti frasa multi-kata hasil ekspansi (mis. "rs" -> "rumah sakit")
  // Bungkus dengan spasi di awal & akhir agar pencocokan frasa memakai batas kata utuh (mencegah false positive substring).
  return ` ${words.replace(/\s+/g, ' ').trim()} `;
}

function countMatches(paddedText: string, phrases: readonly string[]): string[] {
  // Cocokkan frasa kamus pada batas kata utuh (` ${phrase} `) dan deduplikasi via Set agar tiap frasa dihitung sekali.
  const matches: string[] = [];
  const seen = new Set<string>();

  for (const phrase of phrases) {
    if (paddedText.includes(` ${phrase} `) && !seen.has(phrase)) {
      seen.add(phrase);
      matches.push(phrase);
    }
  }

  return matches;
}

function clampConfidence(value: number): number {
  // Batasi skor keyakinan di rentang [0.40, 0.95] (2 desimal) agar prediksi rule-based tidak mengklaim kepastian 100%.
  return Math.min(0.95, Math.max(0.4, Math.round(value * 100) / 100));
}

/**
 * Menganalisis alasan izin menjadi kategori positif/netral/negatif.
 * Deterministik: alasan yang sama selalu menghasilkan kategori yang sama.
 *
 * Aturan keputusan:
 * - Ada kata kuat tanpa kata menghindar  -> positif
 * - Ada kata menghindar tanpa kata kuat  -> negatif
 * - Keduanya muncul (campuran)           -> netral
 * - Tidak ada yang cocok                 -> netral (ambigu)
 */
export function analyzeIzinReason(reason: string): IzinAnalysis {
  // Langkah 1: Normalisasi teks alasan mentah agar variasi ejaan, tanda baca, dan slang terbaca konsisten.
  const text = normalizeText(reason);

  // Langkah 2: Cocokkan teks ke tiga kamus berbobot (kuat/darurat, negatif/menghindar, dan netral/umum).
  const strongMatches = countMatches(text, STRONG_PHRASES);
  const negativeMatches = countMatches(text, NEGATIVE_PHRASES);
  const neutralMatches = countMatches(text, NEUTRAL_PHRASES);

  // Langkah 3a: Hanya frasa kuat yang cocok -> kategori 'positif'; confidence mulai 0.70 dan naik +0.05 per kecocokan tambahan.
  if (strongMatches.length > 0 && negativeMatches.length === 0) {
    return {
      category: 'positif',
      confidence: clampConfidence(0.7 + 0.05 * (strongMatches.length - 1)),
      strongMatches,
      negativeMatches,
    };
  }

  // Langkah 3b: Hanya frasa menghindar yang cocok -> kategori 'negatif'; confidence dasar 0.72 + 0.05 per frasa tambahan.
  if (negativeMatches.length > 0 && strongMatches.length === 0) {
    return {
      category: 'negatif',
      confidence: clampConfidence(0.72 + 0.05 * (negativeMatches.length - 1)),
      strongMatches,
      negativeMatches,
    };
  }

  // Langkah 3c: Sinyal kuat & negatif muncul bersamaan -> turunkan ke 'netral' (0.50) agar Asprak meninjau manual.
  if (strongMatches.length > 0 && negativeMatches.length > 0) {
    // Alasan campuran (mis. menyebut sakit tetapi juga mager) -> ambigu.
    return { category: 'netral', confidence: 0.5, strongMatches, negativeMatches };
  }

  // Langkah 3d: Tidak ada sinyal kuat/negatif -> fallback 'netral'; confidence 0.55 jika ada kata umum, atau 0.45 jika ambigu.
  return {
    category: 'netral',
    confidence: neutralMatches.length > 0 ? 0.55 : 0.45,
    strongMatches,
    negativeMatches,
  };
}
