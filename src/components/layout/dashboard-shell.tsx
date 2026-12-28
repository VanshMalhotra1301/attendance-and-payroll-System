'use client';

import { useState, type MouseEvent, type ReactNode } from 'react';
import Link from 'next/link';
import {
  Building2,
  CalendarClock,
  CheckSquare,
  ClipboardList,
  FileSpreadsheet,
  LayoutDashboard,
  LockKeyhole,
  LogOut,
  Menu,
  Shield,
  Sliders,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type { ActorSessionDto } from '@shared/contracts';
import { clearStoredTabToken } from '@/lib/tab-session';
import { cn } from '@/lib/utils';
import { Badge } from '@components/ui/badge';
import { Button } from '@components/ui/button';
import { ThemeToggle } from './theme-toggle';

export type SidebarIconName =
  | 'dashboard'
  | 'users'
  | 'attendance'
  | 'leave'
  | 'payroll'
  | 'reports'
  | 'audit'
  | 'shield'
  | 'settings'
  | 'company';

export interface SidebarNavItem {
  readonly id: string;
  readonly label: string;
  readonly href: string;
  readonly icon: SidebarIconName;
  readonly onClick?: () => void;
}

const ICONS: Record<SidebarIconName, typeof LayoutDashboard> = {
  dashboard: LayoutDashboard,
  users: Users,
  attendance: CalendarClock,
  leave: CheckSquare,
  payroll: Wallet,
  reports: FileSpreadsheet,
  audit: ClipboardList,
  shield: Shield,
  settings: Sliders,
  company: Building2,
};

const ROLE_LABELS: Record<ActorSessionDto['role'], string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  EMPLOYEE: 'Employee',
};

export interface DashboardShellProps {
  actor: ActorSessionDto;
  title: string;
  subtitle?: string;
  navItems: readonly SidebarNavItem[];
  activeNavId: string;
  headerActions?: ReactNode;
  isNavigating?: boolean;
  onNavigate?: (href: string, event: MouseEvent<HTMLAnchorElement>) => void;
  children: ReactNode;
}

export function DashboardShell({
  actor,
  title,
  subtitle,
  navItems,
  activeNavId,
  headerActions,
  isNavigating = false,
  onNavigate,
  children,
}: DashboardShellProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch('/api/v1/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
      });
    } finally {
      clearStoredTabToken();
      window.location.assign('/login');
    }
  }

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="border-b px-4 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
            <Building2 className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-bold text-foreground">
              {actor.organisationName}
            </div>
          </div>
        </div>
        <div className="mt-2.5 flex items-center gap-1.5">
          <Badge variant="default" className="text-[10px]">
            {ROLE_LABELS[actor.role]}
          </Badge>
        </div>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {navItems.map((item) => {
          const Icon = ICONS[item.icon] ?? LayoutDashboard;
          const active = item.id === activeNavId;
          return (
            <Link
              key={item.id}
              href={item.href}
              prefetch={true}
              onClick={(e) => {
                setMobileNavOpen(false);
                onNavigate?.(item.href, e);
                item.onClick?.();
              }}
              className={cn(
                'flex items-center gap-2.5 rounded-md px-3 py-2 text-xs font-medium transition-colors',
                active
                  ? 'bg-primary text-primary-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="border-t p-3 space-y-2">
        {actor.employeeId && (
          <Link
            href="/employee"
            prefetch={true}
            onClick={(e) => {
              setMobileNavOpen(false);
              onNavigate?.('/employee', e);
            }}
            className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground hover:text-foreground"
          >
            <UserCheck className="h-3.5 w-3.5 text-primary" />
            <span className="truncate">Employee Self-Service</span>
          </Link>
        )}
        <Link
          href="/account"
          prefetch={true}
          onClick={(e) => {
            setMobileNavOpen(false);
            onNavigate?.('/account', e);
          }}
          className={cn(
            'flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs transition-colors',
            activeNavId === 'account'
              ? 'border-primary bg-primary/10 font-medium text-primary'
              : 'bg-muted/40 text-muted-foreground hover:text-foreground',
          )}
        >
          <span className="flex items-center gap-2 truncate">
            <LockKeyhole className="h-3.5 w-3.5 shrink-0 text-primary" />
            <span className="truncate">Profile &amp; Security</span>
          </span>
          {actor.mfaEnabled && (
            <Badge variant="success" className="px-1.5 py-0 text-[9px]">
              MFA
            </Badge>
          )}
        </Link>
        <div className="flex items-center gap-2 px-2 py-1 text-xs">
          {actor.profileImageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={actor.profileImageUrl}
              alt={actor.fullName}
              width={28}
              height={28}
              loading="lazy"
              decoding="async"
              className="h-7 w-7 shrink-0 rounded-full object-cover border"
            />
          ) : null}
          <div className="min-w-0">
            <div className="truncate font-semibold text-foreground">{actor.fullName}</div>
            <div className="truncate text-[11px] text-muted-foreground">{actor.email}</div>
          </div>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void handleLogout()}
          disabled={loggingOut}
          className="w-full justify-start gap-2 text-xs"
        >
          <LogOut className="h-3.5 w-3.5" />
          {loggingOut ? 'Signing Out...' : 'Sign Out'}
        </Button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-background">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r bg-card lg:block">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/50"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 h-full w-64 border-r bg-card">
            <button
              type="button"
              onClick={() => setMobileNavOpen(false)}
              className="absolute right-3 top-3 rounded-md p-1 text-muted-foreground hover:text-foreground"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b bg-background/95 backdrop-blur">
          <div className="flex min-h-16 flex-wrap items-center justify-between gap-3 px-4 py-3 lg:px-8">
            <div className="flex items-center gap-3">
              <Button
                variant="outline"
                size="sm"
                className="lg:hidden"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open menu"
              >
                <Menu className="h-4 w-4" />
              </Button>
              <div>
                <h1 className="text-base font-bold tracking-tight text-foreground sm:text-lg">
                  {title}
                </h1>
                {subtitle && (
                  <p className="text-xs text-muted-foreground">{subtitle}</p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {headerActions}
              <ThemeToggle />
              <div className="hidden items-center gap-2 rounded-md border px-2.5 py-1 text-xs sm:flex">
                <span className="font-medium text-foreground">{actor.fullName}</span>
                <Badge variant="secondary" className="text-[10px]">
                  {ROLE_LABELS[actor.role]}
                </Badge>
              </div>
            </div>
          </div>
          {isNavigating && (
            <div className="h-0.5 w-full overflow-hidden bg-primary/15" aria-hidden="true">
              <div className="animate-nav-progress h-full w-1/3 bg-primary" />
            </div>
          )}
        </header>

        <main className="flex-1 p-4 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
