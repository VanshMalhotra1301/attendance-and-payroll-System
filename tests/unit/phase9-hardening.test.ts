import { describe, expect, it } from 'vitest';
import { UpdateOrganisationSettingsSchema } from '@shared/contracts';
import {
  ALL_PERMISSIONS,
  hasPermission,
  ROLE_PERMISSION_MATRIX,
  resolveEffectivePermissions,
} from '@shared/security/permissions';
import { validateSafeUpload } from '@shared/security/file-upload';
import { redactSensitiveData } from '@shared/security/error-sanitizer';
import { RATE_LIMIT_POLICIES, SlidingWindowRateLimiter } from '@infra/security/rate-limiter';

describe('Phase 9 Unit: RBAC Matrix, File Upload Validation, Error Sanitization & Rate Limiter', () => {
  it('enforces 5-role capability boundaries and explicit grant/revoke overrides', () => {
    expect(ROLE_PERMISSION_MATRIX.OWNER).toEqual(ALL_PERMISSIONS);

    // Admin has operational & authorized payroll permissions, but NOT Owner governance
    const adminPerms = resolveEffectivePermissions('ADMIN');
    const adminSubject = { role: 'ADMIN' as const, permissions: adminPerms };
    expect(hasPermission(adminSubject, 'payroll:manage')).toBe(true);
    expect(hasPermission(adminSubject, 'payroll:payments:manage')).toBe(true);
    expect(hasPermission(adminSubject, 'attendance:manage')).toBe(true);
    expect(hasPermission(adminSubject, 'users:manage')).toBe(false);
    expect(hasPermission(adminSubject, 'backup:export')).toBe(false);

    // HR Manager has HR & attendance capabilities, NOT payroll or salary
    const hrPerms = resolveEffectivePermissions('HR_MANAGER');
    const hrSubject = { role: 'HR_MANAGER' as const, permissions: hrPerms };
    expect(hasPermission(hrSubject, 'employee:manage')).toBe(true);
    expect(hasPermission(hrSubject, 'attendance:manage')).toBe(true);
    expect(hasPermission(hrSubject, 'leave:approve')).toBe(true);
    expect(hasPermission(hrSubject, 'payroll:manage')).toBe(false);
    expect(hasPermission(hrSubject, 'employee:salary:read_all')).toBe(false);
    expect(hasPermission(hrSubject, 'employee:salary:write')).toBe(false);

    // Accounts Manager has payroll/payments/advances/salary capabilities, NOT attendance edits
    const accPerms = resolveEffectivePermissions('ACCOUNTS_MANAGER');
    const accSubject = { role: 'ACCOUNTS_MANAGER' as const, permissions: accPerms };
    expect(hasPermission(accSubject, 'payroll:manage')).toBe(true);
    expect(hasPermission(accSubject, 'payroll:payments:manage')).toBe(true);
    expect(hasPermission(accSubject, 'payroll:advances:manage')).toBe(true);
    expect(hasPermission(accSubject, 'reports:payroll:read')).toBe(true);
    expect(hasPermission(accSubject, 'attendance:manage')).toBe(false);

    // Employee has only self-service capabilities
    const empPerms = resolveEffectivePermissions('EMPLOYEE');
    expect(empPerms).toEqual(['attendance:self', 'leave:self', 'payslip:read_own']);

    // Owner cannot accidentally lock themselves out of users:manage
    const ownerSafe = resolveEffectivePermissions('OWNER', [], ['users:manage']);
    expect(ownerSafe).toContain('users:manage');
  });

  it('rejects XSS SVGs, executables, extension/MIME spoofing, and validates genuine PNG & PDF magic bytes', () => {
    const svgBase64 = Buffer.from('<svg onload="alert(1)"></svg>').toString('base64');
    expect(() =>
      validateSafeUpload({
        kind: 'LOGO_IMAGE',
        fileName: 'logo.svg',
        dataUrl: `data:image/svg+xml;base64,${svgBase64}`,
      }),
    ).toThrow(/strictly prohibited/);

    const fakePdfBase64 = Buffer.from('MZ\x90\x00This is an EXE disguised as PDF').toString('base64');
    expect(() =>
      validateSafeUpload({
        kind: 'EMPLOYEE_DOCUMENT',
        fileName: 'offer.pdf',
        dataUrl: `data:application/pdf;base64,${fakePdfBase64}`,
      }),
    ).toThrow(/File signature bytes do not match/);

    const validPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const validPngRes = validateSafeUpload({
      kind: 'LOGO_IMAGE',
      fileName: 'bhawani-logo.png',
      dataUrl: `data:image/png;base64,${validPng.toString('base64')}`,
    });
    expect(validPngRes.mimeType).toBe('image/png');
    expect(validPngRes.sanitizedFileName).toBe('bhawani-logo.png');
    expect(validPngRes.sizeBytes).toBe(validPng.length);

    const validPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF');
    const validPdfRes = validateSafeUpload({
      kind: 'EMPLOYEE_DOCUMENT',
      fileName: 'id_proof.pdf',
      dataUrl: `data:application/pdf;base64,${validPdf.toString('base64')}`,
    });
    expect(validPdfRes.mimeType).toBe('application/pdf');
    expect(validPdfRes.sizeBytes).toBe(validPdf.length);
  });

  it('enforces Indian GSTIN format in Bhawani organisation settings schema', () => {
    const ok = UpdateOrganisationSettingsSchema.parse({
      businessName: 'Bhawani Auto Parts Pvt. Ltd.',
      gstin: '07AABCB4821K1Z5',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
    });
    expect(ok.gstin).toBe('07AABCB4821K1Z5');

    expect(() =>
      UpdateOrganisationSettingsSchema.parse({
        gstin: 'INVALID-GSTIN',
      }),
    ).toThrow();
  });

  it('redacts credentials, tokens, hashes, and bank account fields recursively', () => {
    const scrubbed = redactSensitiveData({
      user: 'rahul@bhawaniauto.local',
      passwordHash: 'scrypt$secret',
      nested: {
        signedToken: 'jwt.abc.xyz',
        bankAccountMasked: 'XXXX-9999',
        safeField: 'Main Workshop',
      },
    }) as Record<string, unknown>;

    expect(scrubbed.passwordHash).toBe('[REDACTED]');
    const nested = scrubbed.nested as Record<string, unknown>;
    expect(nested.signedToken).toBe('[REDACTED]');
    expect(nested.bankAccountMasked).toBe('[REDACTED]');
    expect(nested.safeField).toBe('Main Workshop');
  });

  it('throttles bursts past limit in sliding-window rate limiter and resets after window elapses', () => {
    const limiter = new SlidingWindowRateLimiter();
    const policy = { ...RATE_LIMIT_POLICIES.authLogin, limit: 3, windowMs: 10_000 };

    expect(limiter.consume('1.2.3.4:user', policy, 1000).allowed).toBe(true);
    expect(limiter.consume('1.2.3.4:user', policy, 2000).allowed).toBe(true);
    expect(limiter.consume('1.2.3.4:user', policy, 3000).allowed).toBe(true);

    expect(() => limiter.assertAllowed('1.2.3.4:user', policy, 4000)).toThrow(/Rate limit exceeded/);

    // After window slides past 10_000ms from first request, quota refills cleanly
    expect(limiter.consume('1.2.3.4:user', policy, 12_000).allowed).toBe(true);
  });
});
