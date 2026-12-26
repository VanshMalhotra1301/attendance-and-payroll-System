import { randomBytes } from 'node:crypto';
import { getRuntimeConfig } from '../src/infrastructure/config/runtime';
import { getPrismaClient } from '../src/infrastructure/persistence/prisma/prisma-client';
import { ScryptPasswordHasher } from '../src/infrastructure/security/password-hasher';

const prisma = getPrismaClient();

async function inspectState() {
  const [users, employees, branches, departments, designations, shifts, leaveTypes, components, policies, settings, counts] =
    await Promise.all([
      prisma.user.findMany({
        select: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          status: true,
          _count: { select: { activityLogs: true } },
        },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.employee.findMany({
        select: { id: true, employeeCode: true, firstName: true, lastName: true, workEmail: true, status: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.branch.findMany({ select: { id: true, name: true, code: true } }),
      prisma.department.findMany({ select: { id: true, name: true, code: true } }),
      prisma.designation.findMany({ select: { id: true, title: true, code: true } }),
      prisma.workShift.findMany({ select: { id: true, name: true, code: true } }),
      prisma.leaveType.findMany({ select: { id: true, name: true, code: true } }),
      prisma.salaryComponent.findMany({ select: { id: true, name: true, code: true } }),
      prisma.payrollPolicy.findMany({ select: { id: true, name: true } }),
      prisma.organisationSettings.findFirst(),
      Promise.all([
        prisma.attendanceRecord.count(),
        prisma.attendancePunch.count(),
        prisma.leaveRequest.count(),
        prisma.leaveBalance.count(),
        prisma.payrollRun.count(),
        prisma.payslip.count(),
        prisma.salaryPayment.count(),
        prisma.employeeAdvance.count(),
        prisma.activityLog.count(),
        prisma.notificationOutbox.count(),
      ]),
    ]);

  return {
    organisation: settings
      ? {
          id: settings.id,
          businessName: settings.businessName,
          officialEmail: settings.officialEmail,
          address: settings.address,
          phone: settings.phone,
        }
      : null,
    users,
    employees,
    branches,
    departments,
    designations,
    shifts,
    leaveTypes,
    components,
    policies,
    counts: {
      attendanceRecords: counts[0],
      attendancePunches: counts[1],
      leaveRequests: counts[2],
      leaveBalances: counts[3],
      payrollRuns: counts[4],
      payslips: counts[5],
      salaryPayments: counts[6],
      employeeAdvances: counts[7],
      activityLogs: counts[8],
      notifications: counts[9],
    },
  };
}

async function main() {
  const config = getRuntimeConfig();
  if (config.adapterMode !== 'prisma') {
    throw new Error('ADAPTER_MODE must be "prisma" to inspect or clean live Supabase PostgreSQL.');
  }

  const dryRun = process.argv.includes('--dry-run');
  if (dryRun) {
    const [before, publicObjects] = await Promise.all([
      inspectState(),
      prisma.$queryRaw<Array<{ kind: string; name: string }>>`
        SELECT 'table' AS kind, tablename AS name FROM pg_tables WHERE schemaname = 'public'
        UNION ALL
        SELECT 'routine' AS kind, routine_name AS name FROM information_schema.routines WHERE routine_schema = 'public'
      `,
    ]);
    console.log(JSON.stringify({ dryRun: true, publicObjects, state: before }, null, 2));
    return;
  }

  const hasher = new ScryptPasswordHasher();

  // 1. Delete all transactional & mock employee/attendance/payroll/session records
  await prisma.advanceRepayment.deleteMany({});
  await prisma.employeeAdvance.deleteMany({});
  await prisma.salaryPayment.deleteMany({});
  await prisma.payslip.deleteMany({});
  await prisma.payrollEntryLineItem.deleteMany({});
  await prisma.payrollEntry.deleteMany({});
  await prisma.payrollRun.deleteMany({});

  await prisma.leaveRequest.deleteMany({});
  await prisma.leaveBalance.deleteMany({});

  await prisma.attendanceRegularizationRequest.deleteMany({});
  await prisma.attendancePunch.deleteMany({});
  await prisma.attendanceRecord.deleteMany({});
  await prisma.shiftAssignment.deleteMany({});

  await prisma.employeeSalaryPackageItem.deleteMany({});
  await prisma.employeeSalaryPackage.deleteMany({});
  await prisma.employeeDocument.deleteMany({});
  await prisma.salaryStructureTemplateItem.deleteMany({});
  await prisma.salaryStructureTemplate.deleteMany({});

  await prisma.notificationOutbox.deleteMany({});
  await prisma.userSession.deleteMany({});
  await prisma.loginAttempt.deleteMany({});
  await prisma.inviteToken.deleteMany({});
  await prisma.passwordResetToken.deleteMany({});
  await prisma.mfaRecoveryCode.deleteMany({});
  await prisma.mfaConfiguration.deleteMany({});

  // Detach users from employees and delete all mock employees
  await prisma.user.updateMany({ data: { employeeId: null } });
  await prisma.employee.deleteMany({});

  // Clean mock holidays & extra warehouse branch
  await prisma.holiday.deleteMany({});
  const whBranch = await prisma.branch.findUnique({ where: { code: 'BAP-WH' } });
  if (whBranch) {
    await prisma.holidayCalendar.deleteMany({ where: { branchId: whBranch.id } });
    await prisma.branch.delete({ where: { id: whBranch.id } });
  }

  // Normalize default branch, department & policy names (remove mock Noida/Manesar placeholders)
  await prisma.branch.updateMany({
    where: { code: { in: ['BAP-HQ', 'MAIN'] } },
    data: { name: 'Main Branch', code: 'MAIN', address: null, isHeadquarters: true },
  });
  await prisma.department.updateMany({
    where: { code: 'OPS' },
    data: { name: 'Operations' },
  });
  await prisma.department.updateMany({
    where: { code: 'SALES' },
    data: { name: 'Sales & Accounts' },
  });
  await prisma.designation.updateMany({
    where: { code: 'SPEC' },
    data: { title: 'Staff' },
  });
  await prisma.workShift.updateMany({
    where: { code: 'GEN' },
    data: { name: 'General Shift (09:30 - 18:30)' },
  });
  await prisma.workShift.updateMany({
    where: { code: 'NIGHT' },
    data: { name: 'Night Shift (22:00 - 06:00)' },
  });
  await prisma.payrollPolicy.updateMany({
    where: { isDefault: true },
    data: { name: 'Standard Monthly Payroll Policy' },
  });

  // Clean mock Noida address / phone / hr@bhawaniauto.local from OrganisationSettings
  const owner = await prisma.user.findFirst({
    where: { role: 'OWNER', status: 'ACTIVE' },
    orderBy: { createdAt: 'asc' },
  });

  await prisma.organisationSettings.updateMany({
    data: {
      businessName: 'Bhawani Auto Parts',
      legalName: 'Bhawani Auto Parts',
      address: '',
      phone: '',
      officialEmail: owner?.email ?? 'owner@bhawaniauto.local',
      contactPersonName: owner?.fullName ?? 'Organisation Owner',
      website: null,
      gstin: null,
      logoUrl: null,
      bootstrapCompletedAt: owner ? new Date() : null,
    },
  });

  // Remove or lock all non-Owner mock/test accounts without violating append-only activity_logs trigger
  const nonOwners = await prisma.user.findMany({
    where: { id: { not: owner?.id ?? '' } },
    select: {
      id: true,
      email: true,
      _count: { select: { activityLogs: true } },
    },
  });

  const deletedUsers: string[] = [];
  const lockedAuditBoundUsers: string[] = [];

  for (const u of nonOwners) {
    if (u._count.activityLogs === 0) {
      await prisma.user.delete({ where: { id: u.id } });
      deletedUsers.push(u.email);
    } else {
      // Locked & invalidated because append-only activity_logs FK protects historical records
      await prisma.user.update({
        where: { id: u.id },
        data: {
          status: 'SUSPENDED',
          employeeId: null,
          passwordHash: hasher.hash(randomBytes(32).toString('hex')),
          lockedUntil: new Date('2099-01-01T00:00:00.000Z'),
          mustChangePassword: false,
          mfaEnabled: false,
        },
      });
      lockedAuditBoundUsers.push(u.email);
    }
  }

  const after = await inspectState();
  console.log(
    JSON.stringify(
      {
        cleaned: true,
        deletedUsers,
        lockedAuditBoundUsers,
        after,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((err) => {
    console.error('Supabase cleanup failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
