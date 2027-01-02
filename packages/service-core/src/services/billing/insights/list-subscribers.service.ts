import type { Clock } from '@repo/billing-verticals-contract';
import { type DrizzleClient, getDb, inArray, plans, subscriptions, users } from '@repo/db';
import { type BillingCycle, SUBSCRIBER_SITUATIONS, type SubscriberSituation } from '@repo/schemas';
import type { Actor } from '../../../types/index.js';
import { resolvePlanDisplayName } from '../plan-display-name.js';
import { assertAdminSubscriptionReadPermitted } from '../subscription/admin-subscription-read-authorization.js';
import { readLastCreditedCharges } from './last-credited-charge.js';
import { readSubscriberPopulation, type Subscriber } from './subscriber-population.js';

/** Filters over resolved subscriber values; supplied instants are inclusive. */
export interface ListSubscribersInput {
    readonly actor: Actor;
    readonly page: number;
    readonly pageSize: number;
    readonly q?: string;
    readonly vertical?: string | null;
    readonly situation?: SubscriberSituation;
    readonly planId?: string;
    readonly cycle?: BillingCycle;
    readonly paymentMethod?: string;
    readonly nextChargeFrom?: Date;
    readonly nextChargeTo?: Date;
    readonly includeInternal: boolean;
    readonly sort: 'nextChargeAt' | 'amount' | 'customer' | 'since';
    readonly order: 'asc' | 'desc';
}

type Ports = { readonly clock: Clock; readonly executor?: DrizzleClient };

function snapshot<T>(ports: Ports, run: (executor: DrizzleClient) => Promise<T>) {
    return ports.executor
        ? run(ports.executor)
        : getDb().transaction(run, {
              isolationLevel: 'repeatable read',
              accessMode: 'read only'
          });
}

function resolveCharge(row: Subscriber) {
    const charge = row.charging.find(
        ({ subscriptionId }) => subscriptionId === row.title?.subscriptionId
    );
    const { amountMinor, cycle, currency } = charge ?? {};
    const price =
        amountMinor != null && cycle && currency ? { amountMinor, cycle, currency } : null;
    const addons = row.charging.filter(({ kind }) => kind === 'ADDON');
    return {
        price,
        nextAmountMinor: price?.amountMinor ?? null,
        nextChargeAt: row.title?.nextChargeAt ?? null,
        addonsNextAmountMinor: addons.some(({ amountMinor }) => amountMinor === null)
            ? null
            : addons.reduce((sum, addon) => sum + (addon.amountMinor ?? 0), 0)
    };
}

async function readCustomers(db: DrizzleClient, rows: readonly Subscriber[]) {
    const ids = [...new Set(rows.map(({ userId }) => userId))];
    const records =
        ids.length === 0
            ? []
            : await db
                  .select({
                      id: users.id,
                      email: users.email,
                      displayName: users.displayName,
                      deletedAt: users.deletedAt
                  })
                  .from(users)
                  .where(inArray(users.id, ids));
    return new Map(
        records.map(({ deletedAt, ...customer }) => [
            customer.id,
            { ...customer, deleted: deletedAt !== null }
        ])
    );
}

/** Case and accent folding, as `safeIlike` does for the other customer searches. */
const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const titleIds = (rows: readonly Subscriber[]) =>
    rows.flatMap(({ title }) => (title ? [title.subscriptionId] : []));

async function readSince(db: DrizzleClient, rows: readonly Subscriber[]) {
    const ids = titleIds(rows);
    const records =
        ids.length === 0
            ? []
            : await db
                  .select({ id: subscriptions.id, since: subscriptions.createdAt })
                  .from(subscriptions)
                  .where(inArray(subscriptions.id, ids));
    return new Map(records.map(({ id, since }) => [id, since]));
}

function compare(
    left: string | number | null,
    right: string | number | null,
    order: 'asc' | 'desc'
) {
    if (left === null) return right === null ? 0 : 1;
    if (right === null) return -1;
    const result =
        typeof left === 'string' && typeof right === 'string'
            ? left.localeCompare(right, 'es')
            : Number(left) - Number(right);
    return order === 'asc' ? result : -result;
}

function countUnpriced(rows: readonly Subscriber[]): number {
    return rows.reduce(
        (count, row) =>
            count + row.charging.filter(({ amountMinor }) => amountMinor === null).length,
        0
    );
}

/** Filters and sorts one population snapshot before reading page metadata. */
export function listSubscribers(input: ListSubscribersInput, ports: Ports) {
    assertAdminSubscriptionReadPermitted({ actor: input.actor });
    return snapshot(ports, async (executor) => {
        const { rows } = await readSubscriberPopulation(
            { includeInternal: input.includeInternal, executor },
            ports
        );
        const candidates = rows
            .map((row) => ({ row, charge: resolveCharge(row) }))
            .filter(
                ({ row, charge }) =>
                    (input.vertical === undefined || row.vertical === input.vertical) &&
                    (input.situation === undefined || row.situation === input.situation) &&
                    (input.planId === undefined || row.title?.planId === input.planId) &&
                    (input.cycle === undefined || charge.price?.cycle === input.cycle) &&
                    (input.paymentMethod === undefined ||
                        row.title?.paymentMethod === input.paymentMethod) &&
                    (!input.nextChargeFrom ||
                        (charge.nextChargeAt !== null &&
                            charge.nextChargeAt >= input.nextChargeFrom)) &&
                    (!input.nextChargeTo ||
                        (charge.nextChargeAt !== null && charge.nextChargeAt <= input.nextChargeTo))
            );
        const q = input.q ? fold(input.q.trim()) : undefined;
        const earlyCustomers =
            q || input.sort === 'customer'
                ? await readCustomers(
                      executor,
                      candidates.map(({ row }) => row)
                  )
                : undefined;
        const matches = q
            ? candidates.filter(({ row }) => {
                  const customer = earlyCustomers?.get(row.userId);
                  return (
                      row.userId === q ||
                      row.title?.subscriptionId === q ||
                      row.charging.some(({ subscriptionId }) => subscriptionId === q) ||
                      fold(customer?.email ?? '').includes(q) ||
                      fold(customer?.displayName ?? '').includes(q)
                  );
              })
            : candidates;
        const earlySince =
            input.sort === 'since'
                ? await readSince(
                      executor,
                      matches.map(({ row }) => row)
                  )
                : undefined;
        const sortKey = ({ row, charge }: (typeof matches)[number]) => {
            switch (input.sort) {
                case 'customer': {
                    const customer = earlyCustomers?.get(row.userId);
                    return (customer?.displayName ?? customer?.email)?.toLowerCase() ?? null;
                }
                case 'since':
                    return earlySince?.get(row.title?.subscriptionId ?? '')?.getTime() ?? null;
                case 'amount':
                    return charge.nextAmountMinor;
                case 'nextChargeAt':
                    return charge.nextChargeAt?.getTime() ?? null;
            }
        };
        matches.sort(
            (a, b) =>
                compare(sortKey(a), sortKey(b), input.order) ||
                a.row.userId.localeCompare(b.row.userId) ||
                compare(a.row.vertical, b.row.vertical, 'asc')
        );
        const offset = (input.page - 1) * input.pageSize;
        const page = matches.slice(offset, offset + input.pageSize);
        const pageRows = page.map(({ row }) => row);
        const customers = earlyCustomers ?? (await readCustomers(executor, pageRows));
        const since = earlySince ?? (await readSince(executor, pageRows));
        const planIds = [
            ...new Set(pageRows.flatMap(({ title }) => (title?.planId ? [title.planId] : [])))
        ];
        const catalog =
            planIds.length === 0
                ? []
                : await executor
                      .select({ id: plans.id, slug: plans.slug, name: plans.name })
                      .from(plans)
                      .where(inArray(plans.id, planIds));
        const planById = new Map(catalog.map((plan) => [plan.id, plan]));
        const last = await readLastCreditedCharges({
            subscriptionIds: titleIds(pageRows),
            includeInternal: input.includeInternal,
            executor
        });
        const items = await Promise.all(
            page.map(async ({ row, charge }) => {
                const { userId, vertical, situation, title, internal, annualMinor, agreementId } =
                    row;
                const subscriptionId = title?.subscriptionId ?? null;
                const storedPlan = planById.get(title?.planId ?? '');
                return {
                    customer: customers.get(userId) ?? null,
                    vertical,
                    situation,
                    subscriptionId,
                    agreementId,
                    planId: title?.planId ?? null,
                    plan: storedPlan
                        ? await resolvePlanDisplayName({ vertical, plan: storedPlan })
                        : (title?.plan ?? null),
                    ...charge,
                    annualMinor,
                    internal,
                    paymentMethod: title?.paymentMethod ?? null,
                    lastCharge: subscriptionId ? (last.get(subscriptionId) ?? null) : null,
                    since: subscriptionId ? (since.get(subscriptionId) ?? null) : null
                };
            })
        );
        return {
            items,
            total: matches.length,
            unpricedCount: countUnpriced(matches.map(({ row }) => row))
        };
    });
}

/** Counts cards and unique paying customers from the same population as the list. */
export function summarizeSubscribers({ actor }: { readonly actor: Actor }, ports: Ports) {
    assertAdminSubscriptionReadPermitted({ actor });
    return snapshot(ports, async (executor) => {
        const { rows, unfinishedSignups } = await readSubscriberPopulation({ executor }, ports);
        const bySituation = Object.fromEntries(
            SUBSCRIBER_SITUATIONS.map((situation) => [situation, 0])
        );
        const byVertical: Record<string, number> = {};
        const paying = new Set<string>();
        for (const row of rows) {
            bySituation[row.situation] = (bySituation[row.situation] ?? 0) + 1;
            const key = row.vertical ?? 'agreement';
            byVertical[key] = (byVertical[key] ?? 0) + 1;
            if (row.charging.some(({ amountMinor }) => amountMinor !== null))
                paying.add(row.userId);
        }
        return {
            bySituation,
            byVertical,
            distinctPayingCustomers: paying.size,
            unfinishedSignups: unfinishedSignups.length,
            unpricedCount: countUnpriced(rows)
        };
    });
}
