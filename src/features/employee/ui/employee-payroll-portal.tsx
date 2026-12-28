'use client';

import { useState } from 'react';
import { Banknote, Eye, FileDown } from 'lucide-react';
import type {
  EmployeeAdvanceDto,
  EmployeeSalaryLedgerDto,
  PayslipDto,
  SalaryPaymentDto,
} from '@shared/contracts';
import { Badge } from '@components/ui/badge';
import { Button } from '@components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@components/ui/card';
import { EmptyState } from '@components/ui/empty-state';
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
  salaryLedger?: EmployeeSalaryLedgerDto | null;
}

export function EmployeePayrollPortal(props: EmployeePayrollPortalProps) {
  const { toast } = useToast();
  const [viewingSlip, setViewingSlip] = useState<PayslipDto | null>(null);
  const ledger = props.salaryLedger;

  return (
    <div className="space-y-4">
      {ledger && (
        <Card>
          <CardHeader>
            <CardTitle>My Month-Wise Salary Ledger</CardTitle>
            <CardDescription>
              Cumulative payable salary, payments received, and remaining balance across finalized payroll months.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border p-3">
                <div className="text-[11px] text-muted-foreground">Total Salary Payable</div>
                <div className="mt-1 text-lg font-semibold tabular-nums">
                  {formatMoneyMinorClient(ledger.summary.totalPayableMinor, ledger.currency)}
                </div>
              </div>
              <div className="rounded-lg border p-3">
                <div className="text-[11px] text-muted-foreground">Total Amount Paid</div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                  {formatMoneyMinorClient(ledger.summary.totalPaidMinor, ledger.currency)}
                </div>
              </div>
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
                <div className="text-[11px] text-muted-foreground">Total Outstanding</div>
                <div className="mt-1 text-lg font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                  {formatMoneyMinorClient(ledger.summary.totalOutstandingMinor, ledger.currency)}
                </div>
              </div>
              <div className="rounded-lg border p-3">
                <div className="text-[11px] text-muted-foreground">Pending Advance Balance</div>
                <div className="mt-1 text-lg font-semibold tabular-nums">
                  {formatMoneyMinorClient(ledger.summary.pendingAdvanceBalanceMinor, ledger.currency)}
                </div>
              </div>
            </div>

            {ledger.months.length > 0 && (
              <div className="overflow-x-auto rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Month</TableHead>
                      <TableHead className="text-right">Monthly (/30)</TableHead>
                      <TableHead className="text-right">Payable Days</TableHead>
                      <TableHead className="text-right">Net Salary</TableHead>
                      <TableHead className="text-right">Paid</TableHead>
                      <TableHead className="text-right">Remaining</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Last Payment</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {ledger.months
                      .filter((m) => m.isFinalized)
                      .map((m) => (
                        <TableRow key={m.payrollEntryId}>
                          <TableCell className="text-xs font-medium">{m.monthLabel}</TableCell>
                          <TableCell className="text-right tabular-nums text-xs">
                            {formatMoneyMinorClient(m.monthlySalaryMinor, ledger.currency)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-xs">{m.payableDays}d</TableCell>
                          <TableCell className="text-right tabular-nums text-xs font-semibold">
                            {formatMoneyMinorClient(m.netPayMinor, ledger.currency)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-xs text-emerald-700 dark:text-emerald-400">
                            {formatMoneyMinorClient(m.paidAmountMinor, ledger.currency)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-xs font-semibold">
                            {formatMoneyMinorClient(m.remainingAmountMinor, ledger.currency)}
                          </TableCell>
                          <TableCell>
                            <Badge
                              variant={
                                m.paymentStatus === 'PAID'
                                  ? 'success'
                                  : m.paymentStatus === 'PARTIAL'
                                    ? 'warning'
                                    : 'secondary'
                              }
                            >
                              {m.paymentStatus}
                            </Badge>
                          </TableCell>
                          <TableCell className="tabular-nums text-xs text-muted-foreground">
                            {m.latestPaymentDate ?? '—'}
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

      <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>My Finalized Payslips, Payments &amp; Salary Advances</CardTitle>
            <CardDescription>
              Historical salary slips and full advance deductions remain immutable once payroll is finalized.
            </CardDescription>
          </div>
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
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Payment Date</TableHead>
                  <TableHead>Payroll Month</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead>Reference #</TableHead>
                  <TableHead>Remarks</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {props.payments.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="tabular-nums text-xs">{p.paymentDate}</TableCell>
                    <TableCell className="font-mono text-xs">{p.period}</TableCell>
                    <TableCell className="text-xs">{p.paymentMethod}</TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {p.referenceNumber ?? '—'}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {p.remarks ?? '—'}
                    </TableCell>
                    <TableCell className="text-right">
                      <Badge variant="success" className="tabular-nums">
                        {formatMoneyMinorClient(p.amountMinor, p.currency)}
                      </Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        {props.initialAdvances.length > 0 && (
          <div className="space-y-1.5 border-t pt-3">
            <div className="text-xs font-semibold text-muted-foreground">Salary Advance History</div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Advance Date</TableHead>
                  <TableHead className="text-right">Advance Amount</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead>Payroll Month</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Remaining</TableHead>
                  <TableHead>Remarks</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {props.initialAdvances.map((adv) => (
                  <TableRow key={adv.id}>
                    <TableCell className="tabular-nums text-xs">{adv.advanceDate}</TableCell>
                    <TableCell className="text-right tabular-nums text-xs font-semibold">
                      {formatMoneyMinorClient(adv.principalAmountMinor, adv.currency)}
                    </TableCell>
                    <TableCell className="text-xs">
                      {adv.paymentMethod}
                      {adv.referenceNumber ? ` · ${adv.referenceNumber}` : ''}
                    </TableCell>
                    <TableCell className="font-mono text-xs">{adv.applicablePeriod}</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          adv.status === 'DEDUCTED'
                            ? 'success'
                            : adv.status === 'PARTIALLY_RECOVERED'
                              ? 'warning'
                              : 'outline'
                        }
                      >
                        {adv.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-xs">
                      {formatMoneyMinorClient(adv.remainingBalanceMinor, adv.currency)}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {adv.remarks ?? '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>

      <PayslipViewerDialog payslip={viewingSlip} onClose={() => setViewingSlip(null)} />
    </Card>
    </div>
  );
}
