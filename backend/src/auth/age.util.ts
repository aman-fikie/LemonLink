export const MINIMUM_AGE_YEARS = 13;

/**
 * Parse a strict ISO date string (YYYY-MM-DD). Returns null for invalid
 * calendar dates such as 2020-02-30.
 */
export function parseIsoDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

/** Age in complete years on `today` (UTC calendar dates). */
export function calculateAge(dateOfBirth: Date, today: Date): number {
  let age = today.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const monthDiff = today.getUTCMonth() - dateOfBirth.getUTCMonth();
  if (
    monthDiff < 0 ||
    (monthDiff === 0 && today.getUTCDate() < dateOfBirth.getUTCDate())
  ) {
    age -= 1;
  }
  return age;
}

export function ageBandFor(dateOfBirth: Date, today: Date): '13-17' | '18+' {
  return calculateAge(dateOfBirth, today) < 18 ? '13-17' : '18+';
}

export function isAdult(dateOfBirth: Date, today: Date): boolean {
  return calculateAge(dateOfBirth, today) >= 18;
}

/**
 * Safe default visibility for new posts and stories. Younger teens (13-17)
 * and accounts with missing or invalid date of birth default to connections.
 */
export function defaultVisibilityForDateOfBirth(
  dateOfBirth: string | null | undefined,
  today: Date = new Date(),
): 'public' | 'connections' {
  if (!dateOfBirth) {
    return 'connections';
  }
  const birth = parseIsoDate(dateOfBirth);
  if (!birth) {
    return 'connections';
  }
  return isAdult(birth, today) ? 'public' : 'connections';
}
