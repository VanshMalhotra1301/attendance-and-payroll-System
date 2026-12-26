'use client';

import { useState, type FormEvent } from 'react';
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
import { PayslipViewerDialog, formatMoneyMinorClient } from './payslip-viewer-dialog';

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

  // Policy edit modal
  const activePolicy = policies.find((p) => p.isDefault) ?? policies[0] ?? null;
  const [policyOpen, setPolicyOpen] = useState(false);
  const [polBasis, setPolBasis] = useState(activePolicy?.prorationBasis ?? 'CALENDAR_DAYS');
  const [polDivisor, setPolDivisor] = useState(
    activePolicy?.customDivisorDays ? String(activePolicy.customDivisorDays) : '',
  );
  const [polOtBps, setPolOtBps] = useState(
    activePolicy ? String(activePolicy.overtimeMultiplierBps) : '15000',
  );
  const [polLatePenalty, setPolLatePenalty] = useState(
    activePolicy?.lateGracePenaltyEnabled ?? false,
  );
  const [polLateCount, setPolLateCount] = useState(
    activePolicy ? String(activePolicy.lateCountPerHalfDay) : '3',
  );
  const [polAutoAdvance, setPolAutoAdvance] = useState(
    activePolicy?.autoDeductApprovedAdvances ?? true,
  );
  const [polUnmarkedPresent, setPolUnmarkedPresent] = useState(
    activePolicy?.unmarkedDaysAsPresent ?? true,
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

  // Record Payment modal (Partial or Full)
  const [payEntry, setPayEntry] = useState<PayrollEntryDto | null>(null);
  const [payMajor, setPayMajor] = useState('');
  const [payMethod, setPayMethod] = useState<'BANK_TRANSFER' | 'NEFT_RTGS' | 'ACH' | 'CASH' | 'CHEQUE'>('BANK_TRANSFER');
  const [payRef, setPayRef] = useState('');

  // Advance creation modal
  const [advOpen, setAdvOpen] = useState(false);
  const [advEmpId, setAdvEmpId] = useState(props.employees[0]?.id ?? '');
  const [advPrincipalMajor, setAdvPrincipalMajor] = useState('10000');
  const [advInstallmentMajor, setAdvInstallmentMajor] = useState('2500');
  const [advReason, setAdvReason] = useState('');

  // Payslip preview modal
  const [viewingSlip, setViewingSlip] = useState<PayslipDto | null>(null);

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
  }

  async function handleSavePolicy(e: FormEvent) {
    e.preventDefault();
    if (!activePolicy) return;
    const res = await fetch(`/api/v1/payroll/policies/${activePolicy.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prorationBasis: polBasis,
        customDivisorDays: polDivisor ? Number(polDivisor) : null,
        overtimeMultiplierBps: Number(polOtBps),
        lateGracePenaltyEnabled: polLatePenalty,
        lateCountPerHalfDay: Number(polLateCount),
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
    const amountMinor = payMajor.trim() ? Math.round(Number(payMajor) * 100) : undefined;
    const res = await fetch('/api/v1/payroll/payments', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': `pay_${payEntry.id}_${Date.now()}`,
      },
      body: JSON.stringify({
        payrollEntryId: payEntry.id,
        amountMinor,
        paymentMethod: payMethod,
        referenceNumber: payRef,
      }),
    });
    const json = (await res.json()) as { data?: SalaryPaymentDto; error?: { message: string } };
    if (!res.ok || !json.data) {
      toast({ title: 'Payment failed', description: json.error?.message, variant: 'error' });
      return;
    }
    toast({
      title: 'Salary payment recorded',
      description: `${formatMoneyMinorClient(json.data.amountMinor, json.data.currency)} (${json.data.referenceNumber})`,
      variant: 'success',
    });
    const runId = payEntry.payrollRunId;
    setPayEntry(null);
    setPayRef('');
    await syncLists();
    await openRunDetail(runId);
    props.onRefreshAuditLogs?.();
  }

  async function handleCreateAdvance(e: FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/v1/payroll/advances', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employeeId: advEmpId,
        principalAmountMinor: Math.round(Number(advPrincipalMajor) * 100),
        installmentAmountMinor: Math.round(Number(advInstallmentMajor) * 100),
        reason: advReason,
      }),
    });
    const json = (await res.json()) as { data?: EmployeeAdvanceDto; error?: { message: string } };
    if (!res.ok || !json.data) {
      toast({ title: 'Advance failed', description: json.error?.message, variant: 'error' });
      return;
    }
    setAdvances((prev) => [json.data!, ...prev]);
    setAdvOpen(false);
    setAdvReason('');
    toast({ title: 'Advance recorded', variant: 'success' });
    props.onRefreshAuditLogs?.();
  }

  async function handleDecideAdvance(
    adv: EmployeeAdvanceDto,
    decision: 'APPROVED' | 'DISBURSED' | 'REJECTED',
  ) {
    const res = await fetch(`/api/v1/payroll/advances/${adv.id}/decision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision, expectedVersion: adv.version }),
    });
    const json = (await res.json()) as { data?: EmployeeAdvanceDto; error?: { message: string } };
    if (!res.ok || !json.data) {
      toast({ title: 'Advance update failed', description: json.error?.message, variant: 'error' });
      return;
    }
    setAdvances((prev) => prev.map((a) => (a.id === adv.id ? json.data! : a)));
    toast({ title: `Advance ${decision.toLowerCase()}`, variant: 'success' });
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
                Divisor:{' '}
                <span className="font-mono">
                  {activePolicy?.customDivisorDays
                    ? `${activePolicy.customDivisorDays}d custom`
                    : activePolicy?.prorationBasis}
                </span>{' '}
                · OT:{' '}
                <span className="tabular-nums">
                  {activePolicy ? (activePolicy.overtimeMultiplierBps / 10000).toFixed(2) : '1.50'}x
                </span>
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
                    <DialogTitle>Payroll Policy Rules</DialogTitle>
                    <DialogDescription>
                      Configure proration divisor, overtime multiplier, late penalty, and advance auto-recovery.
                    </DialogDescription>
                  </DialogHeader>
                  <form onSubmit={handleSavePolicy} className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label>Proration Divisor Basis</Label>
                        <Select value={polBasis} onValueChange={(v) => setPolBasis(v as typeof polBasis)}>
                          <SelectTrigger><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="CALENDAR_DAYS">Calendar Days (28–31)</SelectItem>
                            <SelectItem value="FIXED_30_DAYS">Fixed 30 Days</SelectItem>
                            <SelectItem value="SCHEDULED_WORKING_DAYS">Scheduled Working Days</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="pol-div">Custom Divisor Days (optional)</Label>
                        <Input
                          id="pol-div"
                          type="number"
                          min={15}
                          max={31}
                          placeholder="e.g. 26"
                          value={polDivisor}
                          onChange={(e) => setPolDivisor(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="pol-ot">Overtime Multiplier (bps)</Label>
                        <Input
                          id="pol-ot"
                          type="number"
                          min={10000}
                          max={40000}
                          value={polOtBps}
                          onChange={(e) => setPolOtBps(e.target.value)}
                        />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="pol-late-n">Lates per Half-Day Penalty</Label>
                        <Input
                          id="pol-late-n"
                          type="number"
                          min={1}
                          max={31}
                          value={polLateCount}
                          onChange={(e) => setPolLateCount(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="space-y-2 text-xs">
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
                          checked={polLatePenalty}
                          onChange={(e) => setPolLatePenalty(e.target.checked)}
                        />
                        <span>Enable late arrival half-day deduction</span>
                      </label>
                      <label className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={polUnmarkedPresent}
                          onChange={(e) => setPolUnmarkedPresent(e.target.checked)}
                        />
                        <span>Treat unmarked workdays as present (salaried LOP mode)</span>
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
                    <Button size="sm" variant="outline" onClick={() => void openRunDetail(run.id)}>
                      {loadingDetail ? '...' : 'Inspect'}
                    </Button>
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
                    <Button size="sm" variant="outline" onClick={() => void runAction(activeDetail.run, 'calculate')} className="gap-1">
                      <RefreshCw className="h-3.5 w-3.5" />
                      Recalculate
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => void runAction(activeDetail.run, 'approve')} className="gap-1">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Approve Run
                    </Button>
                  </>
                )}
                {activeDetail.run.status === 'APPROVED' && (
                  <Button size="sm" onClick={() => void runAction(activeDetail.run, 'finalize')} className="gap-1">
                    <Lock className="h-3.5 w-3.5" />
                    Finalize &amp; Issue Slips
                  </Button>
                )}
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Employee</TableHead>
                  <TableHead>Payable / LOP</TableHead>
                  <TableHead>Gross Earnings</TableHead>
                  <TableHead>Deductions</TableHead>
                  <TableHead>Net Payable</TableHead>
                  <TableHead>Payment</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {activeDetail.entries.map((entry) => {
                  const locked =
                    activeDetail.run.status === 'APPROVED' ||
                    activeDetail.run.status === 'FINALIZED' ||
                    activeDetail.run.status === 'PAID';
                  return (
                    <TableRow key={entry.id}>
                      <TableCell className="text-xs">
                        <div className="font-semibold">
                          {entry.employeeCode} · {entry.employeeName ?? entry.employeeId}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {entry.lineItems
                            .map((li) => `${li.code}:${(li.amountMinor / 100).toFixed(0)}`)
                            .join(' · ')}
                        </div>
                      </TableCell>
                      <TableCell className="tabular-nums text-xs">
                        {entry.payableDaysHalf / 2}d / {entry.lopDaysHalf / 2}d LOP
                        {entry.overtimeMinutes > 0 && ` (+${entry.overtimeMinutes}m OT)`}
                      </TableCell>
                      <TableCell className="tabular-nums text-xs text-emerald-700 dark:text-emerald-400">
                        {formatMoneyMinorClient(entry.grossEarningsMinor, activeDetail.run.currency)}
                      </TableCell>
                      <TableCell className="tabular-nums text-xs text-rose-700 dark:text-rose-400">
                        {formatMoneyMinorClient(entry.totalDeductionsMinor, activeDetail.run.currency)}
                      </TableCell>
                      <TableCell className="tabular-nums text-xs font-bold">
                        {formatMoneyMinorClient(entry.netPayMinor, activeDetail.run.currency)}
                      </TableCell>
                      <TableCell className="text-xs">
                        <Badge variant={settlementBadgeVariant(entry.paymentStatus)}>
                          {entry.paymentStatus}
                        </Badge>
                        {entry.remainingAmountMinor > 0 && (
                          <div className="mt-0.5 text-[10px] text-muted-foreground tabular-nums">
                            Due: {formatMoneyMinorClient(entry.remainingAmountMinor, activeDetail.run.currency)}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        {!locked ? (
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
                        ) : entry.remainingAmountMinor > 0 ? (
                          <Button
                            size="sm"
                            onClick={() => {
                              setPayEntry(entry);
                              setPayMajor((entry.remainingAmountMinor / 100).toFixed(2));
                              setPayRef(`TXN-${Date.now().toString().slice(-6)}`);
                            }}
                            className="gap-1"
                          >
                            <Banknote className="h-3.5 w-3.5" />
                            Pay Salary
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">Settled</span>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Advances + Payments & Payslips */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>Employee Salary Advances</CardTitle>
                <CardDescription>Auto-recovered on monthly payroll finalization</CardDescription>
              </div>
              <Dialog open={advOpen} onOpenChange={setAdvOpen}>
                <DialogTrigger asChild>
                  <Button size="sm" variant="outline" className="gap-1">
                    <Plus className="h-3.5 w-3.5" />
                    Issue Advance
                  </Button>
                </DialogTrigger>
                <DialogContent>
                  <DialogHeader>
                    <DialogTitle>Record Employee Advance</DialogTitle>
                  </DialogHeader>
                  <form onSubmit={handleCreateAdvance} className="space-y-3">
                    <div className="space-y-1">
                      <Label>Employee</Label>
                      <Select value={advEmpId} onValueChange={setAdvEmpId}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {props.employees.map((e) => (
                            <SelectItem key={e.id} value={e.id}>{e.employeeCode} · {e.fullName}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="adv-p">Principal ({props.currency})</Label>
                        <Input id="adv-p" type="number" min={1} step="0.01" value={advPrincipalMajor} onChange={(e) => setAdvPrincipalMajor(e.target.value)} required />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="adv-i">Monthly Installment</Label>
                        <Input id="adv-i" type="number" min={1} step="0.01" value={advInstallmentMajor} onChange={(e) => setAdvInstallmentMajor(e.target.value)} required />
                      </div>
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="adv-r">Reason</Label>
                      <Input id="adv-r" value={advReason} onChange={(e) => setAdvReason(e.target.value)} placeholder="Emergency salary advance" required />
                    </div>
                    <DialogFooter>
                      <Button type="button" variant="outline" onClick={() => setAdvOpen(false)}>Cancel</Button>
                      <Button type="submit">Create Advance</Button>
                    </DialogFooter>
                  </form>
                </DialogContent>
              </Dialog>
            </div>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {advances.length === 0 ? (
              <EmptyState title="No active advances" description="Disbursed salary advances appear here." />
            ) : (
              advances.map((adv) => (
                <div key={adv.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-xs">
                  <div>
                    <div className="font-semibold">
                      {adv.employeeName ?? adv.employeeId} · Principal{' '}
                      {formatMoneyMinorClient(adv.principalAmountMinor, adv.currency)}
                    </div>
                    <div className="text-muted-foreground tabular-nums">
                      Remaining: {formatMoneyMinorClient(adv.remainingBalanceMinor, adv.currency)} · Installment:{' '}
                      {formatMoneyMinorClient(adv.installmentAmountMinor, adv.currency)} · {adv.reason}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {adv.status === 'REQUESTED' && (
                      <>
                        <Button size="sm" variant="outline" onClick={() => void handleDecideAdvance(adv, 'DISBURSED')}>
                          Approve &amp; Disburse
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => void handleDecideAdvance(adv, 'REJECTED')}>
                          Reject
                        </Button>
                      </>
                    )}
                    {adv.status === 'APPROVED' && (
                      <Button size="sm" variant="outline" onClick={() => void handleDecideAdvance(adv, 'DISBURSED')}>
                        Disburse
                      </Button>
                    )}
                    <Badge variant="outline">{adv.status}</Badge>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Issued Payslips &amp; Salary Payments</CardTitle>
            <CardDescription>Immutable snapshots with PDF downloads &amp; payment ledger</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {payslips.length === 0 ? (
              <EmptyState title="No finalized payslips" description="Finalize an approved payroll run to issue slips." />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Slip #</TableHead>
                    <TableHead>Employee</TableHead>
                    <TableHead>Net Pay</TableHead>
                    <TableHead>Payout</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payslips.map((slip) => (
                    <TableRow key={slip.id}>
                      <TableCell className="font-mono text-xs">{slip.payslipNumber}</TableCell>
                      <TableCell className="text-xs font-medium">{slip.employeeName ?? slip.employeeId}</TableCell>
                      <TableCell className="tabular-nums text-xs font-semibold">
                        {formatMoneyMinorClient(slip.netPayMinor, slip.currency)}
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
                          <Button size="sm" variant="outline" asChild className="h-7 px-2">
                            <a href={`/api/v1/payroll/payslips/${slip.id}/pdf`} download>
                              <FileDown className="h-3.5 w-3.5" />
                            </a>
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}

            {payments.length > 0 && (
              <div className="space-y-1.5 border-t pt-3">
                <div className="text-xs font-semibold text-muted-foreground">Recent Salary Payment History</div>
                {payments.slice(0, 6).map((pmt) => (
                  <div key={pmt.id} className="flex items-center justify-between rounded border px-3 py-1.5 text-xs">
                    <div>
                      <span className="font-medium">{pmt.employeeName ?? pmt.employeeId}</span> ·{' '}
                      <span className="font-mono text-muted-foreground">{pmt.referenceNumber}</span> ({pmt.paymentMethod})
                    </div>
                    <span className="font-semibold tabular-nums">
                      {formatMoneyMinorClient(pmt.amountMinor, pmt.currency)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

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
      <Dialog open={Boolean(payEntry)} onOpenChange={(o) => !o && setPayEntry(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Record Salary Payment ({payEntry?.employeeName})</DialogTitle>
            <DialogDescription>
              Remaining Net Payable:{' '}
              {payEntry && activeDetail
                ? formatMoneyMinorClient(payEntry.remainingAmountMinor, activeDetail.run.currency)
                : ''}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRecordPayment} className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="pay-amt">Payment Amount (Partial or Full)</Label>
                <Input id="pay-amt" type="number" min="0.01" step="0.01" value={payMajor} onChange={(e) => setPayMajor(e.target.value)} required />
              </div>
              <div className="space-y-1">
                <Label>Payment Method</Label>
                <Select value={payMethod} onValueChange={(v) => setPayMethod(v as typeof payMethod)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="BANK_TRANSFER">Bank Transfer</SelectItem>
                    <SelectItem value="NEFT_RTGS">NEFT / RTGS</SelectItem>
                    <SelectItem value="ACH">ACH</SelectItem>
                    <SelectItem value="CHEQUE">Cheque</SelectItem>
                    <SelectItem value="CASH">Cash</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="pay-ref">UTR / Transaction Reference #</Label>
              <Input id="pay-ref" value={payRef} onChange={(e) => setPayRef(e.target.value)} required />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPayEntry(null)}>Cancel</Button>
              <Button type="submit">Confirm Payment</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <PayslipViewerDialog payslip={viewingSlip} onClose={() => setViewingSlip(null)} />
    </div>
  );
}
