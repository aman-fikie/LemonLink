/**
 * Small built-in list of common passwords rejected at registration, as planned
 * in docs/architecture/security-architecture.md. The check is case-insensitive.
 */
export const COMMON_PASSWORDS: ReadonlySet<string> = new Set([
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  '1234567890',
  'qwerty123',
  'qwertyuiop',
  'letmein1',
  'iloveyou',
  'welcome1',
  'admin123',
  'lemonlink',
  'lemonlink123',
  'changeme',
]);

/** Normalise a username: trim and lower-case (stored lower-case). */
export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

/** Normalise an email address for storage and lookup. */
export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * Normalise a phone number: remove spaces and hyphens, keep a leading plus.
 * The result is checked against E.164-style digits by the DTO validators.
 */
export function normalizePhone(value: string): string {
  return value.trim().replace(/[\s-]/g, '');
}

/**
 * Normalise a login identifier. It can be a username, email, or phone number.
 */
export function normalizeIdentifier(value: string): string {
  const trimmed = value.trim();
  if (trimmed.includes('@')) {
    return trimmed.toLowerCase();
  }
  const compact = trimmed.replace(/[\s-]/g, '');
  // A pure digit / +digit value is a phone; otherwise it is a username.
  if (/^\+?[0-9]{7,15}$/.test(compact)) {
    return compact;
  }
  return trimmed.toLowerCase();
}

export const PHONE_PATTERN = /^\+?[0-9]{7,15}$/;
export const USERNAME_PATTERN = /^[a-z0-9_]{3,30}$/;
export const MAX_USERNAME_LENGTH = 30;
