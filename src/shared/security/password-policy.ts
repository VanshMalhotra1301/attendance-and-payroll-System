export interface PasswordStrengthResult {
  readonly score: 0 | 1 | 2 | 3 | 4;
  readonly label: 'Very Weak' | 'Weak' | 'Fair' | 'Strong' | 'Very Strong';
  readonly meetsMinimum: boolean;
  readonly checks: {
    readonly minLength: boolean;
    readonly hasUpper: boolean;
    readonly hasLower: boolean;
    readonly hasDigit: boolean;
    readonly hasSymbol: boolean;
  };
  readonly issues: readonly string[];
}

export function evaluatePasswordStrength(
  password: string,
  minLength = 10,
): PasswordStrengthResult {
  const checks = {
    minLength: password.length >= minLength,
    hasUpper: /[A-Z]/.test(password),
    hasLower: /[a-z]/.test(password),
    hasDigit: /\d/.test(password),
    hasSymbol: /[^A-Za-z0-9\s]/.test(password),
  };

  const issues: string[] = [];
  if (!checks.minLength) issues.push(`Use at least ${minLength} characters`);
  if (!checks.hasUpper) issues.push('Include an uppercase letter (A-Z)');
  if (!checks.hasLower) issues.push('Include a lowercase letter (a-z)');
  if (!checks.hasDigit) issues.push('Include at least one number (0-9)');
  if (!checks.hasSymbol) issues.push('Include a symbol (!@#$%^&*)');

  const varietyCount =
    Number(checks.hasUpper) +
    Number(checks.hasLower) +
    Number(checks.hasDigit) +
    Number(checks.hasSymbol);

  let score: 0 | 1 | 2 | 3 | 4 = 0;
  if (password.length >= minLength && varietyCount >= 4 && password.length >= 14) {
    score = 4;
  } else if (password.length >= minLength && varietyCount >= 3) {
    score = 3;
  } else if (password.length >= 8 && varietyCount >= 2) {
    score = 2;
  } else if (password.length > 0) {
    score = 1;
  }

  const labelMap: Record<0 | 1 | 2 | 3 | 4, PasswordStrengthResult['label']> = {
    0: 'Very Weak',
    1: 'Weak',
    2: 'Fair',
    3: 'Strong',
    4: 'Very Strong',
  };

  const meetsMinimum =
    checks.minLength &&
    checks.hasUpper &&
    checks.hasLower &&
    checks.hasDigit;

  return {
    score,
    label: labelMap[score],
    meetsMinimum,
    checks,
    issues,
  };
}
