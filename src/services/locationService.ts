/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 3: ENGINE GEOLOCATION & RUMUS HAVERSINE]
 * Peran File     : Mengelola izin lokasi, cek GPS aktif, ambil koordinat live (expo-location),
 *                  dan menghitung jarak meter ke titik lab via calculateHaversineDistance().
 * Terhubung ke   : src/app/praktikan/presence/[sessionId].tsx, use-device-position.ts, Maps.
 * Alur Utama     :
 *   1. Cek izin foreground (getLocationPermissionState / requestLocationPermission).
 *   2. Cek layanan GPS perangkat (isLocationServicesEnabled); jika mati lempar LocationServiceError.
 *   3. Hitung jarak bola bumi (jari-jari 6.371.000 m) antara GPS HP & koordinat lab -> meter.
 *   4. isWithinRadius(jarak, radius_meter) menentukan apakah praktikan berada di dalam geofence.
 * Poin Dosen     : Error lokasi dibedakan berdasarkan kode (permission-denied, services-disabled,
 *                  timeout) agar UI bisa menampilkan tombol "Buka Pengaturan" yang sesuai.
 * ============================================================================
 */
// src/services/locationService.ts
import * as Location from 'expo-location';
import { Linking, Platform } from 'react-native';

import type {
  DevicePosition,
  GeoCoordinates,
  Laboratory,
  LocationIssue,
  LocationPermissionState,
} from '../types/location';

/**
 * FR-P1-01: satu pintu untuk semua akses lokasi.
 *
 * Komponen UI tidak boleh memanggil `expo-location` langsung. Semua kegagalan
 * (izin ditolak, GPS mati, timeout, lokasi palsu) dilempar sebagai
 * `LocationServiceError` dengan `issue` yang sudah siap dipetakan ke pesan UI,
 * sehingga layar tidak perlu menebak isi pesan error platform.
 */

// Konstanta radius bumi (WGS84 rata-rata), batas timeout GPS, dan ambang kelayakan cache lokasi terakhir.
const EARTH_RADIUS_METERS = 6_371_008.8;
const DEFAULT_TIMEOUT_MS = 15_000;
const LAST_KNOWN_MAX_AGE_MS = 60_000;
const LAST_KNOWN_REQUIRED_ACCURACY_METERS = 100;

// Error terstruktur dengan kode issue & flag settingsAvailable agar UI cukup memetakan ke banner/tombol Pengaturan.
export class LocationServiceError extends Error {
  readonly issue: LocationIssue;
  /** True bila pengguna dapat memperbaiki masalah ini lewat Pengaturan. */
  readonly settingsAvailable: boolean;

  constructor(issue: LocationIssue, message: string, settingsAvailable = false) {
    super(message);
    this.name = 'LocationServiceError';
    this.issue = issue;
    this.settingsAvailable = settingsAvailable;
  }
}

function toLocationServiceError(error: unknown): LocationServiceError {
  // Biarkan LocationServiceError apa adanya; bungkus error native lain menjadi 'unavailable' agar seragam.
  if (error instanceof LocationServiceError) {
    return error;
  }
  const message =
    error instanceof Error && error.message ? error.message : 'Lokasi tidak dapat dibaca.';
  return new LocationServiceError('unavailable', message);
}

function assertFiniteCoordinate(value: number, label: string): void {
  // Tolak NaN/Infinity lebih awal agar rumus Haversine tidak menghasilkan jarak yang menyesatkan.
  if (!Number.isFinite(value)) {
    throw new Error(`Koordinat ${label} tidak valid.`);
  }
}

/**
 * Jarak great-circle antara dua koordinat dalam meter (rumus Haversine).
 * Dipakai untuk membandingkan posisi perangkat dengan titik laboratorium.
 */
export function calculateHaversineDistance(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  // Langkah 1: Validasi seluruh koordinat input agar pasti berupa angka hingga (finite).
  assertFiniteCoordinate(lat1, 'latitude awal');
  assertFiniteCoordinate(lon1, 'longitude awal');
  assertFiniteCoordinate(lat2, 'latitude tujuan');
  assertFiniteCoordinate(lon2, 'longitude tujuan');

  // Langkah 2: Konversi selisih lintang & bujur dari derajat ke radian untuk trigonometri bola.
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const deltaLat = toRadians(lat2 - lat1);
  const deltaLon = toRadians(lon2 - lon1);

  // Langkah 3: Hitung komponen Haversine 'a' (kuadrat setengah tali busur sudut pusat dua titik).
  const a =
    Math.sin(deltaLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(deltaLon / 2) ** 2;

  // Langkah 4: Clamp 'a' ke [0, 1] untuk mencegah galat floating-point membuat Math.sqrt(1 - a) menjadi NaN.
  const clamped = Math.min(1, Math.max(0, a));
  const centralAngle = 2 * Math.atan2(Math.sqrt(clamped), Math.sqrt(1 - clamped));

  // Langkah 5: Kalikan sudut pusat (radian) dengan jari-jari bumi untuk jarak permukaan dalam meter.
  return EARTH_RADIUS_METERS * centralAngle;
}

/** Jarak perangkat ke titik laboratorium (meter). */
export function distanceToLaboratory(
  position: GeoCoordinates,
  laboratory: GeoCoordinates
): number {
  return calculateHaversineDistance(
    position.latitude,
    position.longitude,
    laboratory.latitude,
    laboratory.longitude
  );
}

/** Jarak dalam meter dibulatkan ke 1 desimal agar stabil saat ditampilkan. */
export function roundDistanceMeters(distance: number): number {
  return Math.round(distance * 10) / 10;
}

export function isWithinRadius(distanceMeters: number, radiusMeters: number): boolean {
  // Pastikan jarak valid (bukan NaN/Infinity) sebelum dibandingkan terhadap batas radius geofence.
  return Number.isFinite(distanceMeters) && distanceMeters <= radiusMeters;
}

/** Status izin foreground tanpa memunculkan dialog sistem. */
export async function getLocationPermissionState(): Promise<LocationPermissionState> {
  try {
    // Bedakan 'undetermined' (masih bisa munculkan dialog OS) dan 'denied' (ditolak permanen, harus ke Pengaturan).
    const response = await Location.getForegroundPermissionsAsync();
    if (response.granted) return 'granted';
    return response.canAskAgain ? 'undetermined' : 'denied';
  } catch (error) {
    throw toLocationServiceError(error);
  }
}

/**
 * Meminta izin lokasi foreground. Mengembalikan `false` (bukan melempar) bila
 * pengguna menolak, agar layar dapat menampilkan panduan tanpa crash.
 */
export async function requestLocationPermission(): Promise<boolean> {
  try {
    // Cek status izin terkini dulu agar tidak memicu dialog ulang jika sudah diizinkan atau ditolak permanen.
    const current = await Location.getForegroundPermissionsAsync();
    if (current.granted) return true;
    if (!current.canAskAgain) return false;

    // Minta izin foreground ke OS dan kembalikan boolean agar UI bisa menampilkan panduan tanpa crash.
    const response = await Location.requestForegroundPermissionsAsync();
    return response.granted;
  } catch (error) {
    throw toLocationServiceError(error);
  }
}

/** True bila layanan lokasi (GPS) perangkat aktif. */
export async function isLocationServicesEnabled(): Promise<boolean> {
  try {
    return await Location.hasServicesEnabledAsync();
  } catch (error) {
    throw toLocationServiceError(error);
  }
}

/** Membuka Pengaturan aplikasi; tidak tersedia di web (diatur lewat browser). */
export async function openDeviceSettings(): Promise<void> {
  // Lewati di web karena pengaturan izin lokasi browser tidak bisa dibuka secara programatis lewat Linking.
  if (Platform.OS === 'web') {
    return;
  }
  try {
    await Linking.openSettings();
  } catch {
    // Perangkat tanpa aplikasi Pengaturan (mis. emulator tertentu): abaikan.
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    // Pasang batas waktu agar pembacaan GPS tidak menggantung selamanya saat sinyal lemah/dalam ruangan.
    const timer = setTimeout(() => {
      reject(
        new LocationServiceError(
          'timeout',
          'GPS tidak merespons. Pastikan Anda berada di area terbuka lalu coba lagi.'
        )
      );
    }, timeoutMs);

    // Bersihkan timer begitu promise selesai atau gagal supaya tidak terjadi kebocoran timer.
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function mapPosition(location: Location.LocationObject): DevicePosition {
  // Normalisasi objek expo-location ke DevicePosition termasuk flag deteksi lokasi palsu (mocked).
  return {
    latitude: location.coords.latitude,
    longitude: location.coords.longitude,
    accuracy:
      typeof location.coords.accuracy === 'number' ? location.coords.accuracy : null,
    timestamp: location.timestamp,
    // `mocked` hanya ada di Android/iOS; di web nilainya undefined.
    mocked: location.mocked === true,
  };
}

/**
 * Membaca posisi perangkat saat ini.
 *
 * Urutan pemeriksaan: izin -> GPS aktif -> pembacaan dengan batas waktu.
 * Bila GPS lambat, posisi terakhir yang masih layak dipakai sebagai fallback
 * agar pengguna tidak menunggu tanpa kepastian.
 */
export async function getCurrentCoordinates(options?: {
  timeoutMs?: number;
  allowLastKnown?: boolean;
}): Promise<DevicePosition> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const allowLastKnown = options?.allowLastKnown ?? true;

  // Tahap 1: Pastikan izin lokasi foreground sudah granted; jika belum, lempar error dengan akses ke Pengaturan.
  let permission: LocationPermissionState;
  try {
    permission = await getLocationPermissionState();
  } catch (error) {
    throw toLocationServiceError(error);
  }

  if (permission !== 'granted') {
    throw new LocationServiceError(
      'permission-denied',
      'Akses lokasi belum diizinkan. Aktifkan izin lokasi untuk memverifikasi kehadiran.',
      true
    );
  }

  // Tahap 2: Cek apakah layanan GPS perangkat aktif (fallback true bila OS gagal dicek agar tetap mencoba baca).
  const servicesEnabled = await isLocationServicesEnabled().catch(() => true);
  if (!servicesEnabled) {
    throw new LocationServiceError(
      'services-disabled',
      'Layanan lokasi (GPS) sedang mati. Aktifkan lokasi perangkat lalu coba lagi.',
      true
    );
  }

  // Tahap 3: Minta koordinat GPS segar berakurasi tinggi yang dibatasi timeout.
  try {
    const location = await withTimeout(
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      timeoutMs
    );
    return mapPosition(location);
  } catch (error) {
    const mapped = toLocationServiceError(error);

    // Fallback: bila baca live gagal/timeout, coba pakai cache lokasi terakhir OS (usia <= 60 dtk & akurasi <= 100 m).
    if (allowLastKnown) {
      const lastKnown = await Location.getLastKnownPositionAsync({
        maxAge: LAST_KNOWN_MAX_AGE_MS,
        requiredAccuracy: LAST_KNOWN_REQUIRED_ACCURACY_METERS,
      }).catch(() => null);

      if (lastKnown) {
        return mapPosition(lastKnown);
      }
    }

    // Pertahankan kode 'timeout' agar UI menampilkan panduan sinyal GPS; selain itu samakan menjadi 'unavailable'.
    if (mapped.issue === 'timeout') {
      throw mapped;
    }
    throw new LocationServiceError(
      'unavailable',
      'Lokasi tidak dapat dibaca saat ini. Pastikan GPS aktif lalu coba lagi.',
      true
    );
  }
}

/**
 * Berlangganan perubahan posisi untuk pelacakan live (marker peta, indikator
 * jarak). Mengembalikan fungsi pembatalan; aman dipanggil walau langganan gagal.
 */
export async function watchPosition(
  onUpdate: (position: DevicePosition) => void,
  onError?: (error: LocationServiceError) => void
): Promise<() => void> {
  try {
    // Pantau perubahan lokasi secara berkala (minimal tiap 3 detik atau bergeser 5 meter) untuk pembaruan jarak live.
    const subscription = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.High,
        timeInterval: 3_000,
        distanceInterval: 5,
      },
      (location) => onUpdate(mapPosition(location))
    );

    return () => subscription.remove();
  } catch (error) {
    // Teruskan error terstruktur ke pemanggil dan kembalikan cleanup no-op agar aman dipanggil saat komponen unmount.
    onError?.(toLocationServiceError(error));
    return () => {};
  }
}

/** Jarak perangkat ke laboratorium, atau null bila radius lab belum diisi. */
export function getLaboratoryDistance(
  position: GeoCoordinates,
  laboratory: Laboratory
): number {
  return distanceToLaboratory(position, laboratory);
}
