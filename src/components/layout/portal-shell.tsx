'use client';

import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import type { ActorSessionDto } from '@shared/contracts';
import { hasAnyPermission, hasPermission } from '@shared/kernel';
import { isManagementRole } from '@shared/security/permissions';
import { clearStoredTabToken, getStoredTabToken } from '@/lib/tab-session';
import { DashboardShell, type SidebarNavItem } from './dashboard-shell';

interface HeaderOverrideState {
  readonly pathname: string;
  readonly title?: string;
  readonly unreadNotifications?: number;
}

interface PortalHeaderContextValue {
  setHeaderMeta: (meta: { pathname: string; title?: string; unreadNotifications?: number }) => void;
  setActiveEmployeeTab: (tab: string) => void;
}

const PortalHeaderContext = createContext<PortalHeaderContextValue | null>(null);

export const EMPLOYEE_TAB_CHANGE_EVENT = 'bhawani:employee-tab-change';

export function PortalHeaderSync({
  title,
  unreadNotifications,
}: {
  title?: string;
  unreadNotifications?: number;
}) {
  const pathname = usePathname();
  const ctx = useContext(PortalHeaderContext);

  useEffect(() => {
    if (!ctx) return;
    ctx.setHeaderMeta({ pathname, title, unreadNotifications });
  }, [ctx, pathname, title, unreadNotifications]);

  return null;
}

function SearchTabSync({
  onQueryChange,
}: {
  onQueryChange: (tab: string | null, searchKey: string) => void;
}) {
  const searchParams = useSearchParams();
  const tab = searchParams.get('tab');
  const serialized = searchParams.toString();

  useEffect(() => {
    onQueryChange(tab, serialized);
  }, [onQueryChange, tab, serialized]);

  return null;
}

function deriveRouteDefaults(pathname: string, activeEmployeeTab: string): {
  activeNavId: string;
  defaultTitle: string;
} {
  if (pathname.startsWith('/employee')) {
    return { activeNavId: activeEmployeeTab, defaultTitle: 'Employee Portal' };
  }
  if (pathname === '/admin/users') {
    return { activeNavId: 'users', defaultTitle: 'Users & Access' };
  }
  if (pathname.startsWith('/admin/salary-ledger')) {
    return { activeNavId: 'salary-ledger', defaultTitle: 'Salary Ledger' };
  }
  if (pathname === '/admin/audit-logs') {
    return { activeNavId: 'audit', defaultTitle: 'Audit Logs' };
  }
  if (pathname.startsWith('/admin/reports')) {
    return { activeNavId: 'reports', defaultTitle: 'Reports & Exports' };
  }
  if (pathname.startsWith('/admin/employees/')) {
    return { activeNavId: 'employees', defaultTitle: 'Employee Profile' };
  }
  if (pathname === '/account') {
    return { activeNavId: 'account', defaultTitle: 'Profile & Security' };
  }
  return { activeNavId: 'overview', defaultTitle: 'Operations Dashboard' };
}

function navIdForHref(href: string): string | null {
  if (href === '/admin') return 'overview';
  if (href === '/admin/users') return 'users';
  if (href.startsWith('/admin/salary-ledger')) return 'salary-ledger';
  if (href === '/admin/audit-logs') return 'audit';
  if (href.startsWith('/admin/reports')) return 'reports';
  if (href.startsWith('/admin/employees/')) return 'employees';
  if (href === '/account') return 'account';
  if (href.startsWith('/employee?tab=')) {
    return href.slice('/employee?tab='.length);
  }
  if (href === '/employee') return 'self';
  return null;
}

export function PortalShell({
  actor,
  children,
}: {
  actor: ActorSessionDto;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [urlTab, setUrlTab] = useState<string | null>(null);
  const [clientEmployeeTab, setClientEmployeeTab] = useState<string | null>(null);
  const [queryKey, setQueryKey] = useState('');
  const [pendingHref, setPendingHref] = useState<string | null>(null);
  const [headerMeta, setHeaderMetaState] = useState<HeaderOverrideState>({ pathname });

  const locationKey = `${pathname}?${queryKey}`;

  useEffect(() => {
    setPendingHref(null);
    if (!pathname.startsWith('/employee')) {
      setClientEmployeeTab(null);
    }
  }, [locationKey, pathname]);

  // Enforce strict tab-bound session lifecycle:
  // 1. If sessionStorage lacks this tab's token (fresh/duplicate tab), reject immediately.
  // 2. On tab close (pagehide), emit best-effort sendBeacon revocation for this tab's server session only.
  // 3. On bfcache restore (pageshow.persisted), re-verify active tab session with server.
  useEffect(() => {
    const verifyTabStillValid = async () => {
      const tabToken = getStoredTabToken();
      if (!tabToken) {
        window.location.replace('/login');
        return;
      }
      try {
        const res = await fetch('/api/v1/auth/me', {
          method: 'GET',
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (res.status === 401) {
          clearStoredTabToken();
          window.location.replace('/login');
        }
      } catch {
        // Ignore transient offline hiccup
      }
    };

    if (!getStoredTabToken()) {
      window.location.replace('/login');
      return;
    }

    const handlePageHide = () => {
      const tabToken = getStoredTabToken();
      if (!tabToken) return;
      const payload = new Blob([JSON.stringify({ tabToken })], {
        type: 'application/json',
      });
      if (typeof navigator.sendBeacon === 'function') {
        navigator.sendBeacon('/api/v1/auth/tab-close', payload);
      }
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        void verifyTabStillValid();
      }
    };

    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, []);

  // Safety clear in case navigation completes without location change (e.g. blocked redirect)
  useEffect(() => {
    if (!pendingHref) return;
    const timer = window.setTimeout(() => setPendingHref(null), 8000);
    return () => window.clearTimeout(timer);
  }, [pendingHref]);

  const handleQueryChange = useCallback((tab: string | null, serialized: string) => {
    setUrlTab(tab);
    setClientEmployeeTab(null);
    setQueryKey(serialized);
  }, []);

  const setHeaderMeta = useCallback(
    (meta: { pathname: string; title?: string; unreadNotifications?: number }) => {
      setHeaderMetaState(meta);
    },
    [],
  );

  const setActiveEmployeeTab = useCallback((tab: string) => {
    setClientEmployeeTab(tab);
  }, []);

  const contextValue = useMemo<PortalHeaderContextValue>(
    () => ({ setHeaderMeta, setActiveEmployeeTab }),
    [setHeaderMeta, setActiveEmployeeTab],
  );

  const isEmployeeRoute = pathname.startsWith('/employee');
  const activeEmployeeTab = clientEmployeeTab ?? urlTab ?? 'overview';
  const unreadCount =
    headerMeta.pathname === pathname ? (headerMeta.unreadNotifications ?? 0) : 0;

  const canManagement = isManagementRole(actor.role);
  const canSalaryLedger = hasAnyPermission(actor, [
    'payroll:read_all',
    'payroll:payments:manage',
    'reports:payroll:read',
  ]);
  const canReports = hasAnyPermission(actor, ['reports:employee:read', 'reports:payroll:read']);
  const canAudit = hasPermission(actor, 'audit:read');
  const canUsers = hasAnyPermission(actor, ['users:manage', 'users:employees:manage']);

  const navItems: SidebarNavItem[] = useMemo(() => {
    if (isEmployeeRoute) {
      return [
        { id: 'overview', label: 'My Dashboard', href: '/employee?tab=overview', icon: 'dashboard' },
        { id: 'attendance', label: 'Attendance & Calendar', href: '/employee?tab=attendance', icon: 'attendance' },
        { id: 'leaves', label: 'Leaves & Holidays', href: '/employee?tab=leaves', icon: 'leave' },
        { id: 'compensation', label: 'Salary & Slips', href: '/employee?tab=compensation', icon: 'payroll' },
        { id: 'profile', label: 'My Profile', href: '/employee?tab=profile', icon: 'users' },
        {
          id: 'notifications',
          label: unreadCount > 0 ? `Notifications (${unreadCount})` : 'Notifications',
          href: '/employee?tab=notifications',
          icon: 'settings',
        },
        ...(canManagement
          ? [{ id: 'admin-back', label: 'Management Portal', href: '/admin', icon: 'company' as const }]
          : []),
        ...(canAudit
          ? [{ id: 'audit', label: 'Audit Logs', href: '/admin/audit-logs', icon: 'audit' as const }]
          : []),
        ...(canReports
          ? [{ id: 'reports', label: 'Reports', href: '/admin/reports', icon: 'reports' as const }]
          : []),
      ];
    }

    if (pathname === '/account' && !canManagement) {
      return [
        ...(actor.employeeId
          ? [{ id: 'employee', label: 'Employee Portal', href: '/employee', icon: 'users' as const }]
          : []),
        { id: 'account', label: 'Profile & Security', href: '/account', icon: 'settings' },
      ];
    }

    return [
      ...(canManagement
        ? [{ id: 'overview', label: 'Dashboard', href: '/admin', icon: 'dashboard' as const }]
        : []),
      ...(pathname.startsWith('/admin/employees/')
        ? [{ id: 'employees', label: 'Employee Profile', href: pathname, icon: 'users' as const }]
        : []),
      ...(canSalaryLedger
        ? [{ id: 'salary-ledger', label: 'Salary Ledger', href: '/admin/salary-ledger', icon: 'payroll' as const }]
        : []),
      ...(canReports
        ? [{ id: 'reports', label: 'Reports', href: '/admin/reports', icon: 'reports' as const }]
        : []),
      ...(canAudit
        ? [{ id: 'audit', label: 'Audit Logs', href: '/admin/audit-logs', icon: 'audit' as const }]
        : []),
      ...(canUsers
        ? [{ id: 'users', label: 'Users & Access', href: '/admin/users', icon: 'shield' as const }]
        : []),
      ...(actor.employeeId && pathname !== '/account'
        ? [{ id: 'self', label: 'Employee Portal', href: '/employee', icon: 'leave' as const }]
        : []),
      ...(pathname === '/account' && actor.employeeId
        ? [{ id: 'employee', label: 'Employee Portal', href: '/employee', icon: 'users' as const }]
        : []),
      ...(pathname === '/account'
        ? [{ id: 'account', label: 'Profile & Security', href: '/account', icon: 'settings' as const }]
        : []),
    ];
  }, [actor.employeeId, canAudit, canManagement, canReports, canSalaryLedger, canUsers, isEmployeeRoute, pathname, unreadCount]);

  const { activeNavId, defaultTitle } = deriveRouteDefaults(pathname, activeEmployeeTab);
  const pendingNavId = pendingHref ? navIdForHref(pendingHref) : null;
  const resolvedTitle =
    headerMeta.pathname === pathname && headerMeta.title ? headerMeta.title : defaultTitle;

  const handleNavigate = useCallback(
    (href: string, event: MouseEvent<HTMLAnchorElement>) => {
      // Allow Ctrl/Cmd/Shift new-tab clicks natively without interrupting
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
        return;
      }

      // Instant client-side tab switch when already on /employee (0ms, zero full RSC reload)
      if (isEmployeeRoute && href.startsWith('/employee?tab=')) {
        const nextTab = href.slice('/employee?tab='.length);
        event.preventDefault();
        setClientEmployeeTab(nextTab);
        window.history.replaceState(null, '', href);
        window.dispatchEvent(new CustomEvent(EMPLOYEE_TAB_CHANGE_EVENT, { detail: nextTab }));
        return;
      }

      const [hrefPath, hrefQuery = ''] = href.split('?');
      if (hrefPath === pathname && hrefQuery === queryKey) {
        setPendingHref(null);
        return;
      }

      setPendingHref(href);
    },
    [isEmployeeRoute, pathname, queryKey],
  );

  return (
    <PortalHeaderContext.Provider value={contextValue}>
      <Suspense fallback={null}>
        <SearchTabSync onQueryChange={handleQueryChange} />
      </Suspense>
      <DashboardShell
        actor={actor}
        title={resolvedTitle}
        navItems={navItems}
        activeNavId={pendingNavId ?? activeNavId}
        isNavigating={Boolean(pendingHref)}
        onNavigate={handleNavigate}
      >
        {children}
      </DashboardShell>
    </PortalHeaderContext.Provider>
  );
}
