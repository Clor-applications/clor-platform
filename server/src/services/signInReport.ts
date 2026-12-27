import { platformPrisma } from '../utils/platformPrisma.js';

const DAY = 86_400_000;
const IST = 330 * 60_000;

// Thirty India calendar days through now. Weeks cover the final 28 days.
// Both series use the same snapshot. No individual events leave the database.
export async function signInReport(accountId: string, now = new Date()) {
  const first = Math.floor((now.getTime() + IST) / DAY) - 29;
  const start = new Date(first * DAY - IST);
  // Prisma stores UTC in timestamp columns. Pass UTC wall times as text so
  // casting a timestamptz cannot shift the bounds to the database session zone.
  const from = start.toISOString().slice(0, 23);
  const through = now.toISOString().slice(0, 23);
  const rows = await platformPrisma.$queryRaw<{ period: 'day' | 'week'; bucket: number; total: number }[]>`
    WITH logins AS (
      SELECT floor(extract(epoch FROM ("createdAt" - ${from}::timestamp)) / 86400)::int AS day_index, "userId"
      FROM "AuthEvent"
      WHERE "accountId" = ${accountId} AND "eventType" = 'LOGIN_SUCCESS'
        AND "createdAt" >= ${from}::timestamp AND "createdAt" <= ${through}::timestamp
    )
    SELECT 'day' AS period, day_index AS bucket, count(*)::int AS total
      FROM logins GROUP BY day_index
    UNION ALL
    SELECT 'week' AS period, (day_index - 2) / 7 AS bucket, count(DISTINCT "userId")::int AS total
      FROM logins WHERE day_index >= 2 GROUP BY (day_index - 2) / 7
  `;
  const point = (day: number) => ({ date: new Date((first + day) * DAY).toISOString().slice(0, 10), count: 0 });
  const days = Array.from({ length: 30 }, (_, i) => point(i));
  const weeks = Array.from({ length: 4 }, (_, i) => point(2 + 7 * i));
  for (const { period, bucket, total } of rows) {
    (period === 'day' ? days : weeks)[bucket].count = total;
  }
  return { asOf: now.toISOString(), timeZone: 'Asia/Kolkata', days, weeks };
}
