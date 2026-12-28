'use client';

import { useState, type FormEvent } from 'react';
import { Banknote, Eye, FileDown, Plus } from 'lucide-react';
import type { EmployeeAdvanceDto, PayslipDto, SalaryPaymentDto } from '@shared/contracts';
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@components/ui/table';
import { useToast } from '@components/ui/toast';
import { downloadAuthenticatedFile } from '@/lib/tab-session';
import {
  PayslipViewerDialog,
  formatMoneyMinorClient,
} from '@features/payroll/ui/payslip-viewer-dialog';

export interface EmployeePayrollPortalProps {
  currency: string;
  payslips: readonly PayslipDto[];
  payments: readonly SalaryPaymentDto[];
  initialAdvances: readonly EmployeeAdvanceDto[];
}

export function EmployeePayrollPortal(props: EmployeePayrollPortalProps) {
  const { toast } = useToast();
  const [viewingSlip, setViewingSlip] = useState<PayslipDto | null>(null);
  const [advances, setAdvances] = useState<EmployeeAdvanceDto[]>(() => [...props.initialAdvances]);
  const [advOpen, setAdvOpen] = useState(false);
  const [principalMajor, setPrincipalMajor] = useState('5000');
  const [installmentMajor, setInstallmentMajor] = useState('1000');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function handleRequestAdvance(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await fetch('/api/v1/payroll/advances', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          principalAmountMinor: Math.round(Number(principalMajor) * 100),
          installmentAmountMinor: Math.round(Number(installmentMajor) * 100),
          reason,
        }),
      });
      const json = (await res.json()) as {
        data?: EmployeeAdvanceDto;
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        toast({ title: 'Request failed', description: json.error?.message ?? 'Error', variant: 'error' });
        return;
      }
      setAdvances((prev) => [json.data!, ...prev]);
      setAdvOpen(false);
      setReason('');
      toast({ title: 'Advance requested', description: 'Submitted to HR for review.', variant: 'success' });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>My Finalized Payslips, Payments &amp; Salary Advances</CardTitle>
            <CardDescription>
              Historical salary slips remain immutable when compensation packages update.
            </CardDescription>
          </div>
          <Dialog open={advOpen} onOpenChange={setAdvOpen}>
            <DialogTrigger asChild>
              <Button size="sm" variant="outline" className="gap-1.5">
                <Plus className="h-3.5 w-3.5" />
                Request Salary Advance
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Request Salary Advance</DialogTitle>
                <DialogDescription>
                  Recovered in equal monthly installments upon disbursement.
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleRequestAdvance} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <Label htmlFor="emp-adv-p">Principal ({props.currency})</Label>
                    <Input id="emp-adv-p" type="number" min="1" step="0.01" value={principalMajor} onChange={(e) => setPrincipalMajor(e.target.value)} required />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="emp-adv-i">Monthly Installment</Label>
                    <Input id="emp-adv-i" type="number" min="1" step="0.01" value={installmentMajor} onChange={(e) => setInstallmentMajor(e.target.value)} required />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="emp-adv-r">Reason</Label>
                  <Input id="emp-adv-r" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Personal or medical requirement" required />
                </div>
                <DialogFooter>
                  <Button type="button" variant="outline" onClick={() => setAdvOpen(false)}>Cancel</Button>
                  <Button type="submit" disabled={submitting}>
                    {submitting ? 'Submitting...' : 'Submit Request'}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {props.payslips.length === 0 ? (
          <EmptyState
            title="No finalized payslips yet"
            description="Finalized monthly payslips appear here once payroll is locked by your admin."
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Payslip #</TableHead>
                <TableHead>Period</TableHead>
                <TableHead>Gross</TableHead>
                <TableHead>Deductions</TableHead>
                <TableHead>Net Pay</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {props.payslips.map((slip) => (
                <TableRow key={slip.id}>
                  <TableCell className="font-mono text-xs">{slip.payslipNumber}</TableCell>
                  <TableCell className="tabular-nums text-xs">
                    {slip.year}-{String(slip.month).padStart(2, '0')}
                  </TableCell>
                  <TableCell className="tabular-nums text-xs">
                    {formatMoneyMinorClient(slip.grossEarningsMinor, slip.currency)}
                  </TableCell>
                  <TableCell className="tabular-nums text-xs">
                    {formatMoneyMinorClient(slip.totalDeductionsMinor, slip.currency)}
                  </TableCell>
                  <TableCell className="tabular-nums text-xs font-semibold">
                    {formatMoneyMinorClient(slip.netPayMinor, slip.currency)}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        slip.paymentStatus === 'PAID'
                          ? 'success'
                          : slip.paymentStatus === 'PARTIAL'
                            ? 'warning'
                            : 'secondary'
                      }
                    >
                      {slip.paymentStatus ?? 'PENDING'}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="inline-flex gap-1.5">
                      <Button size="sm" variant="ghost" onClick={() => setViewingSlip(slip)} className="h-7 px-2 gap-1">
                        <Eye className="h-3.5 w-3.5" />
                        View
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 gap-1"
                        onClick={() =>
                          void downloadAuthenticatedFile(
                            `/api/v1/payroll/payslips/${slip.id}/pdf`,
                            `${slip.payslipNumber}.pdf`,
                          ).catch((err) =>
                            toast({
                              title: 'PDF download failed',
                              description: err instanceof Error ? err.message : undefined,
                              variant: 'error',
                            }),
                          )
                        }
                      >
                        <FileDown className="h-3.5 w-3.5" />
                        PDF
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {props.payments.length > 0 && (
          <div className="space-y-1.5 border-t pt-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
              <Banknote className="h-3.5 w-3.5" />
              Salary Payment History
            </div>
            {props.payments.map((p) => (
              <div key={p.id} className="flex items-center justify-between rounded-md border px-3 py-2 text-xs">
                <div>
                  <span className="font-mono font-medium">{p.referenceNumber ?? p.id.slice(0, 8)}</span> ·{' '}
                  {p.paymentMethod} · {p.paidAt ? p.paidAt.slice(0, 10) : 'Recorded'}
                </div>
                <Badge variant="success" className="tabular-nums">
                  {formatMoneyMinorClient(p.amountMinor, p.currency)}
                </Badge>
              </div>
            ))}
          </div>
        )}

        {advances.map((adv) => (
          <div
            key={adv.id}
            className="flex items-center justify-between rounded-md border border-dashed p-3 text-sm"
          >
            <div>
              <div className="font-medium">
                Advance · {formatMoneyMinorClient(adv.principalAmountMinor, adv.currency)}
              </div>
              <div className="text-xs text-muted-foreground">
                Remaining: {formatMoneyMinorClient(adv.remainingBalanceMinor, adv.currency)} ·{' '}
                Installment: {formatMoneyMinorClient(adv.installmentAmountMinor, adv.currency)} ·{' '}
                {adv.reason}
              </div>
            </div>
            <Badge variant="outline">{adv.status}</Badge>
          </div>
        ))}
      </CardContent>

      <PayslipViewerDialog payslip={viewingSlip} onClose={() => setViewingSlip(null)} />
    </Card>
  );
}
