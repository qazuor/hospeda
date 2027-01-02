import type { Clock } from '@repo/billing-verticals-contract';
import {
    and,
    type DrizzleClient,
    eq,
    getDb,
    inArray,
    isNotNull,
    or,
    reconciliationMarks,
    safeIlike,
    users
} from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { z } from 'zod';
import { type Actor, ServiceError } from '../../../types/index.js';
import { assertAdminSubscriptionReadPermitted } from '../subscription/admin-subscription-read-authorization.js';
import { isOverdueCharge } from './charge-timing.js';
import { priceSubscriptions } from './price-subscriptions.js';
import { readMoneySubscriptions } from './read-money-subscriptions.js';

const querySchema = z.strictObject({
    state: z.enum(['grace', 'suspended', 'overdue']).optional(),
    q: z.string().trim().min(1).max(255).optional(),
    includeInternal: z.boolean().default(false),
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(100).default(20)
});

/** Filters and pagination for the unpaid subscription list. */
export type ListUnpaidQuery = z.input<typeof querySchema>;

/** One unpaid subscription and its current period price, if known. */
export interface ListedUnpaid {
    readonly id: string;
    readonly customer: {
        readonly id: string;
        readonly email: string;
        readonly displayName: string | null;
        readonly internal: boolean;
        readonly deleted: boolean;
    };
    readonly vertical: string | null;
    readonly plan: string | null;
    readonly planId: string | null;
    readonly state: 'grace' | 'suspended' | 'overdue';
    readonly since: Date | null;
    readonly suspendsAt: Date | null;
    readonly amountMinor: number | null;
    readonly cause: 'CHARGEBACK' | 'ARREARS';
}

function compareDates(left: Date | null, right: Date | null, descending: boolean): number {
    if (left === null) return right === null ? 0 : 1;
    if (right === null) return -1;
    return descending ? right.getTime() - left.getTime() : left.getTime() - right.getTime();
}

async function readUnpaidPage(
    executor: DrizzleClient,
    query: z.output<typeof querySchema>,
    now: Date
): Promise<{ readonly items: readonly ListedUnpaid[]; readonly total: number }> {
    const { state, q, includeInternal, page, pageSize } = query;
    const population = await readMoneySubscriptions({
        statuses: ['ACTIVE', 'GRACE_PERIOD', 'SUSPENDED'],
        includeInternal,
        executor
    });
    const candidates = population.flatMap((row) => {
        const overdue = isOverdueCharge(row, now);
        const rowState: ListedUnpaid['state'] | null =
            row.status === 'SUSPENDED'
                ? 'suspended'
                : row.status === 'GRACE_PERIOD'
                  ? 'grace'
                  : overdue
                    ? 'overdue'
                    : null;
        // An agreement owes once, on its payer (D54); a row with no method is not a child.
        if (
            row.paymentMethod === 'AGREEMENT' ||
            !row.userId ||
            !rowState ||
            (state === 'overdue' ? !overdue : state && rowState !== state)
        )
            return [];
        return [
            {
                row,
                userId: row.userId,
                state: rowState,
                since: rowState === 'overdue' ? row.nextChargeAt : row.graceStartedAt,
                suspendsAt: rowState === 'grace' ? row.graceEndsAt : null
            }
        ];
    });
    if (candidates.length === 0) return { items: [], total: 0 };

    const customers = await executor
        .select({
            id: users.id,
            email: users.email,
            displayName: users.displayName,
            deletedAt: users.deletedAt
        })
        .from(users)
        .where(
            and(
                inArray(users.id, [...new Set(candidates.map(({ userId }) => userId))]),
                q ? or(safeIlike(users.email, q), safeIlike(users.displayName, q)) : undefined
            )
        );
    const byId = new Map(customers.map((customer) => [customer.id, customer]));
    const matches = candidates.flatMap((candidate) => {
        const customer = byId.get(candidate.userId);
        return customer ? [{ ...candidate, customer }] : [];
    });
    matches.sort((left, right) => {
        const leftSuspended = left.state === 'suspended';
        const rightSuspended = right.state === 'suspended';
        if (leftSuspended !== rightSuspended) return leftSuspended ? 1 : -1;
        return (
            compareDates(
                leftSuspended ? left.since : left.state === 'grace' ? left.suspendsAt : left.since,
                rightSuspended
                    ? right.since
                    : right.state === 'grace'
                      ? right.suspendsAt
                      : right.since,
                leftSuspended
            ) || left.row.id.localeCompare(right.row.id)
        );
    });
    const total = matches.length;
    const offset = (page - 1) * pageSize;
    const rows = matches.slice(offset, offset + pageSize);
    if (rows.length === 0) return { items: [], total };

    const prices = await priceSubscriptions({ rows: rows.map(({ row }) => row), executor });
    const marks = await executor
        .select({ id: reconciliationMarks.subscriptionId })
        .from(reconciliationMarks)
        .where(
            and(
                inArray(
                    reconciliationMarks.subscriptionId,
                    rows.map(({ row }) => row.id)
                ),
                eq(reconciliationMarks.reason, 'CONTRACARGO'),
                isNotNull(reconciliationMarks.liftedAt),
                eq(reconciliationMarks.chargebackOutcome, 'UPHELD')
            )
        );
    const chargebacks = new Set(marks.map(({ id }) => id));
    const items = rows.map(({ row, customer, state, since, suspendsAt }): ListedUnpaid => {
        const price = prices.get(row.id);
        return {
            id: row.id,
            vertical: row.vertical,
            planId: row.planId,
            plan: row.plan,
            state,
            since,
            suspendsAt,
            customer: {
                id: customer.id,
                email: customer.email,
                displayName: customer.displayName,
                internal: row.internal,
                deleted: customer.deletedAt !== null
            },
            amountMinor: price?.kind === 'PRICED' ? price.amountMinor : null,
            cause: chargebacks.has(row.id) ? 'CHARGEBACK' : 'ARREARS'
        };
    });
    return { items, total };
}

/** Lists unpaid subscriptions from a single snapshot; a supplied executor owns its snapshot. */
export async function listUnpaid(
    input: { readonly actor?: Actor } & ListUnpaidQuery,
    ports: { readonly clock: Clock; readonly executor?: DrizzleClient }
): Promise<{ readonly items: readonly ListedUnpaid[]; readonly total: number }> {
    const { actor, ...filters } = input;
    assertAdminSubscriptionReadPermitted({ actor });
    const parsed = querySchema.safeParse(filters);
    if (!parsed.success)
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, 'Invalid unpaid list query');
    const now = ports.clock.now();
    const run = (executor: DrizzleClient) => readUnpaidPage(executor, parsed.data, now);
    return ports.executor
        ? run(ports.executor)
        : getDb().transaction(run, {
              isolationLevel: 'repeatable read',
              accessMode: 'read only'
          });
}
