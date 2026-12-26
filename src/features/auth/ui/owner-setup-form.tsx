'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
import { Badge } from '@components/ui/badge';
import { Button } from '@components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@components/ui/card';
import { Input } from '@components/ui/input';
import { Label } from '@components/ui/label';
import { useToast } from '@components/ui/toast';
import { PasswordInput, PasswordStrengthMeter } from './password-field';

export interface OwnerSetupFormProps {
  ownerInitialized: boolean;
  ownerFullName: string | null;
  ownerEmailMasked: string | null;
  setupUiAllowed: boolean;
  requiresSetupSecret: boolean;
}

export function OwnerSetupForm({
  ownerInitialized,
  ownerFullName,
  ownerEmailMasked,
  setupUiAllowed,
  requiresSetupSecret,
}: OwnerSetupFormProps) {
  const { toast } = useToast();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [setupSecret, setSetupSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ ownerEmail: string; ownerName: string } | null>(null);

  async function handleSetup(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch('/api/v1/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: fullName.trim(),
          email: email.trim().toLowerCase(),
          password,
          ...(requiresSetupSecret ? { setupSecret } : {}),
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        data?: { ownerEmail: string; ownerName: string };
        error?: { message: string };
      };
      if (!res.ok || !json.ok || !json.data) {
        setError(json.error?.message ?? 'Owner setup could not be completed.');
        return;
      }

      setDone(json.data);
      toast({
        title: 'Owner Account Initialized',
        description: 'One-time bootstrap is now permanently disabled.',
        variant: 'success',
      });
    } finally {
      setBusy(false);
    }
  }

  if (ownerInitialized) {
    return (
      <Card className="w-full max-w-[420px] shadow-sm">
        <CardHeader className="space-y-1">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-emerald-600" />
              <CardTitle>Initial Owner Setup Locked</CardTitle>
            </div>
            <Badge variant="success">Active</Badge>
          </div>
          <CardDescription>
            Owner account is already initialized. Setup is disabled.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="rounded-md border bg-muted/40 p-4 text-xs space-y-1">
            <div>
              <span className="text-muted-foreground">Owner:</span>{' '}
              <span className="font-semibold text-foreground">{ownerFullName ?? 'Organisation Owner'}</span>
            </div>
            {ownerEmailMasked && (
              <div>
                <span className="text-muted-foreground">Login Identifier:</span>{' '}
                <span className="font-mono text-foreground">{ownerEmailMasked}</span>
              </div>
            )}
          </div>
          <Button asChild className="w-full">
            <Link href="/login">Proceed to Staff Sign In</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (!setupUiAllowed) {
    return (
      <Card className="w-full max-w-[420px] shadow-sm">
        <CardHeader className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary" />
            <CardTitle>CLI Bootstrap Required</CardTitle>
          </div>
          <CardDescription>
            Initialize the Owner account using environment variables via npm run auth:bootstrap-owner.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild variant="outline" className="w-full">
            <Link href="/login">Return to Sign In</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (done) {
    return (
      <Card className="mx-auto max-w-lg border-emerald-500/30">
        <CardHeader>
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            <CardTitle>Owner Account Ready</CardTitle>
          </div>
          <CardDescription>
            {done.ownerName} ({done.ownerEmail}) is ACTIVE and ready for immediate login without email verification.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild className="w-full">
            <Link href="/login">Sign In as Owner</Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="w-full max-w-[420px] shadow-sm">
      <CardHeader className="space-y-1">
        <CardTitle>Owner Setup</CardTitle>
        <CardDescription>Create the initial Owner account.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSetup} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="setup-name">Owner Full Name</Label>
            <Input
              id="setup-name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="setup-email">Owner Email</Label>
            <Input
              id="setup-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="setup-password">Owner Password</Label>
            <PasswordInput
              id="setup-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <PasswordStrengthMeter password={password} />
          </div>
          {requiresSetupSecret && (
            <div className="space-y-1.5">
              <Label htmlFor="setup-secret">Setup Authorization Secret</Label>
              <PasswordInput
                id="setup-secret"
                value={setupSecret}
                onChange={(e) => setSetupSecret(e.target.value)}
                required
              />
            </div>
          )}
          {error && (
            <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
          <Button type="submit" className="w-full" disabled={busy}>
            {busy ? 'Creating Owner Account...' : 'Create Initial Owner Account'}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
