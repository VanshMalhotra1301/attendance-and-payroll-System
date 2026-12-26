'use client';

import { useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import type { ActivityLogDto, AuditModule, PaginationMeta } from '@shared/contracts';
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

const MODULES: readonly AuditModule[] = [
  'AUTH',
  'ORGANISATION',
  'USERS',
  'EMPLOYEES',
  'ATTENDANCE',
  'LEAVES',
  'PAYROLL',
  'PAYMENTS',
  'REPORTS',
  'SECURITY',
];

export interface AuditActorOption {
  readonly id: string;
  readonly fullName: string;
  readonly email: string;
  readonly role: string;
}

export interface AuditLogsExplorerProps {
  initialLogs: readonly ActivityLogDto[];
  initialPagination: PaginationMeta;
  userOptions: readonly AuditActorOption[];
}

export function AuditLogsExplorer({
  initialLogs,
  initialPagination,
  userOptions,
}: AuditLogsExplorerProps) {
  const [logs, setLogs] = useState<ActivityLogDto[]>(() => [...initialLogs]);
  const [pagination, setPagination] = useState<PaginationMeta>(initialPagination);
  const [moduleFilter, setModuleFilter] = useState<string>('ALL');
  const [actorFilter, setActorFilter] = useState<string>('ALL');
  const [actionFilter, setActionFilter] = useState<string>('');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [search, setSearch] = useState<string>('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function fetchLogs(page = 1) {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      qs.set('page', String(page));
      qs.set('pageSize', String(pagination.pageSize || 50));
      if (moduleFilter !== 'ALL') qs.set('module', moduleFilter);
      if (actorFilter !== 'ALL') qs.set('actorUserId', actorFilter);
      if (actionFilter.trim()) qs.set('action', actionFilter.trim());
      if (fromDate) qs.set('fromDate', fromDate);
      if (toDate) qs.set('toDate', toDate);
      if (search.trim()) qs.set('search', search.trim());

      const res = await fetch(`/api/v1/audit-logs?${qs.toString()}`);
      const json = (await res.json()) as {
        data?: ActivityLogDto[];
        meta?: { pagination?: PaginationMeta };
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        setError(json.error?.message ?? 'Failed to fetch audit logs.');
        return;
      }
      setLogs(json.data);
      if (json.meta?.pagination) {
        setPagination(json.meta.pagination);
      }
    } catch {
      setError('Network error while querying append-only audit log archive.');
    } finally {
      setLoading(false);
    }
  }

  function resetFilters() {
    setModuleFilter('ALL');
    setActorFilter('ALL');
    setActionFilter('');
    setFromDate('');
    setToDate('');
    setSearch('');
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-primary" />
                <CardTitle>Append-Only Audit Trail</CardTitle>
              </div>
              <CardDescription>
                Filter activity across employees, attendance, payroll, and security events.
              </CardDescription>
            </div>
            <Badge variant="success">Immutable Append-Only</Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <div className="space-y-1">
              <Label className="text-xs">Module</Label>
              <Select value={moduleFilter} onValueChange={setModuleFilter}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Modules</SelectItem>
                  {MODULES.map((mod) => (
                    <SelectItem key={mod} value={mod}>
                      {mod}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Performed By</Label>
              <Select value={actorFilter} onValueChange={setActorFilter}>
                <SelectTrigger className="h-8 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Users</SelectItem>
                  {userOptions.map((u) => (
                    <SelectItem key={u.id} value={u.id}>
                      {u.fullName} ({u.role})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Action Keyword</Label>
              <Input
                value={actionFilter}
                onChange={(e) => setActionFilter(e.target.value)}
                placeholder="e.g. SALARY_REVISION"
                className="h-8 text-xs font-mono"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs">From Date</Label>
              <Input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs">To Date</Label>
              <Input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="h-8 text-xs"
              />
            </div>

            <div className="space-y-1">
              <Label className="text-xs">Record / Text Search</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Entity ID, email, payload..."
                  className="h-8 pl-7 text-xs"
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => void fetchLogs(1)} disabled={loading} className="gap-1.5">
              <RefreshCw className="h-3.5 w-3.5" />
              Apply Filters
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                resetFilters();
              }}
            >
              Clear Fields
            </Button>
            <span className="ml-auto text-xs text-muted-foreground tabular-nums">
              {pagination.totalItems} audit events recorded
            </span>
          </div>

          {loading ? (
            <TableSkeleton rows={6} cols={6} />
          ) : error ? (
            <ErrorState message={error} onRetry={() => void fetchLogs(pagination.page)} />
          ) : logs.length === 0 ? (
            <EmptyState
              title="No matching audit entries"
              description="Adjust module, actor, date range, or keyword filters."
            />
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Timestamp (UTC)</TableHead>
                    <TableHead>Module</TableHead>
                    <TableHead>Actor</TableHead>
                    <TableHead>Action</TableHead>
                    <TableHead>Entity &amp; Record ID</TableHead>
                    <TableHead className="text-right">Before / After</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {logs.map((log) => {
                    const isExpanded = expandedId === log.id;
                    return (
                      <TableRow key={log.id} className="align-top">
                        <TableCell className="whitespace-nowrap font-mono text-[11px] text-muted-foreground tabular-nums">
                          {log.occurredAt.slice(0, 19).replace('T', ' ')}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="text-[10px]">
                            {log.module}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs">
                          <div className="font-medium text-foreground">
                            {log.actorName ?? log.actorUserId ?? 'System'}
                          </div>
                          <div className="text-[10px] text-muted-foreground">{log.actorRole}</div>
                        </TableCell>
                        <TableCell className="font-mono text-xs font-medium text-foreground">
                          {log.action}
                        </TableCell>
                        <TableCell className="text-xs">
                          <div>{log.entityType}</div>
                          {log.entityId && (
                            <div className="font-mono text-[10px] text-muted-foreground">
                              {log.entityId}
                            </div>
                          )}
                        </TableCell>
                        <TableCell className="text-right">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => setExpandedId(isExpanded ? null : log.id)}
                            className="h-7 gap-1 text-xs"
                          >
                            {isExpanded ? (
                              <>
                                Hide Diff <ChevronUp className="h-3 w-3" />
                              </>
                            ) : (
                              <>
                                Inspect <ChevronDown className="h-3 w-3" />
                              </>
                            )}
                          </Button>
                          {isExpanded && (
                            <div className="mt-2 grid gap-2 rounded-md border bg-muted/40 p-2.5 text-left font-mono text-[11px]">
                              <div>
                                <div className="font-semibold text-muted-foreground">Before:</div>
                                <pre className="whitespace-pre-wrap break-all">
                                  {JSON.stringify(log.beforeJson, null, 2)}
                                </pre>
                              </div>
                              <div>
                                <div className="font-semibold text-muted-foreground">After:</div>
                                <pre className="whitespace-pre-wrap break-all">
                                  {JSON.stringify(log.afterJson, null, 2)}
                                </pre>
                              </div>
                              <div className="text-[10px] text-muted-foreground">
                                Request ID: {log.requestId} · IP: {log.ipAddress ?? 'local'}
                              </div>
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>

              <div className="flex items-center justify-between border-t pt-3 text-xs text-muted-foreground">
                <span>
                  Page {pagination.page} of {pagination.totalPages}
                </span>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pagination.page <= 1}
                    onClick={() => void fetchLogs(pagination.page - 1)}
                    className="gap-1"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Previous
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pagination.page >= pagination.totalPages}
                    onClick={() => void fetchLogs(pagination.page + 1)}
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
