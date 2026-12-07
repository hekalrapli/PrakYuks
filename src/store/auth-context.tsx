/*
 * ============================================================================
 * [PANDUAN BELAJAR 1-ON-1 — DOMAIN 1: AUTENTIKASI & SESI PENGGUNA]
 * Peran File     : Context global (AuthProvider, useAuth) yang menjaga status
 *                  login Firebase Auth dan profil real-time users/{uid}.
 * Terhubung ke   : src/app/_layout.tsx (root), src/services/auth.ts,
 *                  src/services/notificationService.ts.
 * Alur Utama     :
 *   1. onAuthStateChanged(auth) memantau login/logout & memulihkan sesi dari AsyncStorage.
 *   2. Saat user login, membuka onSnapshot(doc(db, 'users', uid)) untuk baca role
 *      (praktikan / asisten / aslab) secara real-time.
 *   3. Memanggil registerUserPushNotifications(uid) untuk simpan fcm_tokens.
 *   4. Saat logout(), menghapus push token dulu (unregisterUserPushToken) lalu signOut.
 * Poin Dosen     : Kenapa sesi tetap aktif saat aplikasi ditutup? Karena Firebase Auth
 *                  memakai getReactNativePersistence(AsyncStorage) di src/services/firebase.ts.
 * ============================================================================
 */
import { onAuthStateChanged, type User } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import React, {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

import { registerUser, loginUser, logoutUser, RegisterInput } from '../services/auth';
import { auth, db } from '../services/firebase';
import {
  registerUserPushNotifications,
  subscribePushTokenRefresh,
  unregisterUserPushToken,
} from '../services/notificationService';
import { UserProfile } from '../types/auth';

interface AuthContextValue {
  /** Akun Firebase Auth yang sedang login, null jika belum login. */
  user: User | null;
  /** Profil `users/{uid}`; null saat belum login atau dokumen belum tersedia. */
  profile: UserProfile | null;
  /** True selama status auth pertama kali masih diproses. */
  initializing: boolean;
  /** True selama profil pengguna yang login masih dimuat. */
  profileLoading: boolean;
  register: (input: RegisterInput) => Promise<UserProfile>;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  // State sesi global: akun Auth, profil Firestore, loading awal app, dan loading baca profil.
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);

  // Pantau perubahan status login Firebase Auth dan sinkronkan dokumen profil users/{uid} secara real-time.
  useEffect(() => {
    let unsubscribeProfile: (() => void) | undefined;

    const unsubscribeAuth = onAuthStateChanged(auth, (nextUser) => {
      // Lepas listener profil akun lama dulu agar tidak bocor memori atau tertukar saat ganti akun.
      unsubscribeProfile?.();
      unsubscribeProfile = undefined;

      setUser(nextUser);
      setProfile(null);

      // Guard: jika belum login / baru logout, hentikan fase loading agar router mengarahkan ke layar login.
      if (!nextUser) {
        setProfileLoading(false);
        setInitializing(false);
        return;
      }

      setProfileLoading(true);

      // Buka listener real-time ke users/{uid} supaya perubahan role, nama, atau fcm_tokens langsung aktif.
      unsubscribeProfile = onSnapshot(
        doc(db, 'users', nextUser.uid),
        (snapshot) => {
          // Guard: akun Auth ada tetapi dokumen profil Firestore belum tersedia (mis. registrasi belum tuntas).
          if (!snapshot.exists()) {
            setProfile(null);
            setProfileLoading(false);
            setInitializing(false);
            return;
          }

          // Validasi whitelist role agar nilai peran tidak dikenal tidak bisa lolos ke UI.
          const data = snapshot.data();
          const role =
            data.role === 'asisten' || data.role === 'praktikan' || data.role === 'aslab'
              ? data.role
              : null;

          if (!role) {
            // Dokumen ada tetapi peran tidak valid: perlakukan sebagai profil belum lengkap.
            setProfile(null);
            setProfileLoading(false);
            setInitializing(false);
            return;
          }

          // Normalisasi field profil dan saring fcm_tokens hanya string valid sebelum disimpan ke context.
          setProfile({
            uid: nextUser.uid,
            name: String(data.name ?? ''),
            identifier: String(data.identifier ?? ''),
            email: String(data.email ?? ''),
            role,
            fcm_tokens: Array.isArray(data.fcm_tokens)
              ? data.fcm_tokens.filter(
                  (token: unknown): token is string => typeof token === 'string'
                )
              : [],
          });
          setProfileLoading(false);
          setInitializing(false);
        },
        () => {
          // Profil tidak dapat dibaca (misalnya belum ada dokumennya).
          setProfile(null);
          setProfileLoading(false);
          setInitializing(false);
        }
      );
    });

    // Cleanup wajib saat AuthProvider unmount agar listener Auth dan Firestore tidak terus berjalan.
    return () => {
      unsubscribeProfile?.();
      unsubscribeAuth();
    };
  }, []);

  // Daftarkan Expo Push Token perangkat & pantau refresh token setelah profil pengguna siap.
  useEffect(() => {
    const activeUid = profile?.uid;
    // Guard: jangan daftar push token sebelum pengguna login dan dokumen profil selesai dimuat.
    if (!activeUid) {
      return;
    }

    void registerUserPushNotifications(activeUid);
    const unsubscribeTokenRefresh = subscribePushTokenRefresh(activeUid);

    return () => {
      unsubscribeTokenRefresh();
    };
  }, [profile?.uid]);

  const register = useCallback(async (input: RegisterInput) => registerUser(input), []);
  const login = useCallback(async (email: string, password: string) => {
    await loginUser(email, password);
  }, []);
  // Urutan logout wajib: hapus push token dari users/{uid} dulu saat sesi Auth masih aktif (agar lolos Rules), baru signOut.
  const logout = useCallback(async () => {
    const currentUid = auth.currentUser?.uid ?? user?.uid;
    await unregisterUserPushToken(currentUid);
    await logoutUser();
  }, [user?.uid]);

  // Memoize nilai context agar komponen konsumen tidak re-render sia-sia saat referensi tidak berubah.
  const value = useMemo(
    () => ({ user, profile, initializing, profileLoading, register, login, logout }),
    [user, profile, initializing, profileLoading, register, login, logout]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  // Guard fail-fast agar kesalahan pemakaian useAuth() di luar AuthProvider langsung terdeteksi.
  if (!context) {
    throw new Error('useAuth harus dipakai di dalam AuthProvider');
  }
  return context;
}
