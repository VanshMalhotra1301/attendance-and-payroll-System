'use client';

import { useCallback, useEffect, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import type { CalendarDayDto, MonthlyAttendanceCalendarDto } from '@shared/contracts';
import { Badge } from '@components/ui/badge';
import { Button } from '@components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@components/ui/card';
import { ErrorState } from '@components/ui/error-state';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@components/ui/select';
import { TableSkeleton } from '@components/ui/skeleton';

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

function dayStatusClass(status: CalendarDayDto['status']): string {
  switch (status) {
    case 'PRESENT':
      return 'border-emerald-200 bg-emerald-50/70 text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-100';
    case 'LATE':
      return 'border-amber-300 bg-amber-50/80 text-amber-950 dark:border-amber-900/70 dark:bg-amber-950/30 dark:text-amber-100';
    case 'HALF_DAY':
      return 'border-yellow-300 bg-yellow-50/70 text-yellow-950 dark:border-yellow-900/60 dark:bg-yellow-950/25 dark:text-yellow-100';
    case 'ABSENT':
      return 'border-rose-200 bg-rose-50/80 text-rose-950 dark:border-rose-900/70 dark:bg-rose-950/30 dark:text-rose-100';
    case 'ON_LEAVE':
      return 'border-blue-200 bg-blue-50/80 text-blue-950 dark:border-blue-900/70 dark:bg-blue-950/30 dark:text-blue-100';
    case 'HOLIDAY':
      return 'border-purple-200 bg-purple-50/70 text-purple-950 dark:border-purple-900/60 dark:bg-purple-950/30 dark:text-purple-100';
    case 'WEEKLY_OFF':
      return 'border-border bg-muted/50 text-muted-foreground';
    case 'MISSED_PUNCH':
      return 'border-orange-300 bg-orange-50/80 text-orange-950 dark:border-orange-900/60 dark:bg-orange-950/30 dark:text-orange-100';
    default:
      return 'border-border/70 bg-card text-muted-foreground';
  }
}

export function formatAttendanceStatusLabel(status: string): string {
  switch (status) {
    case 'ON_LEAVE':
      return 'LEAVE';
    case 'HALF_DAY':
      return 'HALF DAY';
    case 'WEEKLY_OFF':
      return 'WEEKLY OFF';
    case 'MISSED_PUNCH':
      return 'MISSED PUNCH';
    default:
      return status;
  }
}

export interface MonthlyAttendanceCalendarProps {
  initialYear?: number;
  initialMonth?: number;
  employeeOptions?: readonly { id: string; fullName: string; employeeCode: string }[];
  defaultEmployeeId?: string;
  refreshSignal?: number;
}

export function MonthlyAttendanceCalendar({
  initialYear = 2026,
  initialMonth = 12,
  employeeOptions,
  defaultEmployeeId,
  refreshSignal = 0,
}: MonthlyAttendanceCalendarProps) {
  const [year, setYear] = useState(initialYear);
  const [month, setMonth] = useState(initialMonth);
  const [employeeId, setEmployeeId] = useState<string | undefined>(
    defaultEmployeeId ?? employeeOptions?.[0]?.id,
  );
  const [calendar, setCalendar] = useState<MonthlyAttendanceCalendarDto | null>(null);
  const [selectedDay, setSelectedDay] = useState<CalendarDayDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadCalendar = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        year: String(year),
        month: String(month),
      });
      if (employeeId) {
        qs.set('employeeId', employeeId);
      }
      const res = await fetch(`/api/v1/attendance/calendar?${qs.toString()}`);
      const json = (await res.json()) as {
        data?: MonthlyAttendanceCalendarDto;
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        setError(json.error?.message ?? 'Could not load monthly attendance calendar.');
        return;
      }
      setCalendar(json.data);
      const firstMeaningful =
        json.data.days.find((d) => d.recordId !== null) ?? json.data.days[0] ?? null;
      setSelectedDay(firstMeaningful);
    } catch {
      setError('Network error loading monthly calendar.');
    } finally {
      setLoading(false);
    }
  }, [year, month, employeeId]);

  useEffect(() => {
    void loadCalendar();
  }, [loadCalendar, refreshSignal]);

  function stepMonth(delta: number) {
    let nextMonth = month + delta;
    let nextYear = year;
    if (nextMonth < 1) {
      nextMonth = 12;
      nextYear--;
    } else if (nextMonth > 12) {
      nextMonth = 1;
      nextYear++;
    }
    setYear(nextYear);
    setMonth(nextMonth);
  }

  const leadingEmptyCells = calendar?.days[0] ? calendar.days[0].dayOfWeek : 0;

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-primary" />
              <CardTitle>
                Monthly Calendar · {MONTH_NAMES[month - 1]} {year}
              </CardTitle>
            </div>
            <CardDescription>
              {calendar
                ? `${calendar.employeeName} · Evaluated in timezone ${calendar.timezone}`
                : 'Calendar view with holidays, weekly offs, late arrival & overtime.'}
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {employeeOptions && employeeOptions.length > 0 && (
              <Select
                value={employeeId ?? ''}
                onValueChange={(val) => setEmployeeId(val)}
              >
                <SelectTrigger className="h-8 w-52 text-xs">
                  <SelectValue placeholder="Select employee" />
                </SelectTrigger>
                <SelectContent>
                  {employeeOptions.map((emp) => (
                    <SelectItem key={emp.id} value={emp.id}>
                      {emp.employeeCode} · {emp.fullName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Button variant="outline" size="sm" onClick={() => stepMonth(-1)}>
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <span className="min-w-28 text-center text-xs font-medium tabular-nums">
              {MONTH_NAMES[month - 1]?.slice(0, 3)} {year}
            </span>
            <Button variant="outline" size="sm" onClick={() => stepMonth(1)}>
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        {loading ? (
          <TableSkeleton rows={4} cols={7} />
        ) : error ? (
          <ErrorState message={error} onRetry={() => void loadCalendar()} />
        ) : calendar ? (
          <>
            <div className="flex flex-wrap gap-2 text-xs">
              <Badge variant="success">Present: {calendar.summary.present}</Badge>
              <Badge variant="warning">Late: {calendar.summary.late}</Badge>
              <Badge variant="secondary">Half Day: {calendar.summary.halfDay}</Badge>
              <Badge variant="destructive">Absent: {calendar.summary.absent}</Badge>
              <Badge variant="outline">Leave: {calendar.summary.onLeave}</Badge>
              <Badge variant="outline">Holiday: {calendar.summary.holiday}</Badge>
              <Badge variant="outline">Weekly Off: {calendar.summary.weeklyOff}</Badge>
              <Badge variant="outline" className="tabular-nums">
                Worked: {Math.round((calendar.summary.totalWorkedMinutes / 60) * 10) / 10}h · OT:{' '}
                {calendar.summary.totalOvertimeMinutes}m
              </Badge>
            </div>

            <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-medium text-muted-foreground">
              {WEEKDAY_LABELS.map((w) => (
                <div key={w} className="py-1">
                  {w}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1.5">
              {Array.from({ length: leadingEmptyCells }).map((_, idx) => (
                <div key={`pad-${idx}`} className="h-16 rounded-md border border-transparent" />
              ))}
              {calendar.days.map((day) => {
                const isSelected = selectedDay?.date === day.date;
                return (
                  <button
                    key={day.date}
                    type="button"
                    onClick={() => setSelectedDay(day)}
                    className={`flex h-16 flex-col justify-between rounded-md border p-1.5 text-left transition hover:border-primary ${dayStatusClass(
                      day.status,
                    )} ${isSelected ? 'ring-2 ring-primary ring-offset-1' : ''}`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold tabular-nums">{day.dayOfMonth}</span>
                      {day.overtimeMinutes > 0 && (
                        <span className="text-[10px] font-medium">+{day.overtimeMinutes}m OT</span>
                      )}
                    </div>
                    <div className="truncate text-[10px] font-medium">
                      {day.holidayName
                        ? day.holidayName
                        : day.status === 'UNMARKED'
                          ? '—'
                          : formatAttendanceStatusLabel(day.status)}
                    </div>
                    <div className="truncate text-[10px] opacity-80 tabular-nums">
                      {day.workedMinutes > 0
                        ? `${Math.floor(day.workedMinutes / 60)}h ${day.workedMinutes % 60}m`
                        : day.lateMinutes > 0
                          ? `${day.lateMinutes}m late`
                          : ''}
                    </div>
                  </button>
                );
              })}
            </div>

            {selectedDay && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs">
                <div className="space-y-0.5">
                  <div className="font-semibold">
                    {selectedDay.date} · {formatAttendanceStatusLabel(selectedDay.status)}
                    {selectedDay.holidayName ? ` (${selectedDay.holidayName})` : ''}
                  </div>
                  <div className="text-muted-foreground tabular-nums">
                    Worked: {selectedDay.workedMinutes}m · Late: {selectedDay.lateMinutes}m · Overtime:{' '}
                    {selectedDay.overtimeMinutes}m
                    {selectedDay.isRegularized ? ' · Regularized' : ''}
                  </div>
                </div>
                {selectedDay.source && (
                  <Badge variant="outline" className="font-mono text-[10px]">
                    Source: {selectedDay.source}
                  </Badge>
                )}
              </div>
            )}
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}
