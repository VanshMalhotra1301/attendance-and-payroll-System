'use client';

import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Download,
  FileSpreadsheet,
  FileText,
  Layers,
  Play,
  RefreshCw,
  Search,
  Trash2,
  Wallet,
} from 'lucide-react';
import type {
  EmployeeSalaryLedgerDto,
  PayslipDto,
  ProcessPendingMonthsResultDto,
  SalaryLedgerMonthRowDto,
  SalaryLedgerOverviewDto,
  SalaryPaymentBatchDto,
} from '@shared/contracts';
import { downloadAuthenticatedFile } from '@/lib/tab-session';
import {
  formatMoneyMinorClient,
  PayslipViewerDialog,
} from '@features/payroll/ui/payslip-viewer-dialog';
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
} from '@components/ui/dialog';
import { EmptyState } from '@components/ui/empty-state';
import { Input } from '@components/ui/input';
import { Label } from '@components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@components/ui/table';
import { useToast } from '@components/ui/toast';

export interface SalaryLedgerPanelProps {
  initialOverview: SalaryLedgerOverviewDto;
  initialEmployeeLedger: EmployeeSalaryLedgerDto | null;
  userNamesById: Readonly<Record<string, string>>;
  canManagePayroll: boolean;
  canManagePayments: boolean;
  canExportReports: boolean;
}

const PAYMENT_METHODS = ['CASH', 'BANK_TRANSFER', 'UPI', 'NEFT_RTGS', 'CHEQUE', 'ACH', 'OTHER'] as const;

function parseRupeesToMinor(raw: string): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100);
}

function statusBadgeVariant(status: string): 'success' | 'warning' | 'secondary' | 'outline' {
  if (status === 'PAID') return 'success';
  if (status === 'PARTIAL') return 'warning';
  if (status === 'NO_FINALIZED_PAYROLL') return 'outline';
  return 'secondary';
}

export function SalaryLedgerPanel({
  initialOverview,
  initialEmployeeLedger,
  userNamesById,
  canManagePayroll,
  canManagePayments,
  canExportReports,
}: SalaryLedgerPanelProps) {
  const { toast } = useToast();

  const [overview, setOverview] = useState<SalaryLedgerOverviewDto>(initialOverview);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<string>(
    initialEmployeeLedger?.employee.id ?? initialOverview.employees[0]?.employeeId ?? '',
  );
  const [ledger, setLedger] = useState<EmployeeSalaryLedgerDto | null>(initialEmployeeLedger);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [loadingLedger, setLoadingLedger] = useState(false);

  // Filters for overview + payment history
  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'PARTIAL' | 'PAID' | 'OVERDUE'>('ALL');
  const [historyMethodFilter, setHistoryMethodFilter] = useState<string>('ALL');

  // Pending months selection + processing state
  const [selectedPendingPeriods, setSelectedPendingPeriods] = useState<ReadonlySet<string>>(() => new Set());
  const [autoFinalizeMonths, setAutoFinalizeMonths] = useState(true);
  const [ackWarnings, setAckWarnings] = useState(false);
  const [processingMonths, setProcessingMonths] = useState(false);
  const [finalizingEntryId, setFinalizingEntryId] = useState<string | null>(null);

  // Multi-month / partial salary payment dialog state
  const [payDialogOpen, setPayDialogOpen] = useState(false);
  const [allocationMode, setAllocationMode] = useState<'OLDEST_FIRST' | 'MANUAL'>('OLDEST_FIRST');
  const [fifoAmountRupees, setFifoAmountRupees] = useState('');
  const [manualAmountsByEntry, setManualAmountsByEntry] = useState<Record<string, string>>({});
  const [paymentDate, setPaymentDate] = useState(initialOverview.asOfDate);
  const [paymentMethod, setPaymentMethod] = useState<(typeof PAYMENT_METHODS)[number]>('BANK_TRANSFER');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [remarks, setRemarks] = useState('');
  const [submittingPayment, setSubmittingPayment] = useState(false);

  // Payslip preview state
  const [viewingSlip, setViewingSlip] = useState<PayslipDto | null>(null);

  // Reusable delete confirmation state for ledger month entries & salary payments
  const [confirmDelete, setConfirmDelete] = useState<{
    kind: 'entry' | 'payment';
    id: string;
    label: string;
    detail: string;
  } | null>(null);
  const [deletingItem, setDeletingItem] = useState(false);

  const currency = ledger?.currency ?? overview.currency ?? 'INR';

  const fetchOverview = useCallback(
    async (opts?: { nextStatus?: typeof statusFilter; nextSearch?: string }) => {
      setLoadingOverview(true);
      try {
        const qs = new URLSearchParams();
        const st = opts?.nextStatus ?? statusFilter;
        const sr = opts?.nextSearch ?? searchText;
        if (st && st !== 'ALL') qs.set('status', st);
        if (sr.trim()) qs.set('search', sr.trim());
        const res = await fetch(`/api/v1/payroll/ledger?${qs.toString()}`);
        const json = (await res.json()) as { data?: SalaryLedgerOverviewDto; error?: { message: string } };
        if (!res.ok || !json.data) {
          toast({
            title: 'Failed to refresh salary ledger',
            description: json.error?.message ?? 'Error loading ledger overview',
            variant: 'error',
          });
          return;
        }
        setOverview(json.data);
      } finally {
        setLoadingOverview(false);
      }
    },
    [searchText, statusFilter, toast],
  );

  const fetchEmployeeLedger = useCallback(
    async (empId: string) => {
      if (!empId) {
        setLedger(null);
        return;
      }
      setLoadingLedger(true);
      try {
        const res = await fetch(`/api/v1/payroll/ledger?employeeId=${encodeURIComponent(empId)}`);
        const json = (await res.json()) as {
          data?: EmployeeSalaryLedgerDto;
          error?: { message: string };
        };
        if (!res.ok || !json.data) {
          toast({
            title: 'Failed to load employee ledger',
            description: json.error?.message ?? 'Error',
            variant: 'error',
          });
          return;
        }
        setLedger(json.data);
        setSelectedPendingPeriods(new Set());
      } finally {
        setLoadingLedger(false);
      }
    },
    [toast],
  );

  function handleSelectEmployee(empId: string) {
    setSelectedEmployeeId(empId);
    void fetchEmployeeLedger(empId);
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchOverview();
    }, 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [statusFilter, searchText]);

  const unpaidFinalizedMonths = useMemo<SalaryLedgerMonthRowDto[]>(
    () =>
      (ledger?.months ?? []).filter(
        (m) => m.isFinalized && m.remainingAmountMinor > 0,
      ),
    [ledger],
  );

  // Live preview of OLDEST_FIRST FIFO allocation in dialog
  const fifoPreviewAllocations = useMemo(() => {
    const totalMinor = parseRupeesToMinor(fifoAmountRupees);
    let rem = totalMinor;
    return unpaidFinalizedMonths.map((m) => {
      const alloc = Math.min(rem, m.remainingAmountMinor);
      rem = Math.max(0, rem - alloc);
      return {
        payrollEntryId: m.payrollEntryId,
        period: m.period,
        monthLabel: m.monthLabel,
        beforeRemainingMinor: m.remainingAmountMinor,
        allocatedMinor: alloc,
        afterRemainingMinor: m.remainingAmountMinor - alloc,
      };
    });
  }, [fifoAmountRupees, unpaidFinalizedMonths]);

  const manualTotalMinor = useMemo(
    () =>
      unpaidFinalizedMonths.reduce(
        (sum, m) => sum + parseRupeesToMinor(manualAmountsByEntry[m.payrollEntryId] ?? ''),
        0,
      ),
    [manualAmountsByEntry, unpaidFinalizedMonths],
  );

  function openPaymentDialog(opts?: { mode?: 'OLDEST_FIRST' | 'MANUAL'; focusEntry?: SalaryLedgerMonthRowDto }) {
    if (!ledger) return;
    if (unpaidFinalizedMonths.length === 0) {
      toast({
        title: 'No unpaid finalized balance',
        description: 'Finalize a calculated payroll month before recording payments.',
        variant: 'default',
      });
      return;
    }

    const mode = opts?.mode ?? 'OLDEST_FIRST';
    setAllocationMode(mode);
    setPaymentDate(overview.asOfDate);
    setReferenceNumber('');
    setRemarks('');

    if (opts?.focusEntry) {
      setAllocationMode('MANUAL');
      setManualAmountsByEntry({
        [opts.focusEntry.payrollEntryId]: (opts.focusEntry.remainingAmountMinor / 100).toFixed(2),
      });
      setFifoAmountRupees((opts.focusEntry.remainingAmountMinor / 100).toFixed(2));
    } else {
      setManualAmountsByEntry({});
      setFifoAmountRupees('');
    }
    setPayDialogOpen(true);
  }

  async function handleProcessPeriods(periodsToRun: Array<{ year: number; month: number }>) {
    if (!ledger || periodsToRun.length === 0) return;
    setProcessingMonths(true);
    try {
      const res = await fetch('/api/v1/payroll/ledger/process', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employeeId: ledger.employee.id,
          periods: periodsToRun,
          autoFinalize: autoFinalizeMonths,
          acknowledgeWarnings: ackWarnings,
        }),
      });
      const json = (await res.json()) as {
        data?: ProcessPendingMonthsResultDto;
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({
          title: 'Processing failed',
          description: json.error?.message ?? 'Could not process pending month(s).',
          variant: 'error',
        });
        return;
      }

      const doneCount = json.data.processedMonths.length;
      const skipCount = json.data.skippedMonths.length;
      toast({
        title: `Processed ${doneCount} month(s)`,
        description:
          skipCount > 0
            ? `${doneCount} calculated${autoFinalizeMonths ? ' & finalized' : ''}; ${skipCount} skipped.`
            : `${doneCount} month(s) calculated independently${autoFinalizeMonths ? ' & finalized' : ' as draft'}.`,
        variant: 'success',
      });

      await Promise.all([fetchOverview(), fetchEmployeeLedger(ledger.employee.id)]);
    } finally {
      setProcessingMonths(false);
    }
  }

  async function handleFinalizeEntry(entryId: string) {
    if (!ledger) return;
    setFinalizingEntryId(entryId);
    try {
      const res = await fetch(`/api/v1/payroll/entries/${entryId}/finalize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acknowledgeWarnings: ackWarnings }),
      });
      const json = (await res.json()) as { error?: { message: string } };
      if (!res.ok) {
        toast({
          title: 'Finalization failed',
          description: json.error?.message ?? 'Could not finalize month.',
          variant: 'error',
        });
        return;
      }
      toast({
        title: 'Payroll month finalized',
        description: 'Calculation locked and payslip issued.',
        variant: 'success',
      });
      await Promise.all([fetchOverview(), fetchEmployeeLedger(ledger.employee.id)]);
    } finally {
      setFinalizingEntryId(null);
    }
  }

  async function handleConfirmDelete() {
    if (!confirmDelete) return;
    const target = confirmDelete;
    setDeletingItem(true);
    try {
      const resource = target.kind === 'entry' ? 'entries' : 'payments';
      const res = await fetch(`/api/v1/payroll/${resource}/${target.id}`, {
        method: 'DELETE',
      });
      const json = (await res.json()) as { error?: { message: string } };
      if (!res.ok) {
        toast({
          title: 'Delete failed',
          description: json.error?.message ?? 'Could not delete selected entry.',
          variant: 'error',
        });
        return;
      }
      toast({
        title: 'Deleted permanently',
        description: `${target.label} has been removed and ledger totals recalculated.`,
        variant: 'success',
      });
      setConfirmDelete(null);
      await Promise.all([
        fetchOverview(),
        ledger ? fetchEmployeeLedger(ledger.employee.id) : Promise.resolve(),
      ]);
    } finally {
      setDeletingItem(false);
    }
  }

  async function handleRecordPayment(e: FormEvent) {
    e.preventDefault();
    if (!ledger) return;

    const amountMinor =
      allocationMode === 'OLDEST_FIRST'
        ? parseRupeesToMinor(fifoAmountRupees)
        : manualTotalMinor;

    if (amountMinor <= 0) {
      toast({
        title: 'Invalid amount',
        description: 'Enter a positive payment amount.',
        variant: 'error',
      });
      return;
    }
    if (!paymentDate) {
      toast({
        title: 'Payment date required',
        description: 'Select the actual payment date.',
        variant: 'error',
      });
      return;
    }

    const allocations =
      allocationMode === 'MANUAL'
        ? unpaidFinalizedMonths
            .map((m) => ({
              payrollEntryId: m.payrollEntryId,
              amountMinor: parseRupeesToMinor(manualAmountsByEntry[m.payrollEntryId] ?? ''),
            }))
            .filter((item) => item.amountMinor > 0)
        : undefined;

    setSubmittingPayment(true);
    try {
      const idempotencyKey =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `batch_${Date.now()}_${Math.random().toString(36).slice(2)}`;

      const res = await fetch('/api/v1/payroll/ledger/payments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'idempotency-key': idempotencyKey,
        },
        body: JSON.stringify({
          employeeId: ledger.employee.id,
          amountMinor,
          paymentDate,
          paymentMethod,
          allocationMode,
          allocations,
          referenceNumber: referenceNumber.trim() || undefined,
          remarks: remarks.trim() || undefined,
          idempotencyKey,
        }),
      });
      const json = (await res.json()) as {
        data?: SalaryPaymentBatchDto;
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({
          title: 'Payment failed',
          description: json.error?.message ?? 'Could not record salary payment.',
          variant: 'error',
        });
        return;
      }

      toast({
        title: 'Salary payment recorded',
        description: `${formatMoneyMinorClient(json.data.totalAmountMinor, json.data.currency)} allocated to ${json.data.allocatedMonthsLabel}.`,
        variant: 'success',
      });
      setPayDialogOpen(false);
      await Promise.all([fetchOverview(), fetchEmployeeLedger(ledger.employee.id)]);
    } finally {
      setSubmittingPayment(false);
    }
  }

  async function handleViewPayslip(payslipId: string) {
    const res = await fetch(`/api/v1/payroll/payslips/${payslipId}`);
    const json = (await res.json()) as { data?: PayslipDto; error?: { message: string } };
    if (!res.ok || !json.data) {
      toast({
        title: 'Unable to load payslip',
        description: json.error?.message ?? 'Error',
        variant: 'error',
      });
      return;
    }
    setViewingSlip(json.data);
  }

  function exportLedgerHref(format: 'csv' | 'xlsx' | 'pdf', scopeEmployeeId?: string) {
    const qs = new URLSearchParams({ format });
    if (scopeEmployeeId) qs.set('employeeId', scopeEmployeeId);
    return `/api/v1/reports/SALARY_LEDGER/export?${qs.toString()}`;
  }

  const displayedPayments = useMemo(() => {
    const list = ledger ? ledger.payments : overview.recentPayments;
    return list.filter((p) =>
      historyMethodFilter === 'ALL' ? true : p.paymentMethod === historyMethodFilter,
    );
  }, [historyMethodFilter, ledger, overview.recentPayments]);

  const togglePeriod = (periodKey: string) => {
    setSelectedPendingPeriods((prev) => {
      const next = new Set(prev);
      if (next.has(periodKey)) next.delete(periodKey);
      else next.add(periodKey);
      return next;
    });
  };

  const toggleAllPending = () => {
    const allKeys = (ledger?.unprocessedMonths ?? []).map((u) => u.period);
    setSelectedPendingPeriods((prev) =>
      prev.size === allKeys.length ? new Set() : new Set(allKeys),
    );
  };

  const hasSelectedWarnings = useMemo(
    () =>
      (ledger?.unprocessedMonths ?? []).some(
        (u) => selectedPendingPeriods.has(u.period) && u.readiness !== 'READY',
      ),
    [ledger, selectedPendingPeriods],
  );

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" asChild className="gap-1.5">
            <Link href="/admin">
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Dashboard
            </Link>
          </Button>
          <div>
            <h2 className="text-lg font-semibold tracking-tight">
              Month-Wise Salary Ledger &amp; Pending Salary
            </h2>
            <p className="text-xs text-muted-foreground">
              Independent monthly calculations (Fixed /30), historical salary revisions, and partial/multi-month payment allocations.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canExportReports && (
            <>
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() =>
                  void downloadAuthenticatedFile(
                    exportLedgerHref('csv', selectedEmployeeId || undefined),
                    'salary-ledger.csv',
                  )
                }
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() =>
                  void downloadAuthenticatedFile(
                    exportLedgerHref('xlsx', selectedEmployeeId || undefined),
                    'salary-ledger.xlsx',
                  )
                }
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                Export XLSX
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() =>
                  void downloadAuthenticatedFile(
                    exportLedgerHref('pdf', selectedEmployeeId || undefined),
                    'salary-ledger.pdf',
                  )
                }
              >
                <FileText className="h-3.5 w-3.5" />
                Export PDF
              </Button>
            </>
          )}
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5"
            disabled={loadingOverview || loadingLedger}
            onClick={() => {
              void fetchOverview();
              if (selectedEmployeeId) void fetchEmployeeLedger(selectedEmployeeId);
            }}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Organisation Accumulated Totals */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Total Salary Payable (Finalized)</CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {formatMoneyMinorClient(overview.totals.totalPayableMinor, overview.currency)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Sum of all finalized monthly net salaries
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Total Salary Paid</CardDescription>
            <CardTitle className="text-2xl tabular-nums text-emerald-700 dark:text-emerald-400">
              {formatMoneyMinorClient(overview.totals.totalPaidMinor, overview.currency)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Disbursed &amp; allocated payments
          </CardContent>
        </Card>

        <Card className={overview.totals.totalOutstandingMinor > 0 ? 'border-amber-500/40' : ''}>
          <CardHeader className="pb-2">
            <CardDescription>Total Pending / Outstanding</CardDescription>
            <CardTitle className="text-2xl tabular-nums text-amber-700 dark:text-amber-400">
              {formatMoneyMinorClient(overview.totals.totalOutstandingMinor, overview.currency)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {overview.totals.employeesWithOutstandingCount} employee(s) with balance due ·{' '}
            {overview.totals.overdueEmployeesCount} overdue
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Unprocessed Historical Months</CardDescription>
            <CardTitle className="text-2xl tabular-nums">
              {overview.totals.unprocessedEmployeeMonthsCount}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Available employee-months awaiting calculation
          </CardContent>
        </Card>
      </div>

      {/* Employee-Wise Consolidated Outstanding Summary */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle>Employee-Wise Salary Ledger Summary</CardTitle>
              <CardDescription>
                Select any employee to inspect month-by-month payable breakdown, process pending months, or record multi-month salary payments.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Search Emp ID or name..."
                  className="h-8 w-52 pl-8 text-xs"
                />
              </div>
              <Select
                value={statusFilter}
                onValueChange={(v) =>
                  setStatusFilter(v as 'ALL' | 'PENDING' | 'PARTIAL' | 'PAID' | 'OVERDUE')
                }
              >
                <SelectTrigger className="h-8 w-40 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Statuses</SelectItem>
                  <SelectItem value="OVERDUE">Overdue Only</SelectItem>
                  <SelectItem value="PENDING">Pending</SelectItem>
                  <SelectItem value="PARTIAL">Partially Paid</SelectItem>
                  <SelectItem value="PAID">Paid in Full</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {overview.employees.length === 0 ? (
            <EmptyState
              title="No matching employee salary ledgers"
              description="Adjust your search/status filter or add active employees."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead>Dept</TableHead>
                  <TableHead className="text-right">Finalized</TableHead>
                  <TableHead className="text-right">Unpaid</TableHead>
                  <TableHead className="text-right">Unprocessed</TableHead>
                  <TableHead className="text-right">Total Payable</TableHead>
                  <TableHead className="text-right">Paid</TableHead>
                  <TableHead className="text-right">Outstanding</TableHead>
                  <TableHead>Last Payment</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {overview.employees.map((row) => {
                  const isSelected = row.employeeId === selectedEmployeeId;
                  return (
                    <TableRow
                      key={row.employeeId}
                      className={isSelected ? 'bg-primary/5' : ''}
                    >
                      <TableCell className="text-xs font-medium">
                        <button
                          type="button"
                          className="text-left hover:underline"
                          onClick={() => handleSelectEmployee(row.employeeId)}
                        >
                          <div className="font-semibold">
                            {row.employeeCode} · {row.fullName}
                          </div>
                          {row.oldestUnpaidPeriod && (
                            <div className="text-[11px] text-muted-foreground">
                              Oldest unpaid: {row.oldestUnpaidPeriod}
                            </div>
                          )}
                        </button>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">{row.departmentName}</TableCell>
                      <TableCell className="text-right tabular-nums text-xs">{row.finalizedMonthsCount}</TableCell>
                      <TableCell className="text-right tabular-nums text-xs">{row.unpaidMonthsCount}</TableCell>
                      <TableCell className="text-right tabular-nums text-xs">
                        {row.unprocessedMonthsCount > 0 ? (
                          <Badge variant="outline" className="text-[10px]">
                            {row.unprocessedMonthsCount} pending
                          </Badge>
                        ) : (
                          '0'
                        )}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs">
                        {formatMoneyMinorClient(row.totalPayableMinor, overview.currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs text-emerald-700 dark:text-emerald-400">
                        {formatMoneyMinorClient(row.totalPaidMinor, overview.currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs font-semibold">
                        {formatMoneyMinorClient(row.totalOutstandingMinor, overview.currency)}
                      </TableCell>
                      <TableCell className="tabular-nums text-xs text-muted-foreground">
                        {row.latestPaymentDate ?? '—'}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1">
                          <Badge variant={statusBadgeVariant(row.overallPaymentStatus)} className="text-[10px]">
                            {row.overallPaymentStatus}
                          </Badge>
                          {row.isOverdue && (
                            <Badge variant="destructive" className="text-[10px]">
                              OVERDUE
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          size="sm"
                          variant={isSelected ? 'default' : 'outline'}
                          onClick={() => handleSelectEmployee(row.employeeId)}
                        >
                          {isSelected ? 'Viewing' : 'Open Ledger'}
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Selected Employee Detail Ledger */}
      {ledger && (
        <div className="space-y-6">
          {/* Header & Selected Employee Summary */}
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle>
                      {ledger.employee.employeeCode} · {ledger.employee.fullName}
                    </CardTitle>
                    <Badge variant="outline">{ledger.employee.status}</Badge>
                  </div>
                  <CardDescription>
                    {ledger.employee.departmentName} · {ledger.employee.designationTitle} · Joined {ledger.employee.joiningDate}
                    {ledger.employee.terminationDate ? ` · Exited ${ledger.employee.terminationDate}` : ''}
                  </CardDescription>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Select value={selectedEmployeeId} onValueChange={handleSelectEmployee}>
                    <SelectTrigger className="h-9 w-64 text-xs">
                      <SelectValue placeholder="Select employee ledger" />
                    </SelectTrigger>
                    <SelectContent>
                      {overview.employees.map((e) => (
                        <SelectItem key={e.employeeId} value={e.employeeId}>
                          {e.employeeCode} · {e.fullName}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  {canManagePayments && (
                    <Button
                      size="sm"
                      disabled={ledger.summary.totalOutstandingMinor <= 0 || loadingLedger}
                      className="gap-1.5"
                      onClick={() => openPaymentDialog({ mode: 'OLDEST_FIRST' })}
                    >
                      <CreditCard className="h-3.5 w-3.5" />
                      Record Salary Payment
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              {/* Employee Summary Metrics */}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <div className="rounded-lg border p-3">
                  <div className="text-[11px] text-muted-foreground">Total Salary Payable</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums">
                    {formatMoneyMinorClient(ledger.summary.totalPayableMinor, currency)}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {ledger.summary.finalizedMonthsCount} finalized month(s)
                  </div>
                </div>

                <div className="rounded-lg border p-3">
                  <div className="text-[11px] text-muted-foreground">Total Amount Paid</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                    {formatMoneyMinorClient(ledger.summary.totalPaidMinor, currency)}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Last paid: {ledger.summary.latestPaymentDate ?? 'No payments yet'}
                  </div>
                </div>

                <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
                  <div className="text-[11px] text-muted-foreground">Total Outstanding</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                    {formatMoneyMinorClient(ledger.summary.totalOutstandingMinor, currency)}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    {ledger.summary.unpaidMonthsCount} unpaid month(s)
                  </div>
                </div>

                <div className="rounded-lg border p-3">
                  <div className="text-[11px] text-muted-foreground">Pending Advance Balance</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums">
                    {formatMoneyMinorClient(ledger.summary.pendingAdvanceBalanceMinor, currency)}
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Separate from unpaid salary
                  </div>
                </div>

                <div className="rounded-lg border p-3">
                  <div className="text-[11px] text-muted-foreground">Unprocessed / Draft Months</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums">
                    {ledger.summary.unprocessedMonthsCount} pending · {ledger.summary.draftMonthsCount} draft
                  </div>
                  <div className="text-[11px] text-muted-foreground">
                    Independent per-month processing
                  </div>
                </div>
              </div>

              {/* Month-Wise Salary Ledger Table */}
              <div>
                <h3 className="mb-2 text-sm font-semibold">Month-Wise Salary Breakdown</h3>
                {ledger.months.length === 0 ? (
                  <EmptyState
                    title="No monthly payroll records yet"
                    description="Use Unprocessed Pending Months below to calculate individual months or bulk pending months."
                  />
                ) : (
                  <div className="overflow-x-auto rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Month</TableHead>
                          <TableHead className="text-right">Monthly Fixed</TableHead>
                          <TableHead className="text-right">Daily (/30)</TableHead>
                          <TableHead className="text-right">Payable Days</TableHead>
                          <TableHead className="text-right">Att. Salary</TableHead>
                          <TableHead className="text-right">Bonus</TableHead>
                          <TableHead className="text-right">Advance Ded.</TableHead>
                          <TableHead className="text-right">Other Ded.</TableHead>
                          <TableHead className="text-right">Net Salary</TableHead>
                          <TableHead className="text-right">Paid</TableHead>
                          <TableHead className="text-right">Remaining</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Actions</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {ledger.months.map((m) => (
                          <TableRow key={m.payrollEntryId}>
                            <TableCell className="text-xs">
                              <div className="font-semibold">{m.monthLabel}</div>
                              <div className="font-mono text-[11px] text-muted-foreground">{m.period}</div>
                              {m.warnings.length > 0 && (
                                <div className="mt-0.5 text-[11px] text-amber-700 dark:text-amber-400">
                                  {m.warnings[0]}
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-xs">
                              {formatMoneyMinorClient(m.monthlySalaryMinor, currency)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-xs">
                              {formatMoneyMinorClient(m.dailySalaryMinor, currency)}
                            </TableCell>
                            <TableCell className="text-right text-xs">
                              <div className="font-medium tabular-nums">{m.payableDays}d</div>
                              <div className="text-[10px] text-muted-foreground tabular-nums">
                                P:{m.presentDays} H:{m.halfDays} L:{m.paidLeaveDays}/{m.unpaidLeaveDays}
                              </div>
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-xs">
                              {formatMoneyMinorClient(m.attendanceSalaryMinor, currency)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-xs text-emerald-700 dark:text-emerald-400">
                              {m.bonusMinor > 0 ? `+${formatMoneyMinorClient(m.bonusMinor, currency)}` : '—'}
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-xs">
                              {m.advanceDeductedMinor > 0
                                ? `-${formatMoneyMinorClient(m.advanceDeductedMinor, currency)}`
                                : '—'}
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-xs">
                              {m.otherDeductionsMinor > 0
                                ? `-${formatMoneyMinorClient(m.otherDeductionsMinor, currency)}`
                                : '—'}
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-xs font-semibold">
                              {formatMoneyMinorClient(m.netPayMinor, currency)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-xs text-emerald-700 dark:text-emerald-400">
                              {formatMoneyMinorClient(m.paidAmountMinor, currency)}
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-xs font-semibold">
                              {formatMoneyMinorClient(m.remainingAmountMinor, currency)}
                            </TableCell>
                            <TableCell>
                              {!m.isFinalized ? (
                                <Badge variant="outline" className="text-[10px]">
                                  {m.entryStatus} (Draft)
                                </Badge>
                              ) : (
                                <Badge variant={statusBadgeVariant(m.paymentStatus)} className="text-[10px]">
                                  {m.paymentStatus}
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="inline-flex flex-wrap justify-end gap-1">
                                {!m.isFinalized && canManagePayroll && (
                                  <Button
                                    size="sm"
                                    disabled={finalizingEntryId === m.payrollEntryId}
                                    onClick={() => void handleFinalizeEntry(m.payrollEntryId)}
                                  >
                                    {finalizingEntryId === m.payrollEntryId ? 'Finalizing...' : 'Finalize'}
                                  </Button>
                                )}
                                {m.isFinalized && m.remainingAmountMinor > 0 && canManagePayments && (
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() =>
                                      openPaymentDialog({ mode: 'MANUAL', focusEntry: m })
                                    }
                                  >
                                    Pay Month
                                  </Button>
                                )}
                                {m.payslipId && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => void handleViewPayslip(m.payslipId!)}
                                  >
                                    Slip
                                  </Button>
                                )}
                                {canManagePayroll && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="px-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
                                    aria-label={`Delete ledger month ${m.period}`}
                                    onClick={() =>
                                      setConfirmDelete({
                                        kind: 'entry',
                                        id: m.payrollEntryId,
                                        label: `${m.monthLabel} (${ledger.employee.fullName})`,
                                        detail: `Removes ${m.monthLabel} payroll calculation${m.paidAmountMinor > 0 ? `, its ${formatMoneyMinorClient(m.paidAmountMinor, currency)} payment(s),` : ''} and its payslip, and restores any deducted advance balance.`,
                                      })
                                    }
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                        <TableRow className="bg-muted/40 font-semibold">
                          <TableCell colSpan={8} className="text-xs">
                            Finalized Totals ({ledger.summary.finalizedMonthsCount} month(s))
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-xs">
                            {formatMoneyMinorClient(ledger.summary.totalPayableMinor, currency)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-xs text-emerald-700 dark:text-emerald-400">
                            {formatMoneyMinorClient(ledger.summary.totalPaidMinor, currency)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-xs text-amber-700 dark:text-amber-400">
                            {formatMoneyMinorClient(ledger.summary.totalOutstandingMinor, currency)}
                          </TableCell>
                          <TableCell colSpan={2} />
                        </TableRow>
                      </TableBody>
                    </Table>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Pending / Unprocessed Months Card */}
          {canManagePayroll && (
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <CalendarClock className="h-4 w-4 text-primary" />
                      <CardTitle>Unprocessed Pending Months</CardTitle>
                    </div>
                    <CardDescription>
                      Process individual months or bulk pending months chronologically using historical salary packages and that month&apos;s attendance.
                    </CardDescription>
                  </div>

                  {ledger.unprocessedMonths.length > 0 && (
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex items-center gap-1.5 text-xs">
                        <input
                          type="checkbox"
                          checked={autoFinalizeMonths}
                          onChange={(e) => setAutoFinalizeMonths(e.target.checked)}
                        />
                        Finalize Immediately
                      </label>
                      {(hasSelectedWarnings ||
                        ledger.unprocessedMonths.some((u) => u.readiness !== 'READY')) && (
                        <label className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                          <input
                            type="checkbox"
                            checked={ackWarnings}
                            onChange={(e) => setAckWarnings(e.target.checked)}
                          />
                          Acknowledge missing data warnings
                        </label>
                      )}
                      <Button
                        size="sm"
                        disabled={selectedPendingPeriods.size === 0 || processingMonths}
                        className="gap-1.5"
                        onClick={() => {
                          const periods = ledger.unprocessedMonths
                            .filter((u) => selectedPendingPeriods.has(u.period))
                            .map((u) => ({ year: u.year, month: u.month }));
                          void handleProcessPeriods(periods);
                        }}
                      >
                        <Layers className="h-3.5 w-3.5" />
                        {processingMonths
                          ? 'Processing...'
                          : `Process Selected (${selectedPendingPeriods.size})`}
                      </Button>
                    </div>
                  )}
                </div>
              </CardHeader>
              <CardContent>
                {ledger.unprocessedMonths.length === 0 ? (
                  <EmptyState
                    title="All eligible months processed"
                    description="No unprocessed calendar months exist since joining date."
                  />
                ) : (
                  <div className="overflow-x-auto rounded-md border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-10">
                            <input
                              type="checkbox"
                              aria-label="Select all unprocessed months"
                              checked={
                                ledger.unprocessedMonths.length > 0 &&
                                selectedPendingPeriods.size === ledger.unprocessedMonths.length
                              }
                              onChange={toggleAllPending}
                            />
                          </TableHead>
                          <TableHead>Month</TableHead>
                          <TableHead className="text-right">Historical Monthly Salary</TableHead>
                          <TableHead className="text-right">Attendance Records</TableHead>
                          <TableHead className="text-right">Applicable Advance</TableHead>
                          <TableHead>Readiness &amp; Notices</TableHead>
                          <TableHead className="text-right">Action</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {ledger.unprocessedMonths.map((u) => (
                          <TableRow key={u.period}>
                            <TableCell>
                              <input
                                type="checkbox"
                                aria-label={`Select ${u.monthLabel}`}
                                checked={selectedPendingPeriods.has(u.period)}
                                onChange={() => togglePeriod(u.period)}
                              />
                            </TableCell>
                            <TableCell className="text-xs">
                              <div className="font-semibold">{u.monthLabel}</div>
                              <div className="font-mono text-[11px] text-muted-foreground">
                                {u.periodStart} .. {u.periodEnd}
                              </div>
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-xs">
                              {u.hasSalaryPackage && u.effectiveMonthlySalaryMinor !== null ? (
                                formatMoneyMinorClient(u.effectiveMonthlySalaryMinor, currency)
                              ) : (
                                <Badge variant="warning" className="text-[10px]">
                                  Missing Package
                                </Badge>
                              )}
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-xs">
                              {u.hasMissingAttendance ? (
                                <Badge variant="warning" className="text-[10px]">
                                  0 / {u.expectedAttendanceWindowDays} days
                                </Badge>
                              ) : (
                                `${u.attendanceRecordCount} / ${u.expectedAttendanceWindowDays} days`
                              )}
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-xs">
                              {u.pendingAdvanceMinor > 0
                                ? formatMoneyMinorClient(u.pendingAdvanceMinor, currency)
                                : '—'}
                            </TableCell>
                            <TableCell className="text-xs">
                              {u.readiness === 'READY' ? (
                                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                                  <CheckCircle2 className="h-3.5 w-3.5" />
                                  Ready
                                </span>
                              ) : (
                                <div className="space-y-0.5 text-amber-700 dark:text-amber-400">
                                  <span className="inline-flex items-center gap-1 font-medium">
                                    <AlertTriangle className="h-3.5 w-3.5" />
                                    {u.readiness.replace(/_/g, ' ')}
                                  </span>
                                  {u.notices.map((n, idx) => (
                                    <div key={idx} className="text-[11px]">
                                      {n}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </TableCell>
                            <TableCell className="text-right">
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={processingMonths}
                                className="gap-1"
                                onClick={() =>
                                  void handleProcessPeriods([{ year: u.year, month: u.month }])
                                }
                              >
                                <Play className="h-3 w-3" />
                                Process Month
                              </Button>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Auditable Payment History Ledger */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <Wallet className="h-4 w-4 text-primary" />
                <CardTitle>
                  {ledger
                    ? `Salary Payment Ledger — ${ledger.employee.fullName}`
                    : 'Recent Salary Payment Ledger'}
                </CardTitle>
              </div>
              <CardDescription>
                Every partial, full, and multi-month allocated salary payment with month mapping, method, and recorded user.
              </CardDescription>
            </div>
            <Select value={historyMethodFilter} onValueChange={setHistoryMethodFilter}>
              <SelectTrigger className="h-8 w-44 text-xs">
                <SelectValue placeholder="Filter method" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">All Payment Methods</SelectItem>
                {PAYMENT_METHODS.map((m) => (
                  <SelectItem key={m} value={m}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {displayedPayments.length === 0 ? (
            <EmptyState
              title="No salary payments recorded"
              description="Allocated salary payments appear here with exact month breakdown."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Payment Date</TableHead>
                  <TableHead>Employee</TableHead>
                  <TableHead>Allocated Month</TableHead>
                  <TableHead>Allocation</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead>Reference #</TableHead>
                  <TableHead>Remarks</TableHead>
                  <TableHead>Recorded By</TableHead>
                  {canManagePayments && <TableHead className="text-right">Action</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {displayedPayments.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="tabular-nums text-xs">{p.paymentDate}</TableCell>
                    <TableCell className="text-xs font-medium">
                      {p.employeeCode ? `${p.employeeCode} · ` : ''}
                      {p.employeeName ?? p.employeeId.slice(0, 8)}
                    </TableCell>
                    <TableCell className="font-mono text-xs">{p.period}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-[10px]">
                        {p.allocationMode ?? 'SINGLE'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">{p.paymentMethod}</TableCell>
                    <TableCell className="text-right tabular-nums text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      {formatMoneyMinorClient(p.amountMinor, p.currency)}
                    </TableCell>
                    <TableCell className="font-mono text-xs">{p.referenceNumber ?? '—'}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{p.remarks ?? '—'}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {p.processedByUserId
                        ? (userNamesById[p.processedByUserId] ?? p.processedByUserId.slice(0, 8))
                        : 'System'}
                    </TableCell>
                    {canManagePayments && (
                      <TableCell className="text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
                          aria-label={`Delete ledger payment ${p.period} ${p.paymentDate}`}
                          onClick={() =>
                            setConfirmDelete({
                              kind: 'payment',
                              id: p.id,
                              label: `Payment ${formatMoneyMinorClient(p.amountMinor, p.currency)} (${p.period})`,
                              detail: `Deletes the salary payment on ${p.paymentDate} and updates remaining month balance automatically.`,
                            })
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Multi-Month / Partial Payment Allocation Modal */}
      <Dialog open={payDialogOpen} onOpenChange={setPayDialogOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Record Allocated Salary Payment</DialogTitle>
            <DialogDescription>
              {ledger
                ? `${ledger.employee.employeeCode} · ${ledger.employee.fullName} — Total Outstanding: ${formatMoneyMinorClient(ledger.summary.totalOutstandingMinor, currency)}`
                : ''}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleRecordPayment} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Allocation Mode</Label>
                <Select
                  value={allocationMode}
                  onValueChange={(v) => setAllocationMode(v as 'OLDEST_FIRST' | 'MANUAL')}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="OLDEST_FIRST">Oldest Unpaid Month First (FIFO)</SelectItem>
                    <SelectItem value="MANUAL">Manual Month-Wise Allocation</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ledger-pay-date">Payment Date *</Label>
                <Input
                  id="ledger-pay-date"
                  type="date"
                  required
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                />
              </div>
            </div>

            {allocationMode === 'OLDEST_FIRST' ? (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="ledger-fifo-amount">Payment Amount ({currency}) *</Label>
                    {ledger && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-xs"
                        onClick={() =>
                          setFifoAmountRupees((ledger.summary.totalOutstandingMinor / 100).toFixed(2))
                        }
                      >
                        Fill Full Outstanding (
                        {formatMoneyMinorClient(ledger.summary.totalOutstandingMinor, currency)})
                      </Button>
                    )}
                  </div>
                  <Input
                    id="ledger-fifo-amount"
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={fifoAmountRupees}
                    onChange={(e) => setFifoAmountRupees(e.target.value)}
                    placeholder="e.g. 10000"
                  />
                </div>

                {fifoPreviewAllocations.some((a) => a.allocatedMinor > 0) && (
                  <div className="rounded-md border bg-muted/30 p-3">
                    <div className="mb-1.5 text-xs font-semibold">Automatic FIFO Allocation Preview</div>
                    <div className="space-y-1 text-xs">
                      {fifoPreviewAllocations.map((a) => (
                        <div key={a.payrollEntryId} className="flex justify-between tabular-nums">
                          <span>
                            {a.monthLabel} ({a.period})
                          </span>
                          <span>
                            Applying{' '}
                            <strong className="text-emerald-700 dark:text-emerald-400">
                              {formatMoneyMinorClient(a.allocatedMinor, currency)}
                            </strong>{' '}
                            · Left: {formatMoneyMinorClient(a.afterRemainingMinor, currency)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2 rounded-md border p-3">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span>Allocate Amount Per Unpaid Month</span>
                  <span className="tabular-nums">
                    Total: {formatMoneyMinorClient(manualTotalMinor, currency)}
                  </span>
                </div>
                <div className="max-h-56 space-y-2 overflow-y-auto">
                  {unpaidFinalizedMonths.map((m) => (
                    <div
                      key={m.payrollEntryId}
                      className="grid grid-cols-12 items-center gap-2 text-xs"
                    >
                      <div className="col-span-5">
                        <div className="font-medium">{m.monthLabel}</div>
                        <div className="text-[11px] text-muted-foreground tabular-nums">
                          Due: {formatMoneyMinorClient(m.remainingAmountMinor, currency)}
                        </div>
                      </div>
                      <div className="col-span-7 flex items-center gap-1.5">
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          max={(m.remainingAmountMinor / 100).toFixed(2)}
                          value={manualAmountsByEntry[m.payrollEntryId] ?? ''}
                          onChange={(e) =>
                            setManualAmountsByEntry((prev) => ({
                              ...prev,
                              [m.payrollEntryId]: e.target.value,
                            }))
                          }
                          placeholder="0.00"
                          className="h-8 text-xs"
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setManualAmountsByEntry((prev) => ({
                              ...prev,
                              [m.payrollEntryId]: (m.remainingAmountMinor / 100).toFixed(2),
                            }))
                          }
                        >
                          Full
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Payment Method *</Label>
                <Select
                  value={paymentMethod}
                  onValueChange={(v) => setPaymentMethod(v as (typeof PAYMENT_METHODS)[number])}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAYMENT_METHODS.map((m) => (
                      <SelectItem key={m} value={m}>
                        {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ledger-pay-ref">Reference Number</Label>
                <Input
                  id="ledger-pay-ref"
                  value={referenceNumber}
                  onChange={(e) => setReferenceNumber(e.target.value)}
                  placeholder="Optional UTR / Cheque / Txn ID"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="ledger-pay-remarks">Remarks</Label>
              <Input
                id="ledger-pay-remarks"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Optional note (e.g. Oct+Nov settlement part payment)"
              />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={submittingPayment}
                onClick={() => setPayDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submittingPayment}>
                {submittingPayment ? 'Recording Payment...' : 'Confirm Payment'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <PayslipViewerDialog payslip={viewingSlip} onClose={() => setViewingSlip(null)} />

      <Dialog
        open={Boolean(confirmDelete)}
        onOpenChange={(open) => !open && !deletingItem && setConfirmDelete(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm Permanent Deletion</DialogTitle>
            <DialogDescription>{confirmDelete?.label}</DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">{confirmDelete?.detail}</p>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={deletingItem}
              onClick={() => setConfirmDelete(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deletingItem}
              onClick={() => void handleConfirmDelete()}
            >
              {deletingItem ? 'Deleting...' : 'Delete Permanently'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
