import {
  ALLOWED_IMAGE_MIME_TYPES,
  ALLOWED_PRIVATE_MIME_TYPES,
  type MediaBucketScope,
  type MediaCategory,
  PUBLIC_CMS_MEDIA_CATEGORIES,
} from '../../db/constants';
import { ApiError } from '../errors';

export const MAX_IMAGE_WIDTH = 4096;
export const MAX_IMAGE_HEIGHT = 4096;
export const MAX_IMAGE_PIXELS = 16_777_216;

export const MIME_EXTENSION_MAP: Record<string, readonly string[]> = {
  'image/png': ['png'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/webp': ['webp'],
  'application/pdf': ['pdf'],
};

export interface BinaryValidationResult {
  valid: boolean;
  sniffedMimeType: string | null;
  byteSize: number;
  sha256Hex: string;
  width: number | null;
  height: number | null;
  failureCode?: string;
  failureReason?: string;
  warnings: string[];
}

export function sanitizeOriginalFilename(rawName: string): {
  sanitizedFilename: string;
  extension: string;
} {
  if (rawName.includes('..') || rawName.includes('/') || rawName.includes('\\')) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid upload filename.', {
      filename: ['Filename must not contain directory separators or traversal sequences.'],
    });
  }

  const stripped = rawName.replace(/[\u0000-\u001F\u007F]/g, '').trim();

  if (!stripped || stripped.startsWith('.')) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid upload filename.', {
      filename: ['Filename contains path traversal sequences or invalid leading characters.'],
    });
  }

  const lastDot = stripped.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === stripped.length - 1) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Upload filename must include an allowed file extension.', {
      filename: ['File extension is missing or malformed.'],
    });
  }

  const baseRaw = stripped.slice(0, lastDot);
  const ext = stripped.slice(lastDot + 1).toLowerCase();

  if (!['png', 'jpg', 'jpeg', 'webp', 'pdf'].includes(ext)) {
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', `Unsupported or blocked file extension '.${ext}'.`, {
      filename: [`Extension '.${ext}' is not allowed.`],
    });
  }

  const safeBase = baseRaw
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 96);

  const sanitizedFilename = `${safeBase || 'asset'}.${ext}`;
  return {
    sanitizedFilename,
    extension: ext,
  };
}

export function validateScopeCategoryAndMime(params: {
  bucketScope: MediaBucketScope;
  category: MediaCategory;
  declaredMimeType: string;
  extension: string;
}): void {
  const isPublicCategory = (PUBLIC_CMS_MEDIA_CATEGORIES as readonly string[]).includes(params.category);
  if (params.bucketScope === 'public_cms' && !isPublicCategory) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Category is not permitted inside public_cms bucket.');
  }
  if (params.bucketScope === 'private_attachments' && isPublicCategory) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'CMS public categories belong in public_cms bucket.');
  }

  const normalizedMime = params.declaredMimeType.trim().toLowerCase();
  const allowedMimes =
    params.bucketScope === 'public_cms'
      ? (ALLOWED_IMAGE_MIME_TYPES as readonly string[])
      : (ALLOWED_PRIVATE_MIME_TYPES as readonly string[]);

  if (!allowedMimes.includes(normalizedMime)) {
    throw new ApiError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      `Content type '${normalizedMime}' is not allowed in '${params.bucketScope}'.`
    );
  }

  const expectedExts = MIME_EXTENSION_MAP[normalizedMime] ?? [];
  if (!expectedExts.includes(params.extension)) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      `Filename extension '.${params.extension}' does not match content type '${normalizedMime}'.`
    );
  }
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset]! << 24) |
      (bytes[offset + 1]! << 16) |
      (bytes[offset + 2]! << 8) |
      bytes[offset + 3]!) >>>
    0
  );
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>>
    0
  );
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset]! << 8) | bytes[offset + 1]!) >>> 0;
}

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
  return new TextDecoder('latin1').decode(bytes.subarray(offset, offset + length));
}

function hasDangerousPolyglotPrefix(bytes: Uint8Array): boolean {
  const sample = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.byteLength, 512)));
  const lower = sample.trimStart().toLowerCase();
  if (
    lower.startsWith('<svg') ||
    lower.startsWith('<?xml') ||
    lower.startsWith('<html') ||
    lower.startsWith('<!doctype html') ||
    lower.startsWith('<script')
  ) {
    return true;
  }
  // MZ (PE/EXE), ELF, ZIP/Office/JAR, Mach-O
  if (bytes.byteLength >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a) return true;
  if (bytes.byteLength >= 4 && bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return true;
  if (bytes.byteLength >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) return true;
  return false;
}

function parsePngDimensions(bytes: Uint8Array): { ok: true; width: number; height: number } | { ok: false; reason: string } {
  if (bytes.byteLength < 33) {
    return { ok: false, reason: 'PNG file is truncated below minimum structural header length.' };
  }
  const pngSig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < pngSig.length; i += 1) {
    if (bytes[i] !== pngSig[i]) {
      return { ok: false, reason: 'Invalid PNG magic signature.' };
    }
  }
  const ihdrLen = readUint32BE(bytes, 8);
  const ihdrTag = asciiAt(bytes, 12, 4);
  if (ihdrLen !== 13 || ihdrTag !== 'IHDR') {
    return { ok: false, reason: 'Malformed PNG IHDR header chunk.' };
  }
  const width = readUint32BE(bytes, 16);
  const height = readUint32BE(bytes, 20);
  if (width === 0 || height === 0) {
    return { ok: false, reason: 'PNG image reports zero width or height.' };
  }
  // Verify PNG IEND trailer marker anywhere near tail or full buffer chunk walk
  let hasIend = false;
  for (let i = Math.max(0, bytes.byteLength - 64); i <= bytes.byteLength - 8; i += 1) {
    if (
      bytes[i] === 0x49 &&
      bytes[i + 1] === 0x45 &&
      bytes[i + 2] === 0x4e &&
      bytes[i + 3] === 0x44
    ) {
      hasIend = true;
      break;
    }
  }
  if (!hasIend) {
    return { ok: false, reason: 'PNG stream lacks structural IEND terminator chunk.' };
  }
  return { ok: true, width, height };
}

function parseJpegDimensions(bytes: Uint8Array): { ok: true; width: number; height: number } | { ok: false; reason: string } {
  if (bytes.byteLength < 12 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) {
    return { ok: false, reason: 'Invalid JPEG SOI magic signature.' };
  }
  let offset = 2;
  let width: number | null = null;
  let height: number | null = null;
  let sawEoi = false;

  while (offset + 1 < bytes.byteLength) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset < bytes.byteLength && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.byteLength) break;
    const marker = bytes[offset]!;
    offset += 1;

    if (marker === 0xd9) {
      sawEoi = true;
      break;
    }
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (offset + 2 > bytes.byteLength) {
      return { ok: false, reason: 'Truncated JPEG segment length.' };
    }
    const segLen = readUint16BE(bytes, offset);
    if (segLen < 2 || offset + segLen > bytes.byteLength) {
      return { ok: false, reason: 'Malformed JPEG segment bounds.' };
    }

    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (segLen < 7) {
        return { ok: false, reason: 'Malformed JPEG SOF frame header.' };
      }
      height = readUint16BE(bytes, offset + 3);
      width = readUint16BE(bytes, offset + 5);
    }

    if (marker === 0xda) {
      // Entropy-coded scan until trailing EOI marker check
      break;
    }
    offset += segLen;
  }

  for (let i = bytes.byteLength - 2; i >= Math.max(0, bytes.byteLength - 16); i -= 1) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) {
      sawEoi = true;
      break;
    }
  }

  if (!sawEoi) {
    return { ok: false, reason: 'JPEG stream is missing EOI end-of-image marker.' };
  }
  if (!width || !height) {
    return { ok: false, reason: 'JPEG image lacks parseable SOF dimensions.' };
  }
  return { ok: true, width, height };
}

function parseWebpDimensions(bytes: Uint8Array): { ok: true; width: number; height: number } | { ok: false; reason: string } {
  if (bytes.byteLength < 24) {
    return { ok: false, reason: 'WebP file is truncated below minimum RIFF header.' };
  }
  if (asciiAt(bytes, 0, 4) !== 'RIFF' || asciiAt(bytes, 8, 4) !== 'WEBP') {
    return { ok: false, reason: 'Invalid RIFF/WEBP magic signature.' };
  }
  const declaredRiffSize = readUint32LE(bytes, 4);
  if (declaredRiffSize + 8 > bytes.byteLength + 1) {
    return { ok: false, reason: 'Truncated WebP RIFF payload.' };
  }

  const chunkTag = asciiAt(bytes, 12, 4);
  if (chunkTag === 'VP8X') {
    if (bytes.byteLength < 30) {
      return { ok: false, reason: 'Truncated VP8X WebP header.' };
    }
    const widthMinusOne = bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16);
    const heightMinusOne = bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16);
    return { ok: true, width: widthMinusOne + 1, height: heightMinusOne + 1 };
  }
  if (chunkTag === 'VP8L') {
    if (bytes.byteLength < 25 || bytes[20] !== 0x2f) {
      return { ok: false, reason: 'Malformed VP8L WebP header.' };
    }
    const bits = readUint32LE(bytes, 21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return { ok: true, width, height };
  }
  if (chunkTag === 'VP8 ') {
    if (bytes.byteLength < 30 || bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
      return { ok: false, reason: 'Malformed VP8 lossy WebP frame header.' };
    }
    const rawW = bytes[26]! | (bytes[27]! << 8);
    const rawH = bytes[28]! | (bytes[29]! << 8);
    return { ok: true, width: rawW & 0x3fff, height: rawH & 0x3fff };
  }

  return { ok: false, reason: 'Unsupported or malformed WebP bitstream chunk.' };
}

function inspectPdfStructure(bytes: Uint8Array): { ok: true; warnings: string[] } | { ok: false; reason: string; code: string } {
  if (bytes.byteLength < 32 || !asciiAt(bytes, 0, 8).startsWith('%PDF-1.')) {
    return {
      ok: false,
      code: 'INVALID_PDF_HEADER',
      reason: 'File does not begin with a valid %PDF-1.x signature.',
    };
  }
  const tailSlice = new TextDecoder('latin1').decode(
    bytes.subarray(Math.max(0, bytes.byteLength - 2048))
  );
  if (!tailSlice.includes('%%EOF')) {
    return {
      ok: false,
      code: 'TRUNCATED_PDF',
      reason: 'PDF document lacks structural %%EOF trailer.',
    };
  }

  const textSample = new TextDecoder('latin1').decode(bytes);
  const suspiciousTokens = ['/JavaScript', '/JS', '/OpenAction', '/Launch', '/RichMedia', '/EmbeddedFile'];
  for (const token of suspiciousTokens) {
    if (textSample.includes(token)) {
      return {
        ok: false,
        code: 'SUSPICIOUS_ACTIVE_PDF_CONTENT',
        reason: `PDF contains active scripting or embedded action token (${token}) blocked by security policy.`,
      };
    }
  }

  const warnings: string[] = [];
  if (textSample.includes('/URI')) {
    warnings.push('PDF contains /URI link dictionary entries (reviewed under private scope).');
  }
  return { ok: true, warnings };
}

export async function validateUploadedBinary(params: {
  bytes: Uint8Array;
  expectedMimeType: string;
  bucketScope: MediaBucketScope;
  maxBytes: number;
  expectedSha256Hex?: string | null;
}): Promise<BinaryValidationResult> {
  const sha256Hex = await computeSha256Hex(params.bytes);
  const byteSize = params.bytes.byteLength;

  if (byteSize === 0) {
    return {
      valid: false,
      sniffedMimeType: null,
      byteSize,
      sha256Hex,
      width: null,
      height: null,
      failureCode: 'EMPTY_PAYLOAD',
      failureReason: 'Uploaded binary file cannot be empty.',
      warnings: [],
    };
  }

  if (byteSize > params.maxBytes) {
    return {
      valid: false,
      sniffedMimeType: null,
      byteSize,
      sha256Hex,
      width: null,
      height: null,
      failureCode: 'PAYLOAD_TOO_LARGE',
      failureReason: `Uploaded byte size (${byteSize}) exceeds allowed session limit (${params.maxBytes}).`,
      warnings: [],
    };
  }

  if (params.expectedSha256Hex && params.expectedSha256Hex.toLowerCase() !== sha256Hex) {
    return {
      valid: false,
      sniffedMimeType: null,
      byteSize,
      sha256Hex,
      width: null,
      height: null,
      failureCode: 'SHA256_MISMATCH',
      failureReason: 'Uploaded binary SHA-256 digest does not match declared session checksum.',
      warnings: [],
    };
  }

  if (hasDangerousPolyglotPrefix(params.bytes)) {
    return {
      valid: false,
      sniffedMimeType: null,
      byteSize,
      sha256Hex,
      width: null,
      height: null,
      failureCode: 'DANGEROUS_BINARY_SIGNATURE',
      failureReason: 'Uploaded payload matched executable, archive, SVG, or HTML/script signature.',
      warnings: [],
    };
  }

  const expected = params.expectedMimeType.trim().toLowerCase();
  if (expected === 'application/pdf') {
    if (params.bucketScope !== 'private_attachments') {
      return {
        valid: false,
        sniffedMimeType: 'application/pdf',
        byteSize,
        sha256Hex,
        width: null,
        height: null,
        failureCode: 'PDF_NOT_ALLOWED_IN_PUBLIC_BUCKET',
        failureReason: 'PDF documents are restricted to private_attachments bucket.',
        warnings: [],
      };
    }
    const pdfCheck = inspectPdfStructure(params.bytes);
    if (!pdfCheck.ok) {
      return {
        valid: false,
        sniffedMimeType: null,
        byteSize,
        sha256Hex,
        width: null,
        height: null,
        failureCode: pdfCheck.code,
        failureReason: pdfCheck.reason,
        warnings: [],
      };
    }
    return {
      valid: true,
      sniffedMimeType: 'application/pdf',
      byteSize,
      sha256Hex,
      width: null,
      height: null,
      warnings: pdfCheck.warnings,
    };
  }

  let dimResult:
    | { ok: true; width: number; height: number }
    | { ok: false; reason: string };

  if (expected === 'image/png') {
    dimResult = parsePngDimensions(params.bytes);
  } else if (expected === 'image/jpeg') {
    dimResult = parseJpegDimensions(params.bytes);
  } else if (expected === 'image/webp') {
    dimResult = parseWebpDimensions(params.bytes);
  } else {
    return {
      valid: false,
      sniffedMimeType: null,
      byteSize,
      sha256Hex,
      width: null,
      height: null,
      failureCode: 'UNSUPPORTED_MEDIA_TYPE',
      failureReason: `Unsupported target MIME type '${expected}'.`,
      warnings: [],
    };
  }

  if (!dimResult.ok) {
    return {
      valid: false,
      sniffedMimeType: null,
      byteSize,
      sha256Hex,
      width: null,
      height: null,
      failureCode: 'MAGIC_OR_STRUCTURE_FAILED',
      failureReason: dimResult.reason,
      warnings: [],
    };
  }

  if (
    dimResult.width > MAX_IMAGE_WIDTH ||
    dimResult.height > MAX_IMAGE_HEIGHT ||
    dimResult.width * dimResult.height > MAX_IMAGE_PIXELS
  ) {
    return {
      valid: false,
      sniffedMimeType: expected,
      byteSize,
      sha256Hex,
      width: dimResult.width,
      height: dimResult.height,
      failureCode: 'IMAGE_DIMENSIONS_EXCEEDED',
      failureReason: `Image dimensions ${dimResult.width}x${dimResult.height} exceed decompression safety limits (max ${MAX_IMAGE_WIDTH}x${MAX_IMAGE_HEIGHT} and ${MAX_IMAGE_PIXELS} pixels).`,
      warnings: [],
    };
  }

  return {
    valid: true,
    sniffedMimeType: expected,
    byteSize,
    sha256Hex,
    width: dimResult.width,
    height: dimResult.height,
    warnings: [],
  };
}
