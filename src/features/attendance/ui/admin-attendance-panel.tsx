'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  BellRing,
  CalendarPlus,
  Check,
  ClipboardCheck,
  Clock,
  Megaphone,
  Plus,
  QrCode,
  RefreshCw,
  Users,
  X,
} from 'lucide-react';
import type {
  AttendanceRecordDto,
  AttendanceRegularizationDto,
  BulkAttendanceResultDto,
  EmployeeDto,
  HolidayDto,
  LeaveRequestDto,
  LeaveTypeDto,
  QrTokenDto,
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
import { TableSkeleton } from '@components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@components/ui/table';
import { Textarea } from '@components/ui/textarea';
import { useToast } from '@components/ui/toast';
import { MonthlyAttendanceCalendar, formatAttendanceStatusLabel } from './monthly-calendar';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function buildQrGridPattern(token: string): boolean[] {
  const cells: boolean[] = [];
  for (let row = 0; row < 11; row++) {
    for (let col = 0; col < 11; col++) {
      const inCorner =
        (row < 3 && col < 3) || (row < 3 && col > 7) || (row > 7 && col < 3);
      if (inCorner) {
        cells.push(true);
      } else {
        const ch = token.charCodeAt((row * 11 + col) % Math.max(1, token.length)) || 0;
        cells.push((ch + row * 7 + col * 3) % 2 === 0);
      }
    }
  }
  return cells;
}

function attendanceBadgeVariant(
  status: string,
): 'success' | 'warning' | 'destructive' | 'secondary' | 'outline' {
  switch (status) {
    case 'PRESENT':
      return 'success';
    case 'LATE':
    case 'HALF_DAY':
      return 'warning';
    case 'ABSENT':
    case 'MISSED_PUNCH':
      return 'destructive';
    case 'ON_LEAVE':
      return 'secondary';
    default:
      return 'outline';
  }
}

export interface AdminAttendancePanelProps {
  companyTimezone: string;
  employees: readonly EmployeeDto[];
  branches: readonly { id: string; name: string; code: string }[];
  shifts: readonly WorkShiftDto[];
  initialAttendance: readonly AttendanceRecordDto[];
  initialRegularizations: readonly AttendanceRegularizationDto[];
  initialLeaveRequests: readonly LeaveRequestDto[];
  initialLeaveTypes: readonly LeaveTypeDto[];
  initialHolidays: readonly HolidayDto[];
  onRefreshAuditLogs?: () => void;
}

export function AdminAttendancePanel(props: AdminAttendancePanelProps) {
  const { toast } = useToast();

  // Attendance table + filters
  const [records, setRecords] = useState<AttendanceRecordDto[]>(() => [...props.initialAttendance]);
  const [loadingRecords, setLoadingRecords] = useState(false);
  const [empFilter, setEmpFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [calendarRefreshSignal, setCalendarRefreshSignal] = useState(0);

  // Regularization & Leave state
  const [regularizations, setRegularizations] = useState<AttendanceRegularizationDto[]>(() => [
    ...props.initialRegularizations,
  ]);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequestDto[]>(() => [
    ...props.initialLeaveRequests,
  ]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveTypeDto[]>(() => [...props.initialLeaveTypes]);
  const [holidays, setHolidays] = useState<HolidayDto[]>(() => [...props.initialHolidays]);
  const [shifts, setShifts] = useState<WorkShiftDto[]>(() => [...props.shifts]);

  // Modals
  const [manualOpen, setManualOpen] = useState(false);
  const [manualEmpId, setManualEmpId] = useState(props.employees[0]?.id ?? '');
  const [manualDate, setManualDate] = useState('2026-12-18');
  const [manualStatus, setManualStatus] = useState('PRESENT');
  const [manualWorked, setManualWorked] = useState('');
  const [manualLate, setManualLate] = useState('');
  const [manualOt, setManualOt] = useState('');
  const [manualNotes, setManualNotes] = useState('');
  const [submittingManual, setSubmittingManual] = useState(false);

  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkDate, setBulkDate] = useState('2026-12-19');
  const [bulkStatus, setBulkStatus] = useState('PRESENT');
  const [bulkOverwrite, setBulkOverwrite] = useState(false);
  const [bulkNotes, setBulkNotes] = useState('Daily bulk attendance register');
  const [bulkSelectedIds, setBulkSelectedIds] = useState<string[]>(() =>
    props.employees.filter((e) => e.status === 'ACTIVE').map((e) => e.id),
  );
  const [submittingBulk, setSubmittingBulk] = useState(false);

  const [qrOpen, setQrOpen] = useState(false);
  const [qrBranchId, setQrBranchId] = useState('COMPANY_WIDE');
  const [qrPunchMode, setQrPunchMode] = useState('AUTO');
  const [qrTtl, setQrTtl] = useState('180');
  const [qrResult, setQrResult] = useState<QrTokenDto | null>(null);
  const [qrSecondsLeft, setQrSecondsLeft] = useState(0);
  const [generatingQr, setGeneratingQr] = useState(false);

  // Leave type modal & Holiday form
  const [leaveTypeOpen, setLeaveTypeOpen] = useState(false);
  const [ltCode, setLtCode] = useState('');
  const [ltName, setLtName] = useState('');
  const [ltIsPaid, setLtIsPaid] = useState(true);
  const [ltDays, setLtDays] = useState('12');

  const [holidayDate, setHolidayDate] = useState('2026-12-31');
  const [holidayName, setHolidayName] = useState('');
  const [addingHoliday, setAddingHoliday] = useState(false);

  // Admin Reminders & Company Announcements
  const [announceOpen, setAnnounceOpen] = useState(false);
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annEmail, setAnnEmail] = useState(true);
  const [sendingNotify, setSendingNotify] = useState(false);

  const activeEmployees = useMemo(
    () => props.employees.filter((e) => e.status === 'ACTIVE' && !e.archivedAt),
    [props.employees],
  );

  useEffect(() => {
    if (!qrResult) {
      setQrSecondsLeft(0);
      return;
    }
    const updateTick = () => {
      const rem = Math.max(0, Math.floor((Date.parse(qrResult.expiresAtUtc) - Date.now()) / 1000));
      setQrSecondsLeft(rem);
    };
    updateTick();
    const timer = setInterval(updateTick, 1000);
    return () => clearInterval(timer);
  }, [qrResult]);

  const refreshAttendance = useCallback(async () => {
    setLoadingRecords(true);
    try {
      const qs = new URLSearchParams({ page: '1', pageSize: '50' });
      if (empFilter !== 'ALL') qs.set('employeeId', empFilter);
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (fromDate) qs.set('fromDate', fromDate);
      if (toDate) qs.set('toDate', toDate);

      const res = await fetch(`/api/v1/attendance/records?${qs.toString()}`);
      const json = (await res.json()) as { data?: AttendanceRecordDto[] };
      if (res.ok && json.data) {
        setRecords(json.data);
      }
      setCalendarRefreshSignal((s) => s + 1);
    } finally {
      setLoadingRecords(false);
    }
  }, [empFilter, statusFilter, fromDate, toDate]);

  async function handleManualSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmittingManual(true);
    try {
      const res = await fetch('/api/v1/attendance/manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeId: manualEmpId,
          attendanceDate: manualDate,
          status: manualStatus,
          workedMinutes: manualWorked ? Number(manualWorked) : undefined,
          lateMinutes: manualLate ? Number(manualLate) : undefined,
          overtimeMinutes: manualOt ? Number(manualOt) : undefined,
          notes: manualNotes.trim() || undefined,
        }),
      });
      const json = (await res.json()) as {
        data?: AttendanceRecordDto;
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({
          title: 'Manual entry failed',
          description: json.error?.message ?? 'Could not save manual attendance.',
          variant: 'error',
        });
        return;
      }
      toast({
        title: 'Attendance recorded',
        description: `${json.data.employeeName ?? 'Employee'} marked ${formatAttendanceStatusLabel(json.data.status)} on ${json.data.attendanceDate}.`,
        variant: 'success',
      });
      setManualOpen(false);
      await refreshAttendance();
      props.onRefreshAuditLogs?.();
    } finally {
      setSubmittingManual(false);
    }
  }

  async function handleBulkSubmit(e: FormEvent) {
    e.preventDefault();
    if (bulkSelectedIds.length === 0) {
      toast({ title: 'Select employees', description: 'Choose at least one employee.', variant: 'error' });
      return;
    }
    setSubmittingBulk(true);
    try {
      const res = await fetch('/api/v1/attendance/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          attendanceDate: bulkDate,
          status: bulkStatus,
          overwriteExisting: bulkOverwrite,
          notes: bulkNotes.trim() || undefined,
          entries: bulkSelectedIds.map((id) => ({ employeeId: id })),
        }),
      });
      const json = (await res.json()) as {
        data?: BulkAttendanceResultDto;
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({
          title: 'Bulk marking failed',
          description: json.error?.message ?? 'Could not complete bulk marking.',
          variant: 'error',
        });
        return;
      }
      toast({
        title: 'Bulk attendance saved',
        description: `Created ${json.data.createdCount}, updated ${json.data.updatedCount}, skipped ${json.data.skippedCount}.`,
        variant: 'success',
      });
      setBulkOpen(false);
      await refreshAttendance();
      props.onRefreshAuditLogs?.();
    } finally {
      setSubmittingBulk(false);
    }
  }

  async function handleGenerateQr() {
    setGeneratingQr(true);
    try {
      const res = await fetch('/api/v1/attendance/qr/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          branchId: qrBranchId !== 'COMPANY_WIDE' ? qrBranchId : undefined,
          punchType: qrPunchMode !== 'AUTO' ? qrPunchMode : undefined,
          ttlSeconds: Number(qrTtl),
        }),
      });
      const json = (await res.json()) as { data?: QrTokenDto; error?: { message: string } };
      if (!res.ok || !json.data) {
        toast({ title: 'QR generation failed', description: json.error?.message ?? 'Error', variant: 'error' });
        return;
      }
      setQrResult(json.data);
      toast({
        title: 'Signed QR token ready',
        description: `Expires in ${json.data.ttlSeconds} seconds.`,
        variant: 'success',
      });
      props.onRefreshAuditLogs?.();
    } finally {
      setGeneratingQr(false);
    }
  }

  async function handleDecideRegularization(
    req: AttendanceRegularizationDto,
    decision: 'APPROVED' | 'REJECTED',
  ) {
    const res = await fetch(`/api/v1/attendance/regularizations/${req.id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision,
        reviewComment: decision === 'APPROVED' ? 'Verified and approved' : 'Rejected by HR admin',
        expectedVersion: req.version,
      }),
    });
    const json = (await res.json()) as {
      data?: AttendanceRegularizationDto;
      error?: { message: string };
    };
    if (!res.ok || !json.data) {
      toast({ title: 'Review failed', description: json.error?.message ?? 'Could not review.', variant: 'error' });
      return;
    }
    setRegularizations((prev) => prev.map((r) => (r.id === req.id ? json.data! : r)));
    toast({
      title: `Correction ${decision.toLowerCase()}`,
      description: `${req.employeeName ?? 'Employee'} · ${req.attendanceDate}`,
      variant: 'success',
    });
    await refreshAttendance();
    props.onRefreshAuditLogs?.();
  }

  async function handleDecideLeave(lr: LeaveRequestDto, decision: 'APPROVED' | 'REJECTED') {
    const res = await fetch(`/api/v1/leaves/requests/${lr.id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        decision,
        reviewComment: decision === 'APPROVED' ? 'Leave approved' : 'Declined due to roster overlap',
        expectedVersion: lr.version,
      }),
    });
    const json = (await res.json()) as { data?: LeaveRequestDto; error?: { message: string } };
    if (!res.ok || !json.data) {
      toast({ title: 'Leave action failed', description: json.error?.message ?? 'Error', variant: 'error' });
      return;
    }
    setLeaveRequests((prev) => prev.map((r) => (r.id === lr.id ? json.data! : r)));
    toast({
      title: `Leave ${decision.toLowerCase()}`,
      description: `${lr.employeeName ?? 'Employee'} · ${lr.startDate} to ${lr.endDate}`,
      variant: 'success',
    });
    await refreshAttendance();
    props.onRefreshAuditLogs?.();
  }

  async function handleCreateLeaveType(e: FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/v1/leaves/types', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: ltCode,
        name: ltName,
        isPaid: ltIsPaid,
        annualQuotaHalfDays: Math.max(0, Math.round(Number(ltDays) * 2)),
        allowHalfDay: true,
        allowNegative: !ltIsPaid,
      }),
    });
    const json = (await res.json()) as { data?: LeaveTypeDto; error?: { message: string } };
    if (!res.ok || !json.data) {
      toast({ title: 'Failed', description: json.error?.message ?? 'Could not create leave type.', variant: 'error' });
      return;
    }
    setLeaveTypes((prev) => [...prev, json.data!]);
    setLeaveTypeOpen(false);
    setLtCode('');
    setLtName('');
    toast({ title: 'Leave type created', description: `${json.data.name} (${json.data.code})`, variant: 'success' });
    props.onRefreshAuditLogs?.();
  }

  async function handleCreateHoliday(e: FormEvent) {
    e.preventDefault();
    setAddingHoliday(true);
    try {
      const res = await fetch('/api/v1/company/holidays', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ holidayDate, name: holidayName, isOptional: false }),
      });
      const json = (await res.json()) as { data?: HolidayDto; error?: { message: string } };
      if (!res.ok || !json.data) {
        toast({ title: 'Failed', description: json.error?.message ?? 'Could not create holiday.', variant: 'error' });
        return;
      }
      setHolidays((prev) => [...prev, json.data!].sort((a, b) => a.holidayDate.localeCompare(b.holidayDate)));
      setHolidayName('');
      setCalendarRefreshSignal((s) => s + 1);
      toast({ title: 'Holiday added', description: `${json.data.name} on ${json.data.holidayDate}`, variant: 'success' });
      props.onRefreshAuditLogs?.();
    } finally {
      setAddingHoliday(false);
    }
  }

  async function toggleShiftWeeklyOff(shift: WorkShiftDto, dayIndex: number) {
    const exists = shift.weeklyOffDays.includes(dayIndex);
    const nextDays = exists
      ? shift.weeklyOffDays.filter((d) => d !== dayIndex)
      : [...shift.weeklyOffDays, dayIndex].sort((a, b) => a - b);

    const res = await fetch(`/api/v1/company/shifts/${shift.id}/weekly-off`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ weeklyOffDays: nextDays }),
    });
    const json = (await res.json()) as { data?: WorkShiftDto; error?: { message: string } };
    if (!res.ok || !json.data) {
      toast({ title: 'Failed', description: json.error?.message ?? 'Could not update weekly off.', variant: 'error' });
      return;
    }
    setShifts((prev) => prev.map((s) => (s.id === shift.id ? json.data! : s)));
    setCalendarRefreshSignal((s) => s + 1);
    toast({ title: 'Weekly off updated', description: `${shift.name} schedule saved.`, variant: 'success' });
  }

  async function handleSendAttendanceReminders() {
    setSendingNotify(true);
    try {
      const res = await fetch('/api/v1/notifications/reminders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = (await res.json()) as {
        data?: { sentCount: number; attendanceDate: string };
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({ title: 'Reminder failed', description: json.error?.message, variant: 'error' });
        return;
      }
      toast({
        title: 'Attendance reminders sent',
        description: `Notified ${json.data.sentCount} employee(s) for ${json.data.attendanceDate}.`,
        variant: 'success',
      });
      props.onRefreshAuditLogs?.();
    } finally {
      setSendingNotify(false);
    }
  }

  async function handlePublishAnnouncement(e: FormEvent) {
    e.preventDefault();
    setSendingNotify(true);
    try {
      const res = await fetch('/api/v1/notifications/announcements', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: annTitle, body: annBody, sendEmail: annEmail }),
      });
      const json = (await res.json()) as {
        data?: { recipientCount: number };
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({ title: 'Announcement failed', description: json.error?.message, variant: 'error' });
        return;
      }
      toast({
        title: 'Announcement published',
        description: `Delivered to ${json.data.recipientCount} team member(s).`,
        variant: 'success',
      });
      setAnnounceOpen(false);
      setAnnTitle('');
      setAnnBody('');
      props.onRefreshAuditLogs?.();
    } finally {
      setSendingNotify(false);
    }
  }

  const qrCells = useMemo(() => (qrResult ? buildQrGridPattern(qrResult.token) : []), [qrResult]);

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <CardTitle>Attendance Control &amp; QR Kiosk</CardTitle>
              <CardDescription>
                Timezone: <span className="font-mono">{props.companyTimezone}</span> · Duplicate-safe register &amp; full audit trail
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {/* Daily Manual Attendance */}
              <Dialog open={manualOpen} onOpenChange={setManualOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" className="gap-1.5">
                    <Plus className="h-3.5 w-3.5" />
                    Daily Entry
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Daily Attendance Entry</DialogTitle>
                    <DialogDescription>
                      Create or update a single attendance day (`PRESENT`, `ABSENT`, `HALF_DAY`, `LEAVE`).
                    </DialogDescription>
                  </DialogHeader>
                  <form onSubmit={handleManualSubmit} className="space-y-3">
                    <div className="space-y-1">
                      <Label>Employee</Label>
                      <Select value={manualEmpId} onValueChange={setManualEmpId}>
                        <SelectTrigger><SelectValue placeholder="Choose employee" /></SelectTrigger>
                        <SelectContent>
                          {activeEmployees.map((emp) => (
                            <SelectItem key={emp.id} value={emp.id}>
                              {emp.employeeCode} · {emp.fullName}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="man-date">Attendance Date</Label>
                        <Input id="man-date" type="date" value={manualDate} onChange={(e) => setManualDate(e.target.value)} required />
                      </div>
                      <div className="space-y-1">
                        <Label>Status</Label>
                        <Select value={manualStatus} onValueChange={setManualStatus}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="PRESENT">Present</SelectItem>
                            <SelectItem value="LATE">Late</SelectItem>
                            <SelectItem value="HALF_DAY">Half Day</SelectItem>
                            <SelectItem value="LEAVE">Leave</SelectItem>
                            <SelectItem value="ABSENT">Absent</SelectItem>
                            <SelectItem value="HOLIDAY">Holiday</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div className="space-y-1">
                        <Label htmlFor="man-worked">Worked (mins)</Label>
                        <Input id="man-worked" type="number" min={0} placeholder="Auto" value={manualWorked} onChange={(e) => setManualWorked(e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="man-late">Late (mins)</Label>
                        <Input id="man-late" type="number" min={0} placeholder="0" value={manualLate} onChange={(e) => setManualLate(e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="man-ot">OT (mins)</Label>
                        <Input id="man-ot" type="number" min={0} placeholder="0" value={manualOt} onChange={(e) => setManualOt(e.target.value)} />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="man-notes">Admin Remark</Label>
                      <Textarea id="man-notes" value={manualNotes} onChange={(e) => setManualNotes(e.target.value)} placeholder="Optional remark for audit log" />
                    </div>
                    <DialogFooter>
                      <Button type="button" variant="outline" onClick={() => setManualOpen(false)}>Cancel</Button>
                      <Button type="submit" disabled={submittingManual}>
                        {submittingManual ? 'Saving...' : 'Save Attendance'}
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>

              {/* Bulk Attendance */}
              <Dialog open={bulkOpen} onOpenChange={setBulkOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline" className="gap-1.5">
                    <Users className="h-3.5 w-3.5" />
                    Bulk Mark
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Bulk Attendance Marking</DialogTitle>
                    <DialogDescription>
                      Mark multiple active employees for a specific attendance date without duplicating existing rows.
                    </DialogDescription>
                  </DialogHeader>
                  <form onSubmit={handleBulkSubmit} className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="bulk-date">Date</Label>
                        <Input id="bulk-date" type="date" value={bulkDate} onChange={(e) => setBulkDate(e.target.value)} required />
                      </div>
                      <div className="space-y-1">
                        <Label>Status</Label>
                        <Select value={bulkStatus} onValueChange={setBulkStatus}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="PRESENT">Present</SelectItem>
                            <SelectItem value="HALF_DAY">Half Day</SelectItem>
                            <SelectItem value="LEAVE">Leave</SelectItem>
                            <SelectItem value="ABSENT">Absent</SelectItem>
                            <SelectItem value="HOLIDAY">Holiday</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <Label>Employees ({bulkSelectedIds.length} selected)</Label>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setBulkSelectedIds(
                              bulkSelectedIds.length === activeEmployees.length
                                ? []
                                : activeEmployees.map((e) => e.id),
                            )
                          }
                        >
                          {bulkSelectedIds.length === activeEmployees.length ? 'Clear All' : 'Select All'}
                        </Button>
                      </div>
                      <div className="max-h-36 space-y-1.5 overflow-y-auto rounded-md border p-2 text-xs">
                        {activeEmployees.map((emp) => (
                          <label key={emp.id} className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={bulkSelectedIds.includes(emp.id)}
                              onChange={(ev) =>
                                setBulkSelectedIds((prev) =>
                                  ev.target.checked ? [...prev, emp.id] : prev.filter((x) => x !== emp.id),
                                )
                              }
                            />
                            <span>
                              {emp.employeeCode} · {emp.fullName}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                    <label className="flex items-center gap-2 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={bulkOverwrite}
                        onChange={(e) => setBulkOverwrite(e.target.checked)}
                      />
                      <span>Overwrite existing attendance records on {bulkDate}</span>
                    </label>
                    <div className="space-y-1">
                      <Label htmlFor="bulk-notes">Notes</Label>
                      <Input id="bulk-notes" value={bulkNotes} onChange={(e) => setBulkNotes(e.target.value)} />
                    </div>
                    <DialogFooter>
                      <Button type="button" variant="outline" onClick={() => setBulkOpen(false)}>Cancel</Button>
                      <Button type="submit" disabled={submittingBulk}>
                        {submittingBulk ? 'Applying...' : 'Apply Bulk Status'}
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>

              {/* QR Generator */}
              <Dialog open={qrOpen} onOpenChange={setQrOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline" className="gap-1.5">
                    <QrCode className="h-3.5 w-3.5" />
                    Generate Kiosk QR
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Signed Expiring QR Token</DialogTitle>
                    <DialogDescription>
                      HMAC-SHA256 company-scoped token valid for employee QR check-in/out.
                    </DialogDescription>
                  </DialogHeader>
                  <div className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div className="space-y-1">
                        <Label>Branch</Label>
                        <Select value={qrBranchId} onValueChange={setQrBranchId}>
                          <SelectTrigger className="text-xs"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="COMPANY_WIDE">All Branches</SelectItem>
                            {props.branches.map((b) => (
                              <SelectItem key={b.id} value={b.id}>
                                {b.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label>Punch Mode</Label>
                        <Select value={qrPunchMode} onValueChange={setQrPunchMode}>
                          <SelectTrigger className="text-xs"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="AUTO">Auto Toggle</SelectItem>
                            <SelectItem value="CHECK_IN">Check-In Only</SelectItem>
                            <SelectItem value="CHECK_OUT">Check-Out Only</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label>Expiry TTL</Label>
                        <Select value={qrTtl} onValueChange={setQrTtl}>
                          <SelectTrigger className="text-xs"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="60">60 sec</SelectItem>
                            <SelectItem value="180">3 min</SelectItem>
                            <SelectItem value="300">5 min</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <Button type="button" onClick={() => void handleGenerateQr()} disabled={generatingQr} className="w-full gap-1.5">
                      <QrCode className="h-4 w-4" />
                      {generatingQr ? 'Signing Token...' : 'Issue Signed QR Code'}
                    </Button>

                    {qrResult && (
                      <div className="space-y-3 rounded-md border bg-muted/30 p-3">
                        <div className="flex items-center justify-between text-xs">
                          <Badge variant={qrSecondsLeft > 0 ? 'success' : 'destructive'} className="tabular-nums">
                            {qrSecondsLeft > 0 ? `Valid · ${qrSecondsLeft}s left` : 'Expired — Reissue'}
                          </Badge>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              void navigator.clipboard?.writeText(qrResult.token);
                              toast({ title: 'Copied', description: 'Signed QR token copied to clipboard.' });
                            }}
                          >
                            Copy Token
                          </Button>
                        </div>
                        <div className="flex justify-center rounded bg-white p-3">
                          <div className="grid grid-cols-11 gap-0.5">
                            {qrCells.map((on, idx) => (
                              <span
                                key={idx}
                                className={`h-2.5 w-2.5 ${on ? 'bg-slate-900' : 'bg-white'}`}
                              />
                            ))}
                          </div>
                        </div>
                        <div className="break-all rounded border bg-background p-2 font-mono text-[10px]">
                          {qrResult.token}
                        </div>
                      </div>
                    )}
                  </div>
                </DialogContent>
              </Dialog>

              <Button
                size="sm"
                variant="outline"
                disabled={sendingNotify}
                onClick={() => void handleSendAttendanceReminders()}
                className="gap-1.5"
              >
                <BellRing className="h-3.5 w-3.5" />
                Send Reminders
              </Button>

              <Dialog open={announceOpen} onOpenChange={setAnnounceOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline" className="gap-1.5">
                    <Megaphone className="h-3.5 w-3.5" />
                    Announcement
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Publish Company Announcement</DialogTitle>
                    <DialogDescription>
                      Delivers to all active employees in their Notification Center.
                    </DialogDescription>
                  </DialogHeader>
                  <form onSubmit={handlePublishAnnouncement} className="space-y-3">
                    <div className="space-y-1">
                      <Label htmlFor="ann-title">Title</Label>
                      <Input id="ann-title" value={annTitle} onChange={(e) => setAnnTitle(e.target.value)} placeholder="Holiday Schedule Update" required />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="ann-body">Message</Label>
                      <Textarea id="ann-body" value={annBody} onChange={(e) => setAnnBody(e.target.value)} placeholder="Details for all employees..." required />
                    </div>
                    <label className="flex items-center gap-2 text-xs">
                      <input type="checkbox" checked={annEmail} onChange={(e) => setAnnEmail(e.target.checked)} />
                      <span>Also dispatch via email provider</span>
                    </label>
                    <DialogFooter>
                      <Button type="button" variant="outline" onClick={() => setAnnounceOpen(false)}>Cancel</Button>
                      <Button type="submit" disabled={sendingNotify}>Publish</Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            </div>
          </div>

          {/* Date & status filters */}
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label className="text-[11px]">Employee</Label>
              <Select value={empFilter} onValueChange={setEmpFilter}>
                <SelectTrigger className="h-8 w-48 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Employees</SelectItem>
                  {props.employees.map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.employeeCode} · {e.fullName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">Status</Label>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-8 w-36 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Statuses</SelectItem>
                  <SelectItem value="PRESENT">Present</SelectItem>
                  <SelectItem value="LATE">Late</SelectItem>
                  <SelectItem value="HALF_DAY">Half Day</SelectItem>
                  <SelectItem value="LEAVE">Leave</SelectItem>
                  <SelectItem value="ABSENT">Absent</SelectItem>
                  <SelectItem value="HOLIDAY">Holiday</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">From</Label>
              <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-8 w-36 text-xs" />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">To</Label>
              <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-8 w-36 text-xs" />
            </div>
            <Button size="sm" variant="outline" onClick={() => void refreshAttendance()} className="h-8 gap-1">
              <RefreshCw className="h-3.5 w-3.5" />
              Apply Filters
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          {loadingRecords ? (
            <TableSkeleton rows={4} cols={6} />
          ) : records.length === 0 ? (
            <EmptyState
              title="No matching attendance logs"
              description="Adjust filters or record daily / bulk attendance above."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Employee</TableHead>
                  <TableHead>Worked</TableHead>
                  <TableHead>Late / OT</TableHead>
                  <TableHead>Source</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {records.map((att) => (
                  <TableRow key={att.id}>
                    <TableCell className="tabular-nums text-xs">{att.attendanceDate}</TableCell>
                    <TableCell className="text-xs font-medium">
                      <div>{att.employeeName ?? att.employeeId}</div>
                      {att.notes && <div className="text-[11px] text-muted-foreground">{att.notes}</div>}
                    </TableCell>
                    <TableCell className="tabular-nums text-xs text-muted-foreground">{att.workedMinutes}m</TableCell>
                    <TableCell className="tabular-nums text-xs text-muted-foreground">
                      {att.lateMinutes > 0 ? <span className="text-amber-600">{att.lateMinutes}m late</span> : 'On time'}
                      {att.overtimeMinutes > 0 && <span className="ml-1.5 text-emerald-600">+{att.overtimeMinutes}m OT</span>}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="font-mono text-[10px]">
                        {att.source ?? 'WEB'}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={attendanceBadgeVariant(att.status)}>
                        {formatAttendanceStatusLabel(att.status)}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Monthly Employee Calendar */}
      <MonthlyAttendanceCalendar
        employeeOptions={props.employees.map((e) => ({
          id: e.id,
          fullName: e.fullName,
          employeeCode: e.employeeCode,
        }))}
        refreshSignal={calendarRefreshSignal}
      />

      {/* Correction Queue & Leave Approvals */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <ClipboardCheck className="h-4 w-4 text-primary" />
              <CardTitle>Attendance Corrections</CardTitle>
            </div>
            <CardDescription>Review missing-punch and late regularization requests</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {regularizations.length === 0 ? (
              <EmptyState title="No regularization requests" description="Submitted correction requests appear here." />
            ) : (
              regularizations.map((req) => (
                <div key={req.id} className="flex flex-col gap-2 rounded-md border p-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="font-semibold">
                      {req.employeeName ?? req.employeeId} · <span className="tabular-nums">{req.attendanceDate}</span>
                    </div>
                    <div className="text-muted-foreground">{req.reason}</div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {req.status === 'PENDING' ? (
                      <>
                        <Button size="sm" variant="outline" onClick={() => void handleDecideRegularization(req, 'APPROVED')} className="h-7 gap-1 px-2 text-emerald-700">
                          <Check className="h-3 w-3" />
                          Approve
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => void handleDecideRegularization(req, 'REJECTED')} className="h-7 gap-1 px-2 text-destructive">
                          <X className="h-3 w-3" />
                          Reject
                        </Button>
                      </>
                    ) : (
                      <Badge variant={req.status === 'APPROVED' ? 'success' : 'secondary'}>{req.status}</Badge>
                    )}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>Leave Approvals &amp; Types</CardTitle>
                <CardDescription>
                  Paid &amp; unpaid (LOP) types configured: {leaveTypes.map((lt) => lt.code).join(', ')}
                </CardDescription>
              </div>
              <Dialog open={leaveTypeOpen} onOpenChange={setLeaveTypeOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline" className="gap-1">
                    <Plus className="h-3 w-3" />
                    Leave Type
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Configure Leave Type</DialogTitle>
                    <DialogDescription>Add paid or unpaid (LOP) leave policy.</DialogDescription>
                  </DialogHeader>
                  <form onSubmit={handleCreateLeaveType} className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="lt-code">Code</Label>
                        <Input id="lt-code" value={ltCode} onChange={(e) => setLtCode(e.target.value)} placeholder="CL" required />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="lt-days">Annual Days</Label>
                        <Input id="lt-days" type="number" min={0} value={ltDays} onChange={(e) => setLtDays(e.target.value)} required />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="lt-name">Name</Label>
                      <Input id="lt-name" value={ltName} onChange={(e) => setLtName(e.target.value)} placeholder="Casual Leave" required />
                    </div>
                    <label className="flex items-center gap-2 text-xs">
                      <input type="checkbox" checked={ltIsPaid} onChange={(e) => setLtIsPaid(e.target.checked)} />
                      <span>Paid leave (uncheck for Loss-of-Pay / Unpaid)</span>
                    </label>
                    <DialogFooter>
                      <Button type="button" variant="outline" onClick={() => setLeaveTypeOpen(false)}>Cancel</Button>
                      <Button type="submit">Create Leave Type</Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            </div>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {leaveRequests.length === 0 ? (
              <EmptyState title="No leave requests" description="Submitted leave applications appear here." />
            ) : (
              leaveRequests.map((lr) => (
                <div key={lr.id} className="flex flex-col gap-2 rounded-md border p-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <div className="font-semibold">
                      {lr.employeeName ?? lr.employeeId} · {lr.leaveTypeName}{' '}
                      <Badge variant="outline" className="ml-1 text-[10px]">
                        {lr.isPaid === false ? 'Unpaid' : 'Paid'}
                      </Badge>
                    </div>
                    <div className="text-muted-foreground tabular-nums">
                      {lr.startDate} to {lr.endDate} ({lr.totalHalfDays / 2}d) · {lr.reason}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {lr.status === 'PENDING' ? (
                      <>
                        <Button size="sm" variant="outline" onClick={() => void handleDecideLeave(lr, 'APPROVED')} className="h-7 gap-1 px-2 text-emerald-700">
                          <Check className="h-3 w-3" />
                          Approve
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => void handleDecideLeave(lr, 'REJECTED')} className="h-7 gap-1 px-2 text-destructive">
                          <X className="h-3 w-3" />
                          Reject
                        </Button>
                      </>
                    ) : (
                      <Badge variant={lr.status === 'APPROVED' ? 'success' : 'secondary'}>{lr.status}</Badge>
                    )}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {/* Holidays & Weekly Off Configuration */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <CalendarPlus className="h-4 w-4 text-primary" />
              <CardTitle>Company Holidays ({holidays.length})</CardTitle>
            </div>
            <CardDescription>Excluded automatically from working leave-day counts</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-2">
              {holidays.map((h) => (
                <Badge key={h.id} variant="outline" className="py-1 text-xs">
                  <span className="mr-1.5 font-mono text-muted-foreground">{h.holidayDate}</span>
                  {h.name}
                </Badge>
              ))}
            </div>
            <form onSubmit={handleCreateHoliday} className="flex flex-wrap items-center gap-2 pt-1">
              <Input type="date" value={holidayDate} onChange={(e) => setHolidayDate(e.target.value)} className="h-8 w-36 text-xs" required />
              <Input placeholder="Holiday title (e.g. Republic Day)" value={holidayName} onChange={(e) => setHolidayName(e.target.value)} className="h-8 flex-1 text-xs" required />
              <Button type="submit" size="sm" variant="outline" disabled={addingHoliday}>
                Add Holiday
              </Button>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-primary" />
              <CardTitle>Shift Rules &amp; Weekly Offs</CardTitle>
            </div>
            <CardDescription>Click weekdays to toggle weekly offs per shift</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {shifts.map((shift) => (
              <div key={shift.id} className="space-y-2 rounded-md border p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold">
                    {shift.name} ({shift.code})
                  </span>
                  <span className="text-muted-foreground tabular-nums">
                    Grace {shift.graceLateMinutes}m · OT after {shift.overtimeThresholdMinutes}m
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {WEEKDAYS.map((dayName, idx) => {
                    const isOff = shift.weeklyOffDays.includes(idx);
                    return (
                      <button
                        key={dayName}
                        type="button"
                        onClick={() => void toggleShiftWeeklyOff(shift, idx)}
                        className={`rounded border px-2 py-0.5 text-[11px] font-medium transition ${
                          isOff
                            ? 'border-primary bg-primary text-primary-foreground'
                            : 'border-border bg-background text-muted-foreground hover:bg-muted'
                        }`}
                      >
                        {dayName}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
