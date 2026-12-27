import { AppError } from '@shared/kernel/errors';

export type OrgRole = 'OWNER' | 'ADMIN' | 'HR_MANAGER' | 'ACCOUNTS_MANAGER' | 'EMPLOYEE';

export const ALL_PERMISSIONS = [
  'users:manage',
  'users:employees:manage',
  'org:settings:read',
  'org:settings:write',
  'org:structure:manage',
  'employee:read_all',
  'employee:manage',
  'employee:salary:read_all',
  'employee:salary:write',
  'attendance:read_all',
  'attendance:manage',
  'attendance:self',
  'leave:read_all',
  'leave:approve',
  'leave:policy:manage',
  'leave:self',
  'payroll:manage',
  'payroll:payments:manage',
  'payroll:advances:manage',
  'payroll:read_all',
  'payslip:read_own',
  'reports:employee:read',
  'reports:payroll:read',
  'reports:export',
  'audit:read',
  'backup:export',
] as const;

export type PermissionCapability = (typeof ALL_PERMISSIONS)[number];

export const PERMISSION_LABELS: Record<PermissionCapability, string> = {
  'users:manage': 'Owner Auth Governance: Manage All Users (incl. Owners), Auth Policy & Security Audit',
  'users:employees:manage': 'Admin Account Governance: Manage Non-Owner Staff Accounts, Passwords & Sessions',
  'org:settings:read': 'View Organisation Profile & Policies',
  'org:settings:write': 'Edit Organisation Settings & Operational Policies',
  'org:structure:manage': 'Manage Branches, Departments, Designations & Holidays',
  'employee:read_all': 'View All Employees & Directory Profiles',
  'employee:manage': 'Create, Edit, Upload Docs & Deactivate/Exit Employees',
  'employee:salary:read_all': 'View All Employee Salary Packages',
  'employee:salary:write': 'Assign & Revise Employee Salary Structures',
  'attendance:read_all': 'View All Employee Attendance & Corrections',
  'attendance:manage': 'Mark/Edit Attendance, QR Admin & Approve Corrections',
  'attendance:self': 'Self Check-In/Out, Own Calendar & Regularizations',
  'leave:read_all': 'View All Leave Requests & Leave Balances',
  'leave:approve': 'Approve / Reject Leave Requests & Adjust Balances',
  'leave:policy:manage': 'Configure Leave Types & Policies',
  'leave:self': 'Apply & Cancel Own Leave Requests',
  'payroll:manage': 'Generate, Calculate, Approve, Finalize Payroll & Bonuses/Overtime/Deductions',
  'payroll:payments:manage': 'Record & Manage Salary Payments',
  'payroll:advances:manage': 'Approve & Manage Salary Advances',
  'payroll:read_all': 'View All Payroll Runs & Employee Payslips',
  'payslip:read_own': 'View & Download Own Salary Slips',
  'reports:employee:read': 'Access Employee, Attendance & Leave Reports',
  'reports:payroll:read': 'Access Monthly Payroll, Payments, Advances & Salary History Reports',
  'reports:export': 'Export Permitted Reports & Data (CSV / XLSX / PDF)',
  'audit:read': 'View & Filter Append-Only Audit Logs',
  'backup:export': 'Download Authorised Read-Only JSON Backup Snapshot',
};

export const ROLE_PERMISSION_MATRIX: Readonly<Record<OrgRole, readonly PermissionCapability[]>> = {
  OWNER: ALL_PERMISSIONS,
  ADMIN: [
    'users:employees:manage',
    'org:settings:read',
    'org:settings:write',
    'org:structure:manage',
    'employee:read_all',
    'employee:manage',
    'employee:salary:read_all',
    'employee:salary:write',
    'attendance:read_all',
    'attendance:manage',
    'attendance:self',
    'leave:read_all',
    'leave:approve',
    'leave:policy:manage',
    'leave:self',
    'payroll:manage',
    'payroll:payments:manage',
    'payroll:advances:manage',
    'payroll:read_all',
    'payslip:read_own',
    'reports:employee:read',
    'reports:payroll:read',
    'reports:export',
  ],
  HR_MANAGER: [
    'org:settings:read',
    'org:structure:manage',
    'employee:read_all',
    'employee:manage',
    'attendance:read_all',
    'attendance:manage',
    'attendance:self',
    'leave:read_all',
    'leave:approve',
    'leave:policy:manage',
    'leave:self',
    'payslip:read_own',
    'reports:employee:read',
    'reports:export',
  ],
  ACCOUNTS_MANAGER: [
    'org:settings:read',
    'employee:read_all',
    'employee:salary:read_all',
    'employee:salary:write',
    'attendance:read_all',
    'attendance:self',
    'leave:self',
    'payroll:manage',
    'payroll:payments:manage',
    'payroll:advances:manage',
    'payroll:read_all',
    'payslip:read_own',
    'reports:payroll:read',
    'reports:export',
  ],
  EMPLOYEE: ['attendance:self', 'leave:self', 'payslip:read_own'],
};

const WORKSPACE_ROLES: ReadonlySet<OrgRole> = new Set([
  'OWNER',
  'ADMIN',
  'HR_MANAGER',
  'ACCOUNTS_MANAGER',
]);

export function isManagementRole(role: OrgRole): boolean {
  return WORKSPACE_ROLES.has(role);
}

export function resolveEffectivePermissions(
  role: OrgRole,
  grantedPermissions: readonly string[] = [],
  revokedPermissions: readonly string[] = [],
): readonly PermissionCapability[] {
  const validSet = new Set<string>(ALL_PERMISSIONS);
  const allowed = new Set<PermissionCapability>(ROLE_PERMISSION_MATRIX[role] ?? []);

  for (const perm of grantedPermissions) {
    if (validSet.has(perm)) {
      allowed.add(perm as PermissionCapability);
    }
  }
  for (const perm of revokedPermissions) {
    if (role === 'OWNER' && perm === 'users:manage') continue;
    if (validSet.has(perm)) {
      allowed.delete(perm as PermissionCapability);
    }
  }

  return Array.from(allowed);
}

export function hasPermission(
  subject: { readonly role: OrgRole; readonly permissions: readonly PermissionCapability[] },
  capability: PermissionCapability,
): boolean {
  if (subject.role === 'OWNER' && ALL_PERMISSIONS.includes(capability)) {
    return subject.permissions.includes(capability);
  }
  return subject.permissions.includes(capability);
}

export function hasAnyPermission(
  subject: { readonly role: OrgRole; readonly permissions: readonly PermissionCapability[] },
  capabilities: readonly PermissionCapability[],
): boolean {
  return capabilities.some((c) => hasPermission(subject, c));
}

export function authorizePermission(
  subject: { readonly role: OrgRole; readonly permissions: readonly PermissionCapability[] },
  capability: PermissionCapability,
  message?: string,
): void {
  if (!hasPermission(subject, capability)) {
    throw new AppError(
      'FORBIDDEN',
      message ?? `Permission "${capability}" is required for this operation.`,
    );
  }
}

export function authorizeAnyPermission(
  subject: { readonly role: OrgRole; readonly permissions: readonly PermissionCapability[] },
  capabilities: readonly PermissionCapability[],
  message?: string,
): void {
  if (!hasAnyPermission(subject, capabilities)) {
    throw new AppError(
      'FORBIDDEN',
      message ?? `Insufficient permissions for this operation.`,
    );
  }
}
