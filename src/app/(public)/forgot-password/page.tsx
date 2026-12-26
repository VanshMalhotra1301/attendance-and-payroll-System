import { AuthShell } from '@components/layout/auth-shell';
import { ForgotPasswordForm } from '@features/auth/ui/forgot-password-form';

export default function ForgotPasswordPage() {
  return (
    <AuthShell>
      <ForgotPasswordForm />
    </AuthShell>
  );
}
