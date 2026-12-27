'use client';

import { useState, type FormEvent } from 'react';
import {
  Activity,
  CheckCircle2,
  Copy,
  Eye,
  KeyRound,
  LockOpen,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Trash2,
  UserCog,
  UserX,
} from 'lucide-react';
import type {
  EmployeeDto,
  LoginAttemptDto,
  OrganisationSettingsDto,
  UserAccountDetailDto,
  UserRoleSummaryDto,
} from '@shared/contracts';
import {
  ALL_PERMISSIONS,
  PERMISSION_LABELS,
  ROLE_PERMISSION_MATRIX,
  type OrgRole,
  type PermissionCapability,
} from '@shared/security/permissions';
import { Badge } from '@components/ui/badge';
import { Button } from '@components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@components/ui/dialog';
import { Input } from '@components/ui/input';
import { Label } from '@components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@components/ui/tabs';
import { useToast } from '@components/ui/toast';
import { PasswordInput, PasswordStrengthMeter } from '@features/auth/ui/password-field';

const ALL_ROLES: readonly OrgRole[] = ['OWNER', 'ADMIN', 'EMPLOYEE'];

export interface UsersRolesPanelProps {
  initialUsers: readonly UserRoleSummaryDto[];
  employees: readonly EmployeeDto[];
  currentUserId: string;
  isOwner: boolean;
  organisationSettings: OrganisationSettingsDto;
  initialActivity: {
    readonly loginAttempts: { readonly items: readonly LoginAttemptDto[] };
    readonly securityEvents: readonly {
      id: string;
      action: string;
      module: string;
      actorUserId: string | null;
      actorRole: string;
      entityType: string;
      entityId: string | null;
      ipAddress: string | null;
      occurredAt: string;
    }[];
  };
}

export function UsersRolesPanel({
  initialUsers,
  employees,
  currentUserId,
  isOwner,
  organisationSettings,
  initialActivity,
}: UsersRolesPanelProps) {
  const { toast } = useToast();
  const [users, setUsers] = useState<UserRoleSummaryDto[]>(() => [...initialUsers]);

  // Search & filters
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  // One-time temporary password banner
  const [oneTimeTempBanner, setOneTimeTempBanner] = useState<{
    email: string;
    tempPassword: string;
    label: string;
  } | null>(null);

  // Create Staff User Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newName, setNewName] = useState('');
  const [newRole, setNewRole] = useState<OrgRole>('EMPLOYEE');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [requirePwChange, setRequirePwChange] = useState(false);
  const [newEmpId, setNewEmpId] = useState<string>('__none__');
  const [creating, setCreating] = useState(false);

  // Edit User / Role / Permissions Modal
  const [editing, setEditing] = useState<UserRoleSummaryDto | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editRole, setEditRole] = useState<OrgRole>('ADMIN');
  const [editStatus, setEditStatus] = useState<'ACTIVE' | 'SUSPENDED'>('ACTIVE');
  const [editMustChangePw, setEditMustChangePw] = useState(false);
  const [editGrants, setEditGrants] = useState<PermissionCapability[]>([]);
  const [editRevokes, setEditRevokes] = useState<PermissionCapability[]>([]);
  const [editReason, setEditReason] = useState('Role & capability update');
  const [saving, setSaving] = useState(false);

  // Account Details & Sessions Modal
  const [detailUser, setDetailUser] = useState<UserAccountDetailDto | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Permanent Delete Confirmation Modal
  const [deleteTarget, setDeleteTarget] = useState<UserRoleSummaryDto | null>(null);
  const [deletingUser, setDeletingUser] = useState(false);

  // Reset Password Modal
  const [resetTarget, setResetTarget] = useState<UserRoleSummaryDto | null>(null);
  const [resetMode, setResetMode] = useState<'GENERATE_TEMP' | 'SET_PASSWORD'>('SET_PASSWORD');
  const [resetNewPw, setResetNewPw] = useState('');
  const [resetConfirmPw, setResetConfirmPw] = useState('');
  const [resetForceChange, setResetForceChange] = useState(false);
  const [resetRevokeSessions, setResetRevokeSessions] = useState(true);
  const [resetting, setResetting] = useState(false);

  // Activity Log State
  const [loginAttempts, setLoginAttempts] = useState<LoginAttemptDto[]>(() => [
    ...initialActivity.loginAttempts.items,
  ]);
  const [securityEvents, setSecurityEvents] = useState(() => [...initialActivity.securityEvents]);

  // Owner Auth Policy Settings state
  const [maxFailed, setMaxFailed] = useState(String(organisationSettings.maxFailedLoginAttempts));
  const [lockoutMins, setLockoutMins] = useState(String(organisationSettings.lockoutDurationMinutes));
  const [sessionMins, setSessionMins] = useState(String(organisationSettings.sessionMaxAgeMinutes));
  const [rememberDays, setRememberDays] = useState(String(organisationSettings.rememberMeDays));
  const [minPwLen, setMinPwLen] = useState(String(organisationSettings.minPasswordLength));
  const [reuseCount, setReuseCount] = useState(String(organisationSettings.enforcePasswordReuseCount));
  const [savingPolicy, setSavingPolicy] = useState(false);

  const permittedAssignableRoles = isOwner
    ? ALL_ROLES
    : ALL_ROLES.filter((r) => r !== 'OWNER');

  const filteredUsers = users.filter((u) => {
    if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
    if (statusFilter === 'ACTIVE' && u.status !== 'ACTIVE') return false;
    if (statusFilter === 'SUSPENDED' && u.status !== 'SUSPENDED') return false;
    if (statusFilter === 'LOCKED' && !u.isLocked) return false;
    if (statusFilter === 'MUST_CHANGE_PASSWORD' && !u.mustChangePassword) return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      u.fullName.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      (u.employeeCode ?? '').toLowerCase().includes(q) ||
      (u.phone ?? '').toLowerCase().includes(q)
    );
  });

  function openEditModal(user: UserRoleSummaryDto) {
    setEditing(user);
    setEditFullName(user.fullName);
    setEditEmail(user.email);
    setEditRole(user.role);
    setEditStatus(user.status);
    setEditMustChangePw(user.mustChangePassword);
    setEditGrants([...user.grantedPermissions]);
    setEditRevokes([...user.revokedPermissions]);
    setEditReason('Authorised account & access review');
  }

  async function openDetailDrawer(user: UserRoleSummaryDto) {
    setLoadingDetail(true);
    try {
      const res = await fetch(`/api/v1/users/${user.id}`);
      const json = (await res.json()) as { data?: UserAccountDetailDto; error?: { message: string } };
      if (!res.ok || !json.data) {
        toast({ title: 'Could not load account details', description: json.error?.message, variant: 'error' });
        return;
      }
      setDetailUser(json.data);
    } finally {
      setLoadingDetail(false);
    }
  }

  async function refreshActivity() {
    const res = await fetch('/api/v1/auth/activity?page=1&pageSize=30');
    const json = (await res.json()) as {
      data?: UsersRolesPanelProps['initialActivity'];
    };
    if (res.ok && json.data) {
      setLoginAttempts([...json.data.loginAttempts.items]);
      setSecurityEvents([...json.data.securityEvents]);
    }
  }

  function toggleOverride(cap: PermissionCapability, roleDefaults: readonly PermissionCapability[]) {
    const isDefault = roleDefaults.includes(cap);
    if (isDefault) {
      setEditGrants((prev) => prev.filter((p) => p !== cap));
      setEditRevokes((prev) =>
        prev.includes(cap) ? prev.filter((p) => p !== cap) : [...prev, cap],
      );
    } else {
      setEditRevokes((prev) => prev.filter((p) => p !== cap));
      setEditGrants((prev) =>
        prev.includes(cap) ? prev.filter((p) => p !== cap) : [...prev, cap],
      );
    }
  }

  async function handleCreateUser(e: FormEvent) {
    e.preventDefault();
    if (newPassword.length < organisationSettings.minPasswordLength) {
      toast({
        title: 'Password too short',
        description: `Password must be at least ${organisationSettings.minPasswordLength} characters.`,
        variant: 'error',
      });
      return;
    }
    if (newPassword !== confirmNewPassword) {
      toast({
        title: 'Passwords do not match',
        description: 'Password and confirm password must match.',
        variant: 'error',
      });
      return;
    }
    setCreating(true);
    try {
      const res = await fetch('/api/v1/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: newEmail.trim().toLowerCase(),
          fullName: newName.trim(),
          role: newRole,
          generateTemporaryPassword: false,
          password: newPassword,
          requirePasswordChange: requirePwChange,
          employeeId: newEmpId === '__none__' ? null : newEmpId,
        }),
      });
      const json = (await res.json()) as {
        data?: { user: UserRoleSummaryDto; temporaryPasswordOnce?: string };
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({ title: 'Could not create user', description: json.error?.message, variant: 'error' });
        return;
      }
      setUsers((prev) => [...prev, json.data!.user]);
      setCreateOpen(false);
      setNewEmail('');
      setNewName('');
      setNewPassword('');
      setConfirmNewPassword('');
      setRequirePwChange(false);
      toast({
        title: 'User Account Created',
        description: `${json.data.user.email} is active with the assigned password.`,
        variant: 'success',
      });
      void refreshActivity();
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveUser(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        fullName: editFullName.trim(),
        email: editEmail.trim().toLowerCase(),
        status: editStatus,
        mustChangePassword: editMustChangePw,
        reason: editReason.trim() || undefined,
      };
      if (editing.id !== currentUserId) {
        payload.role = editRole;
      }
      if (isOwner) {
        payload.grantedPermissions = editGrants;
        payload.revokedPermissions = editRevokes;
      }

      const res = await fetch(`/api/v1/users/${editing.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        data?: UserRoleSummaryDto;
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({ title: 'Update rejected', description: json.error?.message, variant: 'error' });
        return;
      }
      setUsers((prev) => prev.map((u) => (u.id === json.data!.id ? json.data! : u)));
      setEditing(null);
      toast({
        title: 'Account Updated & Audit Logged',
        description: `${json.data.fullName} · ${json.data.role}`,
        variant: 'success',
      });
      void refreshActivity();
    } finally {
      setSaving(false);
    }
  }

  async function handleResetPassword(e: FormEvent) {
    e.preventDefault();
    if (!resetTarget) return;
    if (resetMode === 'SET_PASSWORD' && resetNewPw !== resetConfirmPw) {
      toast({
        title: 'Passwords do not match',
        description: 'New password and confirmation must match.',
        variant: 'error',
      });
      return;
    }
    setResetting(true);
    try {
      const res = await fetch(`/api/v1/users/${resetTarget.id}/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: resetMode,
          ...(resetMode === 'SET_PASSWORD' ? { newPassword: resetNewPw } : {}),
          requirePasswordChange: resetForceChange,
          revokeSessions: resetRevokeSessions,
          reason: 'Administrator password reset',
        }),
      });
      const json = (await res.json()) as {
        data?: { user: UserRoleSummaryDto; temporaryPasswordOnce?: string };
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({ title: 'Reset rejected', description: json.error?.message, variant: 'error' });
        return;
      }

      setUsers((prev) => prev.map((u) => (u.id === json.data!.user.id ? json.data!.user : u)));
      if (json.data.temporaryPasswordOnce) {
        setOneTimeTempBanner({
          email: json.data.user.email,
          tempPassword: json.data.temporaryPasswordOnce,
          label: 'Temporary Reset Password (Displayed Once)',
        });
      }
      setResetTarget(null);
      setResetNewPw('');
      setResetConfirmPw('');
      toast({ title: 'Password Reset Complete', variant: 'success' });
      void refreshActivity();
    } finally {
      setResetting(false);
    }
  }

  async function handleUnlockUser(user: UserRoleSummaryDto) {
    const res = await fetch(`/api/v1/users/${user.id}/unlock`, { method: 'POST' });
    const json = (await res.json()) as { data?: UserRoleSummaryDto; error?: { message: string } };
    if (!res.ok || !json.data) {
      toast({ title: 'Unlock failed', description: json.error?.message, variant: 'error' });
      return;
    }
    setUsers((prev) => prev.map((u) => (u.id === json.data!.id ? json.data! : u)));
    toast({ title: 'Account Unlocked', description: user.email, variant: 'success' });
    void refreshActivity();
  }

  const [revokingSessionId, setRevokingSessionId] = useState<string | null>(null);

  async function handleRevokeAllSessions(user: UserRoleSummaryDto) {
    if (!window.confirm(`Revoke all active login sessions for ${user.fullName} (${user.email})?`)) {
      return;
    }
    const res = await fetch(`/api/v1/users/${user.id}/revoke-sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Administrator session revocation' }),
    });
    if (!res.ok) {
      const json = (await res.json()) as { error?: { message: string } };
      toast({ title: 'Revoke failed', description: json.error?.message, variant: 'error' });
      return;
    }
    toast({ title: 'All Sessions Revoked', description: user.email, variant: 'success' });
    if (detailUser?.id === user.id) {
      setDetailUser((prev) => (prev ? { ...prev, activeSessions: [] } : null));
    }
    void refreshActivity();
  }

  async function handleRevokeSingleSession(user: UserRoleSummaryDto, sessionId: string) {
    if (!window.confirm(`Revoke this individual session for ${user.fullName} (${user.email})?`)) {
      return;
    }
    setRevokingSessionId(sessionId);
    try {
      const res = await fetch(`/api/v1/users/${user.id}/revoke-sessions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          reason: 'Administrator individual session revocation',
        }),
      });
      if (!res.ok) {
        const json = (await res.json()) as { error?: { message: string } };
        toast({ title: 'Revoke failed', description: json.error?.message, variant: 'error' });
        return;
      }
      toast({ title: 'Session Revoked', description: `${user.email} device signed out.`, variant: 'success' });
      if (detailUser?.id === user.id) {
        setDetailUser((prev) =>
          prev
            ? { ...prev, activeSessions: prev.activeSessions.filter((s) => s.id !== sessionId) }
            : null,
        );
      }
      void refreshActivity();
    } finally {
      setRevokingSessionId(null);
    }
  }

  async function handleToggleStatusQuick(user: UserRoleSummaryDto) {
    const nextStatus = user.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    if (
      !window.confirm(
        nextStatus === 'SUSPENDED'
          ? `Deactivate account ${user.email}? Active sessions will be terminated immediately.`
          : `Reactivate account ${user.email}?`,
      )
    ) {
      return;
    }
    const res = await fetch(`/api/v1/users/${user.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: nextStatus,
        reason: `Quick ${nextStatus === 'ACTIVE' ? 'activation' : 'deactivation'}`,
      }),
    });
    const json = (await res.json()) as { data?: UserRoleSummaryDto; error?: { message: string } };
    if (!res.ok || !json.data) {
      toast({ title: 'Status change rejected', description: json.error?.message, variant: 'error' });
      return;
    }
    setUsers((prev) => prev.map((u) => (u.id === json.data!.id ? json.data! : u)));
    toast({ title: `Account ${nextStatus}`, description: user.email, variant: 'success' });
  }

  async function handleDeleteUser() {
    if (!deleteTarget) return;
    setDeletingUser(true);
    try {
      const res = await fetch(`/api/v1/users/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      const json = (await res.json()) as {
        data?: { deletedUserId: string; email: string };
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({
          title: 'Could not delete user',
          description: json.error?.message ?? 'Unable to delete user account.',
          variant: 'error',
        });
        return;
      }
      setUsers((prev) => prev.filter((u) => u.id !== deleteTarget.id));
      if (detailUser?.id === deleteTarget.id) {
        setDetailUser(null);
      }
      if (editing?.id === deleteTarget.id) {
        setEditing(null);
      }
      if (resetTarget?.id === deleteTarget.id) {
        setResetTarget(null);
      }
      toast({
        title: 'User Permanently Deleted',
        description: `${deleteTarget.fullName} (${deleteTarget.email}) has been removed.`,
        variant: 'success',
      });
      setDeleteTarget(null);
      void refreshActivity();
    } finally {
      setDeletingUser(false);
    }
  }

  async function handleSaveAuthPolicy(e: FormEvent) {
    e.preventDefault();
    setSavingPolicy(true);
    try {
      const res = await fetch('/api/v1/company/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          maxFailedLoginAttempts: Number(maxFailed),
          lockoutDurationMinutes: Number(lockoutMins),
          sessionMaxAgeMinutes: Number(sessionMins),
          rememberMeDays: Number(rememberDays),
          minPasswordLength: Number(minPwLen),
          enforcePasswordReuseCount: Number(reuseCount),
        }),
      });
      const json = (await res.json()) as { error?: { message: string } };
      if (!res.ok) {
        toast({ title: 'Policy update rejected', description: json.error?.message, variant: 'error' });
        return;
      }
      toast({ title: 'Authentication Security Policy Updated', variant: 'success' });
    } finally {
      setSavingPolicy(false);
    }
  }

  const baseMatrix = ROLE_PERMISSION_MATRIX[editRole] ?? [];

  return (
    <div className="space-y-6">
      {oneTimeTempBanner && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-xs">
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 font-semibold text-amber-900 dark:text-amber-200">
              <CheckCircle2 className="h-4 w-4" />
              <span>{oneTimeTempBanner.label}</span>
            </div>
            <div>
              Email: <span className="font-mono font-semibold">{oneTimeTempBanner.email}</span> ·
              Temporary Password:{' '}
              <span className="rounded bg-background px-2 py-0.5 font-mono font-bold text-foreground">
                {oneTimeTempBanner.tempPassword}
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Copy and share this temporary password securely now. It is hashed in PostgreSQL and cannot be retrieved again.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void navigator.clipboard.writeText(oneTimeTempBanner.tempPassword);
                toast({ title: 'Temporary password copied', variant: 'success' });
              }}
              className="gap-1.5"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy Password
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setOneTimeTempBanner(null)}>
              Dismiss
            </Button>
          </div>
        </div>
      )}

      <Tabs defaultValue="accounts">
        <TabsList>
          <TabsTrigger value="accounts">User Accounts ({users.length})</TabsTrigger>
          <TabsTrigger value="activity">Login &amp; Security Activity</TabsTrigger>
          {isOwner && <TabsTrigger value="policy">Auth &amp; Lockout Policy</TabsTrigger>}
        </TabsList>

        <TabsContent value="accounts">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-primary" />
                    <CardTitle>User Accounts</CardTitle>
                  </div>
                  <CardDescription>
                    {isOwner
                      ? 'Manage roles, permissions, passwords, and active sessions.'
                      : 'Manage employee accounts, password resets, and active sessions.'}
                  </CardDescription>
                </div>

                <Dialog open={createOpen} onOpenChange={setCreateOpen}>
                  <DialogTrigger asChild>
                    <Button size="sm" className="gap-1.5">
                      <Plus className="h-3.5 w-3.5" />
                      Create Account
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Create User Account</DialogTitle>
                      <DialogDescription>
                        Assign a role and set initial login credentials.
                      </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleCreateUser} className="space-y-3">
                      <div className="space-y-1">
                        <Label htmlFor="cu-name">Full Name</Label>
                        <Input
                          id="cu-name"
                          value={newName}
                          onChange={(e) => setNewName(e.target.value)}
                          required
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="cu-email">Work Email</Label>
                        <Input
                          id="cu-email"
                          type="email"
                          value={newEmail}
                          onChange={(e) => setNewEmail(e.target.value)}
                          placeholder="employee@company.com"
                          required
                        />
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label>Assigned Role</Label>
                          <Select value={newRole} onValueChange={(v) => setNewRole(v as OrgRole)}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              {permittedAssignableRoles.map((r) => (
                                <SelectItem key={r} value={r}>{r}</SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <div className="space-y-1">
                          <Label>Linked Employee</Label>
                          <Select value={newEmpId} onValueChange={setNewEmpId}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="__none__">No linked profile</SelectItem>
                              {employees.map((emp) => (
                                <SelectItem key={emp.id} value={emp.id}>
                                  {emp.employeeCode} · {emp.fullName}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <Label htmlFor="cu-pw">
                          Password (min {organisationSettings.minPasswordLength} chars)
                        </Label>
                        <PasswordInput
                          id="cu-pw"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="Enter account password"
                          required
                          minLength={organisationSettings.minPasswordLength}
                        />
                        <PasswordStrengthMeter
                          password={newPassword}
                          minLength={organisationSettings.minPasswordLength}
                        />
                      </div>

                      <div className="space-y-1">
                        <Label htmlFor="cu-pw-confirm">Confirm Password</Label>
                        <PasswordInput
                          id="cu-pw-confirm"
                          value={confirmNewPassword}
                          onChange={(e) => setConfirmNewPassword(e.target.value)}
                          placeholder="Re-enter account password"
                          required
                          minLength={organisationSettings.minPasswordLength}
                        />
                      </div>

                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        <input
                          type="checkbox"
                          checked={requirePwChange}
                          onChange={(e) => setRequirePwChange(e.target.checked)}
                          className="h-4 w-4 rounded border-input"
                        />
                        <span>Require password change on next login</span>
                      </label>

                      <DialogFooter>
                        <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                          Cancel
                        </Button>
                        <Button type="submit" disabled={creating}>
                          {creating ? 'Creating...' : 'Create Active User'}
                        </Button>
                      </DialogFooter>
                    </form>
                  </DialogContent>
                </Dialog>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-4">
                <div className="relative sm:col-span-2">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search name, employee ID, phone, or email..."
                    className="pl-8"
                  />
                </div>
                <Select value={roleFilter} onValueChange={setRoleFilter}>
                  <SelectTrigger><SelectValue placeholder="Filter Role" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All Roles</SelectItem>
                    {permittedAssignableRoles.map((r) => (
                      <SelectItem key={r} value={r}>{r}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger><SelectValue placeholder="Filter Status" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All Account States</SelectItem>
                    <SelectItem value="ACTIVE">Active Accounts</SelectItem>
                    <SelectItem value="SUSPENDED">Inactive / Suspended</SelectItem>
                    <SelectItem value="LOCKED">Locked Accounts</SelectItem>
                    <SelectItem value="MUST_CHANGE_PASSWORD">Password Change Required</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Staff Account</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Linked Employee &amp; Phone</TableHead>
                    <TableHead>Status &amp; Flags</TableHead>
                    <TableHead>Last Login / Created</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredUsers.map((u) => (
                    <TableRow key={u.id}>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1.5 font-medium text-foreground">
                          <span>{u.fullName}</span>
                          {u.id === currentUserId && (
                            <Badge variant="outline" className="text-[10px]">You</Badge>
                          )}
                          {u.mfaEnabled && (
                            <Badge variant="success" className="text-[10px]">MFA</Badge>
                          )}
                        </div>
                        <div className="font-mono text-xs text-muted-foreground">{u.email}</div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={u.role === 'OWNER' ? 'default' : 'secondary'}>
                          {u.role}
                        </Badge>
                        <div className="mt-1 text-[10px] text-muted-foreground">
                          {u.effectivePermissions.length}/{ALL_PERMISSIONS.length} capabilities
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        <div>
                          {u.employeeCode ? `${u.employeeCode} · ${u.employeeName ?? ''}` : 'Unlinked'}
                        </div>
                        {u.phone && <div className="font-mono text-[11px]">{u.phone}</div>}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          <Badge variant={u.status === 'ACTIVE' ? 'success' : 'destructive'}>
                            {u.status}
                          </Badge>
                          {u.isLocked && <Badge variant="warning">LOCKED</Badge>}
                          {u.mustChangePassword && <Badge variant="outline">Temp Pw Reset Due</Badge>}
                        </div>
                      </TableCell>
                      <TableCell className="text-[11px] text-muted-foreground tabular-nums">
                        <div>
                          Last: {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never'}
                        </div>
                        <div>Created: {new Date(u.createdAt).toLocaleDateString()}</div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex flex-wrap justify-end gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={loadingDetail}
                            onClick={() => void openDetailDrawer(u)}
                            title="View account sessions & login history"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => openEditModal(u)}
                            className="gap-1 text-xs"
                          >
                            <UserCog className="h-3.5 w-3.5" />
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setResetTarget(u);
                              setResetMode('SET_PASSWORD');
                              setResetNewPw('');
                              setResetConfirmPw('');
                              setResetForceChange(false);
                            }}
                            className="gap-1 text-xs"
                          >
                            <KeyRound className="h-3.5 w-3.5" />
                            Reset Pw
                          </Button>
                          {u.isLocked && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => void handleUnlockUser(u)}
                              className="gap-1 text-xs"
                            >
                              <LockOpen className="h-3.5 w-3.5" />
                              Unlock
                            </Button>
                          )}
                          {u.id !== currentUserId && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => void handleToggleStatusQuick(u)}
                              className="text-xs"
                              title={u.status === 'ACTIVE' ? 'Deactivate user' : 'Activate user'}
                            >
                              <UserX className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          {u.id !== currentUserId && (isOwner || u.role !== 'OWNER') && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setDeleteTarget(u)}
                              className="gap-1 border-destructive/30 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                              title={`Permanently delete ${u.fullName}`}
                              aria-label={`Delete user ${u.email}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="activity">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Activity className="h-4 w-4 text-primary" />
                    <CardTitle className="text-base">Recent Login Attempts</CardTitle>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => void refreshActivity()}>
                    Refresh
                  </Button>
                </div>
                <CardDescription>
                  Sign-in attempts, MFA prompts, and account lockouts.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Email</TableHead>
                      <TableHead>Outcome</TableHead>
                      <TableHead>IP &amp; Time</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loginAttempts.map((a) => (
                      <TableRow key={a.id}>
                        <TableCell className="font-mono text-xs">{a.email}</TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              a.outcome === 'SUCCEEDED'
                                ? 'success'
                                : a.outcome === 'MFA_REQUIRED'
                                  ? 'secondary'
                                  : 'destructive'
                            }
                          >
                            {a.outcome}
                          </Badge>
                          {a.failureReason && (
                            <div className="mt-0.5 text-[10px] text-muted-foreground">
                              {a.failureReason}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-[11px] text-muted-foreground tabular-nums">
                          <div>{a.ipAddress ?? '—'}</div>
                          <div>{new Date(a.occurredAt).toLocaleString()}</div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 text-primary" />
                  <CardTitle className="text-base">Authentication &amp; Account Audit Events</CardTitle>
                </div>
                <CardDescription>
                  Security log for user, role, password, and session events.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Action</TableHead>
                      <TableHead>Actor Role</TableHead>
                      <TableHead>Time</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {securityEvents.map((ev) => (
                      <TableRow key={ev.id}>
                        <TableCell className="font-mono text-xs">{ev.action}</TableCell>
                        <TableCell><Badge variant="outline">{ev.actorRole}</Badge></TableCell>
                        <TableCell className="text-[11px] text-muted-foreground tabular-nums">
                          {new Date(ev.occurredAt).toLocaleString()}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {isOwner && (
          <TabsContent value="policy">
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Sliders className="h-4 w-4 text-primary" />
                  <CardTitle>Owner Authentication &amp; Lockout Policy</CardTitle>
                </div>
                <CardDescription>
                  Configure password strength, lockout thresholds, and session duration.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleSaveAuthPolicy} className="grid max-w-2xl gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="pol-maxfail">Max Failed Login Attempts</Label>
                    <Input id="pol-maxfail" type="number" min={3} max={20} value={maxFailed} onChange={(e) => setMaxFailed(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="pol-lockmins">Lockout Duration (Minutes)</Label>
                    <Input id="pol-lockmins" type="number" min={1} max={1440} value={lockoutMins} onChange={(e) => setLockoutMins(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="pol-sessmins">Standard Session Timeout (Minutes)</Label>
                    <Input id="pol-sessmins" type="number" min={30} max={43200} value={sessionMins} onChange={(e) => setSessionMins(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="pol-remdays">Remember Me Session Days</Label>
                    <Input id="pol-remdays" type="number" min={1} max={90} value={rememberDays} onChange={(e) => setRememberDays(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="pol-minpw">Minimum Password Length</Label>
                    <Input id="pol-minpw" type="number" min={8} max={32} value={minPwLen} onChange={(e) => setMinPwLen(e.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="pol-reuse">Prevent Password Reuse (Last N)</Label>
                    <Input id="pol-reuse" type="number" min={0} max={10} value={reuseCount} onChange={(e) => setReuseCount(e.target.value)} />
                  </div>
                  <div className="sm:col-span-2">
                    <Button type="submit" disabled={savingPolicy}>
                      {savingPolicy ? 'Saving Policy...' : 'Save Authentication Policy'}
                    </Button>
                  </div>
                </form>
              </CardContent>
            </Card>
          </TabsContent>
        )}
      </Tabs>

      {/* Edit Account / Role / Permissions Modal */}
      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-h-[88vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UserCog className="h-4 w-4 text-primary" />
              Configure Account: {editing?.fullName}
            </DialogTitle>
            <DialogDescription>
              Edit account info, role, activation status, forced password change, and capability overrides. Every change logs to the audit trail.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveUser} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Full Name</Label>
                <Input value={editFullName} onChange={(e) => setEditFullName(e.target.value)} required />
              </div>
              <div className="space-y-1">
                <Label>Login Email</Label>
                <Input type="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} required />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Role</Label>
                <Select
                  value={editRole}
                  onValueChange={(v) => setEditRole(v as OrgRole)}
                  disabled={editing?.id === currentUserId}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {permittedAssignableRoles.map((r) => (
                      <SelectItem key={r} value={r}>{r}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Account Status</Label>
                <Select
                  value={editStatus}
                  onValueChange={(v) => setEditStatus(v as 'ACTIVE' | 'SUSPENDED')}
                  disabled={editing?.id === currentUserId}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ACTIVE">ACTIVE</SelectItem>
                    <SelectItem value="SUSPENDED">SUSPENDED</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={editMustChangePw}
                onChange={(e) => setEditMustChangePw(e.target.checked)}
                className="h-4 w-4 rounded border-input"
              />
              <span>Force password change on next login</span>
            </label>

            {isOwner && (
              <div className="space-y-2">
                <Label className="text-xs font-semibold">Granular Capability Matrix ({editRole} baseline + overrides)</Label>
                <div className="grid max-h-56 gap-1.5 overflow-y-auto rounded-md border p-3 sm:grid-cols-2">
                  {ALL_PERMISSIONS.map((cap) => {
                    const isDefault = baseMatrix.includes(cap);
                    const effective =
                      (isDefault || editGrants.includes(cap)) && !editRevokes.includes(cap);
                    const isOverride = editGrants.includes(cap) || editRevokes.includes(cap);
                    return (
                      <label
                        key={cap}
                        className="flex cursor-pointer items-start gap-2 rounded border p-2 text-xs hover:bg-muted/40"
                      >
                        <input
                          type="checkbox"
                          checked={effective}
                          disabled={editing?.role === 'OWNER' && cap === 'users:manage'}
                          onChange={() => toggleOverride(cap, baseMatrix)}
                          className="mt-0.5 h-3.5 w-3.5"
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1 font-mono text-[11px] font-medium">
                            <span>{cap}</span>
                            {isOverride && (
                              <Badge variant="warning" className="text-[9px]">
                                {editGrants.includes(cap) ? 'GRANTED' : 'REVOKED'}
                              </Badge>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {PERMISSION_LABELS[cap]}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="space-y-1">
              <Label>Audit Reason</Label>
              <Input value={editReason} onChange={(e) => setEditReason(e.target.value)} required />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Saving Account...' : 'Save Account Changes'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Admin / Owner Password Reset Modal */}
      <Dialog open={Boolean(resetTarget)} onOpenChange={(o) => !o && setResetTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reset User Password: {resetTarget?.fullName}</DialogTitle>
            <DialogDescription>
              Administrators cannot view existing passwords. Generate a new one-time temporary password or set an explicit replacement password.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleResetPassword} className="space-y-3">
            <div className="space-y-1">
              <Label>Reset Method</Label>
              <Select
                value={resetMode}
                onValueChange={(v) => setResetMode(v as 'GENERATE_TEMP' | 'SET_PASSWORD')}
              >
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="SET_PASSWORD">Set Custom Password</SelectItem>
                  <SelectItem value="GENERATE_TEMP">Generate Temporary Password</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {resetMode === 'SET_PASSWORD' && (
              <>
                <div className="space-y-1">
                  <Label htmlFor="rp-admin-pw">New Password</Label>
                  <PasswordInput
                    id="rp-admin-pw"
                    value={resetNewPw}
                    onChange={(e) => setResetNewPw(e.target.value)}
                    placeholder="Enter new password"
                    required
                    minLength={organisationSettings.minPasswordLength}
                  />
                  <PasswordStrengthMeter
                    password={resetNewPw}
                    minLength={organisationSettings.minPasswordLength}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="rp-admin-pw-confirm">Confirm New Password</Label>
                  <PasswordInput
                    id="rp-admin-pw-confirm"
                    value={resetConfirmPw}
                    onChange={(e) => setResetConfirmPw(e.target.value)}
                    placeholder="Re-enter new password"
                    required
                    minLength={organisationSettings.minPasswordLength}
                  />
                </div>
              </>
            )}

            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={resetForceChange}
                onChange={(e) => setResetForceChange(e.target.checked)}
                className="h-4 w-4 rounded border-input"
              />
              <span>Force user to change password after login</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={resetRevokeSessions}
                onChange={(e) => setResetRevokeSessions(e.target.checked)}
                className="h-4 w-4 rounded border-input"
              />
              <span>Immediately revoke all active device sessions</span>
            </label>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setResetTarget(null)}>Cancel</Button>
              <Button type="submit" disabled={resetting}>
                {resetting ? 'Resetting...' : 'Apply Password Reset'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Account Detail & Sessions Drawer Modal */}
      <Dialog open={Boolean(detailUser)} onOpenChange={(o) => !o && setDetailUser(null)}>
        <DialogContent className="max-h-[86vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{detailUser?.fullName} — Account &amp; Session Details</DialogTitle>
            <DialogDescription>
              {detailUser?.email} · Role: {detailUser?.role} · MFA:{' '}
              {detailUser?.mfaEnabled ? 'Enabled' : 'Disabled'}
            </DialogDescription>
          </DialogHeader>
          {detailUser && (
            <div className="space-y-5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded border bg-muted/30 p-3">
                <div>
                  Status: <span className="font-semibold">{detailUser.status}</span> · Failed logins:{' '}
                  <span className="font-semibold">{detailUser.failedLoginCount}</span>
                </div>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => void handleRevokeAllSessions(detailUser)}
                >
                  Revoke All User Sessions
                </Button>
              </div>

              <div className="space-y-2">
                <div className="font-semibold">
                  Active Sessions ({detailUser.activeSessions.length})
                </div>
                {detailUser.activeSessions.length === 0 ? (
                  <p className="text-muted-foreground">No active sessions.</p>
                ) : (
                  detailUser.activeSessions.map((s) => (
                    <div
                      key={s.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded border p-2.5"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5 font-medium">
                          <span>{s.deviceLabel}</span>
                          <Badge variant="secondary" className="text-[10px]">
                            {s.browserName}
                          </Badge>
                          {s.rememberMe && (
                            <Badge variant="outline" className="text-[10px]">
                              Remembered
                            </Badge>
                          )}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          IP: {s.ipAddress ?? '—'} · Signed in:{' '}
                          {new Date(s.createdAt).toLocaleString()} · Last activity:{' '}
                          {new Date(s.lastSeenAt).toLocaleString()}
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          Expires: {new Date(s.expiresAt).toLocaleString()}
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={revokingSessionId === s.id}
                        onClick={() => void handleRevokeSingleSession(detailUser, s.id)}
                        className="text-xs"
                      >
                        {revokingSessionId === s.id ? 'Revoking...' : 'Revoke Session'}
                      </Button>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-2">
                <div className="font-semibold">Recent Login History</div>
                {detailUser.recentLoginAttempts.length === 0 ? (
                  <p className="text-muted-foreground">No login activity recorded yet.</p>
                ) : (
                  <div className="space-y-1.5">
                    {detailUser.recentLoginAttempts.map((a) => (
                      <div key={a.id} className="flex items-center justify-between rounded border px-2.5 py-1.5">
                        <div className="flex items-center gap-2">
                          <Badge variant={a.outcome === 'SUCCEEDED' ? 'success' : 'destructive'}>
                            {a.outcome}
                          </Badge>
                          <span className="text-muted-foreground">{a.failureReason ?? 'Authenticated'}</span>
                        </div>
                        <span className="text-[11px] text-muted-foreground tabular-nums">
                          {new Date(a.occurredAt).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Permanent Delete User Confirmation Dialog */}
      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => {
          if (!o && !deletingUser) setDeleteTarget(null);
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-destructive">Permanently Delete User Account</DialogTitle>
            <DialogDescription>
              This permanently removes the login account and cannot be undone.
            </DialogDescription>
          </DialogHeader>
          {deleteTarget && (
            <div className="space-y-3 text-xs">
              <div className="rounded-md border border-destructive/30 bg-destructive/5 p-3">
                <p className="font-semibold text-foreground">{deleteTarget.fullName}</p>
                <p className="font-mono text-[11px] text-muted-foreground">{deleteTarget.email}</p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Role: <span className="font-medium text-foreground">{deleteTarget.role}</span> ·
                  Status: <span className="font-medium text-foreground">{deleteTarget.status}</span>
                </p>
              </div>
              <p className="text-muted-foreground">
                Deleting this user immediately revokes and removes all active sessions, password
                reset tokens, invite tokens, and MFA settings for this account.
              </p>
              {deleteTarget.employeeId ? (
                <p className="text-muted-foreground">
                  Historical employee records (
                  <span className="font-medium text-foreground">
                    {deleteTarget.employeeCode ?? deleteTarget.employeeName ?? 'linked profile'}
                  </span>
                  ), attendance logs, payroll entries, salary slips, and security audit history are
                  preserved.
                </p>
              ) : (
                <p className="text-muted-foreground">
                  Historical security audit logs remain preserved.
                </p>
              )}
              <DialogFooter className="pt-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={deletingUser}
                  onClick={() => setDeleteTarget(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  disabled={deletingUser}
                  onClick={() => void handleDeleteUser()}
                  className="gap-1.5"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {deletingUser ? 'Deleting...' : 'Delete Permanently'}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
