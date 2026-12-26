'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, KeyRound } from 'lucide-react';
import { Button } from '@components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@components/ui/card';
import { Input } from '@components/ui/input';
import { Label } from '@components/ui/label';
import { useToast } from '@components/ui/toast';
import { PasswordInput, PasswordStrengthMeter } from './password-field';

export function ResetPasswordForm({ initialToken = '' }: { initialToken?: string }) {
  const { toast } = useToast();
  const [token, setToken] = useState(initialToken);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/v1/auth/password-reset/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: token.trim(),
          newPassword,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: { message: string } };
      if (!res.ok || !json.ok) {
        setError(json.error?.message ?? 'Reset token is invalid or expired.');
        return;
      }

      setDone(true);
      toast({
        title: 'Password Reset Complete',
        description: 'All prior sessions were revoked cleanly.',
        variant: 'success',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="w-full max-w-[420px] shadow-sm">
      <CardHeader className="space-y-1">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-primary" />
          <CardTitle>Set New Password</CardTitle>
        </div>
        <CardDescription>Enter your reset token and choose a new password.</CardDescription>
      </CardHeader>
      <CardContent>
        {done ? (
          <div className="space-y-4 rounded-lg border bg-muted/40 p-5 text-center">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
              <CheckCircle2 className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-semibold text-foreground">Password Updated Successfully</div>
              <p className="text-xs text-muted-foreground">
                Previous sessions across all devices have been terminated. Sign in with your new password.
              </p>
            </div>
            <Button asChild size="sm" className="w-full">
              <Link href="/login">Continue to Sign In</Link>
            </Button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="rp-token">Recovery Token</Label>
              <Input
                id="rp-token"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Paste single-use recovery token"
                required
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="rp-new">New Password</Label>
              <PasswordInput
                id="rp-new"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Minimum 10 characters"
                required
              />
              <PasswordStrengthMeter password={newPassword} />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="rp-confirm">Confirm New Password</Label>
              <PasswordInput
                id="rp-confirm"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                required
              />
            </div>

            {error && (
              <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? 'Updating Password...' : 'Reset Password'}
            </Button>
          </form>
        )}
      </CardContent>
      <CardFooter className="border-t pt-4">
        <Button variant="ghost" size="sm" asChild className="gap-1.5 text-xs">
          <Link href="/login">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Sign In
          </Link>
        </Button>
      </CardFooter>
    </Card>
  );
}
