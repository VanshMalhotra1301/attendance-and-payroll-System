'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { CheckCircle2, UserCheck } from 'lucide-react';
import type { ActorSessionDto, InvitePreviewDto } from '@shared/contracts';
import { setStoredTabToken } from '@/lib/tab-session';
import { Badge } from '@components/ui/badge';
import { Button } from '@components/ui/button';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@components/ui/card';
import { ErrorState } from '@components/ui/error-state';
import { Input } from '@components/ui/input';
import { Label } from '@components/ui/label';
import { Skeleton } from '@components/ui/skeleton';
import { useToast } from '@components/ui/toast';

export function AcceptInviteForm({ initialToken = '' }: { initialToken?: string }) {
  const { toast } = useToast();
  const [token, setToken] = useState(initialToken);
  const [preview, setPreview] = useState<InvitePreviewDto | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(Boolean(initialToken));
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!initialToken) return;
    let cancelled = false;
    async function loadPreview() {
      setLoadingPreview(true);
      setPreviewError(null);
      try {
        const res = await fetch(`/api/v1/auth/invites/preview?token=${encodeURIComponent(initialToken)}`);
        const json = (await res.json()) as {
          data?: InvitePreviewDto;
          error?: { message: string };
        };
        if (cancelled) return;
        if (!res.ok || !json.data) {
          setPreviewError(json.error?.message ?? 'Invalid or expired invite link.');
          return;
        }
        setPreview(json.data);
        if (json.data.employeeName) {
          setFullName(json.data.employeeName);
        }
      } catch {
        if (!cancelled) setPreviewError('Unable to verify invite token.');
      } finally {
        if (!cancelled) setLoadingPreview(false);
      }
    }
    loadPreview();
    return () => {
      cancelled = true;
    };
  }, [initialToken]);

  async function handleAccept(e: FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    if (password.length < 10) {
      setSubmitError('Password must be at least 10 characters.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/v1/auth/invites/accept', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({
          token: token.trim(),
          fullName: fullName.trim(),
          password,
        }),
      });
      const json = (await res.json()) as {
        data?: { actor: ActorSessionDto; tabToken?: string };
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        const msg = json.error?.message ?? 'Unable to accept invite.';
        setSubmitError(msg);
        toast({ title: 'Invite activation failed', description: msg, variant: 'error' });
        return;
      }

      if (json.data.tabToken) {
        setStoredTabToken(json.data.tabToken);
      }
      toast({
        title: 'Account Activated',
        description: `Linked to ${json.data.actor.organisationName}.`,
        variant: 'success',
      });
      const role = json.data.actor.role;
      window.location.assign(role === 'EMPLOYEE' ? '/employee' : '/admin');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card className="w-full max-w-[420px] shadow-sm">
      <CardHeader className="space-y-1">
        <CardTitle>Activate Account</CardTitle>
        <CardDescription>Set your password to activate your account.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {loadingPreview ? (
          <div className="space-y-3">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        ) : previewError ? (
          <ErrorState title="Invitation Unavailable" message={previewError} />
        ) : (
          <>
            {preview && (
              <div className="rounded-md border bg-muted/40 p-3.5 text-sm space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-foreground">{preview.organisationName}</span>
                  <Badge variant="outline">{preview.role}</Badge>
                </div>
                <div className="text-xs text-muted-foreground">
                  Invited Email: <span className="font-medium text-foreground">{preview.email}</span>
                </div>
                {preview.employeeName && (
                  <div className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Linking to Employee Profile: {preview.employeeName}</span>
                  </div>
                )}
              </div>
            )}

            <form onSubmit={handleAccept} className="space-y-4">
              {!initialToken && (
                <div className="space-y-1.5">
                  <Label htmlFor="invite-token">Invite Token</Label>
                  <Input
                    id="invite-token"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="Paste invite token"
                    required
                  />
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="invite-fullname">Your Full Name</Label>
                <Input
                  id="invite-fullname"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Full name"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="invite-password">Set Account Password</Label>
                <Input
                  id="invite-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 10 characters"
                  required
                />
              </div>
              {submitError && (
                <div role="alert" className="text-xs text-destructive">
                  {submitError}
                </div>
              )}
              <Button type="submit" className="w-full gap-1.5" disabled={submitting}>
                <UserCheck className="h-4 w-4" />
                {submitting ? 'Activating Account...' : 'Activate & Enter Workspace'}
              </Button>
            </form>
          </>
        )}
      </CardContent>
      <CardFooter className="border-t pt-4 text-xs text-muted-foreground">
        <Link href="/login" className="font-medium text-primary hover:underline">
          Back to Sign In
        </Link>
      </CardFooter>
    </Card>
  );
}
