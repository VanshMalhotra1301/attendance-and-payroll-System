'use client';

import { FileDown } from 'lucide-react';
import type { PayslipDto } from '@shared/contracts';
import { Badge } from '@components/ui/badge';
import { Button } from '@components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@components/ui/table';
import { downloadAuthenticatedFile } from '@/lib/tab-session';

export function formatMoneyMinorClient(minor: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: currency.toUpperCase(),
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(minor / 100);
  } catch {
    return `${currency.toUpperCase()} ${(minor / 100).toFixed(2)}`;
  }
}

interface SnapshotLineItem {
  code?: string;
  name?: string;
  category?: string;
  amountMinor?: number;
  notes?: string | null;
}

export interface PayslipViewerDialogProps {
  payslip: PayslipDto | null;
  onClose: () => void;
}

export function PayslipViewerDialog({ payslip, onClose }: PayslipViewerDialogProps) {
  if (!payslip) return null;

  const snap = payslip.snapshot ?? {};
  const lines = Array.isArray(snap.lineItems) ? (snap.lineItems as SnapshotLineItem[]) : [];
  const earnings = lines.filter((l) => l.category === 'EARNING');
  const deductions = lines.filter((l) => l.category === 'DEDUCTION');
  const monthlySalaryMinor =
    typeof snap.monthlySalaryMinor === 'number' ? snap.monthlySalaryMinor : null;
  const dailySalaryMinor =
    typeof snap.dailySalaryMinor === 'number' ? snap.dailySalaryMinor : null;
  const presentDays = typeof snap.presentDays === 'number' ? snap.presentDays : null;
  const halfDays = typeof snap.halfDays === 'number' ? snap.halfDays : 0;
  const absentDays = typeof snap.absentDays === 'number' ? snap.absentDays : 0;
  const payableDays =
    typeof snap.payableDaysHalf === 'number' ? snap.payableDaysHalf / 2 : null;
  const lopDays = typeof snap.lopDaysHalf === 'number' ? snap.lopDaysHalf / 2 : null;
  const divisorDays = typeof snap.divisorDays === 'number' ? snap.divisorDays : 30;

  return (
    <Dialog open={Boolean(payslip)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <DialogTitle>Salary Slip · {payslip.payslipNumber}</DialogTitle>
              <DialogDescription>
                {String(snap.companyName ?? 'Bhawani Auto Parts')} · Period {payslip.year}-
                {String(payslip.month).padStart(2, '0')} · Fixed 30-Day Payroll Snapshot
              </DialogDescription>
            </div>
            {payslip.paymentStatus && (
              <Badge
                variant={
                  payslip.paymentStatus === 'PAID'
                    ? 'success'
                    : payslip.paymentStatus === 'PARTIAL'
                      ? 'warning'
                      : 'secondary'
                }
              >
                {payslip.paymentStatus}
              </Badge>
            )}
          </div>
        </DialogHeader>

        <div className="space-y-4 text-xs">
          <div className="grid gap-2 rounded-md border bg-muted/30 p-3 sm:grid-cols-2">
            <div>
              <div className="text-muted-foreground">Employee &amp; Salary Rate</div>
              <div className="font-semibold">
                {payslip.employeeName ?? String(snap.employeeName ?? 'Employee')}{' '}
                {payslip.employeeCode ? `(${payslip.employeeCode})` : ''}
              </div>
              <div className="text-muted-foreground">
                {String(snap.designationTitle ?? 'Staff')} · {String(snap.departmentName ?? 'General')}
              </div>
              {monthlySalaryMinor !== null && dailySalaryMinor !== null && (
                <div className="mt-1 tabular-nums text-foreground">
                  Fixed: {formatMoneyMinorClient(monthlySalaryMinor, payslip.currency)} · Daily (/30):{' '}
                  {formatMoneyMinorClient(dailySalaryMinor, payslip.currency)}
                </div>
              )}
            </div>
            <div>
              <div className="text-muted-foreground">Day-Wise Attendance &amp; Policy</div>
              <div className="font-medium tabular-nums">
                {presentDays !== null ? `Present: ${presentDays}d · Half: ${halfDays} · Abs: ${absentDays} · ` : ''}
                Payable: {payableDays ?? '-'}d · LOP: {lopDays ?? 0}d
              </div>
              <div className="text-muted-foreground tabular-nums">
                Divisor: Fixed {divisorDays} days · Issued {payslip.issuedAt.slice(0, 10)}
              </div>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-md border p-2.5">
              <div className="mb-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                Earnings
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="h-7 px-2">Component</TableHead>
                    <TableHead className="h-7 px-2 text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {earnings.map((item, idx) => (
                    <TableRow key={`${item.code}-${idx}`}>
                      <TableCell className="px-2 py-1.5">
                        <div>{item.name ?? item.code}</div>
                        {item.notes && (
                          <div className="text-[10px] text-muted-foreground">{item.notes}</div>
                        )}
                      </TableCell>
                      <TableCell className="px-2 py-1.5 text-right tabular-nums">
                        {formatMoneyMinorClient(item.amountMinor ?? 0, payslip.currency)}
                      </TableCell>
                    </TableRow>
                  ))}
                  <TableRow>
                    <TableCell className="px-2 py-1.5 font-semibold">Gross Earnings</TableCell>
                    <TableCell className="px-2 py-1.5 text-right font-semibold tabular-nums">
                      {formatMoneyMinorClient(payslip.grossEarningsMinor, payslip.currency)}
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>

            <div className="rounded-md border p-2.5">
              <div className="mb-1.5 font-semibold text-rose-700 dark:text-rose-400">
                Deductions
              </div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="h-7 px-2">Component</TableHead>
                    <TableHead className="h-7 px-2 text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {deductions.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={2} className="px-2 py-2 text-muted-foreground">
                        No deductions in this period
                      </TableCell>
                    </TableRow>
                  ) : (
                    deductions.map((item, idx) => (
                      <TableRow key={`${item.code}-${idx}`}>
                        <TableCell className="px-2 py-1.5">
                          <div>{item.name ?? item.code}</div>
                          {item.notes && (
                            <div className="text-[10px] text-muted-foreground">{item.notes}</div>
                          )}
                        </TableCell>
                        <TableCell className="px-2 py-1.5 text-right tabular-nums">
                          {formatMoneyMinorClient(item.amountMinor ?? 0, payslip.currency)}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                  <TableRow>
                    <TableCell className="px-2 py-1.5 font-semibold">Total Deductions</TableCell>
                    <TableCell className="px-2 py-1.5 text-right font-semibold tabular-nums">
                      {formatMoneyMinorClient(payslip.totalDeductionsMinor, payslip.currency)}
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/30 bg-primary/5 px-4 py-3">
            <div>
              <div className="font-semibold">
                Net Payable (Gross Earnings &minus; Total Deductions)
              </div>
              {payslip.paidAmountMinor !== undefined && (
                <div className="text-muted-foreground tabular-nums">
                  Paid: {formatMoneyMinorClient(payslip.paidAmountMinor, payslip.currency)} ·
                  Remaining:{' '}
                  {formatMoneyMinorClient(payslip.remainingAmountMinor ?? 0, payslip.currency)}
                </div>
              )}
            </div>
            <div className="text-base font-bold tabular-nums">
              {formatMoneyMinorClient(payslip.netPayMinor, payslip.currency)}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button
            className="gap-1.5"
            onClick={() =>
              void downloadAuthenticatedFile(
                `/api/v1/payroll/payslips/${payslip.id}/pdf`,
                `${payslip.payslipNumber}.pdf`,
              )
            }
          >
            <FileDown className="h-3.5 w-3.5" />
            Download PDF
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
