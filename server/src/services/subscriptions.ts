import { platformPrisma, type PlatformDb } from '../utils/platformPrisma.js';
import { keepAddOnsIn } from '../billing/addOns.js';
import { graceFor, type Grace } from '../billing/standing.js';
import { APP_CATALOG, APP_CODES, SELLABLE_APP_CODES, appByCode, appForFeature, isSellableApp } from '../constants/appCatalog.js';
import { isPlugin, pluginByCode, pluginHostIn, requiresWords, withPluginHosts } from '../constants/pluginCatalog.js';
import { statusWords } from '../utils/statusWords.js';
import { oncePerRead } from '../utils/accessCache.js';

/**
 * A tenant's subscription: which apps it bought, and where it sits in the
 * billing cycle. This is the COMMERCIAL truth. The existing entitlement layer
 * (AccountEntitlement + PLAN_CATALOG) is the ACCOUNTING-FEATURE truth, and this
 * feeds it: the accounting item's tier is written down as the account's plan,
 * so every feature check already in the code keeps working unchanged.
 *
 * App-level access (which tiles the shell lights up) is answered here, by app
 * code, which the feature layer never modelled.
 *
 * Deliberately gateway-agnostic: a subscription is honoured on its own fields,
 * whether a provider backs it or it was granted by hand.
 */

const GOOD = new Set(['trialing', 'active']);

export function inGoodStanding(sub: { status: string; currentPeriodEnd: Date | null; trialEndsAt: Date | null }): boolean {
  if (!GOOD.has(sub.status)) return false;
  const now = Date.now();
  if (sub.status === 'trialing' && sub.trialEndsAt) return sub.trialEndsAt.getTime() > now;
  if (sub.currentPeriodEnd) return sub.currentPeriodEnd.getTime() > now;
  return true; // open-ended / manual
}

export async function getSubscription(accountId: string, db: PlatformDb = platformPrisma) {
  const read = async () => db.subscription.findUnique({ where: { accountId }, include: { items: true } });
  /* Inside a caller's transaction, always what that transaction sees. */
  return db === platformPrisma ? oncePerRead(`subscription|${accountId}`, read) : read();
}

export type AppAccess = {
  /** False only for an explicitly grandfathered legacy account. */
  restricted: boolean;
  inGoodStanding: boolean;
  status: string | null;
  /** Apps the account owns, whatever its standing. Drives what the shell shows. */
  ownedApps: string[];
  /** Apps it may use right now (owned AND in good standing). Drives enforcement. */
  entitledApps: string[];
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
  /** Set while the paid period is over but the unpaid renewal still has time (billing/standing.ts). */
  grace?: Grace | null;
};

/**
 * What the account may have, at the level of whole apps.
 *
 * Existing accounts without a subscription were explicitly marked by the
 * rollout migration, preserving their previous access. Any unmarked account
 * without a subscription fails closed. New signups receive an explicit
 * bootstrap subscription, so missing provisioning cannot silently grant apps.
 *
 * Lapsing does not hide owned apps: the shell keeps showing them (the data is
 * the customer's) and warns; enforcement uses entitledApps.
 */
export async function appAccess(accountId: string): Promise<AppAccess> {
  const sub = await getSubscription(accountId);
  if (!sub) {
    const legacy = await platformPrisma.account.findUnique({ where: { id: accountId }, select: { legacyUnrestrictedAt: true } });
    if (!legacy?.legacyUnrestrictedAt) {
      return {
        restricted: true,
        inGoodStanding: false,
        status: null,
        ownedApps: [],
        entitledApps: [],
        trialEndsAt: null,
        currentPeriodEnd: null,
      };
    }
    return {
      restricted: false,
      inGoodStanding: true,
      status: null,
      ownedApps: [...SELLABLE_APP_CODES],
      entitledApps: [...SELLABLE_APP_CODES],
      trialEndsAt: null,
      currentPeriodEnd: null,
    };
  }
  const grace = (await graceFor([sub])).get(accountId) ?? null;
  const good = inGoodStanding(sub) || Boolean(grace);
  const owned = sub.items.map((i) => i.appCode);
  /* A plugin is usable only beside an app it works with (constants/pluginCatalog.ts). */
  const usable = withPluginHosts(owned);
  return {
    restricted: true,
    inGoodStanding: good,
    status: sub.status,
    ownedApps: owned,
    entitledApps: good ? usable : [],
    trialEndsAt: sub.trialEndsAt,
    currentPeriodEnd: sub.currentPeriodEnd,
    grace,
  };
}

/** 24 Nov 2026, the way a sentence to the customer says a date. */
const onDay = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

/**
 * Why an owned app is not usable right now, in a plain sentence, or null
 * while it is. A trial that ran out is said as that; anything else as the
 * subscription's own state. The shell shows it under the bar and every
 * refused change carries it (middleware/rbac.ts).
 */
export function lapseReason(sub: { status: string; trialEndsAt: Date | null; currentPeriodEnd: Date | null } | null | undefined): string | null {
  if (!sub || inGoodStanding(sub)) return null;
  if (sub.status === 'trialing') return `Your free trial ended${sub.trialEndsAt ? ` on ${onDay(sub.trialEndsAt)}` : ''}. Everything is still here to read. To keep working, choose a plan or write to sales@clor.in.`;
  if (sub.status === 'past_due') return 'A payment for your CLOR subscription is overdue. Everything is still here to read; to keep working, settle it or write to sales@clor.in.';
  if (sub.status === 'active' && sub.currentPeriodEnd) return `Your paid period ended on ${onDay(sub.currentPeriodEnd)}. Everything is still here to read. To keep working, pay any open invoice under Admin center → Billing or write to sales@clor.in.`;
  return `Your CLOR subscription is ${statusWords(sub.status)}. Everything is still here to read; to keep working, write to sales@clor.in.`;
}

export type AppStanding = { state: 'entitled' } | { state: 'lapsed'; reason: string } | { state: 'none' };

/**
 * Where an app stands for an account: usable, owned but lapsed (a trial that
 * ended, a payment overdue), or not on the subscription at all. A lapsed app
 * is read-only: the data is the customer's, so reading goes on; changes stop,
 * with the reason.
 */
export async function appStanding(accountId: string, appCode: string): Promise<AppStanding> {
  const access = await appAccess(accountId);
  if (access.entitledApps.includes(appCode)) return { state: 'entitled' };
  if (!access.ownedApps.includes(appCode)) return { state: 'none' };
  const plugin = pluginByCode(appCode);
  if (plugin && !pluginHostIn(appCode, access.ownedApps)) {
    const names = Object.fromEntries(APP_CATALOG.map((a) => [a.code, a.name]));
    return { state: 'lapsed', reason: `${plugin.name} works with ${requiresWords(plugin, names)}, and none of them is on this account’s subscription. Everything is still here to read; an owner can add one under Admin center → Billing.` };
  }
  return { state: 'lapsed', reason: lapseReason({ status: access.status || 'cancelled', trialEndsAt: access.trialEndsAt, currentPeriodEnd: access.currentPeriodEnd }) || 'This subscription has lapsed.' };
}

/** App codes the account may use right now. */
export async function subscribedAppCodes(accountId: string): Promise<string[]> {
  return (await appAccess(accountId)).entitledApps;
}

/**
 * Whether switching a feature flag ON would open an app the account has not
 * bought. null = allowed (not an app switch, or the app is owned and usable).
 */
export async function appOwnershipReason(accountId: string, featureKey: string): Promise<string | null> {
  const app = appForFeature(featureKey);
  if (!app) return null;
  const access = await appAccess(accountId);
  if (access.entitledApps.includes(app.code)) return null;
  if (access.ownedApps.includes(app.code)) return `This subscription ${access.status === 'active' ? 'has reached the end of its paid period' : `is ${statusWords(access.status)}`}, so ${app.name} is paused. An owner can renew it under Admin center → Billing.`;
  return `${app.name} is not on this account's subscription.`;
}

export async function isAppEntitled(accountId: string, appCode: string): Promise<boolean> {
  return (await subscribedAppCodes(accountId)).includes(appCode);
}

export type SetSubscriptionInput = {
  apps: { appCode: string; tier?: string | null; seats?: number | null; priceModel?: string | null; unitAmount?: number | null }[];
  status?: string;
  billingInterval?: string | null;
  trialDays?: number | null;
  trialEndsAt?: Date | null;
  currentPeriodEnd?: Date | null;
};

/**
 * People includes Attendance (owner, 9 Nov 2026), so the two are never sold side
 * by side: with People on the plan, Attendance (when carried) is free, never priced
 * again (platform audit, 11 Nov 2026: nothing stopped one company paying for
 * both). Moving from Attendance to People keeps every record, because both read
 * the same employees, days and leave.
 */
export function peopleIncludesAttendance<T extends { appCode: string; priceModel?: string | null; unitAmount?: number | null; seats?: number | null }>(apps: T[]): T[] {
  if (!apps.some((a) => a.appCode === 'people')) return apps;
  return apps.map((a) => (a.appCode === 'attendance' ? ({ ...a, priceModel: 'free', unitAmount: null, seats: null } as T) : a));
}

/**
 * Create or replace a subscription by hand (the admin/manual path, and what the
 * gateway adapters call after a provider confirms). Pricing fields are optional
 * because no pricing model is chosen yet.
 */
export async function setSubscription(accountId: string, input: SetSubscriptionInput, db?: PlatformDb) {
  /* Plugins are subscription items too (constants/pluginCatalog.ts); usable only beside an app they work with. */
  const apps = peopleIncludesAttendance((input.apps || []).filter((a) => isSellableApp(a.appCode) || isPlugin(a.appCode)));
  const trialEndsAt =
    input.trialEndsAt ??
    (input.trialDays && input.trialDays > 0 ? new Date(Date.now() + input.trialDays * 86400000) : null);
  const status = input.status || (trialEndsAt ? 'trialing' : 'active');
  const current = await getSubscription(accountId, db);
  const before = new Set(current?.items.map((i) => i.appCode) || []);
  /*
   * The paid period. Given: it is set (null clears it). Not given: the stored
   * one is kept, unless it has already ended and the subscription is being
   * made active. Then it is dropped (open-ended, as a grant by hand is): an
   * ops grant or reopen on a lapsed account used to keep the old end and
   * leave the account "active" but lapsed. A caller that must keep the dates
   * exactly (changing apps) passes them.
   */
  const lapsed = Boolean(current?.currentPeriodEnd && current.currentPeriodEnd.getTime() <= Date.now());
  const currentPeriodEnd = input.currentPeriodEnd !== undefined ? input.currentPeriodEnd : status === 'active' && lapsed ? null : undefined;

  /*
   * A-17: the subscription and its items change together or not at all — a
   * failure between deleting the old items and writing the new ones used to
   * leave the account owning nothing. Given a transaction (`db`), everything
   * here, the entitlement and the app switches too, is written in it, so a
   * caller with more to write (a deal) commits all of it or none.
   */
  const write = async (tx: PlatformDb) => {
    const row = await tx.subscription.upsert({
      where: { accountId },
      create: {
        accountId,
        status,
        billingInterval: input.billingInterval ?? null,
        trialEndsAt,
        currentPeriodEnd: currentPeriodEnd ?? null,
      },
      update: {
        status,
        billingInterval: input.billingInterval ?? undefined,
        trialEndsAt: trialEndsAt ?? undefined,
        currentPeriodEnd,
      },
    });

    // Replace items wholesale — simplest correct semantics for a manual set.
    await tx.subscriptionItem.deleteMany({ where: { subscriptionId: row.id } });
    for (const a of apps) {
      await tx.subscriptionItem.create({
        data: {
          subscriptionId: row.id,
          appCode: a.appCode,
          tier: a.tier ?? null,
          seats: a.seats ?? null,
          priceModel: a.priceModel ?? null,
          unitAmount: a.unitAmount ?? null,
        },
      });
    }
    /* Apps the customer added on their own stay on, unless this plan now includes them (billing/addOns.ts). */
    kept = await keepAddOnsIn(tx, accountId, row.id, new Set(apps.map((a) => a.appCode)));
    return row;
  };
  let kept: string[] = [];
  if (db) await write(db);
  else await platformPrisma.$transaction((tx) => write(tx));

  await syncAccountEntitlement(accountId, db);
  await syncAppSwitches(accountId, before, new Set([...apps.map((a) => a.appCode), ...kept]), db);
  return getSubscription(accountId, db);
}

/**
 * Apps follow the subscription (founder, 22 Oct 2026): an app added is
 * switched on for every company in the account, one taken away is switched
 * off. Only apps that changed are touched, so a company that switched an
 * owned app off keeps it off when something else in the subscription changes.
 * A first subscription counts as adding what it holds.
 */
export async function syncAppSwitches(accountId: string, before: Set<string>, after: Set<string>, db: PlatformDb = platformPrisma) {
  const orgs = await db.org.findMany({ where: { accountId }, select: { id: true } });
  for (const app of APP_CATALOG) {
    if (!app.featureKey || !app.available) continue;
    const now = after.has(app.code);
    if (before.has(app.code) === now) continue;
    for (const o of orgs) {
      await db.featureSetting.upsert({
        where: { orgId_key: { orgId: o.id, key: app.featureKey } },
        update: { enabled: now, updatedByUserId: 'subscription' },
        create: { accountId, orgId: o.id, key: app.featureKey, enabled: now, updatedByUserId: 'subscription' },
      });
    }
  }
}

/**
 * Bridge to the existing feature-entitlement layer. The accounting item's tier
 * becomes the account's plan + status + validUntil, so entitlementFor() and
 * every feature gate already in the app reflect the subscription with no change
 * to that code.
 */
export async function syncAccountEntitlement(accountId: string, db: PlatformDb = platformPrisma) {
  const sub = await getSubscription(accountId, db);
  const acct = sub?.items.find((i) => i.appCode === 'accounting');
  if (!acct) return; // no accounting item -> leave entitlement at its default (FULL)
  const planKey = acct.tier || 'FULL';
  const status = sub && inGoodStanding(sub) ? (sub.status === 'trialing' ? 'TRIAL' : 'ACTIVE') : 'PAST_DUE';
  /* The trial's end counts only during the trial: a paid subscription keeps the date as history. */
  const validUntil = (sub?.status === 'trialing' ? sub.trialEndsAt : null) ?? sub?.currentPeriodEnd ?? null;
  await db.accountEntitlement.upsert({
    where: { accountId },
    create: { accountId, planKey, status, validUntil },
    update: { planKey, status, validUntil },
  });
}

/* Gateway events (webhooks, manual payments, retries) are applied in billing/events.ts. */

export { APP_CODES, appByCode };
