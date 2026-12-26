'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowLeft, CheckCircle2, MailCheck } from 'lucide-react';
import { Button } from '@components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@components/ui/card';
import { Input } from '@components/ui/input';
import { Label } from '@components/ui/label';
import { useToast } from '@components/ui/toast';
import { PasswordInput, PasswordStrengthMeter } from './password-field';

export function ForgotPasswordForm() {
  const { toast } = useToast();
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [devToken, setDevToken] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [resetDone, setResetDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const normalized = email.trim().toLowerCase();
    if (!normalized.includes('@')) {
      toast({
        title: 'Invalid email address',
        description: 'Enter a valid work email to request a password reset.',
        variant: 'error',
      });
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/v1/auth/password-reset/request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalized }),
      });
      const json = (await res.json()) as {
        data?: { accepted: boolean; devResetTokenPreview?: string };
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        setError(json.error?.message ?? 'Reset request failed.');
        return;
      }

      setSentTo(normalized);
      setDevToken(json.data.devResetTokenPreview ?? null);
      toast({
        title: 'Recovery Request Processed',
        description: 'If an active account matches that email, a single-use reset token was generated.',
        variant: 'success',
      });
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmReset(e: FormEvent) {
    e.preventDefault();
    if (!devToken) return;
    setError(null);
    if (newPassword.length < 10) {
      setError('New password must be at least 10 characters.');
      return;
    }

    setBusy(true);
    try {
      const res = await fetch('/api/v1/auth/password-reset/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: devToken, newPassword }),
      });
      const json = (await res.json()) as { error?: { message: string } };
      if (!res.ok) {
        setError(json.error?.message ?? 'Failed to reset password.');
        return;
      }

      setResetDone(true);
      toast({
        title: 'Password Updated',
        description: 'All previous sessions were revoked. Sign in with your new password.',
        variant: 'success',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="w-full max-w-[420px] shadow-sm">
      <CardHeader className="space-y-1">
        <CardTitle>Forgot Password</CardTitle>
        <CardDescription>Enter your work email to reset your password.</CardDescription>
      </CardHeader>
      <CardContent>
        {resetDone ? (
          <div className="space-y-4 rounded-lg border bg-muted/40 p-5 text-center">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
              <CheckCircle2 className="h-5 w-5" />
            </div>
            <div className="space-y-1">
              <div className="text-sm font-semibold text-foreground">Password Updated</div>
              <p className="text-xs text-muted-foreground">
                Your password has been changed and all previous device sessions were revoked.
              </p>
            </div>
            <Button asChild size="sm" className="w-full">
              <Link href="/login">Sign In Now</Link>
            </Button>
          </div>
        ) : sentTo ? (
          <div className="space-y-4">
            <div className="space-y-3 rounded-lg border bg-muted/40 p-5 text-center">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-primary/10 text-primary">
                <MailCheck className="h-5 w-5" />
              </div>
              <div className="space-y-1">
                <div className="text-sm font-semibold text-foreground">Check your inbox</div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  If <span className="font-medium text-foreground">{sentTo}</span> matches an active account, a reset token has been generated. Contact your Administrator if email delivery is unavailable.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <Button variant="outline" size="sm" onClick={() => { setSentTo(null); setDevToken(null); }}>
                  Try another email
                </Button>
                <Button asChild variant="secondary" size="sm">
                  <Link href="/reset-password">Have a reset token?</Link>
                </Button>
              </div>
            </div>

            {devToken && (
              <form onSubmit={handleConfirmReset} className="space-y-3 rounded-lg border p-4">
                <div className="text-xs font-semibold text-foreground">
                  Development Recovery Token
                </div>
                <div className="break-all rounded bg-muted px-2.5 py-1.5 font-mono text-[11px] text-muted-foreground">
                  {devToken}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="reset-new-password">New Password</Label>
                  <PasswordInput
                    id="reset-new-password"
                    placeholder="Minimum 10 characters"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                  />
                  <PasswordStrengthMeter password={newPassword} />
                </div>
                {error && <p className="text-xs text-destructive">{error}</p>}
                <Button type="submit" size="sm" className="w-full" disabled={busy}>
                  {busy ? 'Resetting...' : 'Confirm Password Reset'}
                </Button>
              </form>
            )}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="forgot-email">Work Email</Label>
              <Input
                id="forgot-email"
                type="email"
                placeholder="you@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            {error && <p className="text-xs text-destructive">{error}</p>}
            <Button type="submit" className="w-full" disabled={busy}>
              {busy ? 'Issuing Recovery Request...' : 'Send Reset Instructions'}
            </Button>
          </form>
        )}
      </CardContent>
      <CardFooter className="justify-between border-t pt-4">
        <Button variant="ghost" size="sm" asChild className="gap-1.5 text-xs">
          <Link href="/login">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Sign In
          </Link>
        </Button>
        <Link href="/reset-password" className="text-xs font-medium text-primary hover:underline">
          Enter reset token
        </Link>
      </CardFooter>
    </Card>
  );
}
