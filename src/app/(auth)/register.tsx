import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppButton } from '@/components/ui/app-button';
import { AppTextField } from '@/components/ui/app-text-field';
import { AmbientTopGlow } from '@/components/ui/orange-gradient';
import { ScreenHeader } from '@/components/ui/screen-header';
import { RoleCard } from '@/components/ui/selection-cards';
import { ThemeToggle } from '@/components/ui/theme-toggle';
import { useToast } from '@/components/ui/toast-provider';
import { Spacing, Radius } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/store/auth-context';
import { UserRole } from '@/types/attendance';

type FieldKey =
  | 'name'
  | 'identifier'
  | 'email'
  | 'password'
  | 'confirmPassword'
  | 'inviteCode';

type FieldErrors = Partial<Record<FieldKey, string>>;

interface FormValues {
  name: string;
  identifier: string;
  email: string;
  password: string;
  confirmPassword: string;
  inviteCode: string;
}

function requiresInviteCode(role: UserRole) {
  return role === 'asisten' || role === 'aslab';
}

function getRoleHomeRoute(role: UserRole) {
  if (role === 'praktikan') {
    return '/praktikan' as const;
  }
  if (role === 'aslab') {
    return '/aslab' as const;
  }
  return '/asisten' as const;
}

function validate(values: FormValues, role: UserRole): FieldErrors {
  const errors: FieldErrors = {};

  const name = values.name.trim();
  if (!name) {
    errors.name = 'Nama lengkap wajib diisi.';
  } else if (name.length > 60) {
    errors.name = 'Nama maksimal 60 karakter.';
  }

  const identifier = values.identifier.trim();
  if (!identifier) {
    errors.identifier = 'NIM/NIP wajib diisi.';
  } else if (!/^\d{8,20}$/.test(identifier)) {
    errors.identifier = 'NIM/NIP harus 8–20 digit angka.';
  }

  const email = values.email.trim();
  if (!email) {
    errors.email = 'Email wajib diisi.';
  } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.email = 'Format email tidak valid.';
  }

  if (!values.password) {
    errors.password = 'Kata sandi wajib diisi.';
  } else if (values.password.length < 8) {
    errors.password = 'Kata sandi minimal 8 karakter.';
  }

  if (!values.confirmPassword) {
    errors.confirmPassword = 'Konfirmasi kata sandi wajib diisi.';
  } else if (values.confirmPassword !== values.password) {
    errors.confirmPassword = 'Konfirmasi kata sandi tidak sama.';
  }

  if (role === 'asisten' && !values.inviteCode.trim()) {
    errors.inviteCode = 'Kode undangan asisten wajib diisi.';
  } else if (role === 'aslab' && !values.inviteCode.trim()) {
    errors.inviteCode = 'Kode undangan aslab wajib diisi.';
  }

  return errors;
}

export default function RegisterScreen() {
  const router = useRouter();
  const theme = useTheme();
  const { register } = useAuth();
  const { showToast } = useToast();

  const [role, setRole] = useState<UserRole>('praktikan');
  const [name, setName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [touched, setTouched] = useState<Partial<Record<FieldKey, boolean>>>({});
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const values: FormValues = {
    name,
    identifier,
    email,
    password,
    confirmPassword,
    inviteCode,
  };
  const errors = validate(values, role);
  const isValid = Object.keys(errors).length === 0;

  const markTouched = (field: FieldKey) => {
    setTouched((current) => ({ ...current, [field]: true }));
  };

  const visibleError = (field: FieldKey) => (touched[field] ? errors[field] : undefined);

  const handleSelectRole = (nextRole: UserRole) => {
    if (nextRole === role) {
      return;
    }
    setRole(nextRole);
    setInviteCode('');
    setFormError(null);
    setTouched((current) => ({ ...current, inviteCode: false }));
  };

  const handleSubmit = async () => {
    if (submitting) {
      return;
    }

    if (!isValid) {
      setTouched({
        name: true,
        identifier: true,
        email: true,
        password: true,
        confirmPassword: true,
        ...(requiresInviteCode(role) ? { inviteCode: true } : {}),
      });
      return;
    }

    setSubmitting(true);
    setFormError(null);

    try {
      const profile = await register({
        name,
        identifier,
        email,
        password,
        role,
        inviteCode: requiresInviteCode(role) ? inviteCode : undefined,
      });

      showToast('Akun berhasil dibuat. Selamat datang!', 'success');
      router.replace(getRoleHomeRoute(profile.role));
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : 'Pendaftaran gagal. Coba lagi.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView
      edges={['bottom']}
      style={[styles.container, { backgroundColor: theme.background }]}>
      <AmbientTopGlow height={340} />
      <ScreenHeader
        left={
          <Pressable
            accessibilityLabel="Kembali ke halaman masuk"
            accessibilityRole="button"
            hitSlop={6}
            onPress={() => router.back()}
            style={({ pressed }) => [
              styles.backBtn,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
                opacity: pressed ? 0.72 : 1,
              },
            ]}>
            <SymbolView
              name={{
                ios: 'chevron.left',
                android: 'arrow_back',
                web: 'arrow_back',
              }}
              size={18}
              tintColor={theme.textPrimary}
            />
          </Pressable>
        }
        right={<ThemeToggle />}
        title="Daftar Akun"
        transparent
      />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.flex}>
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled">
          <View style={styles.header}>
            <Text style={[styles.title, { color: theme.textPrimary }]}>
              Buat akun PrakYuks
            </Text>
          </View>

          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
              Peran
            </Text>
            <View style={styles.roleContainer}>
              <RoleCard
                role="praktikan"
                selected={role === 'praktikan'}
                onSelect={() => handleSelectRole('praktikan')}
              />
              <RoleCard
                role="asisten"
                selected={role === 'asisten'}
                onSelect={() => handleSelectRole('asisten')}
              />
              <RoleCard
                role="aslab"
                selected={role === 'aslab'}
                onSelect={() => handleSelectRole('aslab')}
              />
            </View>
          </View>

          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
              Data diri
            </Text>
            <View style={styles.fields}>
              <AppTextField
                autoCapitalize="words"
                autoCorrect={false}
                error={visibleError('name')}
                label="Nama lengkap"
                maxLength={60}
                onBlur={() => markTouched('name')}
                onChangeText={setName}
                placeholder="Contoh: Nabila Putri"
                required
                value={name}
              />
              <AppTextField
                error={visibleError('identifier')}
                keyboardType="number-pad"
                label={role === 'praktikan' ? 'NIM' : 'NIP'}
                maxLength={20}
                onBlur={() => markTouched('identifier')}
                onChangeText={setIdentifier}
                placeholder={role === 'praktikan' ? 'Contoh: 2211102034' : 'Contoh: 2211101008'}
                required
                value={identifier}
              />
              <AppTextField
                autoCapitalize="none"
                autoComplete="email"
                autoCorrect={false}
                error={visibleError('email')}
                keyboardType="email-address"
                label="Email"
                onBlur={() => markTouched('email')}
                onChangeText={setEmail}
                placeholder="nama@contoh.com"
                required
                value={email}
              />
              <AppTextField
                autoCapitalize="none"
                autoComplete="new-password"
                autoCorrect={false}
                error={visibleError('password')}
                helper="Minimal 8 karakter."
                label="Kata sandi"
                onBlur={() => markTouched('password')}
                onChangeText={setPassword}
                required
                secureTextEntry
                value={password}
              />
              <AppTextField
                autoCapitalize="none"
                autoComplete="new-password"
                autoCorrect={false}
                error={visibleError('confirmPassword')}
                label="Konfirmasi kata sandi"
                onBlur={() => markTouched('confirmPassword')}
                onChangeText={setConfirmPassword}
                required
                secureTextEntry
                value={confirmPassword}
              />
            </View>
          </View>

          {requiresInviteCode(role) ? (
            <View style={styles.section}>
              <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
                Kode undangan
              </Text>
              <AppTextField
                autoCapitalize="characters"
                autoCorrect={false}
                error={visibleError('inviteCode')}
                helper={
                  role === 'aslab'
                    ? 'Dapatkan kode ini dari kepala atau koordinator laboratorium.'
                    : 'Dapatkan kode ini dari asisten pengampu atau dosen.'
                }
                label={role === 'aslab' ? 'Kode undangan aslab' : 'Kode undangan asisten'}
                onBlur={() => markTouched('inviteCode')}
                onChangeText={setInviteCode}
                placeholder={
                  role === 'aslab' ? 'Masukkan kode undangan aslab' : 'Contoh: ASISTEN-PPK-2026'
                }
                required
                value={inviteCode}
              />
            </View>
          ) : null}

          {formError ? (
            <View
              style={[
                styles.errorPanel,
                { backgroundColor: theme.errorSoft, borderColor: theme.error },
              ]}>
              <Text style={[styles.errorText, { color: theme.error }]}>{formError}</Text>
            </View>
          ) : null}

          <View style={styles.loginRow}>
            <Text style={[styles.loginPrompt, { color: theme.textSecondary }]}>
              Sudah punya akun?
            </Text>
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => router.replace('/login')}>
              <Text style={[styles.loginLink, { color: theme.link }]}>Masuk</Text>
            </Pressable>
          </View>
        </ScrollView>

        <View
          style={[
            styles.footer,
            { backgroundColor: theme.surfaceWarm, borderTopColor: theme.border },
          ]}>
          <View style={styles.footerContent}>
            <AppButton
              disabled={!isValid}
              label="Daftar"
              loading={submitting}
              onPress={handleSubmit}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  flex: { flex: 1 },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: Radius.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: {
    padding: Spacing.three,
    paddingBottom: Spacing.five,
    gap: Spacing.four,
    maxWidth: 560,
    alignSelf: 'center',
    width: '100%',
  },
  header: { gap: Spacing.two, marginTop: Spacing.two },
  title: { fontSize: 26, fontWeight: '700', lineHeight: 34 },
  section: { gap: Spacing.three },
  sectionTitle: { fontSize: 19, fontWeight: '600', lineHeight: 27 },
  roleContainer: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.three },
  fields: { gap: Spacing.three },
  errorPanel: {
    borderRadius: Radius.lg,
    padding: Spacing.three,
  },
  errorText: { fontSize: 15, lineHeight: 22 },
  loginRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: Spacing.two,
  },
  loginPrompt: { fontSize: 15, lineHeight: 22 },
  loginLink: { fontSize: 15, fontWeight: '600', lineHeight: 22 },
  footer: {
    borderTopWidth: 1,
    padding: Spacing.three,
    paddingBottom: Spacing.four,
    alignItems: 'center',
  },
  footerContent: { width: '100%', maxWidth: 560 },
});
