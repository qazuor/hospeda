/** A title the customer already holds, of each kind that only warns an offer (D52). */
import { LIVE_SUBSCRIPTION_STATUSES, sql } from '@repo/db';
import { getServiceTestDb, seedVenue } from '../helpers.js';
import {
    seedCoveragePlanVersion,
    seedCoverageSubscription,
    seedCoverageUser
} from './coverage-fixtures.js';
import { seedPermanentGrant } from './permanent-grant-fixtures.js';
import { seedComplement, seedScopedAddon } from './scoped-complement-fixtures.js';

/** The end a `CANCEL_SCHEDULED` title is seeded with. */
export const titleEndsAt = new Date('2027-01-15T12:00:00.000Z');

/** What the classifier must say about a seeded title. */
export interface SeededTitle {
    readonly kind: 'SUBSCRIPTION' | 'PERMANENT_GRANT';
    readonly id: string;
    readonly status: string;
    readonly paymentMethod: string | null;
    readonly serviceEndsAt: string | null;
}

/** Seeds a live `PRINCIPAL` of that vertical. */
export async function seedTitleSubscription(input: {
    readonly userId: string;
    readonly vertical: string;
    readonly status?: string;
}): Promise<SeededTitle> {
    const db = getServiceTestDb();
    const status = input.status ?? 'ACTIVE';
    const plan = await seedCoveragePlanVersion(db, input.vertical);
    const serviceEndsAt = status === 'CANCEL_SCHEDULED' ? titleEndsAt : null;
    const { subscriptionId } = await seedCoverageSubscription(db, {
        userId: input.userId,
        vertical: input.vertical,
        ...plan,
        status,
        serviceEndsAt
    });
    return {
        kind: 'SUBSCRIPTION',
        id: subscriptionId,
        status,
        paymentMethod: 'CARD',
        serviceEndsAt: serviceEndsAt?.toISOString() ?? null
    };
}

/** Seeds a complement scoped to a venue listing or to a venue subscription of somebody else. */
async function seedComplementTitle(
    userId: string,
    scopeType: 'LISTING' | 'VERTICAL_SUBSCRIPTION'
): Promise<SeededTitle> {
    const db = getServiceTestDb();
    let targetId: string = crypto.randomUUID();
    if (scopeType === 'LISTING') await seedVenue(db, { venueId: targetId });
    else {
        const other = await seedCoverageUser(db);
        targetId = (await seedTitleSubscription({ userId: other.userId, vertical: 'venue' })).id;
    }
    const complementId = await seedComplement(db, { userId });
    await seedScopedAddon(db, {
        ownerId: userId,
        scopeType,
        complementSubscriptionId: complementId,
        targetId
    });
    return {
        kind: 'SUBSCRIPTION',
        id: complementId,
        status: 'ACTIVE',
        paymentMethod: 'CARD',
        serviceEndsAt: null
    };
}

/** Every title that warns an offer over venues, each seeding itself for a customer. */
export const WARNING_TITLES: readonly (readonly [
    string,
    (input: { readonly userId: string; readonly grantedBy: string }) => Promise<SeededTitle>
])[] = [
    ...LIVE_SUBSCRIPTION_STATUSES.map(
        (status) =>
            [
                `a ${status} subscription`,
                ({ userId }: { readonly userId: string }) =>
                    seedTitleSubscription({ userId, vertical: 'venue', status })
            ] as const
    ),
    ['a listing complement', ({ userId }) => seedComplementTitle(userId, 'LISTING')],
    [
        'a vertical subscription complement',
        ({ userId }) => seedComplementTitle(userId, 'VERTICAL_SUBSCRIPTION')
    ],
    [
        'a permanent grant',
        async ({ userId, grantedBy }) => {
            const { grantId } = await seedPermanentGrant(getServiceTestDb(), {
                beneficiaryUserId: userId,
                grantedBy,
                anchors: [{ vertical: 'venue' }]
            });
            return {
                kind: 'PERMANENT_GRANT',
                id: grantId,
                status: 'ACTIVE',
                paymentMethod: null,
                serviceEndsAt: null
            };
        }
    ]
];

/** Rows of every table an offer or its preview could write. */
export async function offerWriteCounts(): Promise<unknown> {
    const result = await getServiceTestDb().execute(
        sql`SELECT (SELECT count(*) FROM agreement) AS agreements,
                (SELECT count(*) FROM agreement_version) AS versions,
                (SELECT count(*) FROM subscription) AS subscriptions,
                (SELECT count(*) FROM manual_payment) AS installments,
                (SELECT count(*) FROM email_outbox) AS mails`
    );
    return result.rows[0];
}
