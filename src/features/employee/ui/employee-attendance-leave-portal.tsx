'use client';

import { useCallback, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import {
  CalendarPlus,
  ClipboardEdit,
  LogIn,
  LogOut,
  QrCode,
  RefreshCw,
} from 'lucide-react';
import type {
  AttendanceRecordDto,
  AttendanceRegularizationDto,
  HolidayDto,
  LeaveBalanceDto,
  LeaveRequestDto,
  LeaveTypeDto,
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
import {
  MonthlyAttendanceCalendar,
  formatAttendanceStatusLabel,
} from '@features/attendance/ui/monthly-calendar';

function fmtIstTime(utcIso: string | null, tz: string): string {
  if (!utcIso) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(utcIso));
}

export interface EmployeeAttendanceLeavePortalProps {
  companyTimezone: string;
  employeeId?: string;
  initialAttendance: readonly AttendanceRecordDto[];
  initialRegularizations: readonly AttendanceRegularizationDto[];
  initialLeaveBalances: readonly LeaveBalanceDto[];
  initialLeaveRequests: readonly LeaveRequestDto[];
  leaveTypes: readonly LeaveTypeDto[];
  holidays: readonly HolidayDto[];
}

export function EmployeeAttendanceLeavePortal(props: EmployeeAttendanceLeavePortalProps) {
  const router = useRouter();
  const { toast } = useToast();

  // Attendance state & filters
  const [attendance, setAttendance] = useState<AttendanceRecordDto[]>(() => [
    ...props.initialAttendance,
  ]);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [busyPunch, setBusyPunch] = useState(false);
  const [punchFeedback, setPunchFeedback] = useState<string | null>(null);
  const [calendarRefreshSignal, setCalendarRefreshSignal] = useState(0);

  // QR scan dialog
  const [qrOpen, setQrOpen] = useState(false);
  const [qrTokenInput, setQrTokenInput] = useState('');
  const [qrSubmitting, setQrSubmitting] = useState(false);

  // Regularization dialog & list
  const [regularizations, setRegularizations] = useState<AttendanceRegularizationDto[]>(() => [
    ...props.initialRegularizations,
  ]);
  const [regOpen, setRegOpen] = useState(false);
  const [regDate, setRegDate] = useState('2026-12-17');
  const [regInTime, setRegInTime] = useState('09:30');
  const [regOutTime, setRegOutTime] = useState('18:30');
  const [regReason, setRegReason] = useState('');
  const [regSubmitting, setRegSubmitting] = useState(false);

  // Leave state & Apply Leave dialog
  const [leaveBalances, setLeaveBalances] = useState<LeaveBalanceDto[]>(() => [
    ...props.initialLeaveBalances,
  ]);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequestDto[]>(() => [
    ...props.initialLeaveRequests,
  ]);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [selectedLeaveTypeId, setSelectedLeaveTypeId] = useState(props.leaveTypes[0]?.id ?? '');
  const [leaveStart, setLeaveStart] = useState('2026-12-29');
  const [leaveEnd, setLeaveEnd] = useState('2026-12-29');
  const [leaveHalf, setLeaveHalf] = useState<'NONE' | 'FIRST_HALF' | 'SECOND_HALF'>('NONE');
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveSubmitting, setLeaveSubmitting] = useState(false);

  const reloadAttendance = useCallback(async () => {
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
  }, [fromDate, toDate, statusFilter]);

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
      const json = (await res.json()) as {
        data?: AttendanceRecordDto;
        error?: { message: string };
      };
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
      router.refresh();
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
        body: JSON.stringify({
          token: qrTokenInput.trim(),
          idempotencyKey: `qr_${Date.now()}`,
        }),
      });
      const json = (await res.json()) as {
        data?: AttendanceRecordDto;
        error?: { message: string };
      };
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
      router.refresh();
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

  return (
    <div className="space-y-6">
      {/* Daily Punch + QR Check-In Card */}
      <Card>
        <CardHeader>
          <CardTitle>Daily Attendance Punch &amp; QR Check-In</CardTitle>
          <CardDescription>
            Authoritative timestamp recorded in UTC and evaluated in {props.companyTimezone}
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
                  Tokens are signed and short-lived; expired or wrong-company QR codes are rejected.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleQrPunch} className="space-y-3">
                <div className="space-y-1">
                  <Label htmlFor="qr-token-inp">Signed QR Token</Label>
                  <Textarea
                    id="qr-token-inp"
                    value={qrTokenInput}
                    onChange={(e) => setQrTokenInput(e.target.value)}
                    placeholder="Paste signed token from kiosk screen..."
                    className="font-mono text-xs"
                    required
                  />
                </div>
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setQrOpen(false)}>Cancel</Button>
                  <Button type="submit" disabled={qrSubmitting}>
                    {qrSubmitting ? 'Verifying QR...' : 'Submit QR Punch'}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>

          {punchFeedback && <span className="text-xs text-muted-foreground">{punchFeedback}</span>}
        </CardContent>
      </Card>

      {/* Monthly Attendance Calendar */}
      {props.employeeId && (
        <MonthlyAttendanceCalendar
          defaultEmployeeId={props.employeeId}
          refreshSignal={calendarRefreshSignal}
        />
      )}

      {/* History + Corrections + Leaves */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>My Attendance History</CardTitle>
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
                    <DialogDescription>Submit a missing punch or timing correction for admin review.</DialogDescription>
                  </DialogHeader>
                  <form onSubmit={handleSubmitRegularization} className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div className="space-y-1">
                        <Label htmlFor="reg-date">Date</Label>
                        <Input id="reg-date" type="date" value={regDate} onChange={(e) => setRegDate(e.target.value)} required />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="reg-in">In (UTC HH:MM)</Label>
                        <Input id="reg-in" type="time" value={regInTime} onChange={(e) => setRegInTime(e.target.value)} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="reg-out">Out (UTC HH:MM)</Label>
                        <Input id="reg-out" type="time" value={regOutTime} onChange={(e) => setRegOutTime(e.target.value)} />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="reg-reason">Reason</Label>
                      <Textarea id="reg-reason" value={regReason} onChange={(e) => setRegReason(e.target.value)} placeholder="Explain missed punch or timing variance..." required />
                    </div>
                    <DialogFooter>
                      <Button type="button" variant="outline" onClick={() => setRegOpen(false)}>Cancel</Button>
                      <Button type="submit" disabled={regSubmitting}>
                        {regSubmitting ? 'Submitting...' : 'Submit Request'}
                      </Button>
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
                  <SelectItem value="LATE">Late</SelectItem>
                  <SelectItem value="HALF_DAY">Half Day</SelectItem>
                  <SelectItem value="LEAVE">Leave</SelectItem>
                  <SelectItem value="ABSENT">Absent</SelectItem>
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
              <EmptyState
                title="No attendance records found"
                description="Use Check In Now or adjust date filters above."
              />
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
                        {fmtIstTime(att.firstCheckInUtc, props.companyTimezone)} /{' '}
                        {fmtIstTime(att.lastCheckOutUtc, props.companyTimezone)}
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
                <div className="text-xs font-semibold text-muted-foreground">My Correction Requests</div>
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

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle>My Leave Balances &amp; Requests</CardTitle>
              <Dialog open={leaveOpen} onOpenChange={setLeaveOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline" className="gap-1.5">
                    <CalendarPlus className="h-3.5 w-3.5" />
                    Apply Leave
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Apply for Leave</DialogTitle>
                    <DialogDescription>
                      Working days automatically exclude weekly offs and company holidays.
                    </DialogDescription>
                  </DialogHeader>
                  <form onSubmit={handleApplyLeave} className="space-y-3">
                    <div className="space-y-1">
                      <Label>Leave Type</Label>
                      <Select value={selectedLeaveTypeId} onValueChange={setSelectedLeaveTypeId}>
                        <SelectTrigger><SelectValue placeholder="Choose leave type" /></SelectTrigger>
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
                        <Label htmlFor="lv-start">Start Date</Label>
                        <Input id="lv-start" type="date" value={leaveStart} onChange={(e) => setLeaveStart(e.target.value)} required />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="lv-end">End Date</Label>
                        <Input id="lv-end" type="date" value={leaveEnd} onChange={(e) => setLeaveEnd(e.target.value)} required />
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
                      <Label htmlFor="lv-reason">Reason</Label>
                      <Textarea id="lv-reason" value={leaveReason} onChange={(e) => setLeaveReason(e.target.value)} placeholder="State reason for leave..." required />
                    </div>
                    <DialogFooter>
                      <Button type="button" variant="outline" onClick={() => setLeaveOpen(false)}>Cancel</Button>
                      <Button type="submit" disabled={leaveSubmitting}>
                        {leaveSubmitting ? 'Applying...' : 'Submit Leave'}
                      </Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {leaveBalances.length === 0 ? (
              <EmptyState
                title="No leave quotas assigned"
                description="Leave balances will appear once configured by your Company Admin."
              />
            ) : (
              <div className="space-y-2.5">
                {leaveBalances.map((bal) => (
                  <div key={bal.id} className="flex items-center justify-between rounded-md border p-3 text-sm">
                    <div>
                      <div className="font-medium">
                        {bal.leaveTypeName ?? bal.leaveTypeId}{' '}
                        <Badge variant="outline" className="ml-1 text-[10px]">
                          {bal.isPaid === false ? 'Unpaid' : 'Paid'}
                        </Badge>
                      </div>
                      <div className="text-xs text-muted-foreground tabular-nums">
                        Used: {bal.usedHalfDays / 2}d · Pending: {bal.pendingHalfDays / 2}d
                      </div>
                    </div>
                    <Badge variant="outline" className="tabular-nums">
                      {bal.availableHalfDays / 2} days avail
                    </Badge>
                  </div>
                ))}
              </div>
            )}

            {leaveRequests.map((req) => (
              <div
                key={req.id}
                className="flex items-center justify-between gap-2 rounded-md border border-dashed p-3 text-sm"
              >
                <div>
                  <div className="font-medium">
                    {req.leaveTypeName} ({req.startDate} to {req.endDate}, {req.totalHalfDays / 2}d)
                  </div>
                  <div className="text-xs text-muted-foreground">{req.reason}</div>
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

            {props.holidays.length > 0 && (
              <div className="border-t pt-3">
                <div className="mb-1.5 text-xs font-semibold text-muted-foreground">Upcoming Company Holidays</div>
                <div className="flex flex-wrap gap-1.5">
                  {props.holidays.map((h) => (
                    <Badge key={h.id} variant="outline" className="text-xs">
                      <span className="mr-1 font-mono text-muted-foreground">{h.holidayDate}</span>
                      {h.name}
                    </Badge>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
