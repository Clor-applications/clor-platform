export const DATABASES = {
  platform: 'Platform',
  people: 'People and Attendance',
  payroll: 'Payroll',
  accounting: 'Books',
} as const;

type Database = keyof typeof DATABASES;

export interface Readiness {
  ok: boolean;
  status: number;
  checks?: Partial<Record<Database, boolean>>;
}

/** Keep only the readiness flags CLOR publishes for its four databases. */
export async function readReadiness(response: Response): Promise<Readiness> {
  const body = await response.json().catch(() => null) as { checks?: Partial<Record<Database, unknown>> } | null;
  const checks: NonNullable<Readiness['checks']> = {};
  for (const key of Object.keys(DATABASES) as Database[]) {
    const value = body?.checks?.[key];
    if (typeof value === 'boolean') checks[key] = value;
  }
  const result = { ok: response.status === 200, status: response.status };
  return Object.keys(checks).length ? { ...result, checks } : result;
}

// The browser can refresh these checks. It never chooses which host to contact.
export const PLATFORM_SURFACES = [
  { id: 'admin', name: 'Admin Centre', url: 'https://app.clor.in/' },
  { id: 'people', name: 'People', url: 'https://people.clor.in/' },
  { id: 'attendance', name: 'Attendance', url: 'https://attendance.clor.in/' },
  { id: 'payroll', name: 'Payroll', url: 'https://payroll.clor.in/' },
  { id: 'books', name: 'Books', url: 'https://books.clor.in/' },
  { id: 'ops', name: 'Ops Portal', url: 'https://ops.clor.in/' },
  { id: 'console', name: 'Engineering Console', url: 'https://console.clor.in/' },
  { id: 'website', name: 'CLOR website', url: 'https://clor.in/' },
];

export async function checkFrontDoor(url: string, fetcher: typeof fetch) {
  const response = await fetcher(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(7000) });
  return response.status;
}
