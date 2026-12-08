/**
 * Start a company from a setup (plan 2026-12-07, KTD2): one module per setup
 * area. `capture` reads a company's setup into plain JSON that keeps the
 * source ids; `apply` writes it into another company inside one transaction
 * on the area's own database, turning source ids into new ids through idMap.
 *
 * Every apply is find-or-create on a natural key (a name, a code, a date and
 * name), so running it twice never makes a second row: the job record skips
 * areas already done, and this is the second line of defence.
 */

export type Db = 'platform' | 'people' | 'payroll';

/** The company a capture reads from, or an apply writes into. */
export type CompanyRef = { accountId: string; orgId: string; userId: string };

/** Source id -> new id, shared across areas within one start. */
export type IdMap = Record<string, string>;

export type AreaModule = {
  key: string;
  label: string;
  /** One plain line under the label in the picker. */
  description: string;
  /**
   * R5: made-up examples in the sample company (parties, items). Offered from
   * the sample unticked, with a note saying so.
   */
  sampleDefaultOff?: boolean;
  /** The database the area writes to; its apply runs in one transaction there. */
  db: Db;
  /** Areas whose ids this one maps through idMap when they were applied first. */
  after: string[];
  /**
   * Every table the area reads or writes, as `db.Model` (KTD8). A test holds
   * this against the record tables: no area may touch one.
   */
  tables: string[];
  /** Shown in the picker. Books areas (U7) slot in with false until agreed. */
  offered: boolean;
  capture(source: CompanyRef): Promise<unknown>;
  apply(tx: any, target: CompanyRef, data: any, idMap: IdMap): Promise<{ created: number; reused: number }>;
};

/** Bookkeeping columns that never travel: the new company gets its own. */
const META = ['accountId', 'orgId', 'branchId', 'createdByUserId', 'updatedByUserId', 'createdAt', 'updatedAt'];

/**
 * A row as plain JSON (Decimals become strings, dates ISO strings) without the
 * bookkeeping columns and without `omit`. `id` stays: it is the source id.
 */
export function plain<T extends Record<string, unknown>>(row: T, omit: string[] = []): Record<string, any> {
  const out: Record<string, any> = JSON.parse(JSON.stringify(row));
  for (const k of [...META, ...omit]) delete out[k];
  return out;
}

/** Map one source id; null when the area that owned it was not copied. */
export const mapId = (idMap: IdMap, id: unknown): string | null => (typeof id === 'string' && id && idMap[id]) || null;

/** Map a list of source ids, leaving out those not copied. */
export const mapIds = (idMap: IdMap, ids: unknown): string[] => (Array.isArray(ids) ? ids.map((i) => mapId(idMap, i)).filter((x): x is string => Boolean(x)) : []);

export const counter = () => {
  const c = { created: 0, reused: 0 };
  return c;
};
