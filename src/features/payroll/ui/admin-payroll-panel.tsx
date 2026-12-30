'use client';

import { useState, type FormEvent } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  Banknote,
  Calculator,
  CheckCircle2,
  Eye,
  FileDown,
  Lock,
  Plus,
  RefreshCw,
  Settings2,
  Trash2,
} from 'lucide-react';
import type {
  EmployeeAdvanceDto,
  EmployeeDto,
  PayrollEntryDto,
  PayrollPolicyDto,
  PayrollRunDetailDto,
  PayrollRunDto,
  PayslipDto,
  SalaryComponentDto,
  SalaryPaymentDto,
} from '@shared/contracts';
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
import { EmptyState } from '@components/ui/empty-state';
import { Input } from '@components/ui/input';
import { Label } from '@components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@components/ui/table';
import { useToast } from '@components/ui/toast';
import { formatMoneyMinorClient } from './payslip-viewer-dialog';

const DynamicPayslipViewerDialog = dynamic(
  () => import('./payslip-viewer-dialog').then((m) => m.PayslipViewerDialog),
  { ssr: false },
);

function settlementBadgeVariant(
  status: string,
): 'success' | 'warning' | 'secondary' | 'outline' {
  switch (status) {
    case 'PAID':
      return 'success';
    case 'PARTIAL':
      return 'warning';
    default:
      return 'secondary';
  }
}

function advanceStatusBadgeVariant(
  status: string,
): 'success' | 'warning' | 'secondary' | 'outline' {
  switch (status) {
    case 'DEDUCTED':
      return 'success';
    case 'PARTIALLY_RECOVERED':
      return 'warning';
    case 'OUTSTANDING':
      return 'secondary';
    default:
      return 'outline';
  }
}

function formatPaymentMethodLabel(method: string): string {
  switch (method) {
    case 'CASH':
      return 'Cash';
    case 'BANK_TRANSFER':
      return 'Bank';
    case 'UPI':
      return 'UPI';
    case 'NEFT_RTGS':
      return 'NEFT / RTGS';
    default:
      return method;
  }
}

export interface AdminPayrollPanelProps {
  currency: string;
  employees: readonly EmployeeDto[];
  initialRuns: readonly PayrollRunDto[];
  initialPolicies: readonly PayrollPolicyDto[];
  initialComponents: readonly SalaryComponentDto[];
  initialAdvances: readonly EmployeeAdvanceDto[];
  initialPayslips: readonly PayslipDto[];
  initialPayments: readonly SalaryPaymentDto[];
  onRefreshAuditLogs?: () => void;
}

export function AdminPayrollPanel(props: AdminPayrollPanelProps) {
  const { toast } = useToast();

  const [runs, setRuns] = useState<PayrollRunDto[]>(() => [...props.initialRuns]);
  const [policies, setPolicies] = useState<PayrollPolicyDto[]>(() => [...props.initialPolicies]);
  const [components, setComponents] = useState<SalaryComponentDto[]>(() => [
    ...props.initialComponents,
  ]);
  const [advances, setAdvances] = useState<EmployeeAdvanceDto[]>(() => [...props.initialAdvances]);
  const [payslips, setPayslips] = useState<PayslipDto[]>(() => [...props.initialPayslips]);
  const [payments, setPayments] = useState<SalaryPaymentDto[]>(() => [...props.initialPayments]);

  const [activeDetail, setActiveDetail] = useState<PayrollRunDetailDto | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Generate Run controls
  const [genYear, setGenYear] = useState('2026');
  const [genMonth, setGenMonth] = useState('12');
  const [genPolicyId, setGenPolicyId] = useState<string>(
    props.initialPolicies.find((p) => p.isDefault)?.id ?? props.initialPolicies[0]?.id ?? '',
  );
  const [generatingRun, setGeneratingRun] = useState(false);
  const [transitioningRun, setTransitioningRun] = useState(false);

  // Policy edit modal (Fixed 30-Day Basis)
  const activePolicy = policies.find((p) => p.isDefault) ?? policies[0] ?? null;
  const [policyOpen, setPolicyOpen] = useState(false);
  const [polCountHolidays, setPolCountHolidays] = useState(
    activePolicy?.countHolidaysAsPayable ?? false,
  );
  const [polCountPaidLeave, setPolCountPaidLeave] = useState(
    activePolicy?.countPaidLeaveAsPayable ?? true,
  );
  const [polCountWeeklyOffs, setPolCountWeeklyOffs] = useState(
    activePolicy?.countWeeklyOffsAsPayable ?? false,
  );
  const [polAutoAdvance, setPolAutoAdvance] = useState(
    activePolicy?.autoDeductApprovedAdvances ?? true,
  );
  const [polUnmarkedPresent, setPolUnmarkedPresent] = useState(
    activePolicy?.unmarkedDaysAsPresent ?? false,
  );

  // New Salary Component modal
  const [compOpen, setCompOpen] = useState(false);
  const [compCode, setCompCode] = useState('');
  const [compName, setCompName] = useState('');
  const [compCategory, setCompCategory] = useState<'EARNING' | 'DEDUCTION'>('EARNING');
  const [compCalc, setCompCalc] = useState<'FIXED' | 'PERCENT_OF_BASIC'>('FIXED');
  const [compBps, setCompBps] = useState('');

  // Bonus / Manual Deduction modal
  const [adjEntry, setAdjEntry] = useState<PayrollEntryDto | null>(null);
  const [adjType, setAdjType] = useState<'EARNING' | 'DEDUCTION'>('EARNING');
  const [adjCode, setAdjCode] = useState('BONUS');
  const [adjName, setAdjName] = useState('Performance Bonus');
  const [adjMajor, setAdjMajor] = useState('2500');
  const [adjNotes, setAdjNotes] = useState('');

  // Record Payment modal (Partial or Full, with Mandatory Payment Date & Optional Reference/Remarks)
  const [payEntry, setPayEntry] = useState<PayrollEntryDto | null>(null);
  const [payMajor, setPayMajor] = useState('');
  const [payDate, setPayDate] = useState('');
  const [payMethod, setPayMethod] = useState<'CASH' | 'BANK_TRANSFER' | 'UPI' | 'NEFT_RTGS' | 'ACH' | 'CHEQUE'>('BANK_TRANSFER');
  const [payRef, setPayRef] = useState('');
  const [payRemarks, setPayRemarks] = useState('');
  const [payIdemKey, setPayIdemKey] = useState('');
  const [submittingPayment, setSubmittingPayment] = useState(false);

  // Payment History / Ledger Filters (Employee-wise & Month-wise)
  const [payEmpFilter, setPayEmpFilter] = useState<string>('ALL');
  const [payMonthFilter, setPayMonthFilter] = useState<string>('ALL');

  // Advance creation modal (Mandatory Advance Date, Full Recovery — No Installments)
  const [advOpen, setAdvOpen] = useState(false);
  const [advEmpId, setAdvEmpId] = useState(props.employees[0]?.id ?? '');
  const [advAmountMajor, setAdvAmountMajor] = useState('');
  const [advDate, setAdvDate] = useState('');
  const [advMethod, setAdvMethod] = useState<'CASH' | 'BANK_TRANSFER' | 'UPI'>('CASH');
  const [advReference, setAdvReference] = useState('');
  const [advRemarks, setAdvRemarks] = useState('');
  const [advMonthFilter, setAdvMonthFilter] = useState<string>('ALL');

  // Payslip preview modal
  const [viewingSlip, setViewingSlip] = useState<PayslipDto | null>(null);

  // Reusable delete confirmation state for advances, payslips/entries, runs & payments
  const [confirmDelete, setConfirmDelete] = useState<{
    kind: 'advance' | 'entry' | 'run' | 'payment';
    id: string;
    label: string;
    detail: string;
    blockedReason?: string;
  } | null>(null);
  const [deletingRecord, setDeletingRecord] = useState(false);

  async function handleConfirmDelete() {
    if (!confirmDelete || confirmDelete.blockedReason) return;
    const target = confirmDelete;
    setDeletingRecord(true);
    try {
      const resource =
        target.kind === 'advance'
          ? 'advances'
          : target.kind === 'entry'
            ? 'entries'
            : target.kind === 'run'
              ? 'runs'
              : 'payments';

      const res = await fetch(`/api/v1/payroll/${resource}/${target.id}`, {
        method: 'DELETE',
      });
      const json = (await res.json()) as {
        data?: { deletedId: string; deletedRunId?: string | null };
        error?: { message: string };
      };
      if (!res.ok) {
        toast({
          title: 'Delete failed',
          description: json.error?.message ?? 'Could not delete selected entry.',
          variant: 'error',
        });
        return;
      }

      toast({
        title: 'Entry deleted',
        description: `${target.label} has been permanently removed.`,
        variant: 'success',
      });

      const currentRunId = activeDetail?.run.id;
      setConfirmDelete(null);
      await syncLists();

      if (currentRunId) {
        if (
          (target.kind === 'run' && target.id === currentRunId) ||
          (target.kind === 'entry' && json.data?.deletedRunId === currentRunId)
        ) {
          setActiveDetail(null);
        } else {
          await openRunDetail(currentRunId);
        }
      }
      props.onRefreshAuditLogs?.();
    } finally {
      setDeletingRecord(false);
    }
  }

  async function syncLists() {
    const [runsRes, slipsRes, advRes, payRes] = await Promise.all([
      fetch('/api/v1/payroll/runs?page=1&pageSize=20'),
      fetch('/api/v1/payroll/payslips?page=1&pageSize=30'),
      fetch('/api/v1/payroll/advances?page=1&pageSize=25'),
      fetch('/api/v1/payroll/payments'),
    ]);
    const runsJson = (await runsRes.json()) as { data?: PayrollRunDto[] };
    const slipsJson = (await slipsRes.json()) as { data?: PayslipDto[] };
    const advJson = (await advRes.json()) as { data?: EmployeeAdvanceDto[] };
    const payJson = (await payRes.json()) as { data?: SalaryPaymentDto[] };
    if (runsRes.ok && runsJson.data) setRuns(runsJson.data);
    if (slipsRes.ok && slipsJson.data) setPayslips(slipsJson.data);
    if (advRes.ok && advJson.data) setAdvances(advJson.data);
    if (payRes.ok && payJson.data) setPayments(payJson.data);
  }

  async function openRunDetail(runId: string) {
    setLoadingDetail(true);
    try {
      const res = await fetch(`/api/v1/payroll/runs/${runId}`);
      const json = (await res.json()) as {
        data?: PayrollRunDetailDto;
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({ title: 'Error loading run', description: json.error?.message, variant: 'error' });
        return;
      }
      setActiveDetail(json.data);
    } finally {
      setLoadingDetail(false);
    }
  }

  async function handleGenerateRun(e: FormEvent) {
    e.preventDefault();
    setGeneratingRun(true);
    try {
      const res = await fetch('/api/v1/payroll/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          year: Number(genYear),
          month: Number(genMonth),
          policyId: genPolicyId || undefined,
          autoCalculate: true,
        }),
      });
      const json = (await res.json()) as {
        data?: PayrollRunDetailDto;
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({
          title: 'Payroll generation failed',
          description: json.error?.message ?? 'Could not generate payroll run.',
          variant: 'error',
        });
        return;
      }
      setActiveDetail(json.data);
      toast({
        title: 'Payroll preview generated',
        description: `${json.data.run.year}-${String(json.data.run.month).padStart(2, '0')} calculated (${json.data.entries.length} employees).`,
        variant: 'success',
      });
      await syncLists();
      props.onRefreshAuditLogs?.();
    } finally {
      setGeneratingRun(false);
    }
  }

  async function runAction(
    run: PayrollRunDto,
    action: 'calculate' | 'review' | 'approve' | 'finalize' | 'void',
  ) {
    setTransitioningRun(true);
    try {
      const body =
        action === 'void'
          ? { expectedVersion: run.version, voidReason: 'Voided by admin before payout' }
          : { expectedVersion: run.version, acknowledgeWarnings: true };

      const res = await fetch(`/api/v1/payroll/runs/${run.id}/${action}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as {
        data?: PayrollRunDetailDto;
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({
          title: `Action "${action}" failed`,
          description: json.error?.message ?? 'Could not update payroll run.',
          variant: 'error',
        });
        return;
      }
      setActiveDetail(json.data);
      toast({
        title: `Payroll ${json.data.run.status}`,
        description:
          action === 'finalize'
            ? 'Snapshot locked and immutable payslips generated.'
            : `Run transitioned to ${json.data.run.status}.`,
        variant: 'success',
      });
      await syncLists();
      props.onRefreshAuditLogs?.();
    } finally {
      setTransitioningRun(false);
    }
  }

  async function handleSavePolicy(e: FormEvent) {
    e.preventDefault();
    if (!activePolicy) return;
    const res = await fetch(`/api/v1/payroll/policies/${activePolicy.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prorationBasis: 'FIXED_30_DAYS',
        countHolidaysAsPayable: polCountHolidays,
        countPaidLeaveAsPayable: polCountPaidLeave,
        countWeeklyOffsAsPayable: polCountWeeklyOffs,
        autoDeductApprovedAdvances: polAutoAdvance,
        unmarkedDaysAsPresent: polUnmarkedPresent,
        expectedVersion: activePolicy.version,
      }),
    });
    const json = (await res.json()) as { data?: PayrollPolicyDto; error?: { message: string } };
    if (!res.ok || !json.data) {
      toast({ title: 'Policy error', description: json.error?.message, variant: 'error' });
      return;
    }
    setPolicies((prev) => prev.map((p) => (p.id === json.data!.id ? json.data! : p)));
    setPolicyOpen(false);
    toast({ title: 'Payroll policy updated', variant: 'success' });
    props.onRefreshAuditLogs?.();
  }

  async function handleCreateComponent(e: FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/v1/payroll/components', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: compCode,
        name: compName,
        category: compCategory,
        calcType: compCalc,
        defaultBasisPoints: compBps ? Number(compBps) : undefined,
      }),
    });
    const json = (await res.json()) as { data?: SalaryComponentDto; error?: { message: string } };
    if (!res.ok || !json.data) {
      toast({ title: 'Component failed', description: json.error?.message, variant: 'error' });
      return;
    }
    setComponents((prev) => [...prev, json.data!]);
    setCompOpen(false);
    setCompCode('');
    setCompName('');
    toast({ title: 'Salary component created', description: json.data.code, variant: 'success' });
  }

  async function handleAddAdjustment(e: FormEvent) {
    e.preventDefault();
    if (!adjEntry) return;
    const minor = Math.round(Number(adjMajor) * 100);
    const res = await fetch(`/api/v1/payroll/entries/${adjEntry.id}/adjust`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: adjCode,
        name: adjName,
        category: adjType,
        amountMinor: minor,
        notes: adjNotes.trim() || undefined,
      }),
    });
    const json = (await res.json()) as {
      data?: PayrollRunDetailDto;
      error?: { message: string };
    };
    if (!res.ok || !json.data) {
      toast({ title: 'Adjustment failed', description: json.error?.message, variant: 'error' });
      return;
    }
    setActiveDetail(json.data);
    setAdjEntry(null);
    setAdjNotes('');
    toast({ title: 'Payroll entry updated', variant: 'success' });
    await syncLists();
    props.onRefreshAuditLogs?.();
  }

  async function handleRecordPayment(e: FormEvent) {
    e.preventDefault();
    if (!payEntry) return;
    if (!payDate) {
      toast({
        title: 'Payment Date Required',
        description: 'Please select the salary payment date.',
        variant: 'error',
      });
      return;
    }
    const amountMinor = Math.round(Number(payMajor) * 100);
    if (!Number.isFinite(amountMinor) || amountMinor <= 0) {
      toast({
        title: 'Invalid Amount',
        description: 'Payment amount must be greater than zero.',
        variant: 'error',
      });
      return;
    }
    if (amountMinor > payEntry.remainingAmountMinor) {
      toast({
        title: 'Exceeds Remaining Balance',
        description: `Amount cannot exceed ${formatMoneyMinorClient(payEntry.remainingAmountMinor, activeDetail?.run.currency ?? props.currency)}.`,
        variant: 'error',
      });
      return;
    }

    setSubmittingPayment(true);
    try {
      const idemKey = payIdemKey || `pay_${payEntry.id}_${payEntry.paidAmountMinor}_${amountMinor}`;
      const res = await fetch('/api/v1/payroll/payments', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idemKey,
        },
        body: JSON.stringify({
          payrollEntryId: payEntry.id,
          amountMinor,
          paymentDate: payDate,
          paymentMethod: payMethod,
          referenceNumber: payRef.trim() || undefined,
          remarks: payRemarks.trim() || undefined,
          idempotencyKey: idemKey,
        }),
      });
      const json = (await res.json()) as { data?: SalaryPaymentDto; error?: { message: string } };
      if (!res.ok || !json.data) {
        toast({ title: 'Payment failed', description: json.error?.message, variant: 'error' });
        return;
      }
      toast({
        title: 'Salary payment recorded',
        description: `${formatMoneyMinorClient(json.data.amountMinor, json.data.currency)} on ${json.data.paymentDate} (${formatPaymentMethodLabel(json.data.paymentMethod)})`,
        variant: 'success',
      });
      const runId = payEntry.payrollRunId;
      setPayEntry(null);
      setPayDate('');
      setPayRef('');
      setPayRemarks('');
      setPayIdemKey('');
      await syncLists();
      await openRunDetail(runId);
      props.onRefreshAuditLogs?.();
    } finally {
      setSubmittingPayment(false);
    }
  }

  async function handleCreateAdvance(e: FormEvent) {
    e.preventDefault();
    if (!advDate) {
      toast({
        title: 'Advance Date Required',
        description: 'Please select the advance payment date.',
        variant: 'error',
      });
      return;
    }
    const res = await fetch('/api/v1/payroll/advances', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employeeId: advEmpId,
        amountMinor: Math.round(Number(advAmountMajor) * 100),
        advanceDate: advDate,
        paymentMethod: advMethod,
        referenceNumber: advReference.trim() || undefined,
        remarks: advRemarks.trim() || undefined,
      }),
    });
    const json = (await res.json()) as { data?: EmployeeAdvanceDto; error?: { message: string } };
    if (!res.ok || !json.data) {
      toast({ title: 'Advance failed', description: json.error?.message, variant: 'error' });
      return;
    }
    setAdvances((prev) => [json.data!, ...prev]);
    setAdvOpen(false);
    setAdvAmountMajor('');
    setAdvDate('');
    setAdvReference('');
    setAdvRemarks('');
    toast({
      title: 'Advance issued',
      description: `Allocated to payroll period ${json.data.applicablePeriod} for full one-time recovery.`,
      variant: 'success',
    });
    props.onRefreshAuditLogs?.();
  }

  return (
    <div className="space-y-6">
      {/* Payroll Generator + Policy Header */}
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <CardTitle>Payroll Policy &amp; Monthly Run Engine</CardTitle>
              <CardDescription>
                Policy: <span className="font-medium text-foreground">{activePolicy?.name ?? 'Default'}</span> ·{' '}
                Basis: <span className="font-mono">Fixed 30 Days (Monthly / 30)</span> · Holidays:{' '}
                <span>{activePolicy?.countHolidaysAsPayable ? 'Payable' : 'Non-Payable'}</span> · Paid Leave:{' '}
                <span>{activePolicy?.countPaidLeaveAsPayable ?? true ? 'Payable' : 'Unpaid'}</span>
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Dialog open={policyOpen} onOpenChange={setPolicyOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline" className="gap-1.5">
                    <Settings2 className="h-3.5 w-3.5" />
                    Configure Policy
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Payroll Policy Rules (Fixed 30-Day)</DialogTitle>
                    <DialogDescription>
                      Daily Salary is always Monthly Fixed Salary / 30. Configure leave, holiday, weekly-off &amp; advance treatment.
                    </DialogDescription>
                  </DialogHeader>
                  <form onSubmit={handleSavePolicy} className="space-y-3">
                    <div className="rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                      <span className="font-semibold text-foreground">Fixed 30-Day Divisor Active:</span>{' '}
                      Daily Rate = Monthly Salary / 30 (applies uniformly across 28, 29, 30, and 31-day months).
                    </div>
                    <div className="space-y-2 text-xs">
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={polCountPaidLeave}
                          onChange={(e) => setPolCountPaidLeave(e.target.checked)}
                        />
                        <span>Count approved paid leave days as payable attendance</span>
                      </label>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={polCountHolidays}
                          onChange={(e) => setPolCountHolidays(e.target.checked)}
                        />
                        <span>Count public holidays as payable days</span>
                      </label>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={polCountWeeklyOffs}
                          onChange={(e) => setPolCountWeeklyOffs(e.target.checked)}
                        />
                        <span>Count weekly off days as payable days</span>
                      </label>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={polAutoAdvance}
                          onChange={(e) => setPolAutoAdvance(e.target.checked)}
                        />
                        <span>Auto-deduct disbursed employee salary advances</span>
                      </label>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={polUnmarkedPresent}
                          onChange={(e) => setPolUnmarkedPresent(e.target.checked)}
                        />
                        <span>Treat unmarked workdays as present (salaried default)</span>
                      </label>
                    </div>
                    <DialogFooter>
                      <Button type="button" variant="outline" onClick={() => setPolicyOpen(false)}>Cancel</Button>
                      <Button type="submit">Save Policy</Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>

              <Dialog open={compOpen} onOpenChange={setCompOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline" className="gap-1">
                    <Plus className="h-3.5 w-3.5" />
                    Component ({components.length})
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Salary Components</DialogTitle>
                    <DialogDescription>
                      Active: {components.map((c) => `${c.code} (${c.category})`).join(', ')}
                    </DialogDescription>
                  </DialogHeader>
                  <form onSubmit={handleCreateComponent} className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="sc-code">Code</Label>
                        <Input id="sc-code" value={compCode} onChange={(e) => setCompCode(e.target.value)} placeholder="SPEC_ALLOW" required />
                      </div>
                      <div className="space-y-1">
                        <Label>Category</Label>
                        <Select value={compCategory} onValueChange={(v) => setCompCategory(v as typeof compCategory)}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="EARNING">Earning</SelectItem>
                            <SelectItem value="DEDUCTION">Deduction</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="sc-name">Component Name</Label>
                      <Input id="sc-name" value={compName} onChange={(e) => setCompName(e.target.value)} placeholder="Special Allowance" required />
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label>Calculation Rule</Label>
                        <Select value={compCalc} onValueChange={(v) => setCompCalc(v as typeof compCalc)}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="FIXED">Fixed Amount</SelectItem>
                            <SelectItem value="PERCENT_OF_BASIC">% of Basic</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="sc-bps">Basis Points (100 = 1%)</Label>
                        <Input id="sc-bps" type="number" min={0} max={10000} value={compBps} onChange={(e) => setCompBps(e.target.value)} placeholder="e.g. 2000" />
                      </div>
                    </div>
                    <DialogFooter>
                      <Button type="button" variant="outline" onClick={() => setCompOpen(false)}>Close</Button>
                      <Button type="submit">Add Component</Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            </div>
          </div>

          {/* Generate Monthly Payroll Form */}
          <form onSubmit={handleGenerateRun} className="mt-3 flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label className="text-[11px]">Year</Label>
              <Input type="number" value={genYear} onChange={(e) => setGenYear(e.target.value)} className="h-8 w-24 text-xs" min={2020} max={2100} />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">Month</Label>
              <Select value={genMonth} onValueChange={setGenMonth}>
                <SelectTrigger className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Array.from({ length: 12 }, (_, idx) => (
                    <SelectItem key={idx + 1} value={String(idx + 1)}>
                      Month {String(idx + 1).padStart(2, '0')}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">Policy</Label>
              <Select value={genPolicyId} onValueChange={setGenPolicyId}>
                <SelectTrigger className="h-8 w-52 text-xs"><SelectValue placeholder="Default policy" /></SelectTrigger>
                <SelectContent>
                  {policies.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button type="submit" size="sm" disabled={generatingRun} className="h-8 gap-1.5">
              <Calculator className="h-3.5 w-3.5" />
              {generatingRun ? 'Calculating...' : 'Generate & Preview Payroll'}
            </Button>
            <Button size="sm" variant="outline" asChild className="h-8">
              <Link href="/admin/salary-ledger">Consolidated Salary Ledger</Link>
            </Button>
          </form>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Period</TableHead>
                <TableHead>Gross</TableHead>
                <TableHead>Deductions</TableHead>
                <TableHead>Net Payable</TableHead>
                <TableHead>Paid / Due</TableHead>
                <TableHead>Workflow</TableHead>
                <TableHead>Payout Status</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.map((run) => (
                <TableRow key={run.id}>
                  <TableCell className="font-mono text-xs font-medium">
                    {run.year}-{String(run.month).padStart(2, '0')} ({run.employeeCount} emp)
                  </TableCell>
                  <TableCell className="tabular-nums text-xs">
                    {formatMoneyMinorClient(run.totalGrossMinor, run.currency)}
                  </TableCell>
                  <TableCell className="tabular-nums text-xs text-muted-foreground">
                    {formatMoneyMinorClient(run.totalDeductionsMinor, run.currency)}
                  </TableCell>
                  <TableCell className="tabular-nums text-xs font-semibold">
                    {formatMoneyMinorClient(run.totalNetMinor, run.currency)}
                  </TableCell>
                  <TableCell className="tabular-nums text-xs text-muted-foreground">
                    {formatMoneyMinorClient(run.paidAmountMinor, run.currency)} /{' '}
                    {formatMoneyMinorClient(run.remainingAmountMinor, run.currency)}
                  </TableCell>
                  <TableCell>
                    <Badge variant={run.status === 'FINALIZED' || run.status === 'PAID' ? 'success' : 'secondary'}>
                      {run.status}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant={settlementBadgeVariant(run.paymentStatus)}>
                      {run.paymentStatus}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="inline-flex items-center justify-end gap-1">
                      <Button size="sm" variant="outline" onClick={() => void openRunDetail(run.id)}>
                        {loadingDetail ? '...' : 'Inspect'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 px-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
                        aria-label={`Delete run ${run.year}-${String(run.month).padStart(2, '0')}`}
                        onClick={() =>
                          setConfirmDelete({
                            kind: 'run',
                            id: run.id,
                            label: `Payroll Run ${run.year}-${String(run.month).padStart(2, '0')}`,
                            detail: `Deletes all ${run.employeeCount} payroll entries, issued payslips, and linked salary payments for ${run.year}-${String(run.month).padStart(2, '0')}, and restores any deducted employee advances.`,
                          })
                        }
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Active Run Detail Inspector */}
      {activeDetail && (
        <Card className="border-primary/30">
          <CardHeader>
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="flex items-center gap-2">
                  <CardTitle>
                    Payroll Register · {activeDetail.run.year}-
                    {String(activeDetail.run.month).padStart(2, '0')}
                  </CardTitle>
                  <Badge variant="outline">{activeDetail.run.status}</Badge>
                  <Badge variant={settlementBadgeVariant(activeDetail.run.paymentStatus)}>
                    Payout: {activeDetail.run.paymentStatus}
                  </Badge>
                </div>
                <CardDescription>
                  Gross {formatMoneyMinorClient(activeDetail.run.totalGrossMinor, activeDetail.run.currency)} &minus; Deductions{' '}
                  {formatMoneyMinorClient(activeDetail.run.totalDeductionsMinor, activeDetail.run.currency)} = Net Payable{' '}
                  {formatMoneyMinorClient(activeDetail.run.totalNetMinor, activeDetail.run.currency)}
                </CardDescription>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(activeDetail.run.status === 'DRAFT' ||
                  activeDetail.run.status === 'CALCULATED' ||
                  activeDetail.run.status === 'UNDER_REVIEW') && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={transitioningRun}
                      onClick={() => void runAction(activeDetail.run, 'calculate')}
                      className="gap-1"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Recalculate
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={transitioningRun}
                      onClick={() => void runAction(activeDetail.run, 'approve')}
                      className="gap-1"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Approve Run
                    </Button>
                  </>
                )}
                {activeDetail.run.status === 'APPROVED' && (
                  <Button
                    size="sm"
                    disabled={transitioningRun}
                    onClick={() => void runAction(activeDetail.run, 'finalize')}
                    className="gap-1"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    {transitioningRun ? 'Finalizing...' : 'Finalize & Issue Slips'}
                  </Button>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead className="text-right">Monthly Salary</TableHead>
                  <TableHead className="text-right">Daily Salary (/30)</TableHead>
                  <TableHead className="text-right">Payable Days</TableHead>
                  <TableHead className="text-right">Attendance Salary</TableHead>
                  <TableHead className="text-right">Bonus</TableHead>
                  <TableHead className="text-right">Total Advance Deduction</TableHead>
                  <TableHead className="text-right">Other Deductions</TableHead>
                  <TableHead className="text-right">Net Payable</TableHead>
                  <TableHead className="text-right">Paid Amount</TableHead>
                  <TableHead className="text-right">Remaining Balance</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {activeDetail.entries.map((entry) => {
                  const canAdjust =
                    activeDetail.run.status === 'DRAFT' ||
                    activeDetail.run.status === 'CALCULATED' ||
                    activeDetail.run.status === 'UNDER_REVIEW';
                  const canPay =
                    activeDetail.run.status === 'FINALIZED' ||
                    activeDetail.run.status === 'PAID';
                  return (
                    <TableRow key={entry.id}>
                      <TableCell className="text-xs">
                        <div className="font-semibold whitespace-nowrap">
                          {entry.employeeCode} · {entry.employeeName ?? entry.employeeId}
                        </div>
                        <div className="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
                          {entry.presentDays}P / {entry.halfDays}H / {entry.absentDays}A · PL:{entry.paidLeaveDays} UL:{entry.unpaidLeaveDays}
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs whitespace-nowrap">
                        {formatMoneyMinorClient(entry.monthlySalaryMinor, activeDetail.run.currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs whitespace-nowrap">
                        {formatMoneyMinorClient(entry.dailySalaryMinor, activeDetail.run.currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs font-medium whitespace-nowrap">
                        {entry.payableDaysHalf / 2}d
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs whitespace-nowrap">
                        {formatMoneyMinorClient(entry.attendanceSalaryMinor, activeDetail.run.currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                        {formatMoneyMinorClient(entry.bonusMinor, activeDetail.run.currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs text-rose-700 dark:text-rose-400 whitespace-nowrap">
                        {formatMoneyMinorClient(entry.advanceDeductedMinor, activeDetail.run.currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs text-rose-700 dark:text-rose-400 whitespace-nowrap">
                        {formatMoneyMinorClient(entry.otherDeductionsMinor, activeDetail.run.currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs font-bold whitespace-nowrap">
                        {formatMoneyMinorClient(entry.netPayMinor, activeDetail.run.currency)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-xs whitespace-nowrap">
                        {formatMoneyMinorClient(entry.paidAmountMinor, activeDetail.run.currency)}
                      </TableCell>
                      <TableCell className="text-right text-xs whitespace-nowrap">
                        <div className="font-semibold tabular-nums">
                          {formatMoneyMinorClient(entry.remainingAmountMinor, activeDetail.run.currency)}
                        </div>
                        <div className="mt-0.5">
                          <Badge variant={settlementBadgeVariant(entry.paymentStatus)}>
                            {entry.paymentStatus}
                          </Badge>
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center justify-end gap-1">
                          {canAdjust ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setAdjEntry(entry);
                                setAdjType('EARNING');
                                setAdjCode('BONUS');
                                setAdjName('Performance Bonus');
                              }}
                            >
                              + Bonus / Deduct
                            </Button>
                          ) : !canPay ? (
                            <span className="text-xs text-muted-foreground">Finalize to Pay</span>
                          ) : entry.remainingAmountMinor > 0 ? (
                            <Button
                              size="sm"
                              onClick={() => {
                                setPayEntry(entry);
                                setPayMajor((entry.remainingAmountMinor / 100).toFixed(2));
                                setPayDate('');
                                setPayRef('');
                                setPayRemarks('');
                                setPayIdemKey(
                                  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                                    ? crypto.randomUUID()
                                    : `pay_${entry.id}_${Date.now()}`,
                                );
                              }}
                              className="gap-1"
                            >
                              <Banknote className="h-3.5 w-3.5" />
                              Pay Salary
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">Settled</span>
                          )}
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 px-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
                            aria-label={`Delete entry ${entry.employeeCode ?? entry.employeeId}`}
                            onClick={() =>
                              setConfirmDelete({
                                kind: 'entry',
                                id: entry.id,
                                label: `Payroll Entry — ${entry.employeeCode ?? ''} ${entry.employeeName ?? ''}`.trim(),
                                detail: `Removes this payroll entry${entry.paidAmountMinor > 0 ? `, its ${formatMoneyMinorClient(entry.paidAmountMinor, activeDetail.run.currency)} payment(s),` : ''} and its payslip, and restores any deducted advance amount.`,
                              })
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Month-Wise Employee Salary Advances (Full One-Time Deduction) */}
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>Employee Salary Advances (Month-Wise)</CardTitle>
              <CardDescription>
                Full advance amount is deducted once in its applicable payroll month; insufficient salary carries only the remaining balance forward.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={advMonthFilter} onValueChange={setAdvMonthFilter}>
                <SelectTrigger className="h-8 w-40 text-xs">
                  <SelectValue placeholder="All Months" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Payroll Months</SelectItem>
                  {Array.from(new Set(advances.map((a) => a.applicablePeriod)))
                    .sort()
                    .reverse()
                    .map((period) => (
                      <SelectItem key={period} value={period}>
                        Month {period}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              <Dialog open={advOpen} onOpenChange={setAdvOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline" className="h-8 gap-1">
                    <Plus className="h-3.5 w-3.5" />
                    Issue Advance
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Issue Employee Salary Advance</DialogTitle>
                    <DialogDescription>
                      The full advance amount will be deducted automatically in the applicable payroll month.
                    </DialogDescription>
                  </DialogHeader>
                  <form onSubmit={handleCreateAdvance} className="space-y-3">
                    <div className="space-y-1">
                      <Label htmlFor="adv-emp">Employee</Label>
                      <Select value={advEmpId} onValueChange={setAdvEmpId}>
                        <SelectTrigger id="adv-emp"><SelectValue placeholder="Select employee" /></SelectTrigger>
                        <SelectContent>
                          {props.employees.map((e) => (
                            <SelectItem key={e.id} value={e.id}>{e.employeeCode} · {e.fullName}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="adv-amt">Advance Amount ({props.currency})</Label>
                        <Input
                          id="adv-amt"
                          type="number"
                          min={1}
                          step="0.01"
                          value={advAmountMajor}
                          onChange={(e) => setAdvAmountMajor(e.target.value)}
                          placeholder="5000"
                          required
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="adv-date">Advance Date</Label>
                        <Input
                          id="adv-date"
                          type="date"
                          value={advDate}
                          onChange={(e) => setAdvDate(e.target.value)}
                          required
                        />
                      </div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="adv-method">Payment Method</Label>
                        <Select
                          value={advMethod}
                          onValueChange={(v) => setAdvMethod(v as 'CASH' | 'BANK_TRANSFER' | 'UPI')}
                        >
                          <SelectTrigger id="adv-method"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="CASH">Cash</SelectItem>
                            <SelectItem value="BANK_TRANSFER">Bank Transfer</SelectItem>
                            <SelectItem value="UPI">UPI</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="adv-ref">Reference Number (Optional)</Label>
                        <Input
                          id="adv-ref"
                          value={advReference}
                          onChange={(e) => setAdvReference(e.target.value)}
                          placeholder="UTR / UPI Ref / Voucher #"
                        />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="adv-remarks">Remarks (Optional)</Label>
                      <Input
                        id="adv-remarks"
                        value={advRemarks}
                        onChange={(e) => setAdvRemarks(e.target.value)}
                        placeholder="Optional note for this salary advance"
                      />
                    </div>
                    <DialogFooter>
                      <Button type="button" variant="outline" onClick={() => setAdvOpen(false)}>Cancel</Button>
                      <Button type="submit">Issue Advance</Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            </div>
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {advances.filter((a) => advMonthFilter === 'ALL' || a.applicablePeriod === advMonthFilter).length === 0 ? (
            <EmptyState title="No advances recorded" description="Issued employee salary advances appear here by payroll month." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead className="text-right">Advance Amount</TableHead>
                  <TableHead>Advance Date</TableHead>
                  <TableHead>Payment Method</TableHead>
                  <TableHead>Applicable Month</TableHead>
                  <TableHead>Deduction Status</TableHead>
                  <TableHead className="text-right">Remaining Outstanding</TableHead>
                  <TableHead>Remarks</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {advances
                  .filter((a) => advMonthFilter === 'ALL' || a.applicablePeriod === advMonthFilter)
                  .map((adv) => {
                    const hasDeductions =
                      adv.status === 'DEDUCTED' ||
                      adv.status === 'PARTIALLY_RECOVERED' ||
                      adv.remainingBalanceMinor < adv.principalAmountMinor;
                    return (
                      <TableRow key={adv.id}>
                        <TableCell className="text-xs font-medium whitespace-nowrap">
                          {adv.employeeCode ? `${adv.employeeCode} · ` : ''}
                          {adv.employeeName ?? adv.employeeId}
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-xs font-semibold whitespace-nowrap">
                          {formatMoneyMinorClient(adv.principalAmountMinor, adv.currency)}
                        </TableCell>
                        <TableCell className="tabular-nums text-xs whitespace-nowrap">
                          {adv.advanceDate}
                        </TableCell>
                        <TableCell className="text-xs whitespace-nowrap">
                          <div>{formatPaymentMethodLabel(adv.paymentMethod)}</div>
                          {adv.referenceNumber && (
                            <div className="font-mono text-[11px] text-muted-foreground">
                              {adv.referenceNumber}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="font-mono text-xs whitespace-nowrap">
                          {adv.applicablePeriod}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Badge variant={advanceStatusBadgeVariant(adv.status)}>{adv.status}</Badge>
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-xs font-semibold whitespace-nowrap">
                          {formatMoneyMinorClient(adv.remainingBalanceMinor, adv.currency)}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground max-w-[220px] truncate">
                          {adv.remarks ?? '—'}
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
                            aria-label={`Delete advance ${adv.employeeCode ?? adv.employeeId} ${adv.advanceDate}`}
                            onClick={() =>
                              setConfirmDelete({
                                kind: 'advance',
                                id: adv.id,
                                label: `Advance (${formatMoneyMinorClient(adv.principalAmountMinor, adv.currency)}) — ${adv.employeeName ?? adv.employeeCode ?? ''}`,
                                detail: `Deletes the ${formatMoneyMinorClient(adv.principalAmountMinor, adv.currency)} advance dated ${adv.advanceDate} (${adv.applicablePeriod}).`,
                                blockedReason: hasDeductions
                                  ? 'This advance has already been deducted in a finalized payslip. Delete that payslip or payroll entry below first, then delete this advance.'
                                  : undefined,
                              })
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5" />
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

      {/* Issued Payslips */}
      <Card>
        <CardHeader>
          <CardTitle>Issued Payslips</CardTitle>
          <CardDescription>Immutable finalized salary snapshots with PDF downloads</CardDescription>
        </CardHeader>
        <CardContent>
          {payslips.length === 0 ? (
            <EmptyState title="No finalized payslips" description="Finalize an approved payroll run to issue slips." />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Slip #</TableHead>
                  <TableHead>Employee</TableHead>
                  <TableHead>Period</TableHead>
                  <TableHead className="text-right">Net Pay</TableHead>
                  <TableHead className="text-right">Paid</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                  <TableHead>Payout Status</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {payslips.map((slip) => (
                  <TableRow key={slip.id}>
                    <TableCell className="font-mono text-xs">{slip.payslipNumber}</TableCell>
                    <TableCell className="text-xs font-medium">{slip.employeeName ?? slip.employeeId}</TableCell>
                    <TableCell className="font-mono text-xs">
                      {slip.year}-{String(slip.month).padStart(2, '0')}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-xs font-semibold">
                      {formatMoneyMinorClient(slip.netPayMinor, slip.currency)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-xs">
                      {formatMoneyMinorClient(slip.paidAmountMinor ?? 0, slip.currency)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-xs">
                      {formatMoneyMinorClient(slip.remainingAmountMinor ?? 0, slip.currency)}
                    </TableCell>
                    <TableCell>
                      <Badge variant={settlementBadgeVariant(slip.paymentStatus ?? 'PENDING')}>
                        {slip.paymentStatus ?? 'PENDING'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex gap-1">
                        <Button size="sm" variant="ghost" onClick={() => setViewingSlip(slip)} className="h-7 px-2">
                          <Eye className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 px-2"
                          aria-label={`Download PDF ${slip.payslipNumber}`}
                          onClick={() =>
                            void downloadAuthenticatedFile(
                              `/api/v1/payroll/payslips/${slip.id}/pdf`,
                              `${slip.payslipNumber}.pdf`,
                            )
                          }
                        >
                          <FileDown className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 px-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
                          aria-label={`Delete payslip ${slip.payslipNumber}`}
                          onClick={() =>
                            setConfirmDelete({
                              kind: 'entry',
                              id: slip.payrollEntryId,
                              label: `Payslip ${slip.payslipNumber} (${slip.employeeName ?? ''})`,
                              detail: `Deletes payslip ${slip.payslipNumber} and its payroll entry for ${slip.year}-${String(slip.month).padStart(2, '0')}${(slip.paidAmountMinor ?? 0) > 0 ? `, removes ${formatMoneyMinorClient(slip.paidAmountMinor ?? 0, slip.currency)} in linked salary payment(s),` : ''} and restores any deducted advance balance back to outstanding.`,
                            })
                          }
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Salary Payment History / Ledger (Employee-wise & Month-wise) */}
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>Salary Payment History &amp; Ledger</CardTitle>
              <CardDescription>
                Every partial and full salary payment recorded against finalized payrolls (separate from advances).
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={payEmpFilter} onValueChange={setPayEmpFilter}>
                <SelectTrigger className="h-8 w-44 text-xs" aria-label="Filter payments by employee">
                  <SelectValue placeholder="All Employees" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Employees</SelectItem>
                  {props.employees.map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.employeeCode} · {e.fullName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={payMonthFilter} onValueChange={setPayMonthFilter}>
                <SelectTrigger className="h-8 w-40 text-xs" aria-label="Filter payments by month">
                  <SelectValue placeholder="All Months" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Payroll Months</SelectItem>
                  {Array.from(new Set(payments.map((p) => p.period)))
                    .sort()
                    .reverse()
                    .map((period) => (
                      <SelectItem key={period} value={period}>
                        Month {period}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {(() => {
            const filteredPayments = payments.filter(
              (p) =>
                (payEmpFilter === 'ALL' || p.employeeId === payEmpFilter) &&
                (payMonthFilter === 'ALL' || p.period === payMonthFilter),
            );
            const totalFilteredPaid = filteredPayments
              .filter((p) => p.status === 'PAID')
              .reduce((sum, p) => sum + p.amountMinor, 0);

            if (filteredPayments.length === 0) {
              return (
                <EmptyState
                  title="No salary payments found"
                  description="Record partial or full payments from a finalized payroll run above."
                />
              );
            }

            return (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between rounded-md border bg-muted/30 px-3 py-2 text-xs">
                  <span>
                    Showing <span className="font-semibold">{filteredPayments.length}</span> payment{' '}
                    {filteredPayments.length === 1 ? 'entry' : 'entries'}
                  </span>
                  <span className="font-semibold tabular-nums">
                    Total Paid: {formatMoneyMinorClient(totalFilteredPaid, props.currency)}
                  </span>
                </div>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Payment Date</TableHead>
                      <TableHead>Employee</TableHead>
                      <TableHead>Payroll Month</TableHead>
                      <TableHead className="text-right">Payment Amount</TableHead>
                      <TableHead>Payment Method</TableHead>
                      <TableHead>Reference #</TableHead>
                      <TableHead>Remarks</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredPayments.map((pmt) => (
                      <TableRow key={pmt.id}>
                        <TableCell className="tabular-nums text-xs whitespace-nowrap">
                          {pmt.paymentDate}
                        </TableCell>
                        <TableCell className="text-xs font-medium whitespace-nowrap">
                          {pmt.employeeCode ? `${pmt.employeeCode} · ` : ''}
                          {pmt.employeeName ?? pmt.employeeId}
                        </TableCell>
                        <TableCell className="font-mono text-xs whitespace-nowrap">
                          {pmt.period}
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-xs font-semibold whitespace-nowrap">
                          {formatMoneyMinorClient(pmt.amountMinor, pmt.currency)}
                        </TableCell>
                        <TableCell className="text-xs whitespace-nowrap">
                          {formatPaymentMethodLabel(pmt.paymentMethod)}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap">
                          {pmt.referenceNumber ?? '—'}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground max-w-[220px] truncate">
                          {pmt.remarks ?? '—'}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Badge variant={settlementBadgeVariant(pmt.status)}>{pmt.status}</Badge>
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-7 px-2 text-destructive hover:bg-destructive/10 hover:text-destructive"
                            aria-label={`Delete payment ${pmt.employeeCode ?? pmt.employeeId} ${pmt.paymentDate}`}
                            onClick={() =>
                              setConfirmDelete({
                                kind: 'payment',
                                id: pmt.id,
                                label: `Salary Payment (${formatMoneyMinorClient(pmt.amountMinor, pmt.currency)}) — ${pmt.employeeName ?? ''}`,
                                detail: `Removes the ${formatMoneyMinorClient(pmt.amountMinor, pmt.currency)} salary payment recorded on ${pmt.paymentDate} for ${pmt.period} and updates remaining unpaid salary balance automatically.`,
                              })
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            );
          })()}
        </CardContent>
      </Card>

      {/* Add Bonus / Deduction Modal */}
      <Dialog open={Boolean(adjEntry)} onOpenChange={(o) => !o && setAdjEntry(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Adjust Payroll Entry ({adjEntry?.employeeName})</DialogTitle>
            <DialogDescription>Add bonus, incentive, or manual deduction before finalization.</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleAddAdjustment} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Category</Label>
                <Select
                  value={adjType}
                  onValueChange={(v) => {
                    const cat = v as typeof adjType;
                    setAdjType(cat);
                    setAdjCode(cat === 'EARNING' ? 'BONUS' : 'MANUAL_DED');
                    setAdjName(cat === 'EARNING' ? 'Performance Bonus' : 'Manual Deduction');
                  }}
                >
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="EARNING">Bonus / Incentive (Earning)</SelectItem>
                    <SelectItem value="DEDUCTION">Manual Deduction</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="adj-code">Line Code</Label>
                <Input id="adj-code" value={adjCode} onChange={(e) => setAdjCode(e.target.value)} required />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="adj-name">Description</Label>
                <Input id="adj-name" value={adjName} onChange={(e) => setAdjName(e.target.value)} required />
              </div>
              <div className="space-y-1">
                <Label htmlFor="adj-amt">Amount ({props.currency})</Label>
                <Input id="adj-amt" type="number" min="1" step="0.01" value={adjMajor} onChange={(e) => setAdjMajor(e.target.value)} required />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="adj-notes">Notes</Label>
              <Input id="adj-notes" value={adjNotes} onChange={(e) => setAdjNotes(e.target.value)} placeholder="Optional remark" />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAdjEntry(null)}>Cancel</Button>
              <Button type="submit">Apply Adjustment</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Partial or Full Salary Payment Modal */}
      <Dialog open={Boolean(payEntry)} onOpenChange={(o) => !o && !submittingPayment && setPayEntry(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Salary Payment</DialogTitle>
            <DialogDescription>
              {payEntry?.employeeCode ? `${payEntry.employeeCode} · ` : ''}
              {payEntry?.employeeName} · Payroll Month{' '}
              {activeDetail
                ? `${activeDetail.run.year}-${String(activeDetail.run.month).padStart(2, '0')}`
                : ''}
            </DialogDescription>
          </DialogHeader>
          {payEntry && activeDetail && (
            <div className="grid grid-cols-3 gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs tabular-nums">
              <div>
                <div className="text-[11px] text-muted-foreground">Finalized Net</div>
                <div className="font-semibold">
                  {formatMoneyMinorClient(payEntry.netPayMinor, activeDetail.run.currency)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">Already Paid</div>
                <div className="font-semibold">
                  {formatMoneyMinorClient(payEntry.paidAmountMinor, activeDetail.run.currency)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted-foreground">Remaining Balance</div>
                <div className="font-bold text-primary">
                  {formatMoneyMinorClient(payEntry.remainingAmountMinor, activeDetail.run.currency)}
                </div>
              </div>
            </div>
          )}
          <form onSubmit={handleRecordPayment} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="pay-amt">Payment Amount ({activeDetail?.run.currency ?? props.currency})</Label>
                <Input
                  id="pay-amt"
                  type="number"
                  min="0.01"
                  max={payEntry ? (payEntry.remainingAmountMinor / 100).toFixed(2) : undefined}
                  step="0.01"
                  value={payMajor}
                  onChange={(e) => setPayMajor(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="pay-date">Payment Date</Label>
                <Input
                  id="pay-date"
                  type="date"
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  required
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="pay-method">Payment Method</Label>
                <Select value={payMethod} onValueChange={(v) => setPayMethod(v as typeof payMethod)}>
                  <SelectTrigger id="pay-method"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="CASH">Cash</SelectItem>
                    <SelectItem value="BANK_TRANSFER">Bank Transfer</SelectItem>
                    <SelectItem value="UPI">UPI</SelectItem>
                    <SelectItem value="NEFT_RTGS">NEFT / RTGS</SelectItem>
                    <SelectItem value="ACH">ACH</SelectItem>
                    <SelectItem value="CHEQUE">Cheque</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="pay-ref">Reference Number (Optional)</Label>
                <Input
                  id="pay-ref"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="Optional UTR / UPI / Voucher #"
                />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="pay-remarks">Remarks (Optional)</Label>
              <Input
                id="pay-remarks"
                value={payRemarks}
                onChange={(e) => setPayRemarks(e.target.value)}
                placeholder="Optional note (e.g. 1st salary installment)"
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={submittingPayment}
                onClick={() => setPayEntry(null)}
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

      {viewingSlip && (
        <DynamicPayslipViewerDialog payslip={viewingSlip} onClose={() => setViewingSlip(null)} />
      )}

      {/* Permanent Delete Confirmation Modal */}
      <Dialog
        open={Boolean(confirmDelete)}
        onOpenChange={(open) => !open && !deletingRecord && setConfirmDelete(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm Permanent Deletion</DialogTitle>
            <DialogDescription>{confirmDelete?.label}</DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {confirmDelete?.blockedReason ?? confirmDelete?.detail}
          </p>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={deletingRecord}
              onClick={() => setConfirmDelete(null)}
            >
              Cancel
            </Button>
            {!confirmDelete?.blockedReason && (
              <Button
                type="button"
                variant="destructive"
                disabled={deletingRecord}
                onClick={() => void handleConfirmDelete()}
              >
                {deletingRecord ? 'Deleting...' : 'Delete Permanently'}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
