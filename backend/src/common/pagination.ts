import { BadRequestException } from '@nestjs/common';

export interface PageCursor {
  createdAt: string;
  id: string;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Opaque keyset cursor for `(created_at DESC, id DESC)` lists. */
export function encodeCursor(createdAt: Date | string, id: string): string {
  const iso = (
    createdAt instanceof Date ? createdAt : new Date(createdAt)
  ).toISOString();
  return Buffer.from(`${iso}|${id}`, 'utf8').toString('base64url');
}

/** Decode a cursor produced by [encodeCursor]; invalid values get 400. */
export function decodeCursor(cursor: string): PageCursor {
  try {
    const decoded = Buffer.from(cursor, 'base64url').toString('utf8');
    const separator = decoded.indexOf('|');
    if (separator <= 0) {
      throw new Error('Missing separator');
    }
    const createdAt = decoded.slice(0, separator);
    const id = decoded.slice(separator + 1);
    if (Number.isNaN(Date.parse(createdAt)) || !UUID_PATTERN.test(id)) {
      throw new Error('Invalid cursor fields');
    }
    return { createdAt: new Date(createdAt).toISOString(), id };
  } catch {
    throw new BadRequestException({
      code: 'VALIDATION_ERROR',
      message: 'cursor is not valid',
    });
  }
}
