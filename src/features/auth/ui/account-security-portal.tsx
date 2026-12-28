'use client';

import { useState, type ChangeEvent, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  KeyRound,
  Laptop,
  LogOut,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  User as UserIcon,
} from 'lucide-react';
import type {
  MfaStatusDto,
  UserAccountProfileDto,
  UserSessionDto,
} from '@shared/contracts';
import { clearStoredTabToken, setStoredTabToken } from '@/lib/tab-session';
import { Badge } from '@components/ui/badge';
import { Button } from '@components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@components/ui/card';
import { Input } from '@components/ui/input';
import { Label } from '@components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@components/ui/tabs';
import { useToast } from '@components/ui/toast';
import { PasswordInput, PasswordStrengthMeter } from './password-field';

export interface AccountSecurityPortalProps {
  initialProfile: UserAccountProfileDto;
  initialSessions: readonly UserSessionDto[];
  initialMfaStatus: MfaStatusDto;
  forcePasswordChange: boolean;
  minPasswordLength: number;
}

export function AccountSecurityPortal({
  initialProfile,
  initialSessions,
  initialMfaStatus,
  forcePasswordChange,
  minPasswordLength,
}: AccountSecurityPortalProps) {
  const router = useRouter();
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<string>(
    forcePasswordChange || initialProfile.mustChangePassword ? 'password' : 'profile',
  );

  // Profile state
  const [profile, setProfile] = useState<UserAccountProfileDto>(initialProfile);
  const [fullName, setFullName] = useState(initialProfile.fullName);
  const [phone, setPhone] = useState(initialProfile.phone ?? '');
  const [avatarUrl, setAvatarUrl] = useState<string | null>(initialProfile.profileImageUrl);
  const [avatarFileName, setAvatarFileName] = useState<string | undefined>(undefined);
  const [savingProfile, setSavingProfile] = useState(false);

  // Change password state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSaving, setPwSaving] = useState(false);

  // Sessions state
  const [sessions, setSessions] = useState<UserSessionDto[]>(() => [...initialSessions]);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  // Optional MFA state
  const [mfaStatus, setMfaStatus] = useState<MfaStatusDto>(initialMfaStatus);
  const [mfaSetupData, setMfaSetupData] = useState<{
    manualSecret: string;
    otpAuthUri: string;
    qrSvg: string;
  } | null>(null);
  const [mfaConfirmCode, setMfaConfirmCode] = useState('');
  const [recoveryCodesOnce, setRecoveryCodesOnce] = useState<readonly string[] | null>(null);
  const [mfaActionPassword, setMfaActionPassword] = useState('');
  const [mfaBusy, setMfaBusy] = useState(false);

  async function handleAvatarSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_000_000) {
      toast({
        title: 'Image too large',
        description: 'Please upload a PNG or JPEG image under 1 MB.',
        variant: 'error',
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAvatarUrl(reader.result);
        setAvatarFileName(file.name);
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const res = await fetch('/api/v1/auth/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: fullName.trim(),
          phone: phone.trim() || null,
          profileImageUrl: avatarUrl,
          profileImageFileName: avatarFileName,
        }),
      });
      const json = (await res.json()) as {
        data?: { profile: UserAccountProfileDto };
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({
          title: 'Profile update failed',
          description: json.error?.message ?? 'Check inputs and try again.',
          variant: 'error',
        });
        return;
      }
      setProfile(json.data.profile);
      toast({
        title: 'Profile Updated',
        description: 'Your personal profile details have been saved.',
        variant: 'success',
      });
      router.refresh();
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleChangePassword(e: FormEvent) {
    e.preventDefault();
    setPwError(null);

    if (newPassword !== confirmPassword) {
      setPwError('New password and confirmation do not match.');
      return;
    }

    setPwSaving(true);
    try {
      const res = await fetch('/api/v1/auth/password/change', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword,
          newPassword,
          confirmPassword,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        data?: { changed: boolean; actor: { mustChangePassword: boolean }; tabToken?: string };
        error?: { message: string };
      };
      if (!res.ok || !json.ok) {
        const msg = json.error?.message ?? 'Password change failed.';
        setPwError(msg);
        toast({ title: 'Password Update Rejected', description: msg, variant: 'error' });
        return;
      }

      if (json.data?.tabToken) {
        setStoredTabToken(json.data.tabToken);
      }

      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setProfile((p) => ({
        ...p,
        mustChangePassword: false,
        passwordChangedAt: new Date().toISOString(),
      }));
      toast({
        title: 'Password Changed Successfully',
        description: 'Other active devices were signed out; your current session was rotated safely.',
        variant: 'success',
      });
      await refreshSessions();
      if (forcePasswordChange || initialProfile.mustChangePassword) {
        window.location.assign(profile.role === 'EMPLOYEE' ? '/employee' : '/admin');
        return;
      }
      router.refresh();
    } finally {
      setPwSaving(false);
    }
  }

  async function refreshSessions() {
    const res = await fetch('/api/v1/auth/sessions');
    const json = (await res.json()) as { data?: UserSessionDto[] };
    if (res.ok && json.data) {
      setSessions(json.data);
    }
  }

  async function revokeSingleSession(sessionId: string, isCurrent: boolean) {
    setRevokingId(sessionId);
    try {
      const res = await fetch(`/api/v1/auth/sessions/${sessionId}`, { method: 'DELETE' });
      if (!res.ok) {
        toast({ title: 'Failed to revoke session', variant: 'error' });
        return;
      }
      if (isCurrent) {
        clearStoredTabToken();
        window.location.assign('/login');
        return;
      }
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      toast({ title: 'Device session revoked', variant: 'success' });
    } finally {
      setRevokingId(null);
    }
  }

  async function revokeAllOtherDevices() {
    setRevokingId('__others__');
    try {
      const res = await fetch('/api/v1/auth/sessions', { method: 'DELETE' });
      const json = (await res.json()) as { data?: { revokedCount: number } };
      if (!res.ok) {
        toast({ title: 'Failed to sign out other devices', variant: 'error' });
        return;
      }
      await refreshSessions();
      toast({
        title: 'Other Devices Signed Out',
        description: `${json.data?.revokedCount ?? 0} session(s) terminated.`,
        variant: 'success',
      });
    } finally {
      setRevokingId(null);
    }
  }

  async function logoutEverywhere() {
    await revokeAllOtherDevices();
    try {
      await fetch('/api/v1/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
      });
    } finally {
      clearStoredTabToken();
      window.location.assign('/login');
    }
  }

  async function beginMfaSetup() {
    setMfaBusy(true);
    setRecoveryCodesOnce(null);
    try {
      const res = await fetch('/api/v1/auth/mfa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'BEGIN' }),
      });
      const json = (await res.json()) as {
        data?: { manualSecret: string; otpAuthUri: string; qrSvg: string };
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({ title: 'Could not start MFA setup', description: json.error?.message, variant: 'error' });
        return;
      }
      setMfaSetupData(json.data);
    } finally {
      setMfaBusy(false);
    }
  }

  async function confirmMfaSetup(e: FormEvent) {
    e.preventDefault();
    setMfaBusy(true);
    try {
      const res = await fetch('/api/v1/auth/mfa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'CONFIRM', code: mfaConfirmCode.trim() }),
      });
      const json = (await res.json()) as {
        data?: { enabled: true; recoveryCodes: string[] };
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({ title: 'Verification Failed', description: json.error?.message, variant: 'error' });
        return;
      }
      setRecoveryCodesOnce(json.data.recoveryCodes);
      setMfaSetupData(null);
      setMfaConfirmCode('');
      setMfaStatus((s) => ({
        ...s,
        isEnabled: true,
        enabledAt: new Date().toISOString(),
        remainingRecoveryCodesCount: json.data!.recoveryCodes.length,
      }));
      toast({
        title: 'Two-Factor Authentication Enabled',
        description: 'Save your recovery codes in a safe place now — they are displayed once.',
        variant: 'success',
      });
      router.refresh();
    } finally {
      setMfaBusy(false);
    }
  }

  async function regenerateRecoveryCodes() {
    if (!mfaActionPassword) {
      toast({ title: 'Enter current password to confirm', variant: 'error' });
      return;
    }
    setMfaBusy(true);
    try {
      const res = await fetch('/api/v1/auth/mfa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'REGENERATE_RECOVERY', currentPassword: mfaActionPassword }),
      });
      const json = (await res.json()) as {
        data?: { recoveryCodes: string[] };
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({ title: 'Could not regenerate codes', description: json.error?.message, variant: 'error' });
        return;
      }
      setRecoveryCodesOnce(json.data.recoveryCodes);
      setMfaActionPassword('');
      setMfaStatus((s) => ({ ...s, remainingRecoveryCodesCount: json.data!.recoveryCodes.length }));
      toast({ title: 'New Recovery Codes Issued', variant: 'success' });
    } finally {
      setMfaBusy(false);
    }
  }

  async function disableMfa() {
    if (!mfaActionPassword) {
      toast({ title: 'Enter your current password to disable MFA', variant: 'error' });
      return;
    }
    setMfaBusy(true);
    try {
      const res = await fetch('/api/v1/auth/mfa', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword: mfaActionPassword }),
      });
      const json = (await res.json()) as { error?: { message: string } };
      if (!res.ok) {
        toast({ title: 'Could not disable MFA', description: json.error?.message, variant: 'error' });
        return;
      }
      setMfaActionPassword('');
      setRecoveryCodesOnce(null);
      setMfaStatus((s) => ({ ...s, isEnabled: false, enabledAt: null, remainingRecoveryCodesCount: 0 }));
      toast({ title: 'MFA Disabled', variant: 'default' });
      router.refresh();
    } finally {
      setMfaBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {(profile.mustChangePassword || forcePasswordChange) && (
        <div className="flex items-start gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <div className="font-semibold">Temporary Password Change Required</div>
            <p className="text-xs opacity-90">
              For your security, please set a new personal password below before accessing attendance, employee records, or payroll portals.
            </p>
          </div>
        </div>
      )}

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="grid w-full grid-cols-2 lg:w-auto lg:grid-cols-4">
          <TabsTrigger value="profile">My Profile</TabsTrigger>
          <TabsTrigger value="password">Change Password</TabsTrigger>
          <TabsTrigger value="sessions">Active Sessions ({sessions.length})</TabsTrigger>
          <TabsTrigger value="mfa">Authenticator MFA</TabsTrigger>
        </TabsList>

        <TabsContent value="profile">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <UserIcon className="h-4 w-4 text-primary" />
                <CardTitle>Personal Profile</CardTitle>
              </div>
              <CardDescription>
                View account details and update permitted contact fields.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid gap-3 rounded-lg border bg-muted/30 p-4 text-xs sm:grid-cols-3">
                <div>
                  <span className="text-muted-foreground">Login Email:</span>{' '}
                  <span className="font-mono font-semibold text-foreground">{profile.email}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Assigned Role:</span>{' '}
                  <Badge variant="default" className="ml-1 text-[10px]">{profile.role}</Badge>
                </div>
                <div>
                  <span className="text-muted-foreground">Account Status:</span>{' '}
                  <Badge variant={profile.status === 'ACTIVE' ? 'success' : 'destructive'} className="ml-1 text-[10px]">
                    {profile.status}
                  </Badge>
                </div>
                <div>
                  <span className="text-muted-foreground">Employee ID:</span>{' '}
                  <span className="font-mono font-medium">{profile.employeeCode ?? 'Not linked'}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Department / Designation:</span>{' '}
                  <span className="font-medium">
                    {[profile.departmentName, profile.designationTitle].filter(Boolean).join(' · ') || 'Administration'}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground">Joining Date:</span>{' '}
                  <span className="font-medium tabular-nums">{profile.joiningDate ?? 'N/A'}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Last Login:</span>{' '}
                  <span className="font-medium tabular-nums">
                    {profile.lastLoginAt ? new Date(profile.lastLoginAt).toLocaleString() : 'First session'}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground">Password Updated:</span>{' '}
                  <span className="font-medium tabular-nums">
                    {profile.passwordChangedAt ? new Date(profile.passwordChangedAt).toLocaleDateString() : 'Initial'}
                  </span>
                </div>
              </div>

              <form onSubmit={handleSaveProfile} className="space-y-4">
                <div className="flex flex-wrap items-center gap-4">
                  {avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={avatarUrl}
                      alt={profile.fullName}
                      width={64}
                      height={64}
                      loading="lazy"
                      decoding="async"
                      className="h-16 w-16 rounded-full border object-cover"
                    />
                  ) : (
                    <div className="flex h-16 w-16 items-center justify-center rounded-full border bg-muted text-lg font-bold text-muted-foreground">
                      {profile.fullName.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Label htmlFor="acc-avatar">Profile Picture (PNG / JPEG under 1 MB)</Label>
                    <div className="flex items-center gap-2">
                      <Input
                        id="acc-avatar"
                        type="file"
                        accept="image/png,image/jpeg"
                        onChange={handleAvatarSelect}
                        className="max-w-xs text-xs"
                      />
                      {avatarUrl && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setAvatarUrl(null);
                            setAvatarFileName(undefined);
                          }}
                        >
                          Remove
                        </Button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="acc-fullname">Full Name</Label>
                    <Input
                      id="acc-fullname"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="acc-phone">Phone Number</Label>
                    <Input
                      id="acc-phone"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="+91-9811000000"
                    />
                  </div>
                </div>

                <p className="text-[11px] text-muted-foreground">
                  Note: Role assignments, permission overrides, account activation status, and compensation permissions can only be modified by authorised administrators.
                </p>

                <Button type="submit" disabled={savingProfile}>
                  {savingProfile ? 'Saving Profile...' : 'Save Profile Changes'}
                </Button>
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="password">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-primary" />
                <CardTitle>Change Password</CardTitle>
              </div>
              <CardDescription>
                Set a new password. Other active device sessions will be signed out automatically.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleChangePassword} className="max-w-lg space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="cp-current">Current Password</Label>
                  <PasswordInput
                    id="cp-current"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    required
                    autoComplete="current-password"
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="cp-new">New Password</Label>
                  <PasswordInput
                    id="cp-new"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                    autoComplete="new-password"
                  />
                  <PasswordStrengthMeter password={newPassword} minLength={minPasswordLength} />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="cp-confirm">Confirm New Password</Label>
                  <PasswordInput
                    id="cp-confirm"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    autoComplete="new-password"
                  />
                </div>

                {pwError && (
                  <div className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
                    {pwError}
                  </div>
                )}

                <Button type="submit" disabled={pwSaving}>
                  {pwSaving ? 'Updating Password...' : 'Save Password Changes'}
                </Button>
              </form>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="sessions">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Laptop className="h-4 w-4 text-primary" />
                    <CardTitle>Active Devices &amp; Sessions</CardTitle>
                  </div>
                  <CardDescription>
                    Review signed-in devices and revoke remote sessions.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void revokeAllOtherDevices()}
                    disabled={revokingId !== null || sessions.length <= 1}
                  >
                    Sign Out Other Devices
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => void logoutEverywhere()}
                    disabled={revokingId !== null}
                    className="gap-1.5"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Sign Out All Devices
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {sessions.length === 0 ? (
                <p className="text-xs text-muted-foreground">No active sessions found.</p>
              ) : (
                sessions.map((s) => (
                  <div
                    key={s.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3.5"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">{s.deviceLabel}</span>
                        {s.isCurrent && <Badge variant="success">Current Tab Session</Badge>}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        Browser: {s.browserName} · IP: {s.ipAddress ?? 'Unknown'}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        Signed in: {new Date(s.createdAt).toLocaleString()} · Last activity:{' '}
                        {new Date(s.lastSeenAt).toLocaleString()}
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={revokingId === s.id}
                      onClick={() => void revokeSingleSession(s.id, s.isCurrent)}
                      className="gap-1.5 text-xs"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {s.isCurrent ? 'Log Out This Device' : 'Revoke Device'}
                    </Button>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="mfa">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Smartphone className="h-4 w-4 text-primary" />
                  <CardTitle>Optional Authenticator MFA (TOTP)</CardTitle>
                </div>
                <Badge variant={mfaStatus.isEnabled ? 'success' : 'secondary'}>
                  {mfaStatus.isEnabled ? 'MFA Enabled' : 'Optional · Disabled'}
                </Badge>
              </div>
              <CardDescription>
                Add a 6-digit authenticator app code for extra sign-in security.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {mfaStatus.recommendedForRole && !mfaStatus.isEnabled && (
                <div className="flex items-center gap-2 rounded-md border border-blue-500/30 bg-blue-500/10 px-3.5 py-2.5 text-xs text-blue-900 dark:text-blue-200">
                  <ShieldAlert className="h-4 w-4 shrink-0" />
                  <span>
                    Strongly recommended for the Organisation Owner account to guard payroll, user governance, and audit logs.
                  </span>
                </div>
              )}

              {recoveryCodesOnce && (
                <div className="space-y-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                      <CheckCircle2 className="h-4 w-4" />
                      <span>One-Time Backup Recovery Codes (Save Now)</span>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        void navigator.clipboard.writeText(recoveryCodesOnce.join('\n'));
                        toast({ title: 'Recovery codes copied', variant: 'success' });
                      }}
                      className="gap-1.5 text-xs"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Copy All
                    </Button>
                  </div>
                  <div className="grid grid-cols-2 gap-2 font-mono text-xs sm:grid-cols-5">
                    {recoveryCodesOnce.map((code) => (
                      <div key={code} className="rounded border bg-background px-2 py-1 text-center">
                        {code}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {!mfaStatus.isEnabled ? (
                mfaSetupData ? (
                  <form onSubmit={confirmMfaSetup} className="grid gap-6 md:grid-cols-2">
                    <div className="space-y-3 rounded-lg border p-4 text-center">
                      <div className="text-xs font-semibold">1. Scan QR in Authenticator App</div>
                      <div
                        className="mx-auto flex w-fit justify-center rounded-lg border bg-white p-3"
                        dangerouslySetInnerHTML={{ __html: mfaSetupData.qrSvg }}
                      />
                      <div className="text-[11px] text-muted-foreground">
                        Manual key:{' '}
                        <span className="font-mono font-semibold text-foreground">
                          {mfaSetupData.manualSecret}
                        </span>
                      </div>
                    </div>
                    <div className="space-y-4 rounded-lg border p-4">
                      <div className="text-xs font-semibold">2. Confirm 6-Digit Code</div>
                      <div className="space-y-1.5">
                        <Label htmlFor="mfa-verify-code">Authenticator Code</Label>
                        <Input
                          id="mfa-verify-code"
                          value={mfaConfirmCode}
                          onChange={(e) => setMfaConfirmCode(e.target.value)}
                          placeholder="123456"
                          required
                        />
                      </div>
                      <div className="flex gap-2">
                        <Button type="submit" disabled={mfaBusy}>
                          {mfaBusy ? 'Activating...' : 'Confirm & Enable MFA'}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setMfaSetupData(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  </form>
                ) : (
                  <Button onClick={() => void beginMfaSetup()} disabled={mfaBusy} className="gap-2">
                    <ShieldCheck className="h-4 w-4" />
                    {mfaBusy ? 'Preparing QR Code...' : 'Set Up Authenticator MFA'}
                  </Button>
                )
              ) : (
                <div className="space-y-4 rounded-lg border p-4">
                  <div className="text-xs text-muted-foreground">
                    Enabled since{' '}
                    <span className="font-medium text-foreground">
                      {mfaStatus.enabledAt ? new Date(mfaStatus.enabledAt).toLocaleString() : 'Active'}
                    </span>{' '}
                    · Unused backup recovery codes:{' '}
                    <span className="font-semibold text-foreground">
                      {mfaStatus.remainingRecoveryCodesCount}
                    </span>
                  </div>

                  <div className="max-w-sm space-y-2">
                    <Label htmlFor="mfa-reauth-pw">
                      Re-enter Current Password to Manage Recovery Codes or Disable MFA
                    </Label>
                    <PasswordInput
                      id="mfa-reauth-pw"
                      value={mfaActionPassword}
                      onChange={(e) => setMfaActionPassword(e.target.value)}
                      placeholder="Current password"
                    />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={mfaBusy}
                      onClick={() => void regenerateRecoveryCodes()}
                    >
                      Regenerate Backup Recovery Codes
                    </Button>
                    <Button
                      variant="destructive"
                      size="sm"
                      disabled={mfaBusy}
                      onClick={() => void disableMfa()}
                    >
                      Disable Two-Factor Authentication
                    </Button>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
