'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, LockKeyhole } from 'lucide-react';
import type { ActorSessionDto } from '@shared/contracts';
import { isManagementRole } from '@shared/security/permissions';
import { Button } from '@components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@components/ui/card';
import { Input } from '@components/ui/input';
import { Label } from '@components/ui/label';
import { useToast } from '@components/ui/toast';
import { PasswordInput } from './password-field';

export function LoginForm({ nextPath = null }: { nextPath?: string | null }) {
  const { toast } = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [mfaChallengeToken, setMfaChallengeToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');

  function resolveDestination(actor: ActorSessionDto): string {
    if (actor.mustChangePassword) {
      return '/account?forcePasswordChange=1';
    }
    if (nextPath && nextPath.startsWith('/') && !nextPath.startsWith('//')) {
      if (nextPath.startsWith('/admin') && !isManagementRole(actor.role)) {
        return '/employee';
      }
      return nextPath;
    }
    return isManagementRole(actor.role) ? '/admin' : '/employee';
  }

  function completeLoginRedirect(actor: ActorSessionDto) {
    toast({
      title: `Welcome, ${actor.fullName}`,
      description: actor.mustChangePassword
        ? 'Please update your password before continuing.'
        : undefined,
      variant: 'success',
    });

    window.location.assign(resolveDestination(actor));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setErrorMessage(null);

    try {
      const response = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({
          email: email.trim(),
          password,
          rememberMe,
        }),
      });

      const json = (await response.json()) as {
        ok: boolean;
        data?: {
          actor?: ActorSessionDto;
          mfaRequired?: boolean;
          mfaChallengeToken?: string;
        };
        error?: { message: string };
      };

      if (!response.ok || !json.ok || !json.data) {
        const msg = json.error?.message ?? 'Invalid email or password.';
        setErrorMessage(msg);
        toast({ title: 'Sign in failed', description: msg, variant: 'error' });
        return;
      }

      if (json.data.mfaRequired && json.data.mfaChallengeToken) {
        setMfaChallengeToken(json.data.mfaChallengeToken);
        setMfaCode('');
        return;
      }

      if (json.data.actor) {
        completeLoginRedirect(json.data.actor);
      }
    } catch {
      setErrorMessage('Unable to reach authentication service. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleMfaSubmit(event: FormEvent) {
    event.preventDefault();
    if (!mfaChallengeToken) return;
    setSubmitting(true);
    setErrorMessage(null);

    try {
      const response = await fetch('/api/v1/auth/mfa/verify-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({
          mfaChallengeToken,
          code: mfaCode.trim(),
        }),
      });

      const json = (await response.json()) as {
        ok: boolean;
        data?: { actor: ActorSessionDto };
        error?: { message: string };
      };

      if (!response.ok || !json.ok || !json.data) {
        const msg = json.error?.message ?? 'Invalid verification code.';
        setErrorMessage(msg);
        return;
      }

      completeLoginRedirect(json.data.actor);
    } catch {
      setErrorMessage('Unable to verify code. Please try again.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card className="w-full max-w-[400px] shadow-sm">
      <CardHeader className="space-y-1">
        <CardTitle className="text-xl">
          {mfaChallengeToken ? 'Two-Factor Verification' : 'Sign in'}
        </CardTitle>
        <CardDescription>
          {mfaChallengeToken
            ? 'Enter the code from your authenticator app or a recovery code.'
            : 'Bhawani Auto Parts · Attendance, HR & Payroll'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {mfaChallengeToken ? (
          <form onSubmit={handleMfaSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="login-mfa-code">Verification Code</Label>
              <Input
                id="login-mfa-code"
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                placeholder="123456"
                autoComplete="one-time-code"
                required
              />
            </div>

            {errorMessage && (
              <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {errorMessage}
              </div>
            )}

            <Button type="submit" disabled={submitting} className="w-full gap-2">
              <LockKeyhole className="h-4 w-4" />
              {submitting ? 'Verifying...' : 'Verify & Sign In'}
            </Button>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="w-full gap-1.5 text-xs"
              onClick={() => {
                setMfaChallengeToken(null);
                setErrorMessage(null);
              }}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Sign In
            </Button>
          </form>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="login-email">Work Email</Label>
              <Input
                id="login-email"
                type="email"
                placeholder="you@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="login-password">Password</Label>
                <Link
                  href="/forgot-password"
                  className="text-xs font-medium text-primary hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
              <PasswordInput
                id="login-password"
                placeholder="••••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                autoComplete="current-password"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-input"
              />
              <span>Keep me signed in</span>
            </label>

            {errorMessage && (
              <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                {errorMessage}
              </div>
            )}

            <Button type="submit" disabled={submitting} className="w-full gap-2">
              {submitting ? 'Signing In...' : 'Sign In'}
              <ArrowRight className="h-4 w-4" />
            </Button>
          </form>
        )}

        <div className="mt-5 border-t pt-4 text-center text-xs text-muted-foreground">
          Have an onboarding invite?{' '}
          <Link href="/accept-invite" className="font-medium text-primary hover:underline">
            Activate account
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}
