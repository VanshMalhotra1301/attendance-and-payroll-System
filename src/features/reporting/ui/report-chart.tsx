'use client';

import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ReportChartPointDto } from '@shared/contracts';
import { Card, CardContent, CardHeader, CardTitle } from '@components/ui/card';

export interface ReportChartCardProps {
  title: string;
  primaryLabel: string;
  secondaryLabel?: string;
  series: readonly ReportChartPointDto[];
}

export function ReportChartCard({
  title,
  primaryLabel,
  secondaryLabel,
  series,
}: ReportChartCardProps) {
  if (series.length === 0) return null;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm">{title}</CardTitle>
      </CardHeader>
      <CardContent className="h-60">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={[...series]} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" strokeOpacity={0.25} />
            <XAxis dataKey="label" tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} />
            <Tooltip
              contentStyle={{
                backgroundColor: 'var(--card, #ffffff)',
                borderColor: 'var(--border, #e2e8f0)',
                fontSize: '12px',
              }}
            />
            <Legend wrapperStyle={{ fontSize: '11px' }} />
            <Bar dataKey="primary" name={primaryLabel} fill="#2563eb" radius={[3, 3, 0, 0]} />
            {secondaryLabel && (
              <Bar dataKey="secondary" name={secondaryLabel} fill="#10b981" radius={[3, 3, 0, 0]} />
            )}
          </BarChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}
