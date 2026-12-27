/**
 * Pure TypeScript %PDF-1.4 document builder for immutable salary slip snapshots.
 * Zero native/OS binary dependencies so it runs identically in Node, Vercel serverless, and tests.
 */

function toAsciiSafe(text: string): string {
  return text.replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim();
}

function escapePdfLiteral(text: string): string {
  return toAsciiSafe(text)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function formatMinorAscii(minor: number, currency: string): string {
  const value = (minor / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${currency.toUpperCase()} ${value}`;
}

export interface PayslipPdfInput {
  readonly payslipNumber: string;
  readonly year: number;
  readonly month: number;
  readonly currency: string;
  readonly grossEarningsMinor: number;
  readonly totalDeductionsMinor: number;
  readonly netPayMinor: number;
  readonly issuedAt: string;
  readonly snapshot: Record<string, unknown>;
}

interface SnapshotLine {
  code?: string;
  name?: string;
  category?: string;
  amountMinor?: number;
  notes?: string | null;
}

export function generatePayslipPdfBytes(slip: PayslipPdfInput): Uint8Array {
  const snap = slip.snapshot;
  const companyName = String(snap.companyName ?? 'Company Workspace');
  const employeeName = String(snap.employeeName ?? 'Employee');
  const employeeCode = String(snap.employeeCode ?? '');
  const departmentName = String(snap.departmentName ?? 'General');
  const designationTitle = String(snap.designationTitle ?? 'Staff');
  const payableDays =
    typeof snap.payableDaysHalf === 'number' ? String(snap.payableDaysHalf / 2) : '-';
  const lopDays = typeof snap.lopDaysHalf === 'number' ? String(snap.lopDaysHalf / 2) : '0';
  const dailyRateText =
    typeof snap.dailySalaryMinor === 'number'
      ? formatMinorAscii(snap.dailySalaryMinor, slip.currency)
      : '-';
  const divisor = typeof snap.divisorDays === 'number' ? `${snap.divisorDays}d` : '30d';

  const rawLines = Array.isArray(snap.lineItems) ? (snap.lineItems as SnapshotLine[]) : [];
  const earnings = rawLines.filter((l) => l.category === 'EARNING');
  const deductions = rawLines.filter((l) => l.category === 'DEDUCTION');

  const ops: string[] = [];
  const drawText = (x: number, y: number, font: 'F1' | 'F2', size: number, text: string) => {
    ops.push(`BT /${font} ${size} Tf 1 0 0 1 ${x} ${y} Tm (${escapePdfLiteral(text)}) Tj ET`);
  };
  const drawLine = (x1: number, y1: number, x2: number, y2: number) => {
    ops.push(`0.75 w ${x1} ${y1} m ${x2} ${y2} l S`);
  };

  let y = 785;
  drawText(45, y, 'F2', 16, companyName);
  drawText(400, y, 'F2', 12, 'SALARY SLIP');
  y -= 16;
  drawText(45, y, 'F1', 9, `Payslip #: ${slip.payslipNumber}   |   Pay Period: ${slip.year}-${String(slip.month).padStart(2, '0')}   |   Issued: ${slip.issuedAt.slice(0, 10)}`);
  y -= 12;
  drawLine(45, y, 550, y);

  y -= 20;
  drawText(45, y, 'F2', 10, `Employee: ${employeeName}${employeeCode ? ` (${employeeCode})` : ''}`);
  drawText(340, y, 'F1', 9, `Department: ${departmentName}`);
  y -= 14;
  drawText(45, y, 'F1', 9, `Designation: ${designationTitle}`);
  drawText(
    300,
    y,
    'F1',
    9,
    `Payable: ${payableDays}d | LOP: ${lopDays}d | Rate: ${dailyRateText}/d (${divisor})`,
  );
  y -= 12;
  drawLine(45, y, 550, y);

  y -= 22;
  drawText(45, y, 'F2', 11, 'EARNINGS');
  drawText(435, y, 'F2', 11, 'AMOUNT');
  y -= 8;
  drawLine(45, y, 550, y);
  y -= 14;

  if (earnings.length === 0) {
    drawText(45, y, 'F1', 9, 'Gross Monthly Earnings');
    drawText(435, y, 'F1', 9, formatMinorAscii(slip.grossEarningsMinor, slip.currency));
    y -= 14;
  } else {
    for (const item of earnings.slice(0, 14)) {
      const label = `${item.name ?? item.code ?? 'Earning'}${item.notes ? ` (${item.notes})` : ''}`;
      drawText(45, y, 'F1', 9, label.slice(0, 72));
      drawText(435, y, 'F1', 9, formatMinorAscii(item.amountMinor ?? 0, slip.currency));
      y -= 14;
    }
  }
  drawLine(45, y + 4, 550, y + 4);
  y -= 6;
  drawText(45, y, 'F2', 10, 'Total Gross Earnings');
  drawText(435, y, 'F2', 10, formatMinorAscii(slip.grossEarningsMinor, slip.currency));

  y -= 26;
  drawText(45, y, 'F2', 11, 'DEDUCTIONS');
  drawText(435, y, 'F2', 11, 'AMOUNT');
  y -= 8;
  drawLine(45, y, 550, y);
  y -= 14;

  if (deductions.length === 0) {
    drawText(45, y, 'F1', 9, 'Total Deductions');
    drawText(435, y, 'F1', 9, formatMinorAscii(slip.totalDeductionsMinor, slip.currency));
    y -= 14;
  } else {
    for (const item of deductions.slice(0, 14)) {
      const label = `${item.name ?? item.code ?? 'Deduction'}${item.notes ? ` (${item.notes})` : ''}`;
      drawText(45, y, 'F1', 9, label.slice(0, 72));
      drawText(435, y, 'F1', 9, formatMinorAscii(item.amountMinor ?? 0, slip.currency));
      y -= 14;
    }
  }
  drawLine(45, y + 4, 550, y + 4);
  y -= 6;
  drawText(45, y, 'F2', 10, 'Total Deductions');
  drawText(435, y, 'F2', 10, formatMinorAscii(slip.totalDeductionsMinor, slip.currency));

  y -= 28;
  drawLine(45, y + 18, 550, y + 18);
  drawText(45, y, 'F2', 13, 'NET PAYABLE (Gross Earnings - Total Deductions)');
  drawText(435, y, 'F2', 13, formatMinorAscii(slip.netPayMinor, slip.currency));
  y -= 10;
  drawLine(45, y, 550, y);

  y -= 24;
  drawText(45, y, 'F1', 8, 'Generated electronically from frozen payroll calculation snapshot.');

  const streamContent = `${ops.join('\n')}\n`;
  const enc = new TextEncoder();
  const streamBytes = enc.encode(streamContent);

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n${streamContent}endstream\nendobj\n`,
  ];

  const header = '%PDF-1.4\n';
  const chunks: string[] = [header];
  const offsets: number[] = [];
  let byteLen = enc.encode(header).length;

  for (const obj of objects) {
    offsets.push(byteLen);
    chunks.push(obj);
    byteLen += enc.encode(obj).length;
  }

  const xrefOffset = byteLen;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    xref += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(xref, trailer);

  return enc.encode(chunks.join(''));
}
