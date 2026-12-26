'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { LogIn, LogOut } from 'lucide-react';
import { Button } from '@components/ui/button';
import { useToast } from '@components/ui/toast';

export function QuickPunchButton() {
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  async function punch(punchType: 'CHECK_IN' | 'CHECK_OUT') {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/v1/attendance/punch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': `ui_${punchType}_${Date.now()}`,
        },
        body: JSON.stringify({ punchType, source: 'WEB' }),
      });
      const json = (await res.json()) as {
        data?: { attendanceDate: string; status: string };
        error?: { message: string };
      };
      if (!res.ok || !json.data) {
        const msg = json.error?.message ?? 'Punch failed.';
        setFeedback(msg);
        toast({ title: 'Punch failed', description: msg, variant: 'error' });
      } else {
        const msg = `Recorded ${punchType} for ${json.data.attendanceDate} (${json.data.status}).`;
        setFeedback(msg);
        toast({ title: 'Attendance recorded', description: msg, variant: 'success' });
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button size="sm" disabled={busy} onClick={() => punch('CHECK_IN')} className="gap-1.5">
        <LogIn className="h-3.5 w-3.5" />
        Check In Now
      </Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => punch('CHECK_OUT')} className="gap-1.5">
        <LogOut className="h-3.5 w-3.5" />
        Check Out Now
      </Button>
      {feedback && <span className="text-xs text-muted-foreground">{feedback}</span>}
    </div>
  );
}
