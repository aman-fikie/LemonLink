/** Workers stay off in unit tests unless explicitly enabled. */
export function workersEnabled(): boolean {
  const raw = process.env.NOTIFICATIONS_WORKERS_ENABLED?.trim().toLowerCase();
  if (raw === 'false' || raw === '0') return false;
  if (raw === 'true' || raw === '1') return true;
  return process.env.NODE_ENV !== 'test';
}
