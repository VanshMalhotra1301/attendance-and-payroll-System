'use client';

import { useState, type ChangeEvent, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Archive,
  ArrowLeft,
  DollarSign,
  Download,
  FileText,
  Lock,
  Mail,
  Pencil,
  Power,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  EmployeeDocumentDto,
  EmployeeDto,
  SalaryPackageDto,
  WorkShiftDto,
} from '@shared/contracts';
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
import { EmptyState } from '@components/ui/empty-state';
import { Input } from '@components/ui/input';
import { Label } from '@components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@components/ui/table';
import { Textarea } from '@components/ui/textarea';
import { useToast } from '@components/ui/toast';

export interface EmployeeProfileClientProps {
  initialEmployee: EmployeeDto;
  initialSalaryHistory: readonly SalaryPackageDto[];
  initialDocuments: readonly EmployeeDocumentDto[];
  canReadSalary: boolean;
  canWriteSalary: boolean;
  canManageEmployee: boolean;
  branches: readonly { id: string; name: string; code: string }[];
  departments: readonly { id: string; name: string; code: string }[];
  designations: readonly { id: string; title: string; code: string }[];
  shifts: readonly WorkShiftDto[];
  logs: readonly { id: string; action: string; entityType: string; actorRole: string; occurredAt: string }[];
}

export function EmployeeProfileClient({
  initialEmployee,
  initialSalaryHistory,
  initialDocuments,
  canReadSalary,
  canWriteSalary,
  canManageEmployee,
  branches,
  departments,
  designations,
  shifts,
  logs,
}: EmployeeProfileClientProps) {
  const router = useRouter();
  const { toast } = useToast();
  const [employee, setEmployee] = useState<EmployeeDto>(initialEmployee);
  const [salaryHistory, setSalaryHistory] = useState<SalaryPackageDto[]>(() => [...initialSalaryHistory]);
  const [documents, setDocuments] = useState<EmployeeDocumentDto[]>(() => [...initialDocuments]);
  const [busy, setBusy] = useState(false);

  // Edit Modal state
  const [editOpen, setEditOpen] = useState(false);
  const [firstName, setFirstName] = useState(employee.firstName);
  const [lastName, setLastName] = useState(employee.lastName);
  const [workEmail, setWorkEmail] = useState(employee.workEmail);
  const [phone, setPhone] = useState(employee.phone ?? '');
  const [branchId, setBranchId] = useState(employee.branchId);
  const [departmentId, setDepartmentId] = useState(employee.departmentId ?? '__none__');
  const [designationId, setDesignationId] = useState(employee.designationId ?? '__none__');
  const [defaultShiftId, setDefaultShiftId] = useState(employee.defaultShiftId);
  const [address, setAddress] = useState(employee.profileInfo?.address ?? '');
  const [permanentAddress, setPermanentAddress] = useState(employee.profileInfo?.permanentAddress ?? '');
  const [personalEmail, setPersonalEmail] = useState(employee.profileInfo?.personalEmail ?? '');
  const [dateOfBirth, setDateOfBirth] = useState(employee.profileInfo?.dateOfBirth ?? '');
  const [gender, setGender] = useState(employee.profileInfo?.gender ?? '');
  const [bloodGroup, setBloodGroup] = useState(employee.profileInfo?.bloodGroup ?? '');
  const [emergencyName, setEmergencyName] = useState(employee.profileInfo?.emergencyContactName ?? '');
  const [emergencyPhone, setEmergencyPhone] = useState(employee.profileInfo?.emergencyContactPhone ?? '');
  const [emergencyRelation, setEmergencyRelation] = useState(employee.profileInfo?.emergencyContactRelation ?? '');
  const [notes, setNotes] = useState(employee.profileInfo?.notes ?? '');

  // Salary Revision Modal state
  const [revOpen, setRevOpen] = useState(false);
  const [newMonthlyMajor, setNewMonthlyMajor] = useState(
    employee.monthlySalaryMinor ? String(Math.round(employee.monthlySalaryMinor / 100)) : '40000',
  );
  const [effectiveFrom, setEffectiveFrom] = useState('2026-12-26');
  const [revReason, setRevReason] = useState('Annual appraisal increment');

  // Exit & Separation Modal state
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [exitType, setExitType] = useState<'RESIGNATION' | 'TERMINATION' | 'RETIREMENT' | 'CONTRACT_END'>('RESIGNATION');
  const [terminationDate, setTerminationDate] = useState('2026-12-31');
  const [lastWorkingDate, setLastWorkingDate] = useState('2026-12-31');
  const [archiveReason, setArchiveReason] = useState('');
  const [exitNotes, setExitNotes] = useState('');

  // Document Upload Modal state
  const [docOpen, setDocOpen] = useState(false);
  const [docTitle, setDocTitle] = useState('');
  const [docCategory, setDocCategory] = useState<'ID_PROOF' | 'ADDRESS_PROOF' | 'OFFER_LETTER' | 'EXPERIENCE_LETTER' | 'TAX_FORM' | 'OTHER'>('ID_PROOF');
  const [docFileName, setDocFileName] = useState('');
  const [docDataUrl, setDocDataUrl] = useState('');

  // Generated Invite link
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);

  const isArchived = Boolean(employee.archivedAt) || employee.status === 'TERMINATED';

  function handleDocFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setDocFileName(file.name);
    if (!docTitle) {
      setDocTitle(file.name.replace(/\.[^.]+$/, ''));
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setDocDataUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/employees/${employee.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName: firstName.trim(),
          lastName: lastName.trim(),
          workEmail: workEmail.trim().toLowerCase(),
          phone: phone.trim() || null,
          branchId,
          departmentId: departmentId === '__none__' ? null : departmentId,
          designationId: designationId === '__none__' ? null : designationId,
          defaultShiftId,
          profileInfo: {
            address: address.trim() || null,
            permanentAddress: permanentAddress.trim() || null,
            personalEmail: personalEmail.trim() || null,
            dateOfBirth: dateOfBirth || null,
            gender: gender.trim() || null,
            bloodGroup: bloodGroup.trim() || null,
            emergencyContactName: emergencyName.trim() || null,
            emergencyContactPhone: emergencyPhone.trim() || null,
            emergencyContactRelation: emergencyRelation.trim() || null,
            notes: notes.trim() || null,
          },
          expectedVersion: employee.version,
        }),
      });
      const json = (await res.json()) as { data?: EmployeeDto; error?: { message: string } };
      if (!res.ok || !json.data) {
        toast({ title: 'Update failed', description: json.error?.message, variant: 'error' });
        return;
      }
      setEmployee(json.data);
      setEditOpen(false);
      toast({ title: 'Profile updated', variant: 'success' });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleStatus() {
    const nextStatus = employee.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED';
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/employees/${employee.id}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: nextStatus,
          reason: nextStatus === 'SUSPENDED' ? 'Profile deactivated from HR console' : 'Profile reactivated from HR console',
          expectedVersion: employee.version,
        }),
      });
      const json = (await res.json()) as { data?: EmployeeDto; error?: { message: string } };
      if (!res.ok || !json.data) {
        toast({ title: 'Status change failed', description: json.error?.message, variant: 'error' });
        return;
      }
      setEmployee(json.data);
      toast({
        title: nextStatus === 'SUSPENDED' ? 'Employee Deactivated' : 'Employee Activated',
        variant: nextStatus === 'SUSPENDED' ? 'warning' : 'success',
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleReviseSalary(e: FormEvent) {
    e.preventDefault();
    const major = Number(newMonthlyMajor);
    if (!Number.isFinite(major) || major <= 0) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/employees/${employee.id}/salary-packages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          monthlyCtcMinor: Math.round(major * 100),
          effectiveFrom,
          reason: revReason.trim() || 'Compensation revision',
        }),
      });
      const json = (await res.json()) as {
        data?: SalaryPackageDto[];
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({ title: 'Salary revision failed', description: json.error?.message, variant: 'error' });
        return;
      }
      setSalaryHistory(json.data);
      const latest = json.data[0];
      if (latest) {
        setEmployee((prev) => ({
          ...prev,
          monthlySalaryMinor: latest.monthlyCtcMinor,
          monthlySalaryFormatted: latest.monthlyCtcFormatted,
          currency: latest.currency,
        }));
      }
      setRevOpen(false);
      toast({ title: 'Salary structure updated & audit logged', variant: 'success' });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleArchive(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/employees/${employee.id}/archive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          exitType,
          terminationDate,
          lastWorkingDate: lastWorkingDate || terminationDate,
          reason: archiveReason.trim(),
          exitNotes: exitNotes.trim() || undefined,
          expectedVersion: employee.version,
        }),
      });
      const json = (await res.json()) as { data?: EmployeeDto; error?: { message: string } };
      if (!res.ok || !json.data) {
        toast({ title: 'Exit processing failed', description: json.error?.message, variant: 'error' });
        return;
      }
      setEmployee(json.data);
      setArchiveOpen(false);
      toast({
        title: 'Employee Separation Recorded',
        description: 'Historical payslips, attendance & documents remain permanently preserved.',
        variant: 'warning',
      });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function handleInvite() {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/employees/${employee.id}/invite`, { method: 'POST' });
      const json = (await res.json()) as {
        data?: { inviteTokenPreview: string };
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({ title: 'Invite failed', description: json.error?.message, variant: 'error' });
        return;
      }
      setInviteUrl(`/accept-invite?token=${encodeURIComponent(json.data.inviteTokenPreview)}`);
      toast({ title: 'Onboarding invite issued', variant: 'success' });
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadDocument(e: FormEvent) {
    e.preventDefault();
    if (!docDataUrl) {
      toast({ title: 'Select a PDF, PNG, JPEG, or WEBP file first', variant: 'error' });
      return;
    }
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/employees/${employee.id}/documents`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: docTitle.trim(),
          category: docCategory,
          fileName: docFileName,
          dataUrl: docDataUrl,
        }),
      });
      const json = (await res.json()) as {
        data?: EmployeeDocumentDto;
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({ title: 'Upload rejected', description: json.error?.message, variant: 'error' });
        return;
      }
      setDocuments((prev) => [json.data!, ...prev]);
      setDocOpen(false);
      setDocTitle('');
      setDocFileName('');
      setDocDataUrl('');
      toast({ title: 'Employee document securely stored', variant: 'success' });
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteDocument(docId: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/employees/${employee.id}/documents/${docId}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const json = (await res.json()) as { error?: { message: string } };
        toast({ title: 'Could not delete document', description: json.error?.message, variant: 'error' });
        return;
      }
      setDocuments((prev) => prev.filter((d) => d.id !== docId));
      toast({ title: 'Document removed', variant: 'default' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/admin"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Employee Directory
        </Link>

        {canManageEmployee && !isArchived && (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={handleInvite} disabled={busy} className="gap-1.5">
              <Mail className="h-3.5 w-3.5" />
              Send Invite
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleToggleStatus}
              disabled={busy}
              className="gap-1.5"
            >
              <Power className="h-3.5 w-3.5" />
              {employee.status === 'SUSPENDED' ? 'Activate' : 'Deactivate'}
            </Button>
            <Dialog open={editOpen} onOpenChange={setEditOpen}>
              <DialogTrigger asChild>
                <Button size="sm" variant="outline" className="gap-1.5">
                  <Pencil className="h-3.5 w-3.5" />
                  Edit Profile
                </Button>
              </DialogTrigger>
              <DialogContent className="max-h-[88vh] max-w-2xl overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>Edit Employee ({employee.employeeCode})</DialogTitle>
                  <DialogDescription>
                    Updates employment, personal &amp; emergency contact records with optimistic version guard.
                  </DialogDescription>
                </DialogHeader>
                <form onSubmit={handleSaveProfile} className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="prof-first">First Name</Label>
                      <Input id="prof-first" value={firstName} onChange={(e) => setFirstName(e.target.value)} required />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="prof-last">Last Name</Label>
                      <Input id="prof-last" value={lastName} onChange={(e) => setLastName(e.target.value)} required />
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="prof-email">Work Email</Label>
                      <Input id="prof-email" type="email" value={workEmail} onChange={(e) => setWorkEmail(e.target.value)} required />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="prof-phone">Phone</Label>
                      <Input id="prof-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="prof-branch">Branch</Label>
                      <Select value={branchId} onValueChange={setBranchId}>
                        <SelectTrigger id="prof-branch"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {branches.map((b) => (
                            <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="prof-shift">Default Shift</Label>
                      <Select value={defaultShiftId} onValueChange={setDefaultShiftId}>
                        <SelectTrigger id="prof-shift"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {shifts.map((s) => (
                            <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="prof-dept">Department</Label>
                      <Select value={departmentId} onValueChange={setDepartmentId}>
                        <SelectTrigger id="prof-dept"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">Unassigned</SelectItem>
                          {departments.map((d) => (
                            <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="prof-desig">Designation</Label>
                      <Select value={designationId} onValueChange={setDesignationId}>
                        <SelectTrigger id="prof-desig"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">Unassigned</SelectItem>
                          {designations.map((d) => (
                            <SelectItem key={d.id} value={d.id}>{d.title}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label htmlFor="prof-pemail">Personal Email</Label>
                      <Input id="prof-pemail" type="email" value={personalEmail} onChange={(e) => setPersonalEmail(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="prof-dob">Date of Birth</Label>
                      <Input id="prof-dob" type="date" value={dateOfBirth} onChange={(e) => setDateOfBirth(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="prof-blood">Gender / Blood Group</Label>
                      <div className="flex gap-1.5">
                        <Input placeholder="Gender" value={gender} onChange={(e) => setGender(e.target.value)} />
                        <Input placeholder="O+" value={bloodGroup} onChange={(e) => setBloodGroup(e.target.value)} className="w-20" />
                      </div>
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="prof-addr">Current Address</Label>
                      <Input id="prof-addr" value={address} onChange={(e) => setAddress(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="prof-paddr">Permanent Address</Label>
                      <Input id="prof-paddr" value={permanentAddress} onChange={(e) => setPermanentAddress(e.target.value)} />
                    </div>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label htmlFor="prof-em-name">Emergency Contact Name</Label>
                      <Input id="prof-em-name" value={emergencyName} onChange={(e) => setEmergencyName(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="prof-em-phone">Emergency Phone</Label>
                      <Input id="prof-em-phone" value={emergencyPhone} onChange={(e) => setEmergencyPhone(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="prof-em-rel">Relationship</Label>
                      <Input id="prof-em-rel" placeholder="Spouse / Parent" value={emergencyRelation} onChange={(e) => setEmergencyRelation(e.target.value)} />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="prof-notes">HR Notes</Label>
                    <Textarea id="prof-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
                  </div>
                  <DialogFooter>
                    <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>Cancel</Button>
                    <Button type="submit" disabled={busy}>Save Changes</Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>

            <Dialog open={archiveOpen} onOpenChange={setArchiveOpen}>
              <DialogTrigger asChild>
                <Button size="sm" variant="destructive" className="gap-1.5">
                  <Archive className="h-3.5 w-3.5" />
                  Process Exit &amp; Archive
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Employee Exit &amp; Separation Workflow</DialogTitle>
                  <DialogDescription>
                    Records separation details for {employee.fullName}, revokes login sessions, and permanently preserves historical attendance and payslips.
                  </DialogDescription>
                </DialogHeader>
                <form onSubmit={handleArchive} className="space-y-3">
                  <div className="space-y-1">
                    <Label>Separation Type</Label>
                    <Select value={exitType} onValueChange={(v) => setExitType(v as typeof exitType)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="RESIGNATION">Resignation</SelectItem>
                        <SelectItem value="TERMINATION">Termination</SelectItem>
                        <SelectItem value="RETIREMENT">Retirement</SelectItem>
                        <SelectItem value="CONTRACT_END">Contract Completion</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="arch-date">Effective Termination Date</Label>
                      <Input
                        id="arch-date"
                        type="date"
                        value={terminationDate}
                        onChange={(e) => setTerminationDate(e.target.value)}
                        required
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="arch-lwd">Last Working Date</Label>
                      <Input
                        id="arch-lwd"
                        type="date"
                        value={lastWorkingDate}
                        onChange={(e) => setLastWorkingDate(e.target.value)}
                      />
                    </div>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="arch-reason">Separation Reason</Label>
                    <Textarea
                      id="arch-reason"
                      placeholder="Resignation / separation reason (min 5 chars)"
                      value={archiveReason}
                      onChange={(e) => setArchiveReason(e.target.value)}
                      required
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="arch-notes">Handover / Full &amp; Final Notes</Label>
                    <Input
                      id="arch-notes"
                      placeholder="Clearance completed, F&F pending next payroll cycle..."
                      value={exitNotes}
                      onChange={(e) => setExitNotes(e.target.value)}
                    />
                  </div>
                  <DialogFooter>
                    <Button type="button" variant="outline" onClick={() => setArchiveOpen(false)}>Cancel</Button>
                    <Button type="submit" variant="destructive" disabled={busy}>Confirm Separation</Button>
                  </DialogFooter>
                </form>
              </DialogContent>
            </Dialog>
          </div>
        )}
      </div>

      {inviteUrl && (
        <div className="rounded-md border border-blue-200 bg-blue-50/70 px-4 py-2.5 text-xs dark:border-blue-900 dark:bg-blue-950/30">
          <span className="font-semibold">Onboarding Link: </span>
          <a href={inviteUrl} className="font-mono text-primary underline">{inviteUrl}</a>
        </div>
      )}

      {isArchived && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
          <div className="font-semibold">
            Separated / Archived Record ({employee.exitType ?? 'EXIT'}) · Effective {employee.terminationDate}
            {employee.lastWorkingDate ? ` · Last Working Date: ${employee.lastWorkingDate}` : ''}
          </div>
          <div>
            Reason: {employee.exitReason ?? '—'} {employee.exitNotes ? `· ${employee.exitNotes}` : ''}
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>{employee.fullName}</CardTitle>
                <CardDescription>
                  {employee.employeeCode} · {employee.designationTitle ?? 'No designation'} ·{' '}
                  {employee.departmentName ?? 'No department'}
                </CardDescription>
              </div>
              <Badge
                variant={
                  employee.status === 'ACTIVE'
                    ? 'success'
                    : employee.status === 'TERMINATED'
                      ? 'destructive'
                      : 'warning'
                }
              >
                {employee.status}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="grid gap-4 text-sm sm:grid-cols-2">
            <div>
              <div className="text-xs text-muted-foreground">Work Email</div>
              <div className="font-medium">{employee.workEmail}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Personal Email &amp; Phone</div>
              <div className="font-medium">
                {employee.phone ?? '—'}
                {employee.profileInfo?.personalEmail ? ` · ${employee.profileInfo.personalEmail}` : ''}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Branch &amp; Shift</div>
              <div className="font-medium">
                {employee.branchName ?? employee.branchId} · {employee.shiftName ?? employee.defaultShiftId}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Joining Date &amp; Type</div>
              <div className="tabular-nums font-medium">
                {employee.joiningDate} · {employee.employmentType}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">DOB / Gender / Blood Group</div>
              <div className="text-xs font-medium">
                {employee.profileInfo?.dateOfBirth ?? '—'} · {employee.profileInfo?.gender ?? '—'} ·{' '}
                {employee.profileInfo?.bloodGroup ?? '—'}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Current Monthly CTC</div>
              <div className="tabular-nums font-semibold text-primary">
                {canReadSalary
                  ? (employee.monthlySalaryFormatted ?? 'Not configured')
                  : 'Restricted to Owner / Accounts'}
              </div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Current Address</div>
              <div className="text-xs">{employee.profileInfo?.address ?? '—'}</div>
            </div>
            <div>
              <div className="text-xs text-muted-foreground">Permanent Address</div>
              <div className="text-xs">{employee.profileInfo?.permanentAddress ?? '—'}</div>
            </div>
            <div className="sm:col-span-2">
              <div className="text-xs text-muted-foreground">Emergency Contact</div>
              <div className="mt-0.5 text-xs">
                {employee.profileInfo?.emergencyContactName ?? '—'}{' '}
                {employee.profileInfo?.emergencyContactRelation
                  ? `(${employee.profileInfo.emergencyContactRelation})`
                  : ''}{' '}
                {employee.profileInfo?.emergencyContactPhone ?? ''}
              </div>
              {employee.profileInfo?.notes && (
                <p className="mt-1 text-xs text-muted-foreground">{employee.profileInfo.notes}</p>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent Profile Audit Events</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {logs.length === 0 ? (
              <EmptyState title="No profile events" description="Restricted or no events logged yet." />
            ) : (
              logs.map((l) => (
                <div key={l.id} className="rounded border px-3 py-2">
                  <div className="font-mono font-medium">{l.action}</div>
                  <div className="text-muted-foreground">{l.occurredAt}</div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {/* Employee Documents Vault */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <FileText className="h-4 w-4 text-primary" />
                <CardTitle>Employee Documents ({documents.length})</CardTitle>
              </div>
              <CardDescription>
                Verified ID proofs, offer letters, and statutory forms (PDF, PNG, JPEG, WEBP · magic-byte inspected).
              </CardDescription>
            </div>

            {canManageEmployee && (
              <Dialog open={docOpen} onOpenChange={setDocOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline" className="gap-1.5">
                    <Upload className="h-3.5 w-3.5" />
                    Upload Document
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Upload Employee Document</DialogTitle>
                    <DialogDescription>
                      Executable files, scripts, and SVGs are automatically rejected by security validation.
                    </DialogDescription>
                  </DialogHeader>
                  <form onSubmit={handleUploadDocument} className="space-y-3">
                    <div className="space-y-1">
                      <Label>Document Title</Label>
                      <Input
                        value={docTitle}
                        onChange={(e) => setDocTitle(e.target.value)}
                        placeholder="e.g. Signed Appointment Letter"
                        required
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Category</Label>
                      <Select value={docCategory} onValueChange={(v) => setDocCategory(v as typeof docCategory)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="ID_PROOF">ID Proof (Aadhaar / PAN)</SelectItem>
                          <SelectItem value="ADDRESS_PROOF">Address Proof</SelectItem>
                          <SelectItem value="OFFER_LETTER">Offer / Appointment Letter</SelectItem>
                          <SelectItem value="EXPERIENCE_LETTER">Experience / Relieving</SelectItem>
                          <SelectItem value="TAX_FORM">Form 16 / Tax Declaration</SelectItem>
                          <SelectItem value="OTHER">Other</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>File (PDF / PNG / JPG / WEBP · max 2 MB)</Label>
                      <Input
                        type="file"
                        accept=".pdf,.png,.jpg,.jpeg,.webp"
                        onChange={handleDocFileChange}
                        required
                      />
                    </div>
                    <DialogFooter>
                      <Button type="button" variant="outline" onClick={() => setDocOpen(false)}>Cancel</Button>
                      <Button type="submit" disabled={busy || !docDataUrl}>
                        {busy ? 'Uploading...' : 'Save Document'}
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {documents.length === 0 ? (
            <EmptyState
              title="No documents stored"
              description="Upload onboarding letters, ID proofs, or compliance files here."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Title</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead>File Name</TableHead>
                  <TableHead>Size / Checksum</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {documents.map((doc) => (
                  <TableRow key={doc.id}>
                    <TableCell className="text-xs font-medium">{doc.title}</TableCell>
                    <TableCell>
                      <Badge variant="secondary" className="text-[10px]">
                        {doc.category}
                      </Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {doc.fileName}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground tabular-nums">
                      {Math.max(1, Math.round(doc.sizeBytes / 1024))} KB · {doc.checksumSha256.slice(0, 10)}…
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Button size="sm" variant="outline" asChild className="h-7 gap-1 text-xs">
                          <a href={doc.dataUrl} download={doc.fileName}>
                            <Download className="h-3 w-3" />
                            Download
                          </a>
                        </Button>
                        {canManageEmployee && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => void handleDeleteDocument(doc.id)}
                            className="h-7 px-2 text-destructive hover:text-destructive"
                            aria-label={`Delete ${doc.title}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Salary History (Gated by RBAC) */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Salary History {canReadSalary ? `(${salaryHistory.length})` : ''}</CardTitle>
              <CardDescription>Effective-dated compensation packages for {employee.fullName}</CardDescription>
            </div>
            {canWriteSalary && !isArchived && (
              <Dialog open={revOpen} onOpenChange={setRevOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" className="gap-1.5">
                    <DollarSign className="h-3.5 w-3.5" />
                    Revise Salary
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Record Salary Revision</DialogTitle>
                    <DialogDescription>
                      Automatically closes prior open package and creates a new effective-dated package.
                    </DialogDescription>
                  </DialogHeader>
                  <form onSubmit={handleReviseSalary} className="space-y-3">
                    <div className="space-y-1">
                      <Label htmlFor="rev-amount">New Monthly Salary ({employee.currency})</Label>
                      <Input
                        id="rev-amount"
                        type="number"
                        min={1}
                        step="1"
                        value={newMonthlyMajor}
                        onChange={(e) => setNewMonthlyMajor(e.target.value)}
                        required
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="rev-date">Effective From</Label>
                      <Input
                        id="rev-date"
                        type="date"
                        value={effectiveFrom}
                        onChange={(e) => setEffectiveFrom(e.target.value)}
                        required
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="rev-reason">Revision Reason</Label>
                      <Input
                        id="rev-reason"
                        value={revReason}
                        onChange={(e) => setRevReason(e.target.value)}
                      />
                    </div>
                    <DialogFooter>
                      <Button type="button" variant="outline" onClick={() => setRevOpen(false)}>Cancel</Button>
                      <Button type="submit" disabled={busy}>Save Revision</Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {!canReadSalary ? (
            <div className="flex items-center gap-3 rounded-lg border bg-muted/30 p-4 text-xs text-muted-foreground">
              <Lock className="h-4 w-4 shrink-0 text-amber-600" />
              <span>
                Salary structure and compensation history are restricted to Owner and Accounts Manager roles (or requires explicit permission grant).
              </span>
            </div>
          ) : salaryHistory.length === 0 ? (
            <EmptyState
              title="No salary packages configured"
              description="Click Revise Salary above to assign an effective-dated monthly package."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Effective Range</TableHead>
                  <TableHead>Monthly CTC</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>Components</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {salaryHistory.map((pkg) => (
                  <TableRow key={pkg.id}>
                    <TableCell className="tabular-nums text-xs">
                      {pkg.effectiveFrom} → {pkg.effectiveTo ?? 'Present'}
                    </TableCell>
                    <TableCell className="tabular-nums text-xs font-semibold">
                      {pkg.monthlyCtcFormatted}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{pkg.reason ?? '—'}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {pkg.items.map((i) => i.componentCode).join(', ')}
                    </TableCell>
                    <TableCell>
                      <Badge variant={pkg.effectiveTo === null ? 'success' : 'secondary'}>
                        {pkg.effectiveTo === null ? 'CURRENT' : 'HISTORICAL'}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
