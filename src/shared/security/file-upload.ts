import { AppError } from '@shared/kernel/errors';

export type UploadKind = 'LOGO_IMAGE' | 'EMPLOYEE_DOCUMENT';

const LOGO_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const DOCUMENT_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

const MAX_LOGO_BYTES = 1 * 1024 * 1024; // 1 MB
const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024; // 2 MB

const ALLOWED_EXTENSIONS: Record<string, readonly string[]> = {
  'application/pdf': ['.pdf'],
  'image/png': ['.png'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/webp': ['.webp'],
};

const BLOCKED_EXECUTABLE_EXT = /\.(html?|svg|js|mjs|cjs|ts|php|py|sh|bat|cmd|exe|dll|ps1)$/i;

export interface ValidatedUpload {
  readonly sanitizedFileName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly bytes: Uint8Array;
  readonly dataUrl: string;
}

export function sanitizeFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? 'file';
  const cleaned = base.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '');
  return cleaned.slice(0, 140) || 'document';
}

function verifyMagicBytes(mimeType: string, bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  if (mimeType === 'application/pdf') {
    // %PDF-
    return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
  }
  if (mimeType === 'image/png') {
    return (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    );
  }
  if (mimeType === 'image/jpeg') {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mimeType === 'image/webp') {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    );
  }
  return false;
}

function decodeDataUrl(dataUrl: string): { mimeType: string; base64Payload: string } {
  const match = /^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match || !match[1] || !match[2]) {
    throw new AppError(
      'VALIDATION_ERROR',
      'File payload must be a valid base64-encoded data URL (PNG, JPEG, WEBP, or PDF).',
    );
  }
  return { mimeType: match[1].toLowerCase(), base64Payload: match[2] };
}

function base64ToBytes(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function validateSafeUpload(input: {
  readonly kind: UploadKind;
  readonly fileName: string;
  readonly dataUrl: string;
}): ValidatedUpload {
  const sanitized = sanitizeFileName(input.fileName);
  if (BLOCKED_EXECUTABLE_EXT.test(sanitized)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'Executable, SVG, HTML, and script file uploads are strictly prohibited for security.',
    );
  }

  const { mimeType, base64Payload } = decodeDataUrl(input.dataUrl);
  const allowedSet = input.kind === 'LOGO_IMAGE' ? LOGO_MIME_TYPES : DOCUMENT_MIME_TYPES;
  if (!allowedSet.has(mimeType)) {
    throw new AppError(
      'VALIDATION_ERROR',
      input.kind === 'LOGO_IMAGE'
        ? 'Organisation logo must be PNG, JPEG, or WEBP.'
        : 'Employee document must be PDF, PNG, JPEG, or WEBP.',
    );
  }

  const expectedExts = ALLOWED_EXTENSIONS[mimeType] ?? [];
  const lowerName = sanitized.toLowerCase();
  if (!expectedExts.some((ext) => lowerName.endsWith(ext))) {
    throw new AppError(
      'VALIDATION_ERROR',
      `File extension does not match declared MIME type "${mimeType}".`,
    );
  }

  const bytes = base64ToBytes(base64Payload);
  const maxBytes = input.kind === 'LOGO_IMAGE' ? MAX_LOGO_BYTES : MAX_DOCUMENT_BYTES;
  if (bytes.length === 0 || bytes.length > maxBytes) {
    throw new AppError(
      'VALIDATION_ERROR',
      `File size (${bytes.length} bytes) exceeds allowed range (1 byte - ${Math.round(maxBytes / (1024 * 1024))} MB).`,
    );
  }

  if (!verifyMagicBytes(mimeType, bytes)) {
    throw new AppError(
      'VALIDATION_ERROR',
      'File signature bytes do not match declared content type; upload rejected.',
    );
  }

  return {
    sanitizedFileName: sanitized,
    mimeType,
    sizeBytes: bytes.length,
    bytes,
    dataUrl: `data:${mimeType};base64,${base64Payload}`,
  };
}
