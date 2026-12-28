import { PrismaClient } from '@prisma/client';
import { createSeededInMemoryStore } from '../src/infrastructure/persistence/memory/seed';
import {
  toJsonSafe,
  toNullableJsonSafe,
  toUtcDate,
  toUtcDateOrNull,
} from '../src/infrastructure/persistence/prisma/prisma-helpers';

function toDec(minor: bigint): string {
  const neg = minor < 0n;
  const abs = neg ? -minor : minor;
  return `${neg ? '-' : ''}${(abs / 100n).toString()}.${String(abs % 100n).padStart(2, '0')}`;
}

const prisma = new PrismaClient();

async function main() {
  const store = createSeededInMemoryStore();

  console.log('Seeding Bhawani Auto Parts PostgreSQL database (idempotent)...');

  if (store.organisationSettings) {
    const s = store.organisationSettings;
    await prisma.organisationSettings.createMany({
      data: [
        {
          id: s.id,
          businessName: s.businessName,
          legalName: s.legalName,
          logoUrl: s.logoUrl,
          address: s.address,
          phone: s.phone,
          officialEmail: s.officialEmail,
          contactPersonName: s.contactPersonName,
          website: s.website,
          gstin: s.gstin,
          currency: s.currency,
          timezone: s.timezone,
          dateFormat: s.dateFormat,
          timeFormat: s.timeFormat,
          fiscalYearStartMonth: s.fiscalYearStartMonth,
          workingDaysJson: toJsonSafe(s.workingDays),
          weeklyOffDaysJson: toJsonSafe(s.weeklyOffDays),
          standardWorkingHoursPerDay: s.standardWorkingHoursPerDay,
          attendanceGeoFenceEnabled: s.attendanceGeoFenceEnabled,
          attendanceIpCheckEnabled: s.attendanceIpCheckEnabled,
          allowedIpCidrsJson: toJsonSafe(s.allowedIpCidrs),
          payslipPrefix: s.payslipPrefix,
          maxFailedLoginAttempts: s.maxFailedLoginAttempts,
          lockoutDurationMinutes: s.lockoutDurationMinutes,
          sessionMaxAgeMinutes: s.sessionMaxAgeMinutes,
          sessionIdleTimeoutMinutes: s.sessionIdleTimeoutMinutes,
          rememberMeDays: s.rememberMeDays,
          minPasswordLength: s.minPasswordLength,
          enforcePasswordReuseCount: s.enforcePasswordReuseCount,
          requireMfaForOwner: s.requireMfaForOwner,
          bootstrapCompletedAt: s.bootstrapCompletedAt,
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
        },
      ],
      skipDuplicates: true,
    });
  }

  await prisma.branch.createMany({
    data: Array.from(store.branches.values()).map((b) => ({
      id: b.id,
      name: b.name,
      code: b.code,
      timezone: b.timezone,
      address: b.address,
      geoLatitude: b.geoLatitude,
      geoLongitude: b.geoLongitude,
      geoRadiusM: b.geoRadiusM,
      isHeadquarters: b.isHeadquarters,
      isActive: b.isActive,
      createdAt: b.createdAt,
      updatedAt: b.updatedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.department.createMany({
    data: Array.from(store.departments.values()).map((d) => ({
      id: d.id,
      name: d.name,
      code: d.code,
      isActive: d.isActive,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.designation.createMany({
    data: Array.from(store.designations.values()).map((d) => ({
      id: d.id,
      title: d.title,
      code: d.code,
      isActive: d.isActive,
      createdAt: d.createdAt,
      updatedAt: d.updatedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.holidayCalendar.createMany({
    data: Array.from(store.holidayCalendars.values()).map((c) => ({
      id: c.id,
      branchId: c.branchId,
      year: c.year,
      name: c.name,
      isDefault: c.isDefault,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.holiday.createMany({
    data: Array.from(store.holidays.values()).map((h) => ({
      id: h.id,
      calendarId: h.calendarId,
      holidayDate: toUtcDate(h.holidayDate),
      name: h.name,
      isOptional: h.isOptional,
      createdAt: h.createdAt,
    })),
    skipDuplicates: true,
  });

  // Topological order ensures managers are inserted before their direct reports
  const pendingEmployees = Array.from(store.employees.values());
  const insertedEmployeeIds = new Set<string>();
  const orderedEmployees: typeof pendingEmployees = [];
  while (orderedEmployees.length < pendingEmployees.length) {
    let progressed = false;
    for (const emp of pendingEmployees) {
      if (insertedEmployeeIds.has(emp.id)) continue;
      if (!emp.managerId || insertedEmployeeIds.has(emp.managerId)) {
        orderedEmployees.push(emp);
        insertedEmployeeIds.add(emp.id);
        progressed = true;
      }
    }
    if (!progressed) {
      for (const emp of pendingEmployees) {
        if (!insertedEmployeeIds.has(emp.id)) {
          orderedEmployees.push(emp);
          insertedEmployeeIds.add(emp.id);
        }
      }
    }
  }

  for (const emp of orderedEmployees) {
    await prisma.employee.createMany({
      data: [
        {
          id: emp.id,
          employeeCode: emp.employeeCode,
          firstName: emp.firstName,
          lastName: emp.lastName,
          workEmail: emp.workEmail,
          phone: emp.phone,
          personalEmail: emp.profileInfo?.personalEmail ?? null,
          dateOfBirth: toUtcDateOrNull(emp.profileInfo?.dateOfBirth ?? null),
          gender: emp.profileInfo?.gender ?? null,
          bloodGroup: emp.profileInfo?.bloodGroup ?? null,
          branchId: emp.branchId,
          departmentId: emp.departmentId,
          designationId: emp.designationId,
          managerId: emp.managerId,
          employmentType: emp.employmentType,
          status: emp.status,
          joiningDate: toUtcDate(emp.joiningDate),
          terminationDate: toUtcDateOrNull(emp.terminationDate),
          lastWorkingDate: toUtcDateOrNull(emp.lastWorkingDate ?? null),
          exitType: emp.exitType ?? null,
          exitReason: emp.exitReason ?? null,
          exitNotes: emp.exitNotes ?? null,
          archivedAt: emp.archivedAt,
          bankAccountMasked: emp.bankAccountMasked,
          bankIfscOrRouting: emp.bankIfscOrRouting,
          emergencyContactName: emp.profileInfo?.emergencyContactName ?? null,
          emergencyContactPhone: emp.profileInfo?.emergencyContactPhone ?? null,
          emergencyContactRelation: emp.profileInfo?.emergencyContactRelation ?? null,
          taxProfileJson: toNullableJsonSafe(emp.taxProfileJson),
          profileInfoJson: toNullableJsonSafe(emp.profileInfo),
          version: emp.version,
          createdAt: emp.createdAt,
          updatedAt: emp.updatedAt,
        },
      ],
      skipDuplicates: true,
    });
  }

  await prisma.employeeDocument.createMany({
    data: Array.from(store.employeeDocuments.values()).map((d) => ({
      id: d.id,
      employeeId: d.employeeId,
      title: d.title,
      category: d.category,
      fileName: d.fileName,
      mimeType: d.mimeType,
      sizeBytes: d.sizeBytes,
      checksumSha256: d.checksumSha256,
      storageDataOrUrl: d.dataUrl,
      uploadedByUserId: d.uploadedByUserId,
      uploadedAt: d.uploadedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.user.createMany({
    data: Array.from(store.users.values()).map((u) => ({
      id: u.id,
      email: u.email,
      passwordHash: u.passwordHash,
      fullName: u.fullName,
      role: u.role,
      employeeId: u.employeeId,
      grantedPermissionsJson: toJsonSafe(u.grantedPermissions),
      revokedPermissionsJson: toJsonSafe(u.revokedPermissions),
      status: u.status,
      sessionVersion: u.sessionVersion,
      lastLoginAt: u.lastLoginAt,
      createdAt: u.createdAt,
      updatedAt: u.updatedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.payrollPolicy.createMany({
    data: Array.from(store.payrollPolicies.values()).map((p) => ({
      id: p.id,
      name: p.name,
      payCycleAnchorDay: p.payCycleAnchorDay,
      paydayOffsetDays: p.paydayOffsetDays,
      prorationBasis: p.prorationBasis,
      roundingMode: p.roundingMode,
      countHolidaysAsPayable: p.countHolidaysAsPayable,
      countPaidLeaveAsPayable: p.countPaidLeaveAsPayable,
      countWeeklyOffsAsPayable: p.countWeeklyOffsAsPayable,
      autoDeductApprovedAdvances: p.autoDeductApprovedAdvances,
      statutoryConfigJson: toJsonSafe(p.statutoryConfigJson),
      isDefault: p.isDefault,
      isActive: p.isActive,
      effectiveFrom: toUtcDate(p.effectiveFrom),
      version: p.version,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.salaryComponent.createMany({
    data: Array.from(store.salaryComponents.values()).map((c) => ({
      id: c.id,
      code: c.code,
      name: c.name,
      category: c.category,
      calcType: c.calcType,
      defaultBasisPoints: c.defaultBasisPoints,
      isProrated: c.isProrated,
      isTaxable: c.isTaxable,
      displayOrder: c.displayOrder,
      isActive: c.isActive,
      createdAt: c.createdAt,
      updatedAt: c.updatedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.salaryStructureTemplate.createMany({
    data: Array.from(store.salaryTemplates.values()).map((t) => ({
      id: t.id,
      name: t.name,
      description: t.description,
      isActive: t.isActive,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.salaryStructureTemplateItem.createMany({
    data: Array.from(store.salaryTemplates.values()).flatMap((t) =>
      t.items.map((item) => ({
        id: item.id,
        templateId: item.templateId,
        componentId: item.componentId,
        calcTypeOverride: item.calcTypeOverride,
        amountMinor: item.amountMinor,
        basisPoints: item.basisPoints,
        sortOrder: item.sortOrder,
      })),
    ),
    skipDuplicates: true,
  });

  await prisma.employeeSalaryPackage.createMany({
    data: Array.from(store.salaryPackages.values()).map((pkg) => ({
      id: pkg.id,
      employeeId: pkg.employeeId,
      templateId: pkg.templateId,
      currency: pkg.currency,
      monthlyCtcMinor: pkg.monthlyCtcMinor,
      monthlyCtcDecimal: toDec(pkg.monthlyCtcMinor),
      dailyRateDecimal: toDec(pkg.monthlyCtcMinor / 30n),
      effectiveFrom: toUtcDate(pkg.effectiveFrom),
      effectiveTo: toUtcDateOrNull(pkg.effectiveTo),
      reason: pkg.reason ?? null,
      version: pkg.version,
      createdByUserId: pkg.createdByUserId,
      createdAt: pkg.createdAt,
      updatedAt: pkg.updatedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.employeeSalaryPackageItem.createMany({
    data: Array.from(store.salaryPackages.values()).flatMap((pkg) =>
      pkg.items.map((item) => ({
        id: item.id,
        packageId: item.packageId,
        componentId: item.componentId,
        calcType: item.calcType,
        amountMinor: item.amountMinor,
        basisPoints: item.basisPoints,
      })),
    ),
    skipDuplicates: true,
  });

  await prisma.leaveType.createMany({
    data: Array.from(store.leaveTypes.values()).map((t) => ({
      id: t.id,
      code: t.code,
      name: t.name,
      isPaid: t.isPaid,
      annualQuotaHalfDays: t.annualQuotaHalfDays,
      maxCarryForwardHalfDays: t.maxCarryForwardHalfDays,
      allowHalfDay: t.allowHalfDay,
      allowNegative: t.allowNegative,
      isActive: t.isActive,
      createdAt: t.createdAt,
      updatedAt: t.updatedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.leaveBalance.createMany({
    data: Array.from(store.leaveBalances.values()).map((b) => ({
      id: b.id,
      employeeId: b.employeeId,
      leaveTypeId: b.leaveTypeId,
      leaveYear: b.leaveYear,
      allocatedHalfDays: b.allocatedHalfDays,
      carriedForwardHalfDays: b.carriedForwardHalfDays,
      usedHalfDays: b.usedHalfDays,
      pendingHalfDays: b.pendingHalfDays,
      version: b.version,
      updatedAt: b.updatedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.leaveRequest.createMany({
    data: Array.from(store.leaveRequests.values()).map((r) => ({
      id: r.id,
      employeeId: r.employeeId,
      leaveTypeId: r.leaveTypeId,
      startDate: toUtcDate(r.startDate),
      endDate: toUtcDate(r.endDate),
      halfDayPortion: r.halfDayPortion,
      totalHalfDays: r.totalHalfDays,
      reason: r.reason,
      status: r.status,
      reviewedByUserId: r.reviewedByUserId,
      reviewedAt: r.reviewedAt,
      reviewComment: r.reviewComment,
      version: r.version,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.attendanceRecord.createMany({
    data: Array.from(store.attendanceRecords.values()).map((a) => ({
      id: a.id,
      employeeId: a.employeeId,
      attendanceDate: toUtcDate(a.attendanceDate),
      status: a.status,
      firstCheckInUtc: a.firstCheckInUtc,
      lastCheckOutUtc: a.lastCheckOutUtc,
      isRegularized: a.isRegularized,
      regularizationId: a.regularizationId,
      leaveRequestId: a.leaveRequestId,
      source: a.source,
      notes: a.notes,
      version: a.version,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.attendancePunch.createMany({
    data: Array.from(store.attendancePunches.values()).map((p) => ({
      id: p.id,
      employeeId: p.employeeId,
      attendanceRecordId: p.attendanceRecordId,
      punchType: p.punchType,
      occurredAtUtc: p.occurredAtUtc,
      source: p.source,
      ipAddress: p.ipAddress,
      metadataJson: toNullableJsonSafe(p.metadataJson),
      idempotencyKey: p.idempotencyKey,
      createdAt: p.createdAt,
    })),
    skipDuplicates: true,
  });

  await prisma.attendanceRegularizationRequest.createMany({
    data: Array.from(store.regularizations.values()).map((r) => ({
      id: r.id,
      employeeId: r.employeeId,
      attendanceRecordId: r.attendanceRecordId,
      attendanceDate: toUtcDate(r.attendanceDate),
      requestedCheckInUtc: r.requestedCheckInUtc,
      requestedCheckOutUtc: r.requestedCheckOutUtc,
      reason: r.reason,
      status: r.status,
      reviewedByUserId: r.reviewedByUserId,
      reviewedAt: r.reviewedAt,
      reviewComment: r.reviewComment,
      version: r.version,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.payrollRun.createMany({
    data: Array.from(store.payrollRuns.values()).map((r) => ({
      id: r.id,
      policyId: r.policyId,
      year: r.year,
      month: r.month,
      periodStart: toUtcDate(r.periodStart),
      periodEnd: toUtcDate(r.periodEnd),
      currency: r.currency,
      status: r.status,
      employeeCount: r.employeeCount,
      totalGrossMinor: r.totalGrossMinor,
      totalGrossDecimal: toDec(r.totalGrossMinor),
      totalDeductionsMinor: r.totalDeductionsMinor,
      totalDeductionsDecimal: toDec(r.totalDeductionsMinor),
      totalNetMinor: r.totalNetMinor,
      totalNetDecimal: toDec(r.totalNetMinor),
      finalizedAt: r.finalizedAt,
      finalizedByUserId: r.finalizedByUserId,
      paidAt: r.paidAt,
      voidReason: r.voidReason,
      version: r.version,
      createdByUserId: r.createdByUserId,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.payrollEntry.createMany({
    data: Array.from(store.payrollEntries.values()).map((e) => ({
      id: e.id,
      payrollRunId: e.payrollRunId,
      employeeId: e.employeeId,
      salaryPackageId: e.salaryPackageId,
      monthlySalaryMinor: e.monthlySalaryMinor,
      monthlySalaryDecimal: toDec(e.monthlySalaryMinor),
      dailySalaryMinor: e.dailySalaryMinor,
      dailySalaryDecimal: toDec(e.dailySalaryMinor),
      periodDaysHalf: e.periodDaysHalf,
      presentDays: e.presentDays,
      halfDays: e.halfDays,
      absentDays: e.absentDays,
      paidLeaveDaysHalf: e.paidLeaveDaysHalf,
      unpaidLeaveDaysHalf: e.unpaidLeaveDaysHalf,
      holidayDays: e.holidayDays,
      payableDaysHalf: e.payableDaysHalf,
      payableDays: `${Math.floor(e.payableDaysHalf / 2)}.${e.payableDaysHalf % 2 === 1 ? '50' : '00'}`,
      lopDaysHalf: e.lopDaysHalf,
      attendanceSalaryMinor: e.attendanceSalaryMinor,
      attendanceSalaryDecimal: toDec(e.attendanceSalaryMinor),
      bonusMinor: e.bonusMinor,
      bonusDecimal: toDec(e.bonusMinor),
      grossEarningsMinor: e.grossEarningsMinor,
      grossEarningsDecimal: toDec(e.grossEarningsMinor),
      totalDeductionsMinor: e.totalDeductionsMinor,
      totalDeductionsDecimal: toDec(e.totalDeductionsMinor),
      employerContribMinor: e.employerContribMinor,
      advanceDeductedMinor: e.advanceDeductedMinor,
      advanceDeductedDecimal: toDec(e.advanceDeductedMinor),
      otherDeductionsMinor: e.otherDeductionsMinor,
      otherDeductionsDecimal: toDec(e.otherDeductionsMinor),
      netPayMinor: e.netPayMinor,
      netPayDecimal: toDec(e.netPayMinor),
      warningsJson: toNullableJsonSafe(e.warningsJson),
      createdAt: e.createdAt,
      updatedAt: e.updatedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.payrollEntryLineItem.createMany({
    data: Array.from(store.payrollEntries.values()).flatMap((e) =>
      e.lineItems.map((item) => ({
        id: item.id,
        payrollEntryId: item.payrollEntryId,
        componentId: item.componentId,
        code: item.code,
        name: item.name,
        category: item.category,
        amountMinor: item.amountMinor,
        amountDecimal: toDec(item.amountMinor),
        isAdjustment: item.isAdjustment,
        notes: item.notes,
      })),
    ),
    skipDuplicates: true,
  });

  await prisma.payslip.createMany({
    data: Array.from(store.payslips.values()).map((s) => ({
      id: s.id,
      payrollRunId: s.payrollRunId,
      payrollEntryId: s.payrollEntryId,
      employeeId: s.employeeId,
      year: s.year,
      month: s.month,
      payslipNumber: s.payslipNumber,
      currency: s.currency,
      grossEarningsMinor: s.grossEarningsMinor,
      grossEarningsDecimal: toDec(s.grossEarningsMinor),
      totalDeductionsMinor: s.totalDeductionsMinor,
      totalDeductionsDecimal: toDec(s.totalDeductionsMinor),
      netPayMinor: s.netPayMinor,
      netPayDecimal: toDec(s.netPayMinor),
      snapshotJson: toJsonSafe(s.snapshotJson),
      issuedAt: s.issuedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.salaryPayment.createMany({
    data: Array.from(store.salaryPayments.values()).map((p) => ({
      id: p.id,
      payrollRunId: p.payrollRunId,
      payrollEntryId: p.payrollEntryId,
      employeeId: p.employeeId,
      currency: p.currency,
      amountMinor: p.amountMinor,
      amountDecimal: toDec(p.amountMinor),
      paymentDate: new Date(`${p.paymentDate}T00:00:00.000Z`),
      paymentMethod: p.paymentMethod,
      status: p.status,
      referenceNumber: p.referenceNumber,
      remarks: p.remarks,
      idempotencyKey: p.idempotencyKey ?? null,
      paidAt: p.paidAt,
      failureReason: p.failureReason,
      processedByUserId: p.processedByUserId,
      version: p.version,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.employeeAdvance.createMany({
    data: Array.from(store.employeeAdvances.values()).map((a) => ({
      id: a.id,
      employeeId: a.employeeId,
      currency: a.currency,
      principalAmountMinor: a.principalAmountMinor,
      principalAmountDecimal: toDec(a.principalAmountMinor),
      remainingBalanceMinor: a.remainingBalanceMinor,
      remainingBalanceDecimal: toDec(a.remainingBalanceMinor),
      advanceDate: new Date(`${a.advanceDate}T00:00:00.000Z`),
      applicableYear: a.applicableYear,
      applicableMonth: a.applicableMonth,
      paymentMethod: a.paymentMethod,
      referenceNumber: a.referenceNumber,
      remarks: a.remarks,
      status: a.status,
      issuedByUserId: a.issuedByUserId,
      deductedAt: a.deductedAt,
      version: a.version,
      createdAt: a.createdAt,
      updatedAt: a.updatedAt,
    })),
    skipDuplicates: true,
  });

  await prisma.advanceRepayment.createMany({
    data: Array.from(store.advanceRepayments.values()).map((r) => ({
      id: r.id,
      advanceId: r.advanceId,
      employeeId: r.employeeId,
      payrollEntryId: r.payrollEntryId,
      currency: r.currency,
      amountMinor: r.amountMinor,
      amountDecimal: toDec(r.amountMinor),
      repaidAt: r.repaidAt,
      notes: r.notes,
    })),
    skipDuplicates: true,
  });

  // Append-only audit logs: skipDuplicates keeps trg_activity_logs_immutable happy (no UPDATE attempted)
  await prisma.activityLog.createMany({
    data: store.activityLogs.map((log) => ({
      id: log.id,
      module: log.module,
      actorUserId: log.actorUserId,
      actorRole: log.actorRole,
      action: log.action,
      entityType: log.entityType,
      entityId: log.entityId,
      beforeJson: toNullableJsonSafe(log.beforeJson),
      afterJson: toNullableJsonSafe(log.afterJson),
      ipAddress: log.ipAddress,
      requestId: log.requestId,
      occurredAt: log.occurredAt,
    })),
    skipDuplicates: true,
  });

  await prisma.notificationOutbox.createMany({
    data: Array.from(store.notifications.values()).map((n) => ({
      id: n.id,
      recipientUserId: n.recipientUserId,
      recipientEmail: n.recipientEmail,
      channel: n.channel,
      templateKey: n.templateKey,
      title: n.title,
      body: n.body,
      payloadJson: toJsonSafe(n.payloadJson),
      status: n.status,
      readAt: n.readAt,
      attempts: n.attempts,
      sentAt: n.sentAt,
      createdAt: n.createdAt,
    })),
    skipDuplicates: true,
  });

  const [empCount, userCount, payrollCount] = await Promise.all([
    prisma.employee.count(),
    prisma.user.count(),
    prisma.payrollRun.count(),
  ]);
  console.log(
    `Seed complete: ${empCount} employees, ${userCount} users, ${payrollCount} payroll runs.`,
  );
}

main()
  .catch((err) => {
    console.error('Database seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
