import { execFileSync } from 'node:child_process';
import path from 'node:path';

const mode = process.argv[2] ?? 'validate';
const schemaPath = path.join(process.cwd(), 'prisma', 'schema.prisma');
const dummyUrl = 'postgresql://offline:offline@localhost:5432/offline_validation';

const env = {
  ...process.env,
  DATABASE_URL: process.env.DATABASE_URL || dummyUrl,
  DIRECT_URL: process.env.DIRECT_URL || dummyUrl,
};

const prismaBin = path.join(
  process.cwd(),
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'prisma.cmd' : 'prisma',
);

const argsByMode = {
  validate: ['validate', `--schema=${schemaPath}`],
  format: ['format', `--schema=${schemaPath}`],
  diff: [
    'migrate',
    'diff',
    '--from-empty',
    '--to-schema-datamodel',
    schemaPath,
    '--script',
  ],
};

const args = argsByMode[mode];
if (!args) {
  console.error(`Unknown mode "${mode}". Expected one of: validate, format, diff`);
  process.exit(1);
}

execFileSync(prismaBin, args, {
  stdio: 'inherit',
  env,
  shell: process.platform === 'win32',
});
