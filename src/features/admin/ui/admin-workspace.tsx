'use client';

import { memo, useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Archive,
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  DatabaseBackup,
  ExternalLink,
  FileSpreadsheet,
  Minus,
  MoreHorizontal,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Search,
  Settings,
  Shield,
  UserPlus,
} from 'lucide-react';
import type {
  ActorSessionDto,
  AdminAnalyticsDto,
  AttendanceRecordDto,
  AttendanceRegularizationDto,
  EmployeeAdvanceDto,
  EmployeeDto,
  HolidayDto,
  LeaveRequestDto,
  LeaveTypeDto,
  OrganisationSettingsDto,
  PaginationMeta,
  PayrollPolicyDto,
  PayrollRunDto,
  PayslipDto,
  SalaryComponentDto,
  SalaryPaymentDto,
} from '@shared/contracts';
import {
  ALL_PERMISSIONS,
  PERMISSION_LABELS,
  ROLE_PERMISSION_MATRIX,
  hasAnyPermission,
  hasPermission,
  type OrgRole,
} from '@shared/security/permissions';
import { PasswordInput } from '@features/auth/ui/password-field';
import { downloadAuthenticatedFile } from '@/lib/tab-session';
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@components/ui/dropdown-menu';
import { EmptyState } from '@components/ui/empty-state';
import { ErrorState } from '@components/ui/error-state';
import { Input } from '@components/ui/input';
import { Label } from '@components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@components/ui/select';
import { TableSkeleton } from '@components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@components/ui/tabs';
import { Textarea } from '@components/ui/textarea';
import { useToast } from '@components/ui/toast';

const DynamicAdminAnalyticsPanel = dynamic(
  () => import('@features/reporting/ui/admin-analytics-panel').then((m) => m.AdminAnalyticsPanel),
  { ssr: false, loading: () => <TableSkeleton rows={6} cols={5} /> },
);
const DynamicAdminAttendancePanel = dynamic(
  () => import('@features/attendance/ui/admin-attendance-panel').then((m) => m.AdminAttendancePanel),
  { ssr: false, loading: () => <TableSkeleton rows={6} cols={5} /> },
);
const DynamicAdminPayrollPanel = dynamic(
  () => import('@features/payroll/ui/admin-payroll-panel').then((m) => m.AdminPayrollPanel),
  { ssr: false, loading: () => <TableSkeleton rows={6} cols={6} /> },
);
const DynamicPasswordStrengthMeter = dynamic(
  () => import('@features/auth/ui/password-field').then((m) => m.PasswordStrengthMeter),
  { ssr: false },
);

const ROLE_COLUMNS: ReadonlyArray<{ role: OrgRole; label: string }> = [
  { role: 'OWNER', label: 'Owner' },
  { role: 'ADMIN', label: 'Admin' },
  { role: 'EMPLOYEE', label: 'Employee' },
];

const EmployeeDirectoryRow = memo(function EmployeeDirectoryRow({
  emp,
  canReadSalary,
  canManageEmployees,
  onViewProfile,
  onEdit,
  onToggleStatus,
  onIssueInvite,
  onArchive,
}: {
  emp: EmployeeDto;
  canReadSalary: boolean;
  canManageEmployees: boolean;
  onViewProfile: (id: string) => void;
  onEdit: (emp: EmployeeDto) => void;
  onToggleStatus: (emp: EmployeeDto) => void;
  onIssueInvite: (id: string, fullName: string) => void;
  onArchive: (emp: EmployeeDto) => void;
}) {
  const archived = Boolean(emp.archivedAt) || emp.status === 'TERMINATED';
  return (
    <TableRow>
      <TableCell className="font-mono text-xs">{emp.employeeCode}</TableCell>
      <TableCell>
        <Link
          href={`/admin/employees/${emp.id}`}
          className="inline-flex items-center gap-1 font-medium text-foreground hover:text-primary hover:underline"
        >
          <span>{emp.fullName}</span>
          <ExternalLink className="h-3 w-3 opacity-50" />
        </Link>
        <div className="text-xs text-muted-foreground">
          {emp.workEmail} {emp.phone ? `· ${emp.phone}` : ''}
        </div>
      </TableCell>
      <TableCell className="text-xs text-muted-foreground">
        <div className="font-medium text-foreground">{emp.designationTitle ?? 'Unassigned'}</div>
        <div>{emp.departmentName ?? 'General'}</div>
      </TableCell>
      {canReadSalary && (
        <TableCell className="tabular-nums text-xs font-medium">
          {emp.monthlySalaryFormatted ?? '—'}
        </TableCell>
      )}
      <TableCell className="tabular-nums text-xs text-muted-foreground">{emp.joiningDate}</TableCell>
      <TableCell>
        <Badge
          variant={
            emp.status === 'ACTIVE'
              ? 'success'
              : emp.status === 'TERMINATED'
                ? 'destructive'
                : 'warning'
          }
        >
          {emp.status}
        </Badge>
      </TableCell>
      <TableCell className="text-right">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className="h-8 w-8 px-0"
              aria-label={`Actions for ${emp.fullName}`}
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>Manage Employee</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onViewProfile(emp.id)}>
              View Profile, Documents &amp; History
            </DropdownMenuItem>
            {canManageEmployees && !archived && (
              <>
                <DropdownMenuItem onClick={() => onEdit(emp)}>
                  <Pencil className="h-3.5 w-3.5" />
                  <span>Edit Details</span>
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => onToggleStatus(emp)}>
                  <Power className="h-3.5 w-3.5" />
                  <span>{emp.status === 'SUSPENDED' ? 'Activate' : 'Deactivate'}</span>
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => onIssueInvite(emp.id, emp.fullName)}>
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>Issue Invite Link</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => onArchive(emp)} className="text-destructive">
                  <Archive className="h-3.5 w-3.5" />
                  <span>Process Exit / Archive</span>
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </TableCell>
    </TableRow>
  );
});

const WEEKDAY_LABELS = [
  { day: 1, short: 'Mon' },
  { day: 2, short: 'Tue' },
  { day: 3, short: 'Wed' },
  { day: 4, short: 'Thu' },
  { day: 5, short: 'Fri' },
  { day: 6, short: 'Sat' },
  { day: 0, short: 'Sun' },
] as const;

export interface AdminWorkspaceProps {
  actor: ActorSessionDto;
  organisationSettings: OrganisationSettingsDto;
  branches: readonly { id: string; name: string; code: string; timezone: string | null; isHeadquarters: boolean }[];
  departments: readonly { id: string; name: string; code: string }[];
  designations: readonly { id: string; title: string; code: string }[];
  employees: readonly EmployeeDto[];
  allEmployees?: readonly EmployeeDto[];
  employeesPagination: PaginationMeta;
  attendance: readonly AttendanceRecordDto[];
  regularizations: readonly AttendanceRegularizationDto[];
  leaveRequests: readonly LeaveRequestDto[];
  leaveTypes: readonly LeaveTypeDto[];
  holidays: readonly HolidayDto[];
  payrollRuns: readonly (PayrollRunDto & { totalGrossFormatted: string; totalNetFormatted: string })[];
  policies: readonly PayrollPolicyDto[];
  salaryComponents: readonly SalaryComponentDto[];
  advances: readonly (EmployeeAdvanceDto & { principalFormatted: string; remainingFormatted: string })[];
  payslips: readonly PayslipDto[];
  salaryPayments: readonly SalaryPaymentDto[];
  analytics: AdminAnalyticsDto | null;
  logs: readonly { id: string; action: string; entityType: string; entityId?: string | null; actorRole: string; occurredAt: string }[];
}

export function AdminWorkspace(props: AdminWorkspaceProps) {
  const router = useRouter();
  const { toast } = useToast();

  // Granular role capabilities derived from authenticated actor permissions
  const canViewAnalytics = Boolean(props.analytics);
  const canReadEmployees = hasPermission(props.actor, 'employee:read_all');
  const canManageEmployees = hasPermission(props.actor, 'employee:manage');
  const canReadSalary = hasAnyPermission(props.actor, ['employee:salary:read_all', 'payroll:read_all']);
  const canWriteSalary = hasPermission(props.actor, 'employee:salary:write');
  const canViewAttendance = hasPermission(props.actor, 'attendance:read_all');
  const canManageAttendance = hasPermission(props.actor, 'attendance:manage');
  const canViewLeaves = hasPermission(props.actor, 'leave:read_all');
  const canViewPayroll = hasAnyPermission(props.actor, ['payroll:manage', 'payroll:read_all']);
  const canEditOrgSettings = hasPermission(props.actor, 'org:settings:write');
  const canManageStructure = hasPermission(props.actor, 'org:structure:manage');
  const canReadAudit = hasPermission(props.actor, 'audit:read');
  const canManageUsers = hasPermission(props.actor, 'users:manage');
  const canExportBackup = hasPermission(props.actor, 'backup:export');
  const canExportReports = hasPermission(props.actor, 'reports:export');

  const defaultTab = canViewAnalytics
    ? 'analytics'
    : canReadEmployees
      ? 'employees'
      : canViewPayroll
        ? 'payroll'
        : 'settings';

  const [activeTab, setActiveTab] = useState(defaultTab);
  const [visitedTabs, setVisitedTabs] = useState<ReadonlySet<string>>(() => new Set([defaultTab]));
  const searchMountedRef = useRef(false);

  function handleTabChange(nextTab: string) {
    setActiveTab(nextTab);
    setVisitedTabs((prev) => {
      if (prev.has(nextTab)) return prev;
      const next = new Set(prev);
      next.add(nextTab);
      return next;
    });
  }

  // Directory state backed by GET /api/v1/employees
  const [employees, setEmployees] = useState<EmployeeDto[]>(() => [...props.employees]);
  const [pagination, setPagination] = useState<PaginationMeta>(props.employeesPagination);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [departmentFilter, setDepartmentFilter] = useState('ALL');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [sortBy, setSortBy] = useState<'employeeCode' | 'fullName' | 'joiningDate' | 'status'>('employeeCode');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [loadingDirectory, setLoadingDirectory] = useState(false);
  const [directoryError, setDirectoryError] = useState<string | null>(null);

  // Organisation Settings & Structure state
  const [settings, setSettings] = useState<OrganisationSettingsDto>(props.organisationSettings);
  const [branches, setBranches] = useState(() => [...props.branches]);
  const [departments, setDepartments] = useState(() => [...props.departments]);
  const [designations, setDesignations] = useState(() => [...props.designations]);
  const [logs, setLogs] = useState(() => [...props.logs]);

  const todayIso = new Date().toISOString().slice(0, 10);

  // Add Employee modal state
  const [addOpen, setAddOpen] = useState(false);
  const [newCode, setNewCode] = useState('');
  const [newFirstName, setNewFirstName] = useState('');
  const [newLastName, setNewLastName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newBranchId, setNewBranchId] = useState(props.branches[0]?.id ?? '');
  const [newDeptId, setNewDeptId] = useState(props.departments[0]?.id ?? '__none__');
  const [newDesigId, setNewDesigId] = useState(props.designations[0]?.id ?? '__none__');
  const [newRole, setNewRole] = useState<OrgRole>('EMPLOYEE');
  const [newSalaryMajor, setNewSalaryMajor] = useState('');
  const [newJoiningDate, setNewJoiningDate] = useState(todayIso);
  const [newAddress, setNewAddress] = useState('');
  const [onboardingMode, setOnboardingMode] = useState<'DIRECT_LOGIN' | 'PROFILE_ONLY' | 'INVITE_LINK'>('DIRECT_LOGIN');
  const [accountStatus, setAccountStatus] = useState<'ACTIVE' | 'SUSPENDED'>('ACTIVE');
  const [customPassword, setCustomPassword] = useState('');
  const [confirmCustomPassword, setConfirmCustomPassword] = useState('');
  const [requireFirstLoginPwChange, setRequireFirstLoginPwChange] = useState(false);
  const [creatingEmployee, setCreatingEmployee] = useState(false);
  const [latestInviteUrl, setLatestInviteUrl] = useState<string | null>(null);

  // Edit Employee modal state
  const [editingEmp, setEditingEmp] = useState<EmployeeDto | null>(null);
  const [editFirst, setEditFirst] = useState('');
  const [editLast, setEditLast] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editDeptId, setEditDeptId] = useState('__none__');
  const [editDesigId, setEditDesigId] = useState('__none__');
  const [savingEdit, setSavingEdit] = useState(false);

  // Archive modal state
  const [archivingEmp, setArchivingEmp] = useState<EmployeeDto | null>(null);
  const [archiveDate, setArchiveDate] = useState(todayIso);
  const [archiveReason, setArchiveReason] = useState('');
  const [archivingBusy, setArchivingBusy] = useState(false);

  // Organisation Settings form state (Part 3)
  const [businessName, setBusinessName] = useState(settings.businessName);
  const [legalName, setLegalName] = useState(settings.legalName ?? '');
  const [logoUrl, setLogoUrl] = useState<string | null>(settings.logoUrl);
  const [logoFileName, setLogoFileName] = useState<string | undefined>(undefined);
  const [address, setAddress] = useState(settings.address ?? '');
  const [phone, setPhone] = useState(settings.phone ?? '');
  const [officialEmail, setOfficialEmail] = useState(settings.officialEmail ?? '');
  const [contactPersonName, setContactPersonName] = useState(settings.contactPersonName ?? '');
  const [website, setWebsite] = useState(settings.website ?? '');
  const [gstin, setGstin] = useState(settings.gstin ?? '');
  const [timezone, setTimezone] = useState(settings.timezone);
  const [currency, setCurrency] = useState(settings.currency);
  const [dateFormat, setDateFormat] = useState<'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD'>(
    (settings.dateFormat as 'DD/MM/YYYY' | 'MM/DD/YYYY' | 'YYYY-MM-DD') || 'DD/MM/YYYY',
  );
  const [timeFormat, setTimeFormat] = useState<'12H' | '24H'>(settings.timeFormat || '12H');
  const [fiscalYearStartMonth, setFiscalYearStartMonth] = useState(String(settings.fiscalYearStartMonth));
  const [workingDays, setWorkingDays] = useState<number[]>(settings.workingDays);
  const [weeklyOffDays, setWeeklyOffDays] = useState<number[]>(settings.weeklyOffDays);
  const [standardHours, setStandardHours] = useState(String(settings.standardWorkingHoursPerDay));
  const [payslipPrefix, setPayslipPrefix] = useState(settings.payslipPrefix);
  const [geoFence, setGeoFence] = useState(settings.attendanceGeoFenceEnabled);
  const [ipCheck, setIpCheck] = useState(settings.attendanceIpCheckEnabled);
  const [savingSettings, setSavingSettings] = useState(false);

  // Quick structure creation
  const [branchName, setBranchName] = useState('');
  const [branchCode, setBranchCode] = useState('');
  const [deptName, setDeptName] = useState('');
  const [deptCode, setDeptCode] = useState('');
  const [desigTitle, setDesigTitle] = useState('');
  const [desigCode, setDesigCode] = useState('');

  const fetchEmployees = useCallback(
    async (overrides?: {
      page?: number;
      search?: string;
      status?: string;
      departmentId?: string;
      includeArchived?: boolean;
      sortBy?: 'employeeCode' | 'fullName' | 'joiningDate' | 'status';
      sortOrder?: 'asc' | 'desc';
    }) => {
      setLoadingDirectory(true);
      setDirectoryError(null);
      try {
        const params = new URLSearchParams();
        params.set('page', String(overrides?.page ?? pagination.page));
        params.set('pageSize', String(pagination.pageSize));
        params.set('sortBy', overrides?.sortBy ?? sortBy);
        params.set('sortOrder', overrides?.sortOrder ?? sortOrder);
        params.set('includeArchived', String(overrides?.includeArchived ?? includeArchived));

        const q = (overrides?.search ?? searchQuery).trim();
        if (q) params.set('search', q);
        const st = overrides?.status ?? statusFilter;
        if (st !== 'ALL') params.set('status', st);
        const dept = overrides?.departmentId ?? departmentFilter;
        if (dept !== 'ALL') params.set('departmentId', dept);

        const res = await fetch(`/api/v1/employees?${params.toString()}`);
        const json = (await res.json()) as {
          data?: EmployeeDto[];
          meta?: { pagination?: PaginationMeta };
          error?: { message: string };
        };
        if (!res.ok || !json.data) {
          setDirectoryError(json.error?.message ?? 'Failed to load employees.');
          return;
        }
        setEmployees(json.data);
        if (json.meta?.pagination) {
          setPagination(json.meta.pagination);
        }
      } catch {
        setDirectoryError('Network error while querying employees.');
      } finally {
        setLoadingDirectory(false);
      }
    },
    [pagination.page, pagination.pageSize, sortBy, sortOrder, includeArchived, searchQuery, statusFilter, departmentFilter],
  );

  // Debounce employee search keystrokes (300ms) to avoid redundant API/DB queries.
  useEffect(() => {
    if (!searchMountedRef.current) {
      searchMountedRef.current = true;
      return;
    }
    const timer = setTimeout(() => {
      void fetchEmployees({ search: searchQuery, page: 1 });
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery]);

  async function refreshAuditLogs() {
    if (!canReadAudit) return;
    const res = await fetch('/api/v1/audit-logs?page=1&pageSize=20');
    const json = (await res.json()) as {
      data?: Array<{ id: string; action: string; entityType: string; entityId?: string | null; actorRole: string; occurredAt: string }>;
    };
    if (res.ok && json.data) {
      setLogs(json.data);
    }
  }

  async function handleAddEmployee(e: FormEvent) {
    e.preventDefault();
    if (!newFirstName.trim() || !newLastName.trim() || !newEmail.trim()) return;
    if (!newBranchId) {
      toast({ title: 'Missing branch', variant: 'error' });
      return;
    }

    if (onboardingMode === 'DIRECT_LOGIN') {
      if (customPassword.length < 10) {
        toast({
          title: 'Password too short',
          description: 'Please enter a password of at least 10 characters.',
          variant: 'error',
        });
        return;
      }
      if (customPassword !== confirmCustomPassword) {
        toast({
          title: 'Passwords do not match',
          description: 'Password and confirm password must match.',
          variant: 'error',
        });
        return;
      }
    }

    const salaryNum = Number(newSalaryMajor);
    setCreatingEmployee(true);
    try {
      const res = await fetch('/api/v1/employees', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeCode: newCode.trim().toUpperCase(),
          firstName: newFirstName.trim(),
          lastName: newLastName.trim(),
          workEmail: newEmail.trim().toLowerCase(),
          phone: newPhone.trim() || undefined,
          branchId: newBranchId,
          departmentId: newDeptId === '__none__' ? undefined : newDeptId,
          designationId: newDesigId === '__none__' ? undefined : newDesigId,
          employmentType: 'FULL_TIME',
          joiningDate: newJoiningDate,
          userRole: newRole,
          ...(canWriteSalary && Number.isFinite(salaryNum) && salaryNum > 0
            ? { monthlySalaryMinor: Math.round(salaryNum * 100) }
            : {}),
          profileInfo: newAddress.trim() ? { address: newAddress.trim() } : undefined,
          ...(onboardingMode === 'DIRECT_LOGIN'
            ? {
                createUserAccount: true,
                accountStatus,
                generateTemporaryPassword: false,
                password: customPassword,
                requirePasswordChange: requireFirstLoginPwChange,
                sendInvite: false,
              }
            : onboardingMode === 'INVITE_LINK'
              ? {
                  createUserAccount: false,
                  sendInvite: true,
                }
              : {
                  createUserAccount: false,
                  accountStatus,
                  sendInvite: false,
                }),
        }),
      });
      const json = (await res.json()) as {
        data?: { employee: EmployeeDto; inviteTokenPreview?: string; temporaryPasswordOnce?: string };
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({
          title: 'Could not create employee',
          description: json.error?.message ?? 'Validation error.',
          variant: 'error',
        });
        return;
      }

      setAddOpen(false);
      setNewCode('');
      setNewFirstName('');
      setNewLastName('');
      setNewEmail('');
      setNewPhone('');
      setNewAddress('');
      setNewSalaryMajor('');
      setCustomPassword('');
      setConfirmCustomPassword('');
      setSettings((prev) => ({ ...prev, activeEmployeeCount: prev.activeEmployeeCount + 1 }));
      if (json.data.inviteTokenPreview) {
        setLatestInviteUrl(`/accept-invite?token=${encodeURIComponent(json.data.inviteTokenPreview)}`);
      }
      toast({
        title: 'Employee Created',
        description: `${json.data.employee.fullName} (${json.data.employee.employeeCode}) added with active portal access.`,
        variant: 'success',
      });
      await Promise.all([fetchEmployees({ page: 1 }), refreshAuditLogs()]);
      router.refresh();
    } finally {
      setCreatingEmployee(false);
    }
  }

  function openEditModal(emp: EmployeeDto) {
    setEditingEmp(emp);
    setEditFirst(emp.firstName);
    setEditLast(emp.lastName);
    setEditEmail(emp.workEmail);
    setEditPhone(emp.phone ?? '');
    setEditDeptId(emp.departmentId ?? '__none__');
    setEditDesigId(emp.designationId ?? '__none__');
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingEmp) return;
    setSavingEdit(true);
    try {
      const res = await fetch(`/api/v1/employees/${editingEmp.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          firstName: editFirst.trim(),
          lastName: editLast.trim(),
          workEmail: editEmail.trim().toLowerCase(),
          phone: editPhone.trim() || null,
          departmentId: editDeptId === '__none__' ? null : editDeptId,
          designationId: editDesigId === '__none__' ? null : editDesigId,
          expectedVersion: editingEmp.version,
        }),
      });
      const json = (await res.json()) as { data?: EmployeeDto; error?: { message: string } };
      if (!res.ok || !json.data) {
        toast({ title: 'Update failed', description: json.error?.message, variant: 'error' });
        return;
      }
      setEditingEmp(null);
      toast({ title: 'Employee Updated', description: json.data.fullName, variant: 'success' });
      await Promise.all([fetchEmployees(), refreshAuditLogs()]);
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleToggleStatus(emp: EmployeeDto) {
    const nextStatus = emp.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED';
    const res = await fetch(`/api/v1/employees/${emp.id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: nextStatus,
        reason: nextStatus === 'SUSPENDED' ? 'Staff access deactivated' : 'Staff access reactivated',
        expectedVersion: emp.version,
      }),
    });
    const json = (await res.json()) as { data?: EmployeeDto; error?: { message: string } };
    if (!res.ok || !json.data) {
      toast({ title: 'Status change failed', description: json.error?.message, variant: 'error' });
      return;
    }
    toast({
      title: nextStatus === 'SUSPENDED' ? 'Employee Deactivated' : 'Employee Activated',
      description: `${emp.fullName} is now ${nextStatus}.`,
      variant: nextStatus === 'SUSPENDED' ? 'warning' : 'success',
    });
    await Promise.all([fetchEmployees(), refreshAuditLogs()]);
  }

  async function handleArchiveConfirm(e: FormEvent) {
    e.preventDefault();
    if (!archivingEmp) return;
    setArchivingBusy(true);
    try {
      const res = await fetch(`/api/v1/employees/${archivingEmp.id}/archive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          terminationDate: archiveDate,
          reason: archiveReason.trim(),
          expectedVersion: archivingEmp.version,
        }),
      });
      const json = (await res.json()) as { data?: EmployeeDto; error?: { message: string } };
      if (!res.ok || !json.data) {
        toast({ title: 'Exit processing failed', description: json.error?.message, variant: 'error' });
        return;
      }
      setArchivingEmp(null);
      setArchiveReason('');
      setSettings((prev) => ({ ...prev, activeEmployeeCount: Math.max(0, prev.activeEmployeeCount - 1) }));
      toast({
        title: 'Employee Archived',
        description: `${json.data.fullName} separated; historical payslips and attendance preserved.`,
        variant: 'warning',
      });
      await Promise.all([fetchEmployees(), refreshAuditLogs()]);
    } finally {
      setArchivingBusy(false);
    }
  }

  async function handleIssueInvite(employeeId: string, fullName: string) {
    const res = await fetch(`/api/v1/employees/${employeeId}/invite`, { method: 'POST' });
    const json = (await res.json()) as {
      data?: { inviteTokenPreview: string; email: string };
      error?: { message: string };
    };
    if (!res.ok || !json.data) {
      toast({ title: 'Invite failed', description: json.error?.message, variant: 'error' });
      return;
    }
    setLatestInviteUrl(`/accept-invite?token=${encodeURIComponent(json.data.inviteTokenPreview)}`);
    toast({
      title: `Invite Generated for ${fullName}`,
      description: `Shareable link ready for ${json.data.email}.`,
      variant: 'success',
    });
    await refreshAuditLogs();
  }

  function handleLogoUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setLogoFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setLogoUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  }

  function toggleWeekday(day: number, list: number[], setter: (next: number[]) => void) {
    if (list.includes(day)) {
      setter(list.filter((d) => d !== day));
    } else {
      setter([...list, day].sort((a, b) => a - b));
    }
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const res = await fetch('/api/v1/company/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          businessName: businessName.trim(),
          legalName: legalName.trim() || null,
          logoUrl,
          logoFileName,
          address: address.trim() || null,
          phone: phone.trim() || null,
          officialEmail: officialEmail.trim() || null,
          contactPersonName: contactPersonName.trim() || null,
          website: website.trim() || null,
          gstin: gstin.trim().toUpperCase() || null,
          timezone: timezone.trim(),
          currency: currency.trim().toUpperCase(),
          dateFormat,
          timeFormat,
          fiscalYearStartMonth: Number(fiscalYearStartMonth),
          workingDays,
          weeklyOffDays,
          standardWorkingHoursPerDay: Number(standardHours),
          payslipPrefix: payslipPrefix.trim().toUpperCase(),
          attendanceGeoFenceEnabled: geoFence,
          attendanceIpCheckEnabled: ipCheck,
        }),
      });
      const json = (await res.json()) as { data?: OrganisationSettingsDto; error?: { message: string } };
      if (!res.ok || !json.data) {
        toast({ title: 'Settings save failed', description: json.error?.message, variant: 'error' });
        return;
      }
      setSettings(json.data);
      toast({ title: 'Bhawani Auto Parts Settings Saved', variant: 'success' });
      await refreshAuditLogs();
      router.refresh();
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleCreateBranch(e: FormEvent) {
    e.preventDefault();
    if (!branchName.trim() || !branchCode.trim()) return;
    const res = await fetch('/api/v1/company/branches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: branchName.trim(), code: branchCode.trim() }),
    });
    const json = (await res.json()) as {
      data?: { id: string; name: string; code: string; timezone: string | null; isHeadquarters: boolean };
      error?: { message: string };
    };
    if (!res.ok || !json.data) {
      toast({ title: 'Branch error', description: json.error?.message, variant: 'error' });
      return;
    }
    setBranches((prev) => [...prev, json.data!]);
    setBranchName('');
    setBranchCode('');
    toast({ title: `Branch ${json.data.name} added`, variant: 'success' });
    await refreshAuditLogs();
  }

  async function handleCreateDepartment(e: FormEvent) {
    e.preventDefault();
    if (!deptName.trim() || !deptCode.trim()) return;
    const res = await fetch('/api/v1/company/departments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: deptName.trim(), code: deptCode.trim() }),
    });
    const json = (await res.json()) as {
      data?: { id: string; name: string; code: string };
      error?: { message: string };
    };
    if (!res.ok || !json.data) {
      toast({ title: 'Department error', description: json.error?.message, variant: 'error' });
      return;
    }
    setDepartments((prev) => [...prev, json.data!]);
    setDeptName('');
    setDeptCode('');
    toast({ title: `Department ${json.data.name} added`, variant: 'success' });
    await refreshAuditLogs();
  }

  async function handleCreateDesignation(e: FormEvent) {
    e.preventDefault();
    if (!desigTitle.trim() || !desigCode.trim()) return;
    const res = await fetch('/api/v1/company/designations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: desigTitle.trim(), code: desigCode.trim() }),
    });
    const json = (await res.json()) as {
      data?: { id: string; title: string; code: string };
      error?: { message: string };
    };
    if (!res.ok || !json.data) {
      toast({ title: 'Designation error', description: json.error?.message, variant: 'error' });
      return;
    }
    setDesignations((prev) => [...prev, json.data!]);
    setDesigTitle('');
    setDesigCode('');
    toast({ title: `Designation ${json.data.title} added`, variant: 'success' });
    await refreshAuditLogs();
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Active Staff</CardDescription>
            <CardTitle className="text-2xl tabular-nums">{settings.activeEmployeeCount}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {settings.businessName}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Working Schedule</CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {settings.standardWorkingHoursPerDay} hrs/day
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {settings.workingDays.length} working days · Fixed 30-day payroll
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Access Role</CardDescription>
            <CardTitle className="text-lg">{props.actor.role}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {canManageUsers ? (
              <Link href="/admin/users" className="font-medium text-primary hover:underline">
                Manage Users →
              </Link>
            ) : (
              <span>{settings.timezone}</span>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Main Portal Tabs (Heavy panels lazy-loaded on first visit) */}
      <Tabs value={activeTab} onValueChange={handleTabChange}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <TabsList>
            {canViewAnalytics && <TabsTrigger value="analytics">Analytics</TabsTrigger>}
            {canReadEmployees && (
              <TabsTrigger value="employees">Employees ({pagination.totalItems})</TabsTrigger>
            )}
            {(canViewAttendance || canViewLeaves) && (
              <TabsTrigger value="attendance">Attendance &amp; Leaves</TabsTrigger>
            )}
            {canViewPayroll && (
              <TabsTrigger value="payroll">Payroll ({props.payrollRuns.length})</TabsTrigger>
            )}
            <TabsTrigger value="settings">Organisation Profile</TabsTrigger>
            {canReadAudit && <TabsTrigger value="audit">Audit Trail</TabsTrigger>}
          </TabsList>

          <div className="flex flex-wrap items-center gap-2">
            {canExportReports && (
              <Button size="sm" variant="outline" asChild className="gap-1.5">
                <Link href="/admin/reports/employee-directory">
                  <FileSpreadsheet className="h-3.5 w-3.5" />
                  Export Directory
                </Link>
              </Button>
            )}
            {canManageUsers && (
              <Button size="sm" variant="outline" asChild className="gap-1.5">
                <Link href="/admin/users">
                  <Shield className="h-3.5 w-3.5" />
                  Users &amp; Roles
                </Link>
              </Button>
            )}
            {canManageEmployees && (
              <Dialog open={addOpen} onOpenChange={setAddOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" className="gap-1.5">
                    <Plus className="h-3.5 w-3.5" />
                    Add Employee
                  </Button>
                </DialogTrigger>
                <DialogContent className="max-h-[88vh] max-w-xl overflow-y-auto">
                  <DialogHeader>
                    <DialogTitle>Add Employee</DialogTitle>
                    <DialogDescription>
                      Create an employee profile and portal login.
                    </DialogDescription>
                  </DialogHeader>
                  <form onSubmit={handleAddEmployee} className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div className="space-y-1">
                        <Label htmlFor="emp-code">Employee ID</Label>
                        <Input id="emp-code" placeholder="EMP-001" value={newCode} onChange={(e) => setNewCode(e.target.value)} required />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="emp-first">First Name</Label>
                        <Input id="emp-first" value={newFirstName} onChange={(e) => setNewFirstName(e.target.value)} required />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="emp-last">Last Name</Label>
                        <Input id="emp-last" value={newLastName} onChange={(e) => setNewLastName(e.target.value)} required />
                      </div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="emp-email">Work Email</Label>
                        <Input id="emp-email" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} required />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="emp-phone">Phone</Label>
                        <Input id="emp-phone" placeholder="+91-98110..." value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="emp-branch">Branch</Label>
                      <Select value={newBranchId} onValueChange={setNewBranchId}>
                        <SelectTrigger id="emp-branch"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {branches.map((b) => (
                            <SelectItem key={b.id} value={b.id}>{b.name} ({b.code})</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="emp-dept">Department</Label>
                        <Select value={newDeptId} onValueChange={setNewDeptId}>
                          <SelectTrigger id="emp-dept"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="__none__">Unassigned</SelectItem>
                            {departments.map((d) => (
                              <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="emp-desig">Designation</Label>
                        <Select value={newDesigId} onValueChange={setNewDesigId}>
                          <SelectTrigger id="emp-desig"><SelectValue /></SelectTrigger>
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
                        <Label htmlFor="emp-joining">Joining Date</Label>
                        <Input
                          id="emp-joining"
                          type="date"
                          value={newJoiningDate}
                          onChange={(e) => setNewJoiningDate(e.target.value)}
                          required
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="emp-role">Portal Role</Label>
                        <Select value={newRole} onValueChange={(v) => setNewRole(v as OrgRole)}>
                          <SelectTrigger id="emp-role"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="EMPLOYEE">Employee</SelectItem>
                            <SelectItem value="ADMIN">Admin</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      {canWriteSalary && (
                        <div className="space-y-1">
                          <Label htmlFor="emp-salary">Monthly CTC ({settings.currency})</Label>
                          <Input
                            id="emp-salary"
                            type="number"
                            min={0}
                            value={newSalaryMajor}
                            onChange={(e) => setNewSalaryMajor(e.target.value)}
                          />
                        </div>
                      )}
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="emp-addr">Address / Onboarding Note</Label>
                      <Input id="emp-addr" value={newAddress} onChange={(e) => setNewAddress(e.target.value)} placeholder="Optional residential address" />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label>Account Login Setup</Label>
                        <Select
                          value={onboardingMode}
                          onValueChange={(v) =>
                            setOnboardingMode(v as 'DIRECT_LOGIN' | 'PROFILE_ONLY' | 'INVITE_LINK')
                          }
                        >
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="DIRECT_LOGIN">Create Active Account (Custom Password)</SelectItem>
                            <SelectItem value="INVITE_LINK">Generate Invite Link</SelectItem>
                            <SelectItem value="PROFILE_ONLY">Profile Only (No Login Yet)</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label>Account Status</Label>
                        <Select
                          value={accountStatus}
                          onValueChange={(v) => setAccountStatus(v as 'ACTIVE' | 'SUSPENDED')}
                        >
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="ACTIVE">ACTIVE</SelectItem>
                            <SelectItem value="SUSPENDED">SUSPENDED</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    {onboardingMode === 'DIRECT_LOGIN' && (
                      <div className="space-y-2.5 rounded-md border bg-muted/30 p-3">
                        <div className="space-y-1">
                          <Label htmlFor="emp-custom-pw">Account Password (min 10 chars)</Label>
                          <PasswordInput
                            id="emp-custom-pw"
                            value={customPassword}
                            onChange={(e) => setCustomPassword(e.target.value)}
                            placeholder="Set password for this user"
                            required
                            minLength={10}
                          />
                          <DynamicPasswordStrengthMeter password={customPassword} minLength={settings.minPasswordLength} />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="emp-confirm-pw">Confirm Password</Label>
                          <PasswordInput
                            id="emp-confirm-pw"
                            value={confirmCustomPassword}
                            onChange={(e) => setConfirmCustomPassword(e.target.value)}
                            placeholder="Re-enter password"
                            required
                            minLength={10}
                          />
                        </div>
                        <label className="flex items-center gap-2 text-xs text-muted-foreground">
                          <input
                            type="checkbox"
                            checked={requireFirstLoginPwChange}
                            onChange={(e) => setRequireFirstLoginPwChange(e.target.checked)}
                            className="h-4 w-4 rounded border-input"
                          />
                          <span>Require password change on next login</span>
                        </label>
                      </div>
                    )}
                    <DialogFooter>
                      <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>Cancel</Button>
                      <Button type="submit" className="gap-1.5" disabled={creatingEmployee}>
                        <UserPlus className="h-3.5 w-3.5" />
                        {creatingEmployee ? 'Saving...' : 'Create Employee'}
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            )}
          </div>
        </div>

        {latestInviteUrl && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs dark:border-blue-900 dark:bg-blue-950/30">
            <div>
              <span className="font-semibold text-foreground">Generated Invite Link: </span>
              <a href={latestInviteUrl} className="font-mono text-primary underline">
                {latestInviteUrl}
              </a>
            </div>
            <Button variant="ghost" size="sm" onClick={() => setLatestInviteUrl(null)}>
              Dismiss
            </Button>
          </div>
        )}

        {/* Analytics & Executive Dashboard */}
        {props.analytics && (
          <TabsContent value="analytics">
            {visitedTabs.has('analytics') && <DynamicAdminAnalyticsPanel initialAnalytics={props.analytics} />}
          </TabsContent>
        )}

        {/* Employees Directory CRUD Tab */}
        {canReadEmployees && (
          <TabsContent value="employees">
            <Card>
              <CardHeader>
                <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                  <div>
                    <CardTitle>Employee Directory</CardTitle>
                    <CardDescription>Manage staff profiles, roles, and employment status.</CardDescription>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative w-52">
                      <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                      <Input
                        placeholder="Search ID, name, email..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="h-8 pl-8 text-xs"
                      />
                    </div>
                    <Select
                      value={statusFilter}
                      onValueChange={(val) => {
                        setStatusFilter(val);
                        void fetchEmployees({ status: val, includeArchived: val === 'TERMINATED' ? true : includeArchived, page: 1 });
                      }}
                    >
                      <SelectTrigger className="h-8 w-36 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">All Statuses</SelectItem>
                        <SelectItem value="ACTIVE">Active</SelectItem>
                        <SelectItem value="INVITED">Invited</SelectItem>
                        <SelectItem value="SUSPENDED">Suspended</SelectItem>
                        <SelectItem value="TERMINATED">Separated / Archived</SelectItem>
                      </SelectContent>
                    </Select>
                    <Select
                      value={departmentFilter}
                      onValueChange={(val) => {
                        setDepartmentFilter(val);
                        void fetchEmployees({ departmentId: val, page: 1 });
                      }}
                    >
                      <SelectTrigger className="h-8 w-40 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">All Departments</SelectItem>
                        {departments.map((d) => (
                          <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <Select
                      value={`${sortBy}:${sortOrder}`}
                      onValueChange={(val) => {
                        const [sb, so] = val.split(':') as [typeof sortBy, typeof sortOrder];
                        setSortBy(sb);
                        setSortOrder(so);
                        void fetchEmployees({ sortBy: sb, sortOrder: so, page: 1 });
                      }}
                    >
                      <SelectTrigger className="h-8 w-44 text-xs">
                        <ArrowUpDown className="mr-1 h-3 w-3 opacity-60" />
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="employeeCode:asc">ID (A → Z)</SelectItem>
                        <SelectItem value="employeeCode:desc">ID (Z → A)</SelectItem>
                        <SelectItem value="fullName:asc">Name (A → Z)</SelectItem>
                        <SelectItem value="joiningDate:desc">Newest Joined</SelectItem>
                        <SelectItem value="joiningDate:asc">Oldest Joined</SelectItem>
                      </SelectContent>
                    </Select>
                    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={includeArchived}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setIncludeArchived(checked);
                          void fetchEmployees({ includeArchived: checked, page: 1 });
                        }}
                        className="h-3.5 w-3.5"
                      />
                      <span>Show Archived</span>
                    </label>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {loadingDirectory ? (
                  <TableSkeleton rows={5} cols={6} />
                ) : directoryError ? (
                  <ErrorState message={directoryError} onRetry={() => void fetchEmployees()} />
                ) : employees.length === 0 ? (
                  <EmptyState
                    title="No matching employees"
                    description="Clear filters or onboard a new employee."
                    action={
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          setSearchQuery('');
                          setStatusFilter('ALL');
                          setDepartmentFilter('ALL');
                          setIncludeArchived(false);
                          void fetchEmployees({ search: '', status: 'ALL', departmentId: 'ALL', includeArchived: false, page: 1 });
                        }}
                      >
                        Reset Filters
                      </Button>
                    }
                  />
                ) : (
                  <>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Employee ID</TableHead>
                          <TableHead>Full Name &amp; Email</TableHead>
                          <TableHead>Designation / Dept</TableHead>
                          {canReadSalary && <TableHead>Monthly CTC</TableHead>}
                          <TableHead>Joining Date</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {employees.map((emp) => (
                          <EmployeeDirectoryRow
                            key={emp.id}
                            emp={emp}
                            canReadSalary={canReadSalary}
                            canManageEmployees={canManageEmployees}
                            onViewProfile={(id) => router.push(`/admin/employees/${id}`)}
                            onEdit={openEditModal}
                            onToggleStatus={(target) => void handleToggleStatus(target)}
                            onIssueInvite={(id, name) => void handleIssueInvite(id, name)}
                            onArchive={setArchivingEmp}
                          />
                        ))}
                      </TableBody>
                    </Table>

                    <div className="flex items-center justify-between border-t pt-3 text-xs text-muted-foreground">
                      <span>
                        Page {pagination.page} of {pagination.totalPages} · {pagination.totalItems} employees
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={pagination.page <= 1}
                          onClick={() => void fetchEmployees({ page: pagination.page - 1 })}
                          className="gap-1"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                          Previous
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={pagination.page >= pagination.totalPages}
                          onClick={() => void fetchEmployees({ page: pagination.page + 1 })}
                          className="gap-1"
                        >
                          Next
                          <ChevronRight className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        )}

        {/* Attendance & Leaves */}
        {(canViewAttendance || canViewLeaves) && (
          <TabsContent value="attendance">
            {!canManageAttendance && (
              <div className="mb-4 rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300">
                Read-only view: your current role permits viewing attendance, while modifying attendance requires Attendance Management permission.
              </div>
            )}
            {visitedTabs.has('attendance') && (
              <DynamicAdminAttendancePanel
                companyTimezone={settings.timezone}
                employees={props.allEmployees ?? props.employees}
                branches={branches}
                weeklyOffDays={settings.weeklyOffDays}
                initialAttendance={props.attendance}
                initialRegularizations={props.regularizations}
                initialLeaveRequests={props.leaveRequests}
                initialLeaveTypes={props.leaveTypes}
                initialHolidays={props.holidays}
                onRefreshAuditLogs={() => void refreshAuditLogs()}
              />
            )}
          </TabsContent>
        )}

        {/* Payroll & Advances */}
        {canViewPayroll && (
          <TabsContent value="payroll">
            {visitedTabs.has('payroll') && (
              <DynamicAdminPayrollPanel
                currency={settings.currency}
                employees={props.allEmployees ?? props.employees}
                initialRuns={props.payrollRuns}
                initialPolicies={props.policies}
                initialComponents={props.salaryComponents}
                initialAdvances={props.advances}
                initialPayslips={props.payslips}
                initialPayments={props.salaryPayments}
                onRefreshAuditLogs={() => void refreshAuditLogs()}
              />
            )}
          </TabsContent>
        )}

        {/* Bhawani Auto Parts Organisation Settings */}
        <TabsContent value="settings">
          <div className="grid gap-6 lg:grid-cols-12">
            <Card className="lg:col-span-7">
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Settings className="h-4 w-4 text-primary" />
                    <CardTitle>Bhawani Auto Parts — Organisation Settings</CardTitle>
                  </div>
                  <Badge variant="outline">{canEditOrgSettings ? 'Editable' : 'Read-Only'}</Badge>
                </div>
                <CardDescription>
                  Company profile, tax details, working days, and payroll defaults.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleSaveSettings} className="space-y-4">
                  <div className="flex flex-wrap items-center gap-4 rounded-lg border bg-muted/30 p-3">
                    {logoUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={logoUrl}
                        alt="Organisation logo"
                        width={48}
                        height={48}
                        loading="lazy"
                        decoding="async"
                        className="h-12 w-12 rounded-md border object-contain bg-background p-1"
                      />
                    ) : (
                      <div className="flex h-12 w-12 items-center justify-center rounded-md border bg-background text-xs font-bold text-primary">
                        BAP
                      </div>
                    )}
                    <div className="flex-1 space-y-1">
                      <Label htmlFor="org-logo" className="text-xs">Organisation Logo (PNG / JPEG / WEBP · max 1 MB)</Label>
                      <div className="flex items-center gap-2">
                        <Input
                          id="org-logo"
                          type="file"
                          accept=".png,.jpg,.jpeg,.webp"
                          disabled={!canEditOrgSettings}
                          onChange={handleLogoUpload}
                          className="h-8 text-xs"
                        />
                        {logoUrl && canEditOrgSettings && (
                          <Button type="button" size="sm" variant="ghost" onClick={() => setLogoUrl(null)}>
                            Clear
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                      <Label htmlFor="cs-name">Business Name</Label>
                      <Input id="cs-name" disabled={!canEditOrgSettings} value={businessName} onChange={(e) => setBusinessName(e.target.value)} required />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="cs-legal">Legal Entity Name</Label>
                      <Input id="cs-legal" disabled={!canEditOrgSettings} value={legalName} onChange={(e) => setLegalName(e.target.value)} />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label htmlFor="cs-address">Registered Business Address</Label>
                    <Input id="cs-address" disabled={!canEditOrgSettings} value={address} onChange={(e) => setAddress(e.target.value)} />
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label htmlFor="cs-phone">Phone Number</Label>
                      <Input id="cs-phone" disabled={!canEditOrgSettings} value={phone} onChange={(e) => setPhone(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="cs-email">Official Email</Label>
                      <Input id="cs-email" type="email" disabled={!canEditOrgSettings} value={officialEmail} onChange={(e) => setOfficialEmail(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="cs-contact">Primary Contact Person</Label>
                      <Input id="cs-contact" disabled={!canEditOrgSettings} value={contactPersonName} onChange={(e) => setContactPersonName(e.target.value)} />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label htmlFor="cs-gstin">GSTIN (Optional)</Label>
                      <Input id="cs-gstin" disabled={!canEditOrgSettings} placeholder="Optional GSTIN" value={gstin} onChange={(e) => setGstin(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="cs-tz">Timezone</Label>
                      <Input id="cs-tz" disabled={!canEditOrgSettings} value={timezone} onChange={(e) => setTimezone(e.target.value)} required />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="cs-curr">Currency</Label>
                      <Input id="cs-curr" maxLength={3} disabled={!canEditOrgSettings} value={currency} onChange={(e) => setCurrency(e.target.value)} required />
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-4">
                    <div className="space-y-1">
                      <Label>Date Format</Label>
                      <Select value={dateFormat} disabled={!canEditOrgSettings} onValueChange={(v) => setDateFormat(v as typeof dateFormat)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="DD/MM/YYYY">DD/MM/YYYY</SelectItem>
                          <SelectItem value="MM/DD/YYYY">MM/DD/YYYY</SelectItem>
                          <SelectItem value="YYYY-MM-DD">YYYY-MM-DD</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label>Time Format</Label>
                      <Select value={timeFormat} disabled={!canEditOrgSettings} onValueChange={(v) => setTimeFormat(v as typeof timeFormat)}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="12H">12 Hour (AM/PM)</SelectItem>
                          <SelectItem value="24H">24 Hour</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="cs-fy">Financial Year Start Month</Label>
                      <Input id="cs-fy" type="number" min={1} max={12} disabled={!canEditOrgSettings} value={fiscalYearStartMonth} onChange={(e) => setFiscalYearStartMonth(e.target.value)} />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="cs-hours">Std Hours / Day</Label>
                      <Input id="cs-hours" type="number" step="0.5" min={4} max={16} disabled={!canEditOrgSettings} value={standardHours} onChange={(e) => setStandardHours(e.target.value)} />
                    </div>
                  </div>

                  <div className="grid gap-4 rounded-lg border p-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label className="text-xs font-semibold">Working Days</Label>
                      <div className="flex flex-wrap gap-2">
                        {WEEKDAY_LABELS.map((w) => (
                          <label key={`wd-${w.day}`} className="flex items-center gap-1 text-xs">
                            <input
                              type="checkbox"
                              disabled={!canEditOrgSettings}
                              checked={workingDays.includes(w.day)}
                              onChange={() => toggleWeekday(w.day, workingDays, setWorkingDays)}
                            />
                            <span>{w.short}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs font-semibold">Weekly Off Days</Label>
                      <div className="flex flex-wrap gap-2">
                        {WEEKDAY_LABELS.map((w) => (
                          <label key={`wo-${w.day}`} className="flex items-center gap-1 text-xs">
                            <input
                              type="checkbox"
                              disabled={!canEditOrgSettings}
                              checked={weeklyOffDays.includes(w.day)}
                              onChange={() => toggleWeekday(w.day, weeklyOffDays, setWeeklyOffDays)}
                            />
                            <span>{w.short}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="space-y-1">
                      <Label htmlFor="cs-prefix">Payslip Prefix</Label>
                      <Input id="cs-prefix" disabled={!canEditOrgSettings} value={payslipPrefix} onChange={(e) => setPayslipPrefix(e.target.value)} required />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="cs-web">Website (Optional)</Label>
                      <Input id="cs-web" disabled={!canEditOrgSettings} value={website} onChange={(e) => setWebsite(e.target.value)} />
                    </div>
                    <div className="space-y-2 pt-5 text-xs">
                      <label className="flex items-center gap-2">
                        <input type="checkbox" disabled={!canEditOrgSettings} checked={geoFence} onChange={(e) => setGeoFence(e.target.checked)} />
                        <span>Attendance Geo-Fence Check</span>
                      </label>
                      <label className="flex items-center gap-2">
                        <input type="checkbox" disabled={!canEditOrgSettings} checked={ipCheck} onChange={(e) => setIpCheck(e.target.checked)} />
                        <span>Enforce Office IP Allowlist</span>
                      </label>
                    </div>
                  </div>

                  {canEditOrgSettings && (
                    <Button type="submit" disabled={savingSettings}>
                      {savingSettings ? 'Saving Organisation Settings...' : 'Save Organisation Settings'}
                    </Button>
                  )}
                </form>
              </CardContent>
            </Card>

            <div className="space-y-6 lg:col-span-5">
              <Card>
                <CardHeader><CardTitle>Branches ({branches.length})</CardTitle></CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap gap-1.5">
                    {branches.map((b) => (
                      <Badge key={b.id} variant="secondary">{b.name} ({b.code})</Badge>
                    ))}
                  </div>
                  {canManageStructure && (
                    <form onSubmit={handleCreateBranch} className="flex gap-2">
                      <Input placeholder="Branch name" value={branchName} onChange={(e) => setBranchName(e.target.value)} className="h-8 text-xs" required />
                      <Input placeholder="CODE" value={branchCode} onChange={(e) => setBranchCode(e.target.value)} className="h-8 w-24 text-xs" required />
                      <Button type="submit" size="sm" variant="outline">Add</Button>
                    </form>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader><CardTitle>Departments ({departments.length})</CardTitle></CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap gap-1.5">
                    {departments.map((d) => (
                      <Badge key={d.id} variant="secondary">{d.name} ({d.code})</Badge>
                    ))}
                  </div>
                  {canManageStructure && (
                    <form onSubmit={handleCreateDepartment} className="flex gap-2">
                      <Input placeholder="Dept name" value={deptName} onChange={(e) => setDeptName(e.target.value)} className="h-8 text-xs" required />
                      <Input placeholder="CODE" value={deptCode} onChange={(e) => setDeptCode(e.target.value)} className="h-8 w-24 text-xs" required />
                      <Button type="submit" size="sm" variant="outline">Add</Button>
                    </form>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader><CardTitle>Designations ({designations.length})</CardTitle></CardHeader>
                <CardContent className="space-y-3">
                  <div className="flex flex-wrap gap-1.5">
                    {designations.map((d) => (
                      <Badge key={d.id} variant="outline">{d.title} ({d.code})</Badge>
                    ))}
                  </div>
                  {canManageStructure && (
                    <form onSubmit={handleCreateDesignation} className="flex gap-2">
                      <Input placeholder="Title" value={desigTitle} onChange={(e) => setDesigTitle(e.target.value)} className="h-8 text-xs" required />
                      <Input placeholder="CODE" value={desigCode} onChange={(e) => setDesigCode(e.target.value)} className="h-8 w-24 text-xs" required />
                      <Button type="submit" size="sm" variant="outline">Add</Button>
                    </form>
                  )}
                </CardContent>
              </Card>

              {canExportBackup && (
                <Card className="border-primary/30">
                  <CardHeader>
                    <div className="flex items-center gap-2">
                      <DatabaseBackup className="h-4 w-4 text-primary" />
                      <CardTitle className="text-base">Owner Data Backup Snapshot</CardTitle>
                    </div>
                    <CardDescription>
                      Download a read-only JSON export of organisation records.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1.5"
                      onClick={() =>
                        void downloadAuthenticatedFile(
                          '/api/v1/backups/export',
                          'bhawani-auto-parts-backup.json',
                        ).catch((err) =>
                          toast({
                            title: 'Backup export failed',
                            description: err instanceof Error ? err.message : undefined,
                            variant: 'error',
                          }),
                        )
                      }
                    >
                      <DatabaseBackup className="h-3.5 w-3.5" />
                      Download Read-Only JSON Backup
                    </Button>
                  </CardContent>
                </Card>
              )}
            </div>
          </div>

          {/* Role-Wise Access Control & Permission Matrix */}
          <Card className="mt-6">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Shield className="h-4 w-4 text-primary" />
                  <CardTitle className="text-base">Role-Permission Access Matrix</CardTitle>
                </div>
                {canManageUsers && (
                  <Button size="sm" variant="outline" asChild>
                    <Link href="/admin/users">Manage User Roles &amp; Overrides →</Link>
                  </Button>
                )}
              </div>
              <CardDescription>
                Server-enforced capabilities across all five Bhawani Auto Parts roles. Only Owner can manage Owner credentials or export full system backups.
              </CardDescription>
            </CardHeader>
            <CardContent className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Capability / Module Permission</TableHead>
                    {ROLE_COLUMNS.map((col) => (
                      <TableHead key={col.role} className="text-center whitespace-nowrap">
                        {col.label}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ALL_PERMISSIONS.map((perm) => (
                    <TableRow key={perm}>
                      <TableCell className="text-xs">
                        <div className="font-medium text-foreground">{PERMISSION_LABELS[perm]}</div>
                        <div className="font-mono text-[10px] text-muted-foreground">{perm}</div>
                      </TableCell>
                      {ROLE_COLUMNS.map((col) => {
                        const granted = ROLE_PERMISSION_MATRIX[col.role].includes(perm);
                        return (
                          <TableCell key={col.role} className="text-center">
                            {granted ? (
                              <span
                                className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                                title={`${col.label}: Granted`}
                              >
                                <Check className="h-3.5 w-3.5" />
                              </span>
                            ) : (
                              <span
                                className="inline-flex h-5 w-5 items-center justify-center text-muted-foreground/50"
                                title={`${col.label}: Restricted`}
                              >
                                <Minus className="h-3 w-3" />
                              </span>
                            )}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Quick Audit Trail Preview */}
        {canReadAudit && (
          <TabsContent value="audit">
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>Recent Activity</CardTitle>
                    <CardDescription>Recent operational and security changes.</CardDescription>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => void refreshAuditLogs()} className="gap-1.5">
                      <RefreshCw className="h-3.5 w-3.5" />
                      Refresh
                    </Button>
                    <Button size="sm" asChild>
                      <Link href="/admin/audit-logs">Open Full Filterable Audit Logs →</Link>
                    </Button>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Action</TableHead>
                      <TableHead>Entity</TableHead>
                      <TableHead>Actor Role</TableHead>
                      <TableHead>Timestamp (UTC)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {logs.map((log) => (
                      <TableRow key={log.id}>
                        <TableCell className="font-mono text-xs font-medium">{log.action}</TableCell>
                        <TableCell className="text-xs">{log.entityType}</TableCell>
                        <TableCell><Badge variant="outline">{log.actorRole}</Badge></TableCell>
                        <TableCell className="tabular-nums text-xs text-muted-foreground">{log.occurredAt}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </TabsContent>
        )}
      </Tabs>

      {/* Edit Employee Modal */}
      <Dialog open={Boolean(editingEmp)} onOpenChange={(o) => !o && setEditingEmp(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Employee ({editingEmp?.employeeCode})</DialogTitle>
            <DialogDescription>Optimistic version check v{editingEmp?.version}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveEdit} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="ed-first">First Name</Label>
                <Input id="ed-first" value={editFirst} onChange={(e) => setEditFirst(e.target.value)} required />
              </div>
              <div className="space-y-1">
                <Label htmlFor="ed-last">Last Name</Label>
                <Input id="ed-last" value={editLast} onChange={(e) => setEditLast(e.target.value)} required />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="ed-email">Work Email</Label>
                <Input id="ed-email" type="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} required />
              </div>
              <div className="space-y-1">
                <Label htmlFor="ed-phone">Phone</Label>
                <Input id="ed-phone" value={editPhone} onChange={(e) => setEditPhone(e.target.value)} />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="ed-dept">Department</Label>
                <Select value={editDeptId} onValueChange={setEditDeptId}>
                  <SelectTrigger id="ed-dept"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">Unassigned</SelectItem>
                    {departments.map((d) => (
                      <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="ed-desig">Designation</Label>
                <Select value={editDesigId} onValueChange={setEditDesigId}>
                  <SelectTrigger id="ed-desig"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">Unassigned</SelectItem>
                    {designations.map((d) => (
                      <SelectItem key={d.id} value={d.id}>{d.title}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditingEmp(null)}>Cancel</Button>
              <Button type="submit" disabled={savingEdit}>{savingEdit ? 'Saving...' : 'Save Changes'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Safe Archive Modal */}
      <Dialog open={Boolean(archivingEmp)} onOpenChange={(o) => !o && setArchivingEmp(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Safe Exit &amp; Archive ({archivingEmp?.fullName})</DialogTitle>
            <DialogDescription>
              Archives employee record, revokes portal sessions, and preserves historical payslips &amp; attendance.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleArchiveConfirm} className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="dir-arch-date">Termination / Separation Date</Label>
              <Input
                id="dir-arch-date"
                type="date"
                value={archiveDate}
                onChange={(e) => setArchiveDate(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="dir-arch-reason">Reason</Label>
              <Textarea
                id="dir-arch-reason"
                placeholder="Separation reason (min 5 characters)"
                value={archiveReason}
                onChange={(e) => setArchiveReason(e.target.value)}
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setArchivingEmp(null)}>Cancel</Button>
              <Button type="submit" variant="destructive" disabled={archivingBusy}>
                {archivingBusy ? 'Archiving...' : 'Archive Employee'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
