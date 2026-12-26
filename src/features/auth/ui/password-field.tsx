'use client';

import { useState, type InputHTMLAttributes } from 'react';
import { Check, Eye, EyeOff, X } from 'lucide-react';
import { evaluatePasswordStrength } from '@shared/security/password-policy';
import { cn } from '@/lib/utils';
import { Input } from '@components/ui/input';

export interface PasswordInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> {
  id: string;
}

export function PasswordInput({ className, ...props }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);

  return (
    <div className="relative">
      <Input
        {...props}
        type={visible ? 'text' : 'password'}
        className={cn('pr-10', className)}
      />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-label={visible ? 'Hide password' : 'Show password'}
        tabIndex={-1}
        className="absolute inset-y-0 right-0 flex items-center px-3 text-muted-foreground hover:text-foreground"
      >
        {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

export function PasswordStrengthMeter({
  password,
  minLength = 10,
}: {
  password: string;
  minLength?: number;
}) {
  if (!password) return null;
  const result = evaluatePasswordStrength(password, minLength);

  const barColor =
    result.score >= 4
      ? 'bg-emerald-500'
      : result.score === 3
        ? 'bg-blue-500'
        : result.score === 2
          ? 'bg-amber-500'
          : 'bg-red-500';

  return (
    <div className="space-y-1.5 rounded-md border bg-muted/30 p-2.5 text-[11px]">
      <div className="flex items-center justify-between">
        <span className="text-muted-foreground">Password Strength</span>
        <span className="font-semibold text-foreground">{result.label}</span>
      </div>
      <div className="grid grid-cols-4 gap-1">
        {[1, 2, 3, 4].map((step) => (
          <div
            key={step}
            className={cn(
              'h-1.5 rounded-full transition-colors',
              result.score >= step ? barColor : 'bg-muted',
            )}
          />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-x-2 gap-y-1 pt-0.5 text-[10px]">
        <CheckItem ok={result.checks.minLength} label={`Min ${minLength} chars`} />
        <CheckItem ok={result.checks.hasUpper} label="Uppercase (A-Z)" />
        <CheckItem ok={result.checks.hasLower} label="Lowercase (a-z)" />
        <CheckItem ok={result.checks.hasDigit} label="Number (0-9)" />
        <CheckItem ok={result.checks.hasSymbol} label="Symbol (!@#$)" />
      </div>
    </div>
  );
}

function CheckItem({ ok, label }: { ok: boolean; label: string }) {
  return (
    <div className={cn('flex items-center gap-1', ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground')}>
      {ok ? <Check className="h-3 w-3 shrink-0" /> : <X className="h-3 w-3 shrink-0 opacity-60" />}
      <span>{label}</span>
    </div>
  );
}
