import type { ReactNode } from 'react';
import { Building2 } from 'lucide-react';
import { ThemeToggle } from './theme-toggle';

export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-background">
      <header className="flex h-14 items-center justify-between border-b px-4 sm:px-6">
        <div className="flex items-center gap-2 font-semibold tracking-tight text-foreground">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Building2 className="h-4 w-4" />
          </div>
          <span className="text-sm font-bold">Bhawani Auto Parts</span>
        </div>
        <ThemeToggle />
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-10">{children}</main>

      <footer className="py-4 text-center text-xs text-muted-foreground">
        © 2026 Bhawani Auto Parts
      </footer>
    </div>
  );
}
