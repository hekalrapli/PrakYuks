// src/app/praktikan/fines/index.tsx
import { Redirect } from 'expo-router';

/**
 * Rute lama `/praktikan/fines` diarahkan langsung ke tab Denda agar
 * deep-link dan notifikasi tetap bekerja tanpa duplikasi layar.
 */
export default function PraktikanFinesRedirect() {
  return <Redirect href="/praktikan/denda" />;
}
