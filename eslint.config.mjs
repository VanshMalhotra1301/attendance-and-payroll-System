import { dirname } from 'path';
import { fileURLToPath } from 'url';
import { FlatCompat } from '@eslint/eslintrc';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  {
    ignores: ['.next/**', 'node_modules/**', 'dist/**', 'prisma/migrations/**', 'next-env.d.ts'],
  },
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['src/modules/*/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['next', 'next/*', 'react', 'react/*'], message: 'Domain layer must remain framework-agnostic.' },
            { group: ['@prisma/*', 'prisma'], message: 'Domain layer must not import Prisma.' },
            { group: ['@infra/*', '**/infrastructure/**'], message: 'Domain layer must not import infrastructure.' },
            { group: ['**/repository/**', '**/application/**'], message: 'Domain layer must not import repository or application layers.' },
          ],
        },
      ],
    },
  },
  {
    files: ['src/modules/*/repository/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['next', 'next/*', 'react', 'react/*'], message: 'Repository ports must remain framework-agnostic.' },
            { group: ['@prisma/*', 'prisma'], message: 'Repository ports must not leak Prisma types.' },
            { group: ['@infra/*', '**/infrastructure/**'], message: 'Repository ports must not depend on concrete infrastructure.' },
          ],
        },
      ],
    },
  },
  {
    files: ['src/modules/*/application/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['react', 'react/*'], message: 'Application layer must not import React UI.' },
            { group: ['@prisma/*', 'prisma'], message: 'Application layer must depend on repository interfaces, not Prisma.' },
          ],
        },
      ],
    },
  },
  {
    files: ['src/components/**/*.{ts,tsx}', 'src/features/**/*.{ts,tsx}', 'src/app/(public|portal)/**/*.{ts,tsx}', 'src/app/page.tsx', 'src/app/layout.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@prisma/*', 'prisma'], message: 'UI components must never import Prisma directly.' },
            { group: ['@infra/*', '**/infrastructure/**'], message: 'UI components must not import infrastructure internals.' },
            { group: ['@modules/*/repository/**', '**/modules/*/repository/**'], message: 'UI components must not import repositories directly.' },
            { group: ['@modules/*/domain/**', '**/modules/*/domain/**'], message: 'UI components must use @shared/contracts DTOs instead of domain internals.' },
          ],
        },
      ],
    },
  },
];

export default eslintConfig;
