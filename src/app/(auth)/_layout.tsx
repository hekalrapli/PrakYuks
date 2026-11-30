import { Stack } from 'expo-router';

import { ThemeToggle } from '@/components/ui/theme-toggle';
import { Gradients } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useThemeMode } from '@/store/theme-context';

export default function AuthLayout() {
  const theme = useTheme();
  const { scheme } = useThemeMode();
  const headerBg = Gradients[scheme].softCardStart;

  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: headerBg },
        headerShadowVisible: false,
        headerTintColor: theme.textPrimary,
        headerTitleStyle: { fontSize: 19, fontWeight: '600' },
        headerRight: () => <ThemeToggle />,
        contentStyle: { backgroundColor: theme.background },
      }}>
      <Stack.Screen
        name="login"
        options={{ title: 'Masuk', headerBackVisible: false }}
      />
      <Stack.Screen name="register" options={{ title: 'Daftar Akun' }} />
    </Stack>
  );
}
