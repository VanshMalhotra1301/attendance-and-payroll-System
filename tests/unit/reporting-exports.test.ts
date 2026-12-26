import { describe, expect, it } from 'vitest';
import type { AttendanceRecord } from '@modules/attendance/domain/attendance';
import {
  computeMonthlyAttendancePercentage,
} from '@modules/reporting/domain/analytics-calculator';
import {
  generateReportPdfBytes,
  generateReportXlsxBytes,
  serializeReportCsv,
} from '@modules/reporting/domain/tabular-export';
import { asLocalDate } from '@shared/kernel';

function rec(date: string, status: AttendanceRecord['status'], ot = 0): AttendanceRecord {
  return {
    id: `r-${date}`,
    employeeId: 'e1',
    attendanceDate: asLocalDate(date),
    shiftId: 's1',
    status,
    firstCheckInUtc: null,
    lastCheckOutUtc: null,
    workedMinutes: status === 'ABSENT' ? 0 : 480,
    breakMinutes: 60,
    lateMinutes: status === 'LATE' ? 20 : 0,
    overtimeMinutes: ot,
    isRegularized: false,
    regularizationId: null,
    leaveRequestId: null,
    notes: null,
    version: 1,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe('Phase 8 Unit: Analytics Calculations & CSV/XLSX/PDF Exporters', () => {
  it('computes monthly attendance percentage excluding holidays and weekly offs', () => {
    const sample = [
      rec('2026-12-01', 'PRESENT'),
      rec('2026-12-02', 'LATE'),
      rec('2026-12-03', 'HALF_DAY'),
      rec('2026-12-04', 'ABSENT'),
      rec('2026-12-05', 'HOLIDAY'),
      rec('2026-12-06', 'WEEKLY_OFF'),
    ];
    // Denominator = 4 working-day logs (Holiday & WeeklyOff excluded). Numerator = 1 + 1 + 0.5 + 0 = 2.5 -> 62.5%
    expect(computeMonthlyAttendancePercentage(sample)).toBe(62.5);
    expect(computeMonthlyAttendancePercentage([])).toBe(0);
  });

  it('serializes RFC-4180 CSV with BOM and neutralizes formula injection without breaking negative numbers', () => {
    const bytes = serializeReportCsv({
      title: 'Monthly Payroll Report',
      companyName: 'Bhawani Auto Parts',
      generatedAtUtc: '2026-12-17T10:00:00.000Z',
      columns: [
        { key: 'name', label: 'Employee' },
        { key: 'formulaTest', label: 'Notes' },
        { key: 'amount', label: 'Net Balance' },
      ],
      rows: [
        { name: 'Sharma, Rahul', formulaTest: '=cmd|" /C calc"!A0', amount: -250.5 },
      ],
    });
    expect(bytes[0]).toBe(0xef);
    expect(bytes[1]).toBe(0xbb);
    expect(bytes[2]).toBe(0xbf);
    const text = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
    expect(text.startsWith('\uFEFF')).toBe(true);
    expect(text).toContain('"Sharma, Rahul"');
    expect(text).toContain('"\'=cmd|"" /C calc""!A0"');
    expect(text).toContain('-250.5');
  });

  it('generates valid OpenXML XLSX ZIP package containing styled sheet XML and organisation metadata', () => {
    const bytes = generateReportXlsxBytes({
      title: 'Overtime Report',
      companyName: 'Bhawani Auto Parts Pvt. Ltd.',
      generatedAtUtc: '2026-12-17T10:00:00.000Z',
      filterSummary: 'Period=2026-12',
      columns: [
        { key: 'emp', label: 'Employee' },
        { key: 'otMins', label: 'OT Minutes' },
      ],
      rows: [{ emp: 'Rahul Sharma', otMins: 95 }],
    });

    // Verify PKZIP local file header (0x50 0x4B 0x03 0x04) & EOCD signature
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
    expect(bytes[2]).toBe(0x03);
    expect(bytes[3]).toBe(0x04);

    const rawText = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    expect(rawText).toContain('[Content_Types].xml');
    expect(rawText).toContain('xl/worksheets/sheet1.xml');
    expect(rawText).toContain('Overtime Report — Bhawani Auto Parts Pvt. Ltd.');
    expect(rawText).toContain('<t>Rahul Sharma</t>');
    expect(rawText).toContain('<v>95</v>');
  });

  it('builds valid multi-page tabular %PDF-1.4 reports for large row sets', () => {
    const rows = Array.from({ length: 35 }, (_, i) => ({
      code: `EMP-${String(i + 1).padStart(3, '0')}`,
      name: `Worker ${i + 1}`,
      worked: 480,
    }));

    const pdfBytes = generateReportPdfBytes({
      title: 'Daily & Monthly Attendance Report',
      companyName: 'Bhawani Auto Parts Pvt. Ltd.',
      generatedAtUtc: '2026-12-17T10:00:00.000Z',
      filterSummary: 'From=2026-12-01 · To=2026-12-17',
      columns: [
        { key: 'code', label: 'Emp ID' },
        { key: 'name', label: 'Employee' },
        { key: 'worked', label: 'Worked (m)' },
      ],
      rows,
      summaryPairs: [{ label: 'Total Logs', value: '35' }],
    });

    const pdfText = new TextDecoder().decode(pdfBytes);
    expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfText).toContain('/Count 2'); // 35 rows split cleanly at 26 rows per page -> 2 pages
    expect(pdfText).toContain('Page 1 of 2');
    expect(pdfText).toContain('Page 2 of 2');
    expect(pdfText).toContain('Bhawani Auto Parts Pvt. Ltd.');
    expect(pdfText.trim().endsWith('%%EOF')).toBe(true);
  });
});
