# PrakYuks

Aplikasi mobile manajemen praktikum dan presensi laboratorium berbasis **Expo / React Native**, **Firebase**, dan **Midtrans Sandbox**. Mendukung tiga peran — **Praktikan**, **Asisten Praktikum (Asprak)**, dan **Asisten Laboratorium (Aslab)** — dengan sinkronisasi data real-time, verifikasi lokasi & QR, pengajuan izin berbantuan AI, denda keterlambatan otomatis, dan notifikasi push.

## Fitur Utama

### Praktikan
- **Jadwal & Detail Sesi**: Melihat jadwal praktikum terdaftar dengan filter status, praktikum, dan rentang tanggal.
- **Presensi Geofence & QR**: Mencatat kehadiran pada sesi yang sedang dibuka melalui verifikasi radius GPS (Haversine) atau pemindaian kode QR dinamis; dicegah bila sudah hadir atau sedang memiliki pengajuan izin aktif.
- **Pengajuan Izin**: Mengajukan izin ketidakhadiran beserta alasan, melihat status keputusan, dan catatan dari Asprak.
- **Denda & Pembayaran**: Melihat tagihan denda keterlambatan otomatis serta melunasi denda melalui **Midtrans Sandbox** dan memantau riwayat pembayaran.
- **Peta Lab & Notifikasi**: Melihat peta interaktif lokasi laboratorium beserta sesi aktif/berikutnya, menerima push notification, dan membaca riwayatnya di kotak masuk notifikasi.

### Asisten Praktikum (Asprak)
- **Kelola Sesi & Cek Bentrok**: Membuat, mengubah, menghapus, membuka, dan menutup sesi praktikum dengan deteksi bentrok jadwal lintas praktikum serta penutupan otomatis untuk sesi lewat tanggal.
- **Presensi QR & Manual**: Menampilkan kode QR presensi yang berotasi otomatis, memantau rekap kehadiran & jarak lokasi secara real-time, serta mencatat kehadiran manual.
- **Tinjau Izin (AI-Assisted)**: Menyetujui atau menolak pengajuan izin dengan catatan; dilengkapi klasifikasi kualitas alasan on-device (*Positif / Netral / Negatif*) sebagai informasi pendukung saja.

### Asisten Laboratorium (Aslab)
- **Dashboard Operasional & Keuangan**: Ringkasan laboratorium, praktikum, kehadiran, serta status tagihan & pembayaran denda.
- **Kelola Ruang Lab & Kelas Praktikum**: CRUD ruang laboratorium (koordinat GPS, radius geofence, masa tenggang, nominal denda), CRUD kelas praktikum & peserta/Asprak, impor massal via CSV, serta transfer pengelolaan lab antar-Aslab.
- **Monitoring Denda & Pembayaran**: Memantau daftar denda dan transaksi pembayaran praktikan secara real-time beserta pencarian dan notifikasi pembayaran.

## Tech Stack

| Layer | Teknologi |
| --- | --- |
| Mobile Framework | Expo SDK 58, React Native 0.88, React 19, TypeScript (strict) |
| Navigasi | Expo Router (file-based routing di `src/app/`) |
| Autentikasi & Database | Firebase Authentication (Email/Password) & Cloud Firestore (`onSnapshot`) |
| Keamanan Data | Firestore Security Rules ([`firestore.rules`](./firestore.rules)) |
| Lokasi & Peta | `expo-location`, OpenStreetMap via `react-native-webview` |
| QR Code | `expo-camera`, `react-native-qrcode-svg` |
| Notifikasi | `expo-notifications` (FCM) + kotak masuk Firestore (`users/{uid}/notifications`) |
| Analisis Izin (On-Device) | `src/services/izinAnalyzer.ts` + `src/lib/model-edom/` |
| Payment Backend | Express + TypeScript, Firebase Admin SDK, Midtrans Snap Sandbox (Vercel) |
| Package Manager | `npm` (`package-lock.json`) |

## Struktur Proyek

```text
.
├── app.json / app.config.js       # Konfigurasi Expo & plugin native (FCM, lokasi, kamera)
├── eas.json                       # Profil EAS Build (development, preview APK, production)
├── firestore.rules                # Aturan keamanan Firestore (publish ke Firebase Console)
├── .env.example                   # Template variabel lingkungan aplikasi mobile
├── src/
│   ├── app/                       # Rute Expo Router
│   │   ├── (auth)/                # Login & registrasi (kode undangan Asprak/Aslab)
│   │   ├── praktikan/             # Tab jadwal, peta, riwayat, denda, profil, presensi & QR
│   │   ├── asisten/               # Tab jadwal, kelola sesi/kelas, peta, profil, QR & rekap
│   │   ├── aslab/                 # Dashboard, ruang lab, praktikum, bulk CSV, transfer, denda
│   │   ├── maps/                  # Rute peta laboratorium
│   │   └── notifications.tsx      # Kotak masuk notifikasi bersama
│   ├── components/                # Komponen UI reusable (ui, attendance, aslab, maps, profile)
│   ├── services/                  # Akses Firebase, presensi, izin, denda, pembayaran, push, AI
│   ├── hooks/                     # Custom hooks listener real-time Firestore & push notification
│   ├── lib/                       # Utilitas tanggal, rekap, keterlambatan, parser CSV, model AI
│   ├── store/                     # Auth context (`auth-context.tsx`)
│   ├── types/                     # Definisi tipe domain TypeScript
│   └── constants/                 # Token desain & tema (`theme.ts`)
├── backend/                       # Server Express + Midtrans Sandbox & webhook (Vercel)
└── scripts/                       # Utilitas seeding akun & data demo Firestore
```

> Path alias `@/*` merujuk ke `src/*`. Gunakan **`npm`** dan **`npx`** (bukan `bun`/`bunx`).

## Prasyarat

- **Node.js 20+** (LTS) dan **npm**
- Proyek **Firebase** (Authentication Email/Password + Cloud Firestore)
- Akun **Midtrans Sandbox** (untuk menguji pembayaran denda lewat `backend/`)
- Akun **Expo / EAS** (untuk build APK Android dan push notification FCM)

## Instalasi & Setup

### 1. Clone & Install Dependency

```bash
git clone https://github.com/hekalrapli/prak-ppk-mobile.git
cd prak-ppk-mobile
npm install

# Install dependency backend pembayaran (opsional jika memakai backend lokal)
cd backend && npm install && cd ..
```

### 2. Konfigurasi Variabel Lingkungan

**Aplikasi Mobile (`.env`):**

```bash
cp .env.example .env
```

Isi variabel berikut di `.env`:

```env
EXPO_PUBLIC_FIREBASE_API_KEY=
EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN=
EXPO_PUBLIC_FIREBASE_PROJECT_ID=
EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET=
EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=
EXPO_PUBLIC_FIREBASE_APP_ID=
EXPO_PUBLIC_PAYMENT_API_URL=https://<domain-backend-vercel-anda>
```

**Push Notification Android (`google-services.json`):**
- Letakkan file `google-services.json` dari Firebase Console di root proyek (sudah di-ignore Git), atau simpan sebagai secret/environment variable `GOOGLE_SERVICES_JSON` di EAS Cloud (dibaca otomatis oleh [`app.config.js`](./app.config.js)).

**Backend Pembayaran (`backend/.env`):**

```bash
cp backend/.env.example backend/.env
```

Isi `MIDTRANS_SERVER_KEY`, `MIDTRANS_SIGNATURE_SECRET_KEY`, `MIDTRANS_IS_PRODUCTION=false`, dan kredensial Firebase Admin SDK (`FIREBASE_SERVICE_ACCOUNT_JSON` atau `FIREBASE_SERVICE_ACCOUNT_PATH`). Panduan deploy Vercel tersedia di [`backend/README.md`](./backend/README.md).

### 3. Setup Firebase

Panduan rinci tersedia di [`FIREBASE_SETUP.md`](./FIREBASE_SETUP.md). Ringkasan langkah wajib:

1. Aktifkan **Authentication → Sign-in method → Email/Password**.
2. Buat **Cloud Firestore** dalam *production mode*.
3. Publikasikan isi [`firestore.rules`](./firestore.rules) ke **Firestore → Rules**.
4. Buat dokumen `config/registration` dengan field string:
   - `asistenCode` — kode undangan registrasi **Asprak**
   - `aslabCode` — kode undangan registrasi **Aslab**
5. Buat **single-field collection-group index** untuk field `date` pada collection group `sessions` (dibutuhkan fitur deteksi bentrok jadwal lintas praktikum).
6. *(Opsional)* Seed akun & data demo menggunakan service account Firebase Admin:
   ```bash
   npm run seed:dummy -- --key secrets/service-account.json
   npm run seed:demo -- --key secrets/service-account.json
   ```

### 4. Menjalankan Aplikasi (Development)

```bash
# Jalankan Expo dev server (bersihkan cache agar .env terbaca)
npx expo start -c

# Jalankan backend pembayaran secara lokal (opsional, port 4000)
cd backend && npm run dev
```

> Fitur kamera QR, lokasi GPS presisi, dan push notification FCM Android memerlukan **development build** atau **APK `preview`** (bukan Expo Go Android).

## Perintah Utama

| Perintah | Fungsi |
| --- | --- |
| `npx expo start -c` | Menjalankan dev server Expo dengan cache bersih |
| `npx expo lint` | Menjalankan ESLint (`eslint-config-expo`) |
| `npx tsc --noEmit` | Memeriksa tipe TypeScript |
| `npx expo-doctor` | Mendiagnosis kompatibilitas dependency & konfigurasi Expo |
| `npx expo install --fix` | Menyesuaikan versi paket dengan Expo SDK 58 |
| `npm run web` | Menjalankan target web |
| `cd backend && npm run typecheck` | Typecheck backend pembayaran |

> Jangan jalankan `npm run reset-project` karena akan menghapus/memindahkan kode aplikasi.

## Build APK & OTA Update (EAS)

Konfigurasi build tersedia di [`eas.json`](./eas.json) (profil `preview` menghasilkan file `.apk` siap pasang di Android tanpa Android Studio):

```bash
# Login ke akun Expo
npx eas-cli@latest login

# Build APK Android (channel preview)
npx eas-cli@latest build --platform android --profile preview

# Dorong pembaruan JS/UI (OTA) ke APK preview tanpa rebuild
npx eas-cli@latest update --platform android --channel preview --environment preview --message "ringkasan perubahan"
```

## Dokumentasi Terkait

- [`FIREBASE_SETUP.md`](./FIREBASE_SETUP.md) — Panduan lengkap konfigurasi Firebase & Security Rules.
- [`backend/README.md`](./backend/README.md) — Endpoint API & panduan deploy backend Midtrans di Vercel.
- [`PRD.md`](./PRD.md) — Spesifikasi kebutuhan produk & alur fitur.
- [`DESIGN.md`](./DESIGN.md) — Panduan desain UI, warna, dan komponen.

## Lisensi

Lihat [`LICENSE`](./LICENSE).
