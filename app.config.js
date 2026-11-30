// app.config.js
/**
 * Konfigurasi dinamis Expo.
 *
 * Meneruskan seluruh konfigurasi statis dari `app.json`, menyuntikkan
 * `google-services.json` dari EAS secret `GOOGLE_SERVICES_JSON` (fallback ke
 * `./google-services.json` saat lokal), dan mendaftarkan plugin `expo-notifications`.
 * Peta aplikasi menggunakan OpenStreetMap via WebView sehingga tidak memakai `react-native-maps`.
 */
const googleServicesFile =
  process.env.GOOGLE_SERVICES_JSON ?? './google-services.json';

module.exports = ({ config }) => ({
  ...config,
  android: {
    ...config.android,
    googleServicesFile,
  },
  plugins: [
    ...(config.plugins ?? []),
    [
      'expo-notifications',
      {
        icon: './assets/images/android-icon-monochrome.png',
        color: '#C9492B',
        defaultChannel: 'default',
      },
    ],
  ],
});
