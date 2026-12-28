'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  BarChart3,
  CalendarCheck,
  FileSpreadsheet,
  RefreshCw,
  Users,
  Wallet,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AdminAnalyticsDto } from '@shared/contracts';
import { Badge } from '@components/ui/badge';
import { Button } from '@components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@components/ui/card';
import { EmptyState } from '@components/ui/empty-state';
import { Input } from '@components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@components/ui/table';
import { useToast } from '@components/ui/toast';
import { formatMoneyMinorClient } from '@features/payroll/ui/payslip-viewer-dialog';

export interface AdminAnalyticsPanelProps {
  initialAnalytics: AdminAnalyticsDto;
}

export function AdminAnalyticsPanel({ initialAnalytics }: AdminAnalyticsPanelProps) {
  const { toast } = useToast();
  const [analytics, setAnalytics] = useState<AdminAnalyticsDto>(initialAnalytics);
  const [asOfDate, setAsOfDate] = useState(initialAnalytics.asOfDate);
  const [loading, setLoading] = useState(false);

  async function refreshAnalytics(targetDate?: string) {
    setLoading(true);
    try {
      const dateStr = targetDate ?? asOfDate;
      const year = dateStr.slice(0, 4);
      const month = String(Number(dateStr.slice(5, 7)));
      const qs = new URLSearchParams({ asOfDate: dateStr, year, month });
      const res = await fetch(`/api/v1/analytics?${qs.toString()}`);
      const json = (await res.json()) as {
        data?: AdminAnalyticsDto;
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({
          title: 'Failed to refresh analytics',
          description: json.error?.message,
          variant: 'error',
        });
        return;
      }
      setAnalytics(json.data);
    } finally {
      setLoading(false);
    }
  }

  const { kpis } = analytics;

  return (
    <div className="space-y-6">
      {/* Header Control Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground">
            Attendance &amp; Fixed-30 Payroll Overview
          </h2>
          <p className="text-xs text-muted-foreground">
            Period: {analytics.year}-{String(analytics.month).padStart(2, '0')} · Calendar Timezone: {analytics.timezone}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs">
            <span className="text-muted-foreground">Date:</span>
            <Input
              type="date"
              value={asOfDate}
              onChange={(e) => {
                setAsOfDate(e.target.value);
                void refreshAnalytics(e.target.value);
              }}
              className="h-8 w-36 text-xs"
            />
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={loading}
            onClick={() => void refreshAnalytics()}
            className="gap-1.5"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
          <Button size="sm" asChild className="gap-1.5">
            <Link href="/admin/reports">
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Open Reports
            </Link>
          </Button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardDescription>Total Employees</CardDescription>
              <Users className="h-4 w-4 text-muted-foreground" />
            </div>
            <CardTitle className="text-2xl tabular-nums">{kpis.totalEmployees}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {kpis.activeEmployees} Active · {kpis.invitedEmployees} Invited · {kpis.suspendedEmployees} Suspended
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardDescription>Today&apos;s Attendance ({analytics.asOfDate})</CardDescription>
              <CalendarCheck className="h-4 w-4 text-muted-foreground" />
            </div>
            <CardTitle className="text-2xl tabular-nums">
              {kpis.presentCount} Present
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground tabular-nums">
            Half: {kpis.halfDayCount} · Absent: {kpis.absentCount} · On Leave: {kpis.onLeaveCount}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardDescription>Monthly Attendance Rate</CardDescription>
              <BarChart3 className="h-4 w-4 text-muted-foreground" />
            </div>
            <CardTitle className="text-2xl tabular-nums">{kpis.monthlyAttendancePct}%</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground tabular-nums">
            Present this month: {kpis.totalPresentDaysThisMonth}d · Approvals: {kpis.pendingApprovalsCount}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardDescription>Monthly Payroll Expense</CardDescription>
              <Wallet className="h-4 w-4 text-muted-foreground" />
            </div>
            <CardTitle className="text-2xl tabular-nums">
              {analytics.canViewPayrollMetrics && kpis.monthlyPayrollExpenseMinor !== null
                ? formatMoneyMinorClient(kpis.monthlyPayrollExpenseMinor, analytics.currency)
                : 'Restricted'}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground tabular-nums">
            {analytics.canViewPayrollMetrics &&
            kpis.totalPayableSalaryMinor !== null &&
            kpis.totalPaidSalaryMinor !== null ? (
              <div className="space-y-0.5">
                <div>
                  Payable: {formatMoneyMinorClient(kpis.totalPayableSalaryMinor, analytics.currency)} · Paid:{' '}
                  {formatMoneyMinorClient(kpis.totalPaidSalaryMinor, analytics.currency)}
                </div>
                <div>
                  Status:{' '}
                  <Badge variant="outline" className="ml-0.5 text-[10px]">
                    {kpis.monthlyPayrollStatus}
                  </Badge>
                </div>
              </div>
            ) : (
              'Visible to Owner & Admin'
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardDescription>Pending Salary Payments</CardDescription>
              <Wallet className="h-4 w-4 text-muted-foreground" />
            </div>
            <CardTitle className="text-2xl tabular-nums">
              {analytics.canViewPayrollMetrics && kpis.pendingSalaryPaymentsMinor !== null
                ? formatMoneyMinorClient(kpis.pendingSalaryPaymentsMinor, analytics.currency)
                : 'Restricted'}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground tabular-nums">
            {analytics.canViewPayrollMetrics &&
            kpis.pendingSalaryPaymentsCount !== null &&
            kpis.activeAdvancesOutstandingMinor !== null ? (
              <div className="space-y-0.5">
                <div>
                  {kpis.pendingSalaryPaymentsCount} unpaid entry(ies) · Overdue Staff:{' '}
                  {kpis.overdueSalaryEmployeesCount ?? 0}
                </div>
                <div>
                  All-Month Payable:{' '}
                  {formatMoneyMinorClient(kpis.accumulatedPayableSalaryMinor ?? 0, analytics.currency)}{' '}
                  · Advances:{' '}
                  {formatMoneyMinorClient(kpis.activeAdvancesOutstandingMinor, analytics.currency)}
                </div>
              </div>
            ) : (
              'Authorised payroll role required'
            )}
          </CardContent>
        </Card>
      </div>

      {/* Interactive Recharts Visual Analytics */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Day-Wise Attendance Trends</CardTitle>
            <CardDescription>
              Daily distribution of Present, Half-Day, Leave, Absent, and Holiday statuses
            </CardDescription>
          </CardHeader>
          <CardContent className="h-72">
            {analytics.attendanceTrends.length === 0 ? (
              <EmptyState
                title="No attendance trends for selected month"
                description="Mark attendance or change the selected date to inspect daily attendance charts."
              />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={analytics.attendanceTrends} margin={{ top: 8, right: 12, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.25} />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--card, #ffffff)',
                      borderColor: 'var(--border, #e2e8f0)',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar dataKey="present" name="Present" stackId="att" fill="#10b981" radius={[2, 2, 0, 0]} />
                  <Bar dataKey="halfDay" name="Half Day" stackId="att" fill="#eab308" />
                  <Bar dataKey="leave" name="Leave" stackId="att" fill="#3b82f6" />
                  <Bar dataKey="absent" name="Absent" stackId="att" fill="#ef4444" />
                  <Bar dataKey="holiday" name="Holiday" stackId="att" fill="#8b5cf6" />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Payroll Trends ({analytics.currency})</CardTitle>
            <CardDescription>
              Monthly gross earnings vs net payable vs disbursed salary payouts
            </CardDescription>
          </CardHeader>
          <CardContent className="h-72">
            {!analytics.canViewPayrollMetrics ? (
              <EmptyState
                title="Payroll Analytics Restricted"
                description="Financial trends are only displayed to Owner and Admin roles."
              />
            ) : analytics.payrollTrends.length === 0 ? (
              <EmptyState
                title="No payroll runs available"
                description="Generate a monthly payroll run to inspect expense trends."
              />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={analytics.payrollTrends} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.25} />
                  <XAxis dataKey="period" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--card, #ffffff)',
                      borderColor: 'var(--border, #e2e8f0)',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Area
                    type="monotone"
                    dataKey="grossMajor"
                    name={`Gross (${analytics.currency})`}
                    stroke="#2563eb"
                    fill="#3b82f6"
                    fillOpacity={0.18}
                  />
                  <Area
                    type="monotone"
                    dataKey="netPayMajor"
                    name="Net Payable"
                    stroke="#10b981"
                    fill="#10b981"
                    fillOpacity={0.2}
                  />
                  <Area
                    type="monotone"
                    dataKey="paidMajor"
                    name="Paid Out"
                    stroke="#6366f1"
                    fill="#6366f1"
                    fillOpacity={0.12}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Employee-Wise Attendance Summary & Payable Salary Breakdown */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className={analytics.canViewPayrollMetrics ? 'lg:col-span-6' : 'lg:col-span-12'}>
          <CardHeader>
            <CardTitle>Employee-Wise Attendance ({analytics.year}-{String(analytics.month).padStart(2, '0')})</CardTitle>
            <CardDescription>Present, half-day, absent, leave &amp; payable days from calendar records</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            {analytics.employeeAttendanceSummary.length === 0 ? (
              <EmptyState title="No employee attendance data" description="No attendance logged for this period yet." />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Employee</TableHead>
                    <TableHead className="text-right">Present</TableHead>
                    <TableHead className="text-right">Half</TableHead>
                    <TableHead className="text-right">Absent</TableHead>
                    <TableHead className="text-right">Leave</TableHead>
                    <TableHead className="text-right">Payable</TableHead>
                    <TableHead className="text-right">Att %</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {analytics.employeeAttendanceSummary.slice(0, 15).map((row) => (
                    <TableRow key={row.employeeId}>
                      <TableCell className="text-xs font-medium">
                        {row.employeeCode} · {row.fullName}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs">{row.presentDays}</TableCell>
                      <TableCell className="text-right tabular-nums text-xs">{row.halfDays}</TableCell>
                      <TableCell className="text-right tabular-nums text-xs">{row.absentDays}</TableCell>
                      <TableCell className="text-right tabular-nums text-xs">{row.leaveDays}</TableCell>
                      <TableCell className="text-right tabular-nums text-xs font-semibold">{row.payableDays}d</TableCell>
                      <TableCell className="text-right tabular-nums text-xs">{row.attendancePct}%</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        {analytics.canViewPayrollMetrics && (
          <Card className="lg:col-span-6">
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle>Employee-Wise Payable &amp; Outstanding Ledger</CardTitle>
                  <CardDescription>
                    Current month (Fixed /30) plus accumulated pending balance across all finalized months
                  </CardDescription>
                </div>
                <Button size="sm" variant="outline" asChild>
                  <Link href="/admin/salary-ledger">Open Salary Ledger</Link>
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4 overflow-x-auto">
              {analytics.employeeOutstandingSummary.length > 0 && (
                <div className="rounded-md border p-2.5">
                  <div className="mb-2 flex items-center justify-between text-xs font-semibold">
                    <span>Accumulated Pending Salary Across Months</span>
                    <span className="tabular-nums text-amber-700 dark:text-amber-400">
                      Total Pending:{' '}
                      {formatMoneyMinorClient(
                        kpis.accumulatedOutstandingSalaryMinor ?? 0,
                        analytics.currency,
                      )}
                    </span>
                  </div>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Employee</TableHead>
                        <TableHead className="text-right">Unpaid Months</TableHead>
                        <TableHead className="text-right">Payable</TableHead>
                        <TableHead className="text-right">Paid</TableHead>
                        <TableHead className="text-right">Outstanding</TableHead>
                        <TableHead className="text-right">Status</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {analytics.employeeOutstandingSummary.slice(0, 8).map((row) => (
                        <TableRow key={row.employeeId}>
                          <TableCell className="text-xs font-medium">
                            <Link
                              href={`/admin/salary-ledger?employeeId=${row.employeeId}`}
                              className="hover:underline"
                            >
                              {row.employeeCode} · {row.fullName}
                            </Link>
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-xs">
                            {row.unpaidMonthsCount}/{row.finalizedMonthsCount}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-xs">
                            {formatMoneyMinorClient(row.totalPayableMinor, analytics.currency)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-xs text-emerald-700 dark:text-emerald-400">
                            {formatMoneyMinorClient(row.totalPaidMinor, analytics.currency)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-xs font-semibold">
                            {formatMoneyMinorClient(row.totalOutstandingMinor, analytics.currency)}
                          </TableCell>
                          <TableCell className="text-right">
                            <div className="inline-flex items-center gap-1">
                              {row.isOverdue && (
                                <Badge variant="destructive" className="text-[10px]">
                                  OVERDUE
                                </Badge>
                              )}
                              <Badge
                                variant={
                                  row.overallStatus === 'PAID'
                                    ? 'success'
                                    : row.overallStatus === 'PARTIAL'
                                      ? 'warning'
                                      : 'secondary'
                                }
                                className="text-[10px]"
                              >
                                {row.overallStatus}
                              </Badge>
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              )}

              {analytics.employeePayableSummary.length === 0 ? (
                <EmptyState title="No salary summary yet" description="Assign salary packages or generate a payroll run." />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Employee</TableHead>
                      <TableHead className="text-right">Daily (/30)</TableHead>
                      <TableHead className="text-right">Payable</TableHead>
                      <TableHead className="text-right">Net Payable</TableHead>
                      <TableHead className="text-right">Paid</TableHead>
                      <TableHead className="text-right">Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {analytics.employeePayableSummary.slice(0, 15).map((row) => (
                      <TableRow key={row.employeeId}>
                        <TableCell className="text-xs font-medium">
                          {row.employeeCode} · {row.fullName}
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-xs">
                          {formatMoneyMinorClient(row.dailySalaryMinor, analytics.currency)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-xs">{row.payableDays}d</TableCell>
                        <TableCell className="text-right tabular-nums text-xs font-semibold">
                          {formatMoneyMinorClient(row.netPayMinor, analytics.currency)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-xs">
                          {formatMoneyMinorClient(row.paidMinor, analytics.currency)}
                        </TableCell>
                        <TableCell className="text-right">
                          <Badge variant={row.paymentStatus === 'PAID' ? 'success' : 'secondary'} className="text-[10px]">
                            {row.paymentStatus}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      {/* Department Headcount + Recent Activity Feed + Report Shortcuts */}
      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-5">
          <CardHeader>
            <CardTitle>Workforce by Department</CardTitle>
            <CardDescription>Active non-archived headcount distribution</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-2">
              {analytics.departmentHeadcounts.map((d) => {
                const pct =
                  kpis.totalEmployees > 0
                    ? Math.round((d.count / kpis.totalEmployees) * 100)
                    : 0;
                return (
                  <div key={d.department} className="space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="font-medium">{d.department}</span>
                      <span className="tabular-nums text-muted-foreground">
                        {d.count} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="border-t pt-3">
              <div className="mb-2 text-xs font-semibold text-muted-foreground">Quick Report Links</div>
              <div className="flex flex-wrap gap-1.5">
                {([
                  ['DAILY_MONTHLY_ATTENDANCE', 'Daily Attendance'],
                  ['EMPLOYEE_ATTENDANCE', 'Employee Attendance'],
                  ['EMPLOYEE_DIRECTORY', 'Employee Directory'],
                  ...(analytics.canViewPayrollMetrics
                    ? ([
                        ['MONTHLY_PAYROLL', 'Monthly Payroll'],
                        ['SALARY_LEDGER', 'Salary Ledger'],
                        ['SALARY_PAYMENTS', 'Salary Payments'],
                        ['ADVANCES', 'Advances'],
                        ['SALARY_HISTORY', 'Salary History'],
                      ] as const)
                    : []),
                  ['LEAVE_SUMMARY', 'Leave Summary'],
                ] as const).map(([code, label]) => (
                  <Link
                    key={code}
                    href={`/admin/reports/${code.toLowerCase().replace(/_/g, '-')}`}
                    className="rounded-md border px-2 py-1 text-[11px] font-medium text-muted-foreground transition hover:border-primary hover:text-foreground"
                  >
                    {label}
                  </Link>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-7">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-primary" />
              <CardTitle>Recent Organisation Activity</CardTitle>
            </div>
            <CardDescription>Latest audit-logged operations for {analytics.organisationName}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {analytics.recentActivity.length === 0 ? (
              <EmptyState title="No recent events" description="Restricted or no events logged yet for your view." />
            ) : (
              analytics.recentActivity.slice(0, 8).map((ev) => (
                <div
                  key={ev.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {ev.action}
                    </Badge>
                    <span className="text-muted-foreground">{ev.entityType}</span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-muted-foreground tabular-nums">
                    <Badge variant="secondary" className="text-[10px]">
                      {ev.actorRole}
                    </Badge>
                    <span>{ev.occurredAt.slice(0, 16).replace('T', ' ')}Z</span>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
