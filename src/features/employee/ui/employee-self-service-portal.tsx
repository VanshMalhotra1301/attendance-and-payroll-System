'use client';

import { useEffect, useState, type FormEvent } from 'react';
import dynamic from 'next/dynamic';
import { EMPLOYEE_TAB_CHANGE_EVENT } from '@components/layout/portal-shell';
import {
  Award,
  Bell,
  CalendarPlus,
  Check,
  CheckCheck,
  ClipboardEdit,
  LogIn,
  LogOut,
  Megaphone,
  QrCode,
  RefreshCw,
  UserCheck,
  Wallet,
} from 'lucide-react';
import type {
  AttendanceRecordDto,
  AttendanceRegularizationDto,
  EmployeeAdvanceDto,
  EmployeeDto,
  EmployeeSalaryLedgerDto,
  HolidayDto,
  LeaveBalanceDto,
  LeaveRequestDto,
  LeaveTypeDto,
  MonthlyAttendanceCalendarDto,
  NotificationDto,
  NotificationFeedDto,
  PayslipDto,
  SalaryPackageDto,
  SalaryPaymentDto,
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
import { TableSkeleton } from '@components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@components/ui/tabs';
import { Textarea } from '@components/ui/textarea';
import { useToast } from '@components/ui/toast';
import { formatAttendanceStatusLabel } from '@features/attendance/ui/monthly-calendar';
import { formatMoneyMinorClient } from '@features/payroll/ui/payslip-viewer-dialog';

const DynamicMonthlyCalendar = dynamic(
  () => import('@features/attendance/ui/monthly-calendar').then((m) => m.MonthlyAttendanceCalendar),
  { ssr: false, loading: () => <TableSkeleton rows={4} cols={7} /> },
);
const DynamicEmployeePayrollPortal = dynamic(
  () => import('@features/employee/ui/employee-payroll-portal').then((m) => m.EmployeePayrollPortal),
  { ssr: false, loading: () => <TableSkeleton rows={4} cols={5} /> },
);

function fmtTimeInTz(utcIso: string | null, timeZone: string): string {
  if (!utcIso) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(utcIso));
}

export type EmployeePortalTab =
  | 'overview'
  | 'attendance'
  | 'leaves'
  | 'compensation'
  | 'profile'
  | 'notifications';

export interface EmployeeBonusItemDto {
  readonly id: string;
  readonly period: string;
  readonly payslipNumber: string;
  readonly code: string;
  readonly name: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly notes: string | null;
}

export interface EmployeeSelfServicePortalProps {
  initialTab?: EmployeePortalTab;
  companyTimezone: string;
  profile: EmployeeDto | null;
  salaryHistory: readonly SalaryPackageDto[];
  calendarSummary: MonthlyAttendanceCalendarDto | null;
  initialAttendance: readonly AttendanceRecordDto[];
  initialRegularizations: readonly AttendanceRegularizationDto[];
  initialLeaveBalances: readonly LeaveBalanceDto[];
  initialLeaveRequests: readonly LeaveRequestDto[];
  leaveTypes: readonly LeaveTypeDto[];
  holidays: readonly HolidayDto[];
  payslips: readonly PayslipDto[];
  salaryPayments: readonly SalaryPaymentDto[];
  bonuses: readonly EmployeeBonusItemDto[];
  initialAdvances: readonly EmployeeAdvanceDto[];
  salaryLedger?: EmployeeSalaryLedgerDto | null;
  initialNotifications: NotificationFeedDto;
}

export function EmployeeSelfServicePortal(props: EmployeeSelfServicePortalProps) {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState<EmployeePortalTab>(props.initialTab ?? 'overview');
  const [visitedTabs, setVisitedTabs] = useState<ReadonlySet<EmployeePortalTab>>(
    () => new Set([props.initialTab ?? 'overview']),
  );

  function handleTabChange(nextTab: EmployeePortalTab) {
    setActiveTab(nextTab);
    setVisitedTabs((prev) => {
      if (prev.has(nextTab)) return prev;
      const next = new Set(prev);
      next.add(nextTab);
      return next;
    });
  }

  useEffect(() => {
    if (props.initialTab) {
      handleTabChange(props.initialTab);
    }
  }, [props.initialTab]);

  useEffect(() => {
    const onTabSwitch = (event: Event) => {
      const nextTab = (event as CustomEvent<EmployeePortalTab>).detail;
      if (nextTab) {
        handleTabChange(nextTab);
      }
    };
    window.addEventListener(EMPLOYEE_TAB_CHANGE_EVENT, onTabSwitch);
    return () => window.removeEventListener(EMPLOYEE_TAB_CHANGE_EVENT, onTabSwitch);
  }, []);

  // Attendance & punch state
  const [attendance, setAttendance] = useState<AttendanceRecordDto[]>(() => [...props.initialAttendance]);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [busyPunch, setBusyPunch] = useState(false);
  const [punchFeedback, setPunchFeedback] = useState<string | null>(null);
  const [calendarRefreshSignal, setCalendarRefreshSignal] = useState(0);

  // QR dialog
  const [qrOpen, setQrOpen] = useState(false);
  const [qrTokenInput, setQrTokenInput] = useState('');
  const [qrSubmitting, setQrSubmitting] = useState(false);

  // Regularization state
  const [regularizations, setRegularizations] = useState<AttendanceRegularizationDto[]>(() => [
    ...props.initialRegularizations,
  ]);
  const todayIso = new Date().toISOString().slice(0, 10);
  const [regOpen, setRegOpen] = useState(false);
  const [regDate, setRegDate] = useState(todayIso);
  const [regInTime, setRegInTime] = useState('09:30');
  const [regOutTime, setRegOutTime] = useState('18:30');
  const [regReason, setRegReason] = useState('');
  const [regSubmitting, setRegSubmitting] = useState(false);

  // Leave state
  const [leaveBalances, setLeaveBalances] = useState<LeaveBalanceDto[]>(() => [
    ...props.initialLeaveBalances,
  ]);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequestDto[]>(() => [
    ...props.initialLeaveRequests,
  ]);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [selectedLeaveTypeId, setSelectedLeaveTypeId] = useState(props.leaveTypes[0]?.id ?? '');
  const [leaveStart, setLeaveStart] = useState(todayIso);
  const [leaveEnd, setLeaveEnd] = useState(todayIso);
  const [leaveHalf, setLeaveHalf] = useState<'NONE' | 'FIRST_HALF' | 'SECOND_HALF'>('NONE');
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveSubmitting, setLeaveSubmitting] = useState(false);

  // Self-service profile state
  const [profile, setProfile] = useState<EmployeeDto | null>(props.profile);
  const [profPhone, setProfPhone] = useState(props.profile?.phone ?? '');
  const [profAddress, setProfAddress] = useState(props.profile?.profileInfo?.address ?? '');
  const [profEmergName, setProfEmergName] = useState(
    props.profile?.profileInfo?.emergencyContactName ?? '',
  );
  const [profEmergPhone, setProfEmergPhone] = useState(
    props.profile?.profileInfo?.emergencyContactPhone ?? '',
  );
  const [profBankMask, setProfBankMask] = useState(props.profile?.bankAccountMasked ?? '');
  const [profBankCode, setProfBankCode] = useState(props.profile?.bankIfscOrRouting ?? '');
  const [savingProfile, setSavingProfile] = useState(false);

  // In-app Notification Center state
  const [notifications, setNotifications] = useState<NotificationDto[]>(() => [
    ...props.initialNotifications.items,
  ]);
  const [unreadCount, setUnreadCount] = useState(props.initialNotifications.unreadCount);
  const [notifFilter, setNotifFilter] = useState<string>('ALL');

  const currentPackage = props.salaryHistory[0] ?? null;
  const currency = profile?.currency ?? props.payslips[0]?.currency ?? 'INR';
  const totalAvailableLeaveDays = leaveBalances.reduce(
    (sum, bal) => sum + (bal.isPaid !== false ? bal.availableHalfDays / 2 : 0),
    0,
  );
  const activeAdvanceBalance = props.initialAdvances
    .filter((a) => a.status !== 'DEDUCTED' && a.remainingBalanceMinor > 0)
    .reduce((sum, a) => sum + a.remainingBalanceMinor, 0);
  const latestPayslip = props.payslips[0] ?? null;

  async function reloadAttendance() {
    const qs = new URLSearchParams({ page: '1', pageSize: '30' });
    if (fromDate) qs.set('fromDate', fromDate);
    if (toDate) qs.set('toDate', toDate);
    if (statusFilter !== 'ALL') qs.set('status', statusFilter);

    const res = await fetch(`/api/v1/attendance/records?${qs.toString()}`);
    const json = (await res.json()) as { data?: AttendanceRecordDto[] };
    if (res.ok && json.data) {
      setAttendance(json.data);
    }
    setCalendarRefreshSignal((s) => s + 1);
  }

  async function punch(punchType: 'CHECK_IN' | 'CHECK_OUT') {
    setBusyPunch(true);
    setPunchFeedback(null);
    try {
      const res = await fetch('/api/v1/attendance/punch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': `emp_${punchType}_${Date.now()}`,
        },
        body: JSON.stringify({ punchType, source: 'WEB' }),
      });
      const json = (await res.json()) as { data?: AttendanceRecordDto; error?: { message: string } };
      if (!res.ok || !json.data) {
        const msg = json.error?.message ?? 'Punch failed.';
        setPunchFeedback(msg);
        toast({ title: 'Punch failed', description: msg, variant: 'error' });
        return;
      }
      const msg = `Recorded ${punchType} for ${json.data.attendanceDate} (${json.data.status}).`;
      setPunchFeedback(msg);
      toast({ title: 'Attendance recorded', description: msg, variant: 'success' });
      await reloadAttendance();
    } finally {
      setBusyPunch(false);
    }
  }

  async function handleQrPunch(e: FormEvent) {
    e.preventDefault();
    setQrSubmitting(true);
    try {
      const res = await fetch('/api/v1/attendance/qr/punch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: qrTokenInput.trim(), idempotencyKey: `qr_${Date.now()}` }),
      });
      const json = (await res.json()) as { data?: AttendanceRecordDto; error?: { message: string } };
      if (!res.ok || !json.data) {
        toast({
          title: 'QR check-in failed',
          description: json.error?.message ?? 'Invalid or expired QR token.',
          variant: 'error',
        });
        return;
      }
      toast({
        title: 'QR attendance recorded',
        description: `${json.data.attendanceDate} · Status: ${json.data.status}`,
        variant: 'success',
      });
      setQrOpen(false);
      setQrTokenInput('');
      await reloadAttendance();
    } finally {
      setQrSubmitting(false);
    }
  }

  async function handleSubmitRegularization(e: FormEvent) {
    e.preventDefault();
    setRegSubmitting(true);
    try {
      const requestedCheckInUtc = regInTime
        ? new Date(`${regDate}T${regInTime}:00.000Z`).toISOString()
        : undefined;
      const requestedCheckOutUtc = regOutTime
        ? new Date(`${regDate}T${regOutTime}:00.000Z`).toISOString()
        : undefined;

      const res = await fetch('/api/v1/attendance/regularizations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          attendanceDate: regDate,
          requestedCheckInUtc,
          requestedCheckOutUtc,
          reason: regReason,
        }),
      });
      const json = (await res.json()) as {
        data?: AttendanceRegularizationDto;
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({ title: 'Correction failed', description: json.error?.message ?? 'Error', variant: 'error' });
        return;
      }
      setRegularizations((prev) => [json.data!, ...prev]);
      setRegOpen(false);
      setRegReason('');
      toast({
        title: 'Correction submitted',
        description: `Sent for admin approval on ${json.data.attendanceDate}.`,
        variant: 'success',
      });
    } finally {
      setRegSubmitting(false);
    }
  }

  async function handleApplyLeave(e: FormEvent) {
    e.preventDefault();
    setLeaveSubmitting(true);
    try {
      const res = await fetch('/api/v1/leaves/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          leaveTypeId: selectedLeaveTypeId,
          startDate: leaveStart,
          endDate: leaveEnd,
          halfDayPortion: leaveHalf,
          reason: leaveReason,
        }),
      });
      const json = (await res.json()) as { data?: LeaveRequestDto; error?: { message: string } };
      if (!res.ok || !json.data) {
        toast({ title: 'Leave application failed', description: json.error?.message ?? 'Error', variant: 'error' });
        return;
      }
      setLeaveRequests((prev) => [json.data!, ...prev]);
      const balRes = await fetch('/api/v1/leaves/balances');
      const balJson = (await balRes.json()) as { data?: LeaveBalanceDto[] };
      if (balRes.ok && balJson.data) setLeaveBalances(balJson.data);
      setLeaveOpen(false);
      setLeaveReason('');
      toast({
        title: 'Leave request submitted',
        description: `${json.data.totalHalfDays / 2} working day(s) requested.`,
        variant: 'success',
      });
    } finally {
      setLeaveSubmitting(false);
    }
  }

  async function handleCancelLeave(req: LeaveRequestDto) {
    const res = await fetch(`/api/v1/leaves/requests/${req.id}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ expectedVersion: req.version, reason: 'Cancelled by employee' }),
    });
    const json = (await res.json()) as { data?: LeaveRequestDto; error?: { message: string } };
    if (!res.ok || !json.data) {
      toast({ title: 'Cancel failed', description: json.error?.message ?? 'Error', variant: 'error' });
      return;
    }
    setLeaveRequests((prev) => prev.map((r) => (r.id === req.id ? json.data! : r)));
    const balRes = await fetch('/api/v1/leaves/balances');
    const balJson = (await balRes.json()) as { data?: LeaveBalanceDto[] };
    if (balRes.ok && balJson.data) setLeaveBalances(balJson.data);
    toast({ title: 'Leave cancelled', description: `${req.startDate} balance restored.`, variant: 'success' });
  }

  async function handleSaveSelfProfile(e: FormEvent) {
    e.preventDefault();
    if (!profile) return;
    setSavingProfile(true);
    try {
      const res = await fetch('/api/v1/employees/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: profPhone.trim() || null,
          bankAccountMasked: profBankMask.trim() || null,
          bankIfscOrRouting: profBankCode.trim() || null,
          profileInfo: {
            address: profAddress.trim() || null,
            emergencyContactName: profEmergName.trim() || null,
            emergencyContactPhone: profEmergPhone.trim() || null,
            notes: profile.profileInfo?.notes ?? null,
          },
          expectedVersion: profile.version,
        }),
      });
      const json = (await res.json()) as { data?: EmployeeDto; error?: { message: string } };
      if (!res.ok || !json.data) {
        toast({ title: 'Profile update failed', description: json.error?.message ?? 'Error', variant: 'error' });
        return;
      }
      setProfile(json.data);
      toast({ title: 'Profile updated', description: 'Personal contact & bank details saved.', variant: 'success' });
    } finally {
      setSavingProfile(false);
    }
  }

  async function refreshNotifications() {
    const res = await fetch('/api/v1/notifications');
    const json = (await res.json()) as { data?: NotificationFeedDto };
    if (res.ok && json.data) {
      setNotifications(json.data.items);
      setUnreadCount(json.data.unreadCount);
    }
  }

  async function markNotificationRead(id: string) {
    const res = await fetch(`/api/v1/notifications/${id}/read`, { method: 'POST' });
    if (res.ok) {
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, readAt: n.readAt ?? new Date().toISOString() } : n)),
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    }
  }

  async function markAllRead() {
    const res = await fetch('/api/v1/notifications/read-all', { method: 'POST' });
    if (res.ok) {
      const nowIso = new Date().toISOString();
      setNotifications((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? nowIso })));
      setUnreadCount(0);
      toast({ title: 'All notifications marked read', variant: 'success' });
    }
  }

  const filteredNotifications = notifications.filter((n) => {
    if (notifFilter === 'UNREAD') return n.readAt === null;
    if (notifFilter === 'ALL') return true;
    return n.templateKey === notifFilter;
  });

  const announcements = notifications.filter((n) => n.templateKey === 'COMPANY_ANNOUNCEMENT');

  return (
    <div className="space-y-6">
      <Tabs value={activeTab} onValueChange={(v) => handleTabChange(v as EmployeePortalTab)}>
        <TabsList className="flex w-full flex-wrap justify-start gap-1">
          <TabsTrigger value="overview">Personal Dashboard</TabsTrigger>
          <TabsTrigger value="attendance">Attendance &amp; Calendar</TabsTrigger>
          <TabsTrigger value="leaves">Leaves ({leaveRequests.length})</TabsTrigger>
          <TabsTrigger value="compensation">Salary, Bonuses &amp; Slips</TabsTrigger>
          <TabsTrigger value="profile">My Profile</TabsTrigger>
          <TabsTrigger value="notifications">
            Notifications {unreadCount > 0 ? `(${unreadCount})` : ''}
          </TabsTrigger>
        </TabsList>

        {/* 1. PERSONAL DASHBOARD */}
        <TabsContent value="overview" className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Monthly Attendance ({props.calendarSummary?.month ?? 12}/{props.calendarSummary?.year ?? 2026})</CardDescription>
                <CardTitle className="text-xl tabular-nums">
                  {props.calendarSummary
                    ? `${props.calendarSummary.summary.present}d Present`
                    : `${attendance.length} logs`}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground tabular-nums">
                {props.calendarSummary
                  ? `Half: ${props.calendarSummary.summary.halfDay}d · Leave: ${props.calendarSummary.summary.leave}d · Payable: ${props.calendarSummary.summary.payableDays}d`
                  : 'Check in below to log your day attendance.'}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Available Paid Leave</CardDescription>
                <CardTitle className="text-xl tabular-nums">{totalAvailableLeaveDays} days</CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground tabular-nums">
                {leaveRequests.filter((l) => l.status === 'PENDING').length} pending approval
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>Latest Net Pay / Advance Due</CardDescription>
                <CardTitle className="text-xl tabular-nums">
                  {latestPayslip
                    ? formatMoneyMinorClient(latestPayslip.netPayMinor, latestPayslip.currency)
                    : profile?.monthlySalaryFormatted ?? '—'}
                </CardTitle>
              </CardHeader>
              <CardContent className="text-xs text-muted-foreground tabular-nums">
                Advance Balance: {formatMoneyMinorClient(activeAdvanceBalance, currency)}
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardDescription>In-App Notification Center</CardDescription>
                <CardTitle className="text-xl tabular-nums">{unreadCount} Unread</CardTitle>
              </CardHeader>
              <CardContent>
                <button
                  type="button"
                  onClick={() => setActiveTab('notifications')}
                  className="text-xs font-medium text-primary hover:underline"
                >
                  View all {notifications.length} notifications &rarr;
                </button>
              </CardContent>
            </Card>
          </div>

          {/* Self Check-In / Out + QR Card */}
          <Card>
            <CardHeader>
              <CardTitle>Self Check-In &amp; Check-Out</CardTitle>
              <CardDescription>
                Authoritative timestamp evaluated in company timezone {props.companyTimezone}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center gap-3">
              <Button size="sm" disabled={busyPunch} onClick={() => void punch('CHECK_IN')} className="gap-1.5">
                <LogIn className="h-3.5 w-3.5" />
                Check In Now
              </Button>
              <Button size="sm" variant="outline" disabled={busyPunch} onClick={() => void punch('CHECK_OUT')} className="gap-1.5">
                <LogOut className="h-3.5 w-3.5" />
                Check Out Now
              </Button>
              <Dialog open={qrOpen} onOpenChange={setQrOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline" className="gap-1.5">
                    <QrCode className="h-3.5 w-3.5" />
                    QR Check-In / Out
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Scan / Paste Company Attendance QR Token</DialogTitle>
                    <DialogDescription>
                      Signed expiring Bhawani Auto Parts token verifies authenticity and records QR attendance source.
                    </DialogDescription>
                  </DialogHeader>
                  <form onSubmit={handleQrPunch} className="space-y-3">
                    <div className="space-y-1">
                      <Label htmlFor="ov-qr-token">Signed QR Token</Label>
                      <Textarea
                        id="ov-qr-token"
                        value={qrTokenInput}
                        onChange={(e) => setQrTokenInput(e.target.value)}
                        placeholder="Paste signed token..."
                        className="font-mono text-xs"
                        required
                      />
                    </div>
                    <DialogFooter>
                      <Button type="button" variant="outline" onClick={() => setQrOpen(false)}>Cancel</Button>
                      <Button type="submit" disabled={qrSubmitting}>
                        {qrSubmitting ? 'Verifying...' : 'Submit QR Punch'}
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
              {punchFeedback && <span className="text-xs text-muted-foreground">{punchFeedback}</span>}
            </CardContent>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Megaphone className="h-4 w-4 text-primary" />
                  <CardTitle>Company Announcements &amp; Reminders</CardTitle>
                </div>
              </CardHeader>
              <CardContent className="space-y-2.5">
                {notifications.length === 0 ? (
                  <EmptyState title="No announcements yet" description="Company updates and reminders appear here." />
                ) : (
                  (announcements.length > 0 ? announcements : notifications).slice(0, 4).map((item) => (
                    <div key={item.id} className="flex items-start justify-between gap-2 rounded-md border p-3 text-xs">
                      <div>
                        <div className="font-semibold">{item.title}</div>
                        <div className="mt-0.5 text-muted-foreground">{item.body}</div>
                      </div>
                      <Badge variant={item.readAt ? 'outline' : 'secondary'}>
                        {item.readAt ? 'Read' : 'New'}
                      </Badge>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Upcoming Company Holidays</CardTitle>
                <CardDescription>Bhawani Auto Parts holiday schedule ({props.companyTimezone})</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {props.holidays.length === 0 ? (
                  <EmptyState title="No holidays listed" description="Published company holidays appear here." />
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {props.holidays.map((h) => (
                      <Badge key={h.id} variant="outline" className="py-1 text-xs">
                        <span className="mr-1.5 font-mono text-muted-foreground">{h.holidayDate}</span>
                        {h.name}
                      </Badge>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* 2. ATTENDANCE & CALENDAR */}
        <TabsContent value="attendance" className="space-y-6">
          {profile && visitedTabs.has('attendance') && (
            <DynamicMonthlyCalendar
              defaultEmployeeId={profile.id}
              refreshSignal={calendarRefreshSignal}
            />
          )}

          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>My Attendance History &amp; Corrections</CardTitle>
                <Dialog open={regOpen} onOpenChange={setRegOpen}>
                  <DialogTrigger asChild>
                    <Button size="sm" variant="outline" className="gap-1.5">
                      <ClipboardEdit className="h-3.5 w-3.5" />
                      Request Correction
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Attendance Correction Request</DialogTitle>
                      <DialogDescription>Submit a missing punch or timing correction for review.</DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleSubmitRegularization} className="space-y-3">
                      <div className="grid gap-3 sm:grid-cols-3">
                        <div className="space-y-1">
                          <Label htmlFor="emp-reg-date">Date</Label>
                          <Input id="emp-reg-date" type="date" value={regDate} onChange={(e) => setRegDate(e.target.value)} required />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="emp-reg-in">In (UTC)</Label>
                          <Input id="emp-reg-in" type="time" value={regInTime} onChange={(e) => setRegInTime(e.target.value)} />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="emp-reg-out">Out (UTC)</Label>
                          <Input id="emp-reg-out" type="time" value={regOutTime} onChange={(e) => setRegOutTime(e.target.value)} />
                        </div>
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="emp-reg-reason">Reason</Label>
                        <Textarea id="emp-reg-reason" value={regReason} onChange={(e) => setRegReason(e.target.value)} required />
                      </div>
                      <DialogFooter>
                        <Button type="button" variant="outline" onClick={() => setRegOpen(false)}>Cancel</Button>
                        <Button type="submit" disabled={regSubmitting}>Submit</Button>
                      </DialogFooter>
                    </form>
                  </DialogContent>
                </Dialog>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-8 w-36 text-xs" />
                <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-8 w-36 text-xs" />
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="h-8 w-32 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All</SelectItem>
                    <SelectItem value="PRESENT">Present</SelectItem>
                    <SelectItem value="HALF_DAY">Half Day</SelectItem>
                    <SelectItem value="LEAVE">Leave</SelectItem>
                    <SelectItem value="ABSENT">Absent</SelectItem>
                    <SelectItem value="HOLIDAY">Holiday</SelectItem>
                  </SelectContent>
                </Select>
                <Button size="sm" variant="outline" onClick={() => void reloadAttendance()} className="h-8 gap-1">
                  <RefreshCw className="h-3 w-3" />
                  Filter
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {attendance.length === 0 ? (
                <EmptyState title="No attendance records found" description="Try another date filter or punch in." />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Check-In / Out</TableHead>
                      <TableHead>Source</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {attendance.map((att) => (
                      <TableRow key={att.id}>
                        <TableCell className="tabular-nums text-xs font-medium">{att.attendanceDate}</TableCell>
                        <TableCell className="tabular-nums text-xs text-muted-foreground">
                          {fmtTimeInTz(att.firstCheckInUtc, props.companyTimezone)} /{' '}
                          {fmtTimeInTz(att.lastCheckOutUtc, props.companyTimezone)}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="font-mono text-[10px]">
                            {att.source ?? 'WEB'}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge variant={att.status === 'PRESENT' ? 'success' : 'warning'}>
                            {formatAttendanceStatusLabel(att.status)}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}

              {regularizations.length > 0 && (
                <div className="space-y-2 border-t pt-3">
                  <div className="text-xs font-semibold text-muted-foreground">Correction Requests</div>
                  {regularizations.map((r) => (
                    <div key={r.id} className="flex items-center justify-between rounded border px-3 py-2 text-xs">
                      <div>
                        <span className="font-medium tabular-nums">{r.attendanceDate}</span> — {r.reason}
                      </div>
                      <Badge variant={r.status === 'APPROVED' ? 'success' : r.status === 'REJECTED' ? 'destructive' : 'secondary'}>
                        {r.status}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* 3. LEAVES */}
        <TabsContent value="leaves" className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle>Leave Balances &amp; Applications</CardTitle>
                  <CardDescription>Paid and unpaid (LOP) leave quotas and request history</CardDescription>
                </div>
                <Dialog open={leaveOpen} onOpenChange={setLeaveOpen}>
                  <DialogTrigger asChild>
                    <Button size="sm" className="gap-1.5">
                      <CalendarPlus className="h-3.5 w-3.5" />
                      Apply Leave
                    </Button>
                  </DialogTrigger>
                  <DialogContent>
                    <DialogHeader>
                      <DialogTitle>Apply for Leave</DialogTitle>
                      <DialogDescription>
                        Automatically excludes holidays and scheduled weekly offs.
                      </DialogDescription>
                    </DialogHeader>
                    <form onSubmit={handleApplyLeave} className="space-y-3">
                      <div className="space-y-1">
                        <Label>Leave Type</Label>
                        <Select value={selectedLeaveTypeId} onValueChange={setSelectedLeaveTypeId}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            {props.leaveTypes.map((lt) => (
                              <SelectItem key={lt.id} value={lt.id}>
                                {lt.name} ({lt.code}) · {lt.isPaid ? 'Paid' : 'Unpaid / LOP'}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <Label htmlFor="lv2-s">Start Date</Label>
                          <Input id="lv2-s" type="date" value={leaveStart} onChange={(e) => setLeaveStart(e.target.value)} required />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="lv2-e">End Date</Label>
                          <Input id="lv2-e" type="date" value={leaveEnd} onChange={(e) => setLeaveEnd(e.target.value)} required />
                        </div>
                      </div>
                      <div className="space-y-1">
                        <Label>Duration</Label>
                        <Select value={leaveHalf} onValueChange={(v) => setLeaveHalf(v as typeof leaveHalf)}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="NONE">Full Day(s)</SelectItem>
                            <SelectItem value="FIRST_HALF">First Half (Single Day)</SelectItem>
                            <SelectItem value="SECOND_HALF">Second Half (Single Day)</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="lv2-r">Reason</Label>
                        <Textarea id="lv2-r" value={leaveReason} onChange={(e) => setLeaveReason(e.target.value)} required />
                      </div>
                      <DialogFooter>
                        <Button type="button" variant="outline" onClick={() => setLeaveOpen(false)}>Cancel</Button>
                        <Button type="submit" disabled={leaveSubmitting}>Submit</Button>
                      </DialogFooter>
                    </form>
                  </DialogContent>
                </Dialog>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-3">
                {leaveBalances.map((bal) => (
                  <div key={bal.id} className="rounded-md border p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold">{bal.leaveTypeName ?? bal.leaveTypeId}</span>
                      <Badge variant="outline">{bal.isPaid === false ? 'Unpaid' : 'Paid'}</Badge>
                    </div>
                    <div className="mt-2 text-lg font-bold tabular-nums">
                      {bal.availableHalfDays / 2} days
                    </div>
                    <div className="text-muted-foreground tabular-nums">
                      Used: {bal.usedHalfDays / 2}d · Pending: {bal.pendingHalfDays / 2}d
                    </div>
                  </div>
                ))}
              </div>

              {leaveRequests.length === 0 ? (
                <EmptyState title="No leave history" description="Submitted leave applications appear here." />
              ) : (
                <div className="space-y-2">
                  {leaveRequests.map((req) => (
                    <div key={req.id} className="flex items-center justify-between gap-2 rounded-md border p-3 text-xs">
                      <div>
                        <div className="font-medium">
                          {req.leaveTypeName} ({req.startDate} to {req.endDate}, {req.totalHalfDays / 2}d)
                        </div>
                        <div className="text-muted-foreground">{req.reason}</div>
                        {req.reviewComment && (
                          <div className="text-[11px] text-muted-foreground">Note: {req.reviewComment}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge variant={req.status === 'APPROVED' ? 'success' : req.status === 'REJECTED' ? 'destructive' : 'secondary'}>
                          {req.status}
                        </Badge>
                        {req.status === 'PENDING' && (
                          <Button size="sm" variant="ghost" onClick={() => void handleCancelLeave(req)} className="h-7 px-2 text-xs">
                            Cancel
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* 4. SALARY DETAILS, BONUSES, ADVANCES, PAYMENTS & SLIPS */}
        <TabsContent value="compensation" className="space-y-6">
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Wallet className="h-4 w-4 text-primary" />
                  <CardTitle>My Salary Configuration &amp; History</CardTitle>
                </div>
                <CardDescription>
                  Read-only monthly salary structure ({currentPackage?.monthlyCtcFormatted ?? '—'})
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {!currentPackage ? (
                  <EmptyState title="No salary package assigned" description="Contact HR to configure your salary structure." />
                ) : (
                  <>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Component</TableHead>
                          <TableHead>Category</TableHead>
                          <TableHead className="text-right">Rule / Amount</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {currentPackage.items.map((item) => (
                          <TableRow key={item.id}>
                            <TableCell className="text-xs font-medium">
                              {item.componentName} ({item.componentCode})
                            </TableCell>
                            <TableCell>
                              <Badge variant={item.category === 'EARNING' ? 'success' : 'secondary'}>
                                {item.category}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-xs">
                              {item.amountMinor !== null
                                ? formatMoneyMinorClient(item.amountMinor, currentPackage.currency)
                                : `${((item.basisPoints ?? 0) / 100).toFixed(1)}%`}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                    {props.salaryHistory.length > 1 && (
                      <div className="border-t pt-2 text-xs text-muted-foreground">
                        {props.salaryHistory.length} historical revisions on file (effective {currentPackage.effectiveFrom}).
                      </div>
                    )}
                  </>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <div className="flex items-center gap-2">
                  <Award className="h-4 w-4 text-primary" />
                  <CardTitle>Bonuses, Incentives &amp; Overtime</CardTitle>
                </div>
                <CardDescription>Itemized variable earnings from finalized payslips</CardDescription>
              </CardHeader>
              <CardContent>
                {props.bonuses.length === 0 ? (
                  <EmptyState
                    title="No bonus or incentive payouts yet"
                    description="Awarded bonuses, incentives, and overtime compensation appear here after payroll finalization."
                  />
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Period</TableHead>
                        <TableHead>Award</TableHead>
                        <TableHead className="text-right">Amount</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {props.bonuses.map((b) => (
                        <TableRow key={b.id}>
                          <TableCell className="font-mono text-xs">{b.period}</TableCell>
                          <TableCell className="text-xs">
                            <div className="font-medium">{b.name}</div>
                            {b.notes && <div className="text-[11px] text-muted-foreground">{b.notes}</div>}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                            {formatMoneyMinorClient(b.amountMinor, b.currency)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </div>

          {visitedTabs.has('compensation') && (
            <DynamicEmployeePayrollPortal
              currency={currency}
              payslips={props.payslips}
              payments={props.salaryPayments}
              initialAdvances={props.initialAdvances}
              salaryLedger={props.salaryLedger}
            />
          )}
        </TabsContent>

        {/* 5. SELF-SERVICE PROFILE MANAGEMENT */}
        <TabsContent value="profile">
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-primary" />
                <CardTitle>My Personal Profile</CardTitle>
              </div>
              <CardDescription>
                Update contact, address, emergency contact, and masked bank info (version v{profile?.version ?? 1}).
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              {!profile ? (
                <EmptyState title="No employee profile linked" description="Ask your Company Admin to link your profile." />
              ) : (
                <>
                  <div className="grid gap-3 rounded-md border bg-muted/30 p-3 text-xs sm:grid-cols-3">
                    <div>
                      <span className="text-muted-foreground">Employee ID:</span>{' '}
                      <span className="font-mono font-semibold">{profile.employeeCode}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Department:</span>{' '}
                      <span className="font-medium">{profile.departmentName ?? 'General'}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Designation:</span>{' '}
                      <span className="font-medium">{profile.designationTitle ?? 'Staff'}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Work Email:</span>{' '}
                      <span className="font-medium">{profile.workEmail}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Branch:</span>{' '}
                      <span className="font-medium">{profile.branchName ?? 'HQ'}</span>
                    </div>
                    <div>
                      <span className="text-muted-foreground">Joining Date:</span>{' '}
                      <span className="tabular-nums font-medium">{profile.joiningDate}</span>
                    </div>
                  </div>

                  <form onSubmit={handleSaveSelfProfile} className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="sp-phone">Phone Number</Label>
                        <Input id="sp-phone" value={profPhone} onChange={(e) => setProfPhone(e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="sp-addr">Residential Address</Label>
                        <Input id="sp-addr" value={profAddress} onChange={(e) => setProfAddress(e.target.value)} />
                      </div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="sp-ename">Emergency Contact Name</Label>
                        <Input id="sp-ename" value={profEmergName} onChange={(e) => setProfEmergName(e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="sp-ephone">Emergency Contact Phone</Label>
                        <Input id="sp-ephone" value={profEmergPhone} onChange={(e) => setProfEmergPhone(e.target.value)} />
                      </div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="sp-bank">Masked Bank Account</Label>
                        <Input id="sp-bank" value={profBankMask} onChange={(e) => setProfBankMask(e.target.value)} placeholder="XXXX-XXXX-1234" />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="sp-ifsc">IFSC / Routing Code</Label>
                        <Input id="sp-ifsc" value={profBankCode} onChange={(e) => setProfBankCode(e.target.value)} />
                      </div>
                    </div>
                    <Button type="submit" disabled={savingProfile}>
                      {savingProfile ? 'Saving Profile...' : 'Save Personal Details'}
                    </Button>
                  </form>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* 6. IN-APP NOTIFICATION CENTER */}
        <TabsContent value="notifications">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Bell className="h-4 w-4 text-primary" />
                  <div>
                    <CardTitle>In-App Notification Center</CardTitle>
                    <CardDescription>
                      Salary payments, leave decisions, attendance reminders, and company announcements
                    </CardDescription>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => void refreshNotifications()} className="gap-1">
                    <RefreshCw className="h-3.5 w-3.5" />
                    Refresh
                  </Button>
                  {unreadCount > 0 && (
                    <Button size="sm" onClick={() => void markAllRead()} className="gap-1">
                      <CheckCheck className="h-3.5 w-3.5" />
                      Mark All Read
                    </Button>
                  )}
                </div>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {([
                  ['ALL', 'All'],
                  ['UNREAD', `Unread (${unreadCount})`],
                  ['SALARY_PAYMENT_RECORDED', 'Salary Payments'],
                  ['PAYSLIP_PUBLISHED', 'Payslips'],
                  ['LEAVE_DECISION', 'Leave Decisions'],
                  ['ATTENDANCE_REMINDER', 'Attendance Reminders'],
                  ['COMPANY_ANNOUNCEMENT', 'Announcements'],
                ] as const).map(([key, label]) => (
                  <Button
                    key={key}
                    type="button"
                    size="sm"
                    variant={notifFilter === key ? 'default' : 'outline'}
                    onClick={() => setNotifFilter(key)}
                    className="h-7 px-2.5 text-xs"
                  >
                    {label}
                  </Button>
                ))}
              </div>
            </CardHeader>
            <CardContent className="space-y-2.5">
              {filteredNotifications.length === 0 ? (
                <EmptyState title="No notifications matching filter" description="Updates from payroll, leaves, and HR appear here." />
              ) : (
                filteredNotifications.map((item) => (
                  <div
                    key={item.id}
                    className={`flex flex-col gap-2 rounded-md border p-3 text-xs sm:flex-row sm:items-center sm:justify-between ${
                      item.readAt ? 'bg-card' : 'border-primary/40 bg-primary/5'
                    }`}
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-foreground">{item.title}</span>
                        <Badge variant="outline" className="font-mono text-[10px]">
                          {item.templateKey}
                        </Badge>
                      </div>
                      <div className="text-muted-foreground">{item.body}</div>
                      <div className="text-[10px] text-muted-foreground tabular-nums">
                        {item.createdAt.slice(0, 16).replace('T', ' ')} UTC
                      </div>
                    </div>
                    <div>
                      {!item.readAt ? (
                        <Button size="sm" variant="outline" onClick={() => void markNotificationRead(item.id)} className="h-7 gap-1 px-2 text-xs">
                          <Check className="h-3 w-3" />
                          Mark Read
                        </Button>
                      ) : (
                        <Badge variant="secondary">Read</Badge>
                      )}
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
