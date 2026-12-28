'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  RefreshCw,
  Search,
} from 'lucide-react';
import type { EmployeeDto, ReportColumnDto, ReportRowDto, ReportTableResultDto, ReportType } from '@shared/contracts';
import { downloadAuthenticatedFile } from '@/lib/tab-session';
import { Badge } from '@components/ui/badge';
import { Button } from '@components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@components/ui/card';
import { EmptyState } from '@components/ui/empty-state';
import { ErrorState } from '@components/ui/error-state';
import { Input } from '@components/ui/input';
import { Label } from '@components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@components/ui/select';
import { TableSkeleton } from '@components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@components/ui/table';

const DynamicReportChartCard = dynamic(
  () => import('./report-chart').then((m) => m.ReportChartCard),
  { ssr: false, loading: () => <TableSkeleton rows={2} cols={4} /> },
);

const MemoReportRow = memo(function MemoReportRow({
  row,
  columns,
}: {
  row: ReportRowDto;
  columns: readonly ReportColumnDto[];
}) {
  return (
    <TableRow>
      {columns.map((col) => {
        const raw = row.cells[col.key];
        const formatted =
          typeof raw === 'boolean'
            ? raw
              ? 'Yes'
              : 'No'
            : raw === null || raw === undefined
              ? '—'
              : String(raw);
        return (
          <TableCell
            key={col.key}
            className={`text-xs ${col.align === 'right' ? 'text-right tabular-nums' : ''}`}
          >
            {formatted}
          </TableCell>
        );
      })}
    </TableRow>
  );
});

export const REPORT_CATALOG: ReadonlyArray<{
  readonly type: ReportType;
  readonly slug: string;
  readonly shortLabel: string;
  readonly group: 'employee' | 'payroll';
}> = [
  { type: 'DAILY_MONTHLY_ATTENDANCE', slug: 'daily-monthly-attendance', shortLabel: 'Daily & Monthly Attendance', group: 'employee' },
  { type: 'EMPLOYEE_ATTENDANCE', slug: 'employee-attendance', shortLabel: 'Employee Attendance', group: 'employee' },
  { type: 'EMPLOYEE_DIRECTORY', slug: 'employee-directory', shortLabel: 'Employee Directory Export', group: 'employee' },
  { type: 'LEAVE_SUMMARY', slug: 'leave-summary', shortLabel: 'Leave Summary', group: 'employee' },
  { type: 'MONTHLY_PAYROLL', slug: 'monthly-payroll', shortLabel: 'Monthly Payroll (Fixed 30d)', group: 'payroll' },
  { type: 'SALARY_LEDGER', slug: 'salary-ledger', shortLabel: 'Salary Ledger (Consolidated)', group: 'payroll' },
  { type: 'SALARY_PAYMENTS', slug: 'salary-payments', shortLabel: 'Salary Payments', group: 'payroll' },
  { type: 'ADVANCES', slug: 'advances', shortLabel: 'Advances', group: 'payroll' },
  { type: 'SALARY_HISTORY', slug: 'salary-history', shortLabel: 'Salary History', group: 'payroll' },
];

export interface ReportsExplorerProps {
  initialReport: ReportTableResultDto;
  employees: readonly EmployeeDto[];
  canReadEmployeeReports?: boolean;
  canReadPayrollReports?: boolean;
  canExport?: boolean;
}

export function ReportsExplorer({
  initialReport,
  employees,
  canReadEmployeeReports = true,
  canReadPayrollReports = true,
  canExport = true,
}: ReportsExplorerProps) {
  const visibleCatalog = REPORT_CATALOG.filter(
    (item) =>
      (item.group === 'employee' && canReadEmployeeReports) ||
      (item.group === 'payroll' && canReadPayrollReports),
  );
  const [report, setReport] = useState<ReportTableResultDto>(initialReport);
  const [activeType, setActiveType] = useState<ReportType>(initialReport.reportType);
  const [fromDate, setFromDate] = useState(initialReport.appliedFilters.fromDate ?? '');
  const [toDate, setToDate] = useState(initialReport.appliedFilters.toDate ?? '');
  const [employeeId, setEmployeeId] = useState(initialReport.appliedFilters.employeeId ?? 'ALL');
  const [search, setSearch] = useState(initialReport.appliedFilters.search ?? '');
  const [year, setYear] = useState(initialReport.appliedFilters.year ? String(initialReport.appliedFilters.year) : '');
  const [month, setMonth] = useState(initialReport.appliedFilters.month ? String(initialReport.appliedFilters.month) : 'ALL');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchMountedRef = useRef(false);

  const buildQueryParams = useCallback(
    (overrides?: { page?: number; pageSize?: number }) => {
      const qs = new URLSearchParams();
      if (fromDate) qs.set('fromDate', fromDate);
      if (toDate) qs.set('toDate', toDate);
      if (employeeId !== 'ALL') qs.set('employeeId', employeeId);
      if (search.trim()) qs.set('search', search.trim());
      if (year.trim()) qs.set('year', year.trim());
      if (month !== 'ALL') qs.set('month', month);
      qs.set('page', String(overrides?.page ?? report.page));
      qs.set('pageSize', String(overrides?.pageSize ?? report.pageSize));
      return qs;
    },
    [fromDate, toDate, employeeId, search, year, month, report.page, report.pageSize],
  );

  const fetchReport = useCallback(
    async (nextType: ReportType, overrides?: { page?: number; pageSize?: number }) => {
      setLoading(true);
      setError(null);
      try {
        const qs = buildQueryParams({ page: overrides?.page ?? 1, pageSize: overrides?.pageSize });
        const res = await fetch(`/api/v1/reports/${nextType}?${qs.toString()}`);
        const json = (await res.json()) as {
          data?: ReportTableResultDto;
          error?: { message: string };
        };
        if (!res.ok || !json.data) {
          setError(json.error?.message ?? 'Failed to load report.');
          return;
        }
        setReport(json.data);
      } catch {
        setError('Network error while generating report.');
      } finally {
        setLoading(false);
      }
    },
    [buildQueryParams],
  );

  const selectReportType = (nextType: ReportType) => {
    setActiveType(nextType);
    void fetchReport(nextType, { page: 1 });
  };

  // Debounce search text queries to prevent redundant API traffic while typing.
  useEffect(() => {
    if (!searchMountedRef.current) {
      searchMountedRef.current = true;
      return;
    }
    const timer = setTimeout(() => {
      void fetchReport(activeType, { page: 1 });
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  function exportHref(format: 'csv' | 'xlsx' | 'pdf'): string {
    const qs = buildQueryParams({ page: 1, pageSize: 100 });
    qs.set('format', format);
    return `/api/v1/reports/${activeType}/export?${qs.toString()}`;
  }

  return (
    <div className="space-y-6">
      {/* Top Breadcrumb + Catalog Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="outline" size="sm" asChild className="gap-1.5">
          <Link href="/admin">
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Admin Analytics
          </Link>
        </Button>

        {canExport && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() =>
                void downloadAuthenticatedFile(exportHref('csv'), `${activeType.toLowerCase()}.csv`)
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
                void downloadAuthenticatedFile(exportHref('xlsx'), `${activeType.toLowerCase()}.xlsx`)
              }
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Export XLSX
            </Button>
            <Button
              size="sm"
              className="gap-1.5"
              onClick={() =>
                void downloadAuthenticatedFile(exportHref('pdf'), `${activeType.toLowerCase()}.pdf`)
              }
            >
              <FileText className="h-3.5 w-3.5" />
              Export PDF
            </Button>
          </div>
        )}
      </div>

      {/* Report Switcher */}
      <div className="flex flex-wrap gap-1.5">
        {visibleCatalog.map((item) => (
          <Button
            key={item.type}
            type="button"
            size="sm"
            variant={activeType === item.type ? 'default' : 'outline'}
            onClick={() => selectReportType(item.type)}
            className="text-xs"
          >
            {item.shortLabel}
          </Button>
        ))}
      </div>

      {/* Filters Card */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <CardTitle>{report.title}</CardTitle>
              <CardDescription>{report.description}</CardDescription>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {report.summary.map((s) => (
                <Badge key={s.label} variant="secondary" className="tabular-nums text-xs">
                  {s.label}: <span className="ml-1 font-semibold">{s.value}</span>
                </Badge>
              ))}
            </div>
          </div>

          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
            <div className="space-y-1">
              <Label className="text-[11px]">From Date</Label>
              <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-8 text-xs" />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">To Date</Label>
              <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-8 text-xs" />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">Year / Month</Label>
              <div className="flex gap-1">
                <Input
                  type="number"
                  placeholder="Year"
                  value={year}
                  onChange={(e) => setYear(e.target.value)}
                  className="h-8 w-20 text-xs"
                />
                <Select value={month} onValueChange={setMonth}>
                  <SelectTrigger className="h-8 flex-1 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ALL">All Mo</SelectItem>
                    {Array.from({ length: 12 }, (_, idx) => (
                      <SelectItem key={idx + 1} value={String(idx + 1)}>
                        {String(idx + 1).padStart(2, '0')}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">Employee</Label>
              <Select value={employeeId} onValueChange={setEmployeeId}>
                <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Employees</SelectItem>
                  {employees.map((e) => (
                    <SelectItem key={e.id} value={e.id}>
                      {e.employeeCode} · {e.fullName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">Search</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  placeholder="Name, ID, ref..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="h-8 pl-7 text-xs"
                />
              </div>
            </div>
            <div className="flex items-end gap-1.5">
              <Button
                type="button"
                size="sm"
                onClick={() => void fetchReport(activeType, { page: 1 })}
                className="h-8 flex-1 gap-1"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Run
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setFromDate('');
                  setToDate('');
                  setEmployeeId('ALL');
                  setSearch('');
                  setYear('');
                  setMonth('ALL');
                }}
                className="h-8 text-xs"
              >
                Reset
              </Button>
            </div>
          </div>
        </CardHeader>
      </Card>

      {/* Lazy-Loaded Report Visualization */}
      {report.chartSeries.length > 0 && (
        <DynamicReportChartCard
          title={report.chartTitle}
          primaryLabel={report.chartPrimaryLabel}
          secondaryLabel={report.chartSecondaryLabel}
          series={report.chartSeries}
        />
      )}

      {/* Paginated Report Data Table */}
      <Card>
        <CardContent className="space-y-4 pt-6">
          {loading ? (
            <TableSkeleton rows={5} cols={report.columns.length} />
          ) : error ? (
            <ErrorState message={error} onRetry={() => void fetchReport(activeType)} />
          ) : report.rows.length === 0 ? (
            <EmptyState
              title="No matching rows found"
              description="Adjust date range, employee filter, or search text and click Run."
            />
          ) : (
            <>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      {report.columns.map((col) => (
                        <TableHead
                          key={col.key}
                          className={col.align === 'right' ? 'text-right' : undefined}
                        >
                          {col.label}
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.rows.map((row) => (
                      <MemoReportRow key={row.id} row={row} columns={report.columns} />
                    ))}
                  </TableBody>
                </Table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-xs text-muted-foreground">
                <span>
                  Showing page {report.page} of {report.totalPages} ({report.totalItems} total rows) ·{' '}
                  {report.organisationName}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={report.page <= 1}
                    onClick={() => void fetchReport(activeType, { page: report.page - 1 })}
                    className="gap-1"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={report.page >= report.totalPages}
                    onClick={() => void fetchReport(activeType, { page: report.page + 1 })}
                    className="gap-1"
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
