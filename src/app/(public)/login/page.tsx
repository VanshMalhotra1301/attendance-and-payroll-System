import { AuthShell } from '@components/layout/auth-shell';
import { LoginForm } from '@features/auth/ui/login-form';

export const dynamic = 'force-dynamic';

export default function LoginPage() {
  return (
    <AuthShell>
      <LoginForm />
    </AuthShell>
  );
}
