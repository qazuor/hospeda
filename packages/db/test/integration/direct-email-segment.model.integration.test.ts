/**
 * HOS-3815 (AC-F7b-16.1): who is in each direct email group, against real PostgreSQL. Per group:
 * one person who is in and one per condition that leaves a person out.
 */
import {
    DIRECT_EMAIL_SEGMENTS,
    type DirectEmailSegmentKey,
    DirectEmailSegmentKeySchema,
    DirectEmailSegmentSchema,
    PublicationStatusEnum,
    TrialStatusEnum,
    VerticalEnum
} from '@repo/schemas';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { directEmailSegmentModel } from '../../src/models/direct-email/directEmailSegment.model.ts';
import { domainEventModel } from '../../src/models/domain-event/domain-event.model.ts';
import type { ListingVertical } from '../../src/models/listing/listing-publication.model.ts';
import { accommodations } from '../../src/schemas/accommodation/accommodation.dbschema.ts';
import { accommodationCalendarSync } from '../../src/schemas/accommodation/accommodationCalendarSync.dbschema.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { experiences } from '../../src/schemas/experience/experiences.dbschema.ts';
import { trials } from '../../src/schemas/trial/trial.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { venues } from '../../src/schemas/venue/venue.dbschema.ts';
import { billingOptions } from '../../src/schemas/vertical/billing-option.dbschema.ts';
import { plans, planVersions } from '../../src/schemas/vertical/plan-catalog.dbschema.ts';
import { subscriptions } from '../../src/schemas/vertical/subscription.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(closeTestPool);

const NOW = new Date('2026-12-20T12:00:00.000Z');
const daysFromNow = (days: number, extraMs = 0) =>
    new Date(NOW.getTime() + days * 86_400_000 + extraMs);
/** The publication history of the database starts here. */
const HISTORY_START = daysFromNow(-100);

const { DRAFT, PUBLISHED, UNPUBLISHED_BY_BILLING, ARCHIVED } = PublicationStatusEnum;
const { ACCOMMODATION, VENUE, EXPERIENCE } = VerticalEnum;

async function person(tx: DrizzleClient): Promise<string> {
    const row = testData.user();
    await tx.insert(users).values(row);
    return row.id;
}

async function listing(
    tx: DrizzleClient,
    input: {
        readonly ownerId: string;
        readonly vertical?: ListingVertical;
        readonly status?: PublicationStatusEnum;
        readonly createdAt?: Date;
        readonly deletedAt?: Date;
    }
): Promise<string> {
    const destination = testData.destination();
    await tx.insert(destinations).values(destination);
    const base = {
        id: crypto.randomUUID(),
        name: 'HOS-3815',
        slug: `hos-3815-${crypto.randomUUID()}`,
        summary: 'Segment test',
        description: 'Listing inserted for the direct email segment test.',
        ownerId: input.ownerId,
        destinationId: destination.id,
        publicationStatus: input.status ?? DRAFT,
        inactiveSince: NOW,
        deadlinesVersion: 1,
        createdAt: input.createdAt ?? daysFromNow(-10),
        deletedAt: input.deletedAt ?? null
    };
    const vertical = input.vertical ?? ACCOMMODATION;
    if (vertical === ACCOMMODATION) {
        await tx.insert(accommodations).values({ ...base, type: 'CABIN' } as never);
    } else if (vertical === VENUE) {
        await tx
            .insert(venues)
            .values({ ...base, type: 'RESTAURANT', businessLines: ['food'] } as never);
    } else {
        await tx.insert(experiences).values({ ...base, type: 'EXCURSION' } as never);
    }
    return base.id;
}

async function statusEvent(
    tx: DrizzleClient,
    input: {
        readonly listingId: string;
        readonly vertical?: ListingVertical;
        readonly to: PublicationStatusEnum;
        readonly at?: Date;
    }
): Promise<void> {
    await domainEventModel.insert({
        tx,
        eventType: 'listing.status_changed',
        entityType: input.vertical ?? ACCOMMODATION,
        entityId: input.listingId,
        actorType: 'job',
        correlationId: crypto.randomUUID(),
        occurredAt: input.at ?? daysFromNow(-9),
        changes: [{ field: 'publicationStatus', old: DRAFT, new: input.to }]
    });
}

/** Starts the publication history with an event of an unrelated listing. */
const startHistory = (tx: DrizzleClient) =>
    statusEvent(tx, { listingId: crypto.randomUUID(), to: ARCHIVED, at: HISTORY_START });

async function planVersion(tx: DrizzleClient, vertical: string) {
    const [plan] = await tx
        .insert(plans)
        .values({
            vertical,
            slug: `hos3815-${crypto.randomUUID()}`,
            name: 'P',
            // ck_plan_family (HOS-55): an ordinary accommodation plan must carry a family.
            family: vertical === ACCOMMODATION ? 'SINGLE' : null
        })
        .returning({ id: plans.id });
    if (!plan) throw new Error('Plan insert failed');
    const [version] = await tx
        .insert(planVersions)
        .values({
            planId: plan.id,
            vertical,
            rank: Math.floor(Math.random() * 1_000_000_000) + 1,
            sellable: true,
            current: true,
            trialDays: 14,
            allowsPause: false
        })
        .returning({ id: planVersions.id });
    if (!version) throw new Error('Plan version insert failed');
    return { planId: plan.id, versionId: version.id };
}

async function trial(
    tx: DrizzleClient,
    input: {
        readonly userId: string;
        readonly status: TrialStatusEnum;
        readonly endsAt: Date;
        readonly vertical?: string;
    }
): Promise<void> {
    const vertical = input.vertical ?? ACCOMMODATION;
    const { planId, versionId } = await planVersion(tx, vertical);
    await tx.insert(trials).values({
        userId: input.userId,
        vertical,
        status: input.status,
        trialPlanId: planId,
        floorEntitlementsVersionId: versionId,
        floorLimitsVersionId: versionId,
        floorTrialPlanVersionId: versionId,
        startedAt: new Date(input.endsAt.getTime() - 14 * 86_400_000),
        endsAt: input.endsAt,
        emailPseudonym: `${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll('-', ''),
        deadlinesVersion: 1
    });
}

async function subscription(
    tx: DrizzleClient,
    input: {
        readonly userId: string;
        readonly status: string;
        readonly vertical?: string;
        readonly subscriptionClass?: string;
    }
): Promise<void> {
    const vertical = input.vertical ?? ACCOMMODATION;
    const { versionId } = await planVersion(tx, vertical);
    const [option] = await tx
        .insert(billingOptions)
        .values({ planVersionId: versionId, cycle: 'monthly', amount: 100000, currency: 'ARS' })
        .returning({ id: billingOptions.id });
    await tx.insert(subscriptions).values({
        userId: input.userId,
        vertical,
        planVersionId: versionId,
        billingOptionId: option?.id as string,
        paymentMethod: 'CARD',
        status: input.status,
        class: input.subscriptionClass ?? 'PRINCIPAL'
    });
}

const members = (tx: DrizzleClient, segment: DirectEmailSegmentKey) =>
    directEmailSegmentModel.findUserIds({ segment, now: NOW, tx });

/** Asserts who, of the named people, is in the group. */
async function expectMembers(
    tx: DrizzleClient,
    segment: DirectEmailSegmentKey,
    people: Readonly<Record<string, string>>,
    expected: readonly string[]
) {
    const ids = await members(tx, segment);
    const names = Object.entries(people)
        .filter(([, id]) => ids.includes(id))
        .map(([name]) => name);
    expect(names.sort()).toEqual([...expected].sort());
    expect(new Set(ids).size).toBe(ids.length);
}

describe('direct email segments: the catalogue', () => {
    it('has exactly one entry per key, with a name and a description', () => {
        expect(DIRECT_EMAIL_SEGMENTS.map((segment) => segment.key)).toEqual(
            DirectEmailSegmentKeySchema.options
        );
        expect(DIRECT_EMAIL_SEGMENTS).toHaveLength(10);
        for (const segment of DIRECT_EMAIL_SEGMENTS) {
            expect(DirectEmailSegmentSchema.safeParse(segment).success).toBe(true);
        }
    });

    it('rejects a key that is not in it', async () => {
        await withTestTransaction(async (tx) => {
            await expect(members(tx, 'everybody' as DirectEmailSegmentKey)).rejects.toThrow(
                /Invalid/
            );
        });
    });
});

describe.each([
    [ACCOMMODATION, 'accommodation_never_published', 'accommodation_published', VENUE],
    [VENUE, 'venue_never_published', 'venue_published', EXPERIENCE],
    [EXPERIENCE, 'experience_never_published', 'experience_published', ACCOMMODATION]
] as const)('direct email segments: %s listings', (vertical, neverKey, publishedKey, other) => {
    it('never published: only who has old enough drafts and no trace of anything else', async () => {
        await withTestTransaction(async (tx) => {
            await startHistory(tx);
            const names = [
                'draft',
                'twoDrafts',
                'draftAndNewDraft',
                'openTrial',
                'publishedElsewhere',
                'archivedEvent',
                'exactlyThreeDays',
                'deletedDraft',
                'alsoArchived',
                'alsoDeletedPublished',
                'backToDraft',
                'deletedThatWasPublished',
                'beforeHistory',
                'alsoBeforeHistory',
                'nobody'
            ] as const;
            const people = {} as Record<(typeof names)[number], string>;
            for (const name of names) people[name] = await person(tx);
            const own = (
                name: (typeof names)[number],
                rest: Partial<Parameters<typeof listing>[1]> = {}
            ) => listing(tx, { ownerId: people[name], vertical, ...rest });

            await own('draft');
            await own('twoDrafts');
            await own('twoDrafts');
            await own('draftAndNewDraft');
            await own('draftAndNewDraft', { createdAt: daysFromNow(-1) });
            await own('openTrial');
            await trial(tx, {
                userId: people.openTrial,
                status: TrialStatusEnum.TRIAL_ACTIVE,
                endsAt: daysFromNow(5),
                vertical
            });
            await own('publishedElsewhere');
            await own('publishedElsewhere', { vertical: other, status: PUBLISHED });
            await statusEvent(tx, { listingId: await own('archivedEvent'), vertical, to: DRAFT });
            await own('exactlyThreeDays', { createdAt: daysFromNow(-3) });
            await own('deletedDraft', { deletedAt: daysFromNow(-1) });
            await own('alsoArchived');
            await own('alsoArchived', { status: ARCHIVED });
            await own('alsoDeletedPublished');
            await own('alsoDeletedPublished', { status: PUBLISHED, deletedAt: daysFromNow(-1) });
            // Published with a plan (no trial row) and went back to draft.
            await statusEvent(tx, {
                listingId: await own('backToDraft'),
                vertical,
                to: PUBLISHED
            });
            await own('deletedThatWasPublished');
            await statusEvent(tx, {
                listingId: await own('deletedThatWasPublished', { deletedAt: daysFromNow(-1) }),
                vertical,
                to: PUBLISHED
            });
            await own('beforeHistory', { createdAt: daysFromNow(-101) });
            await own('alsoBeforeHistory');
            await own('alsoBeforeHistory', { createdAt: daysFromNow(-101) });

            await expectMembers(tx, neverKey, people, [
                'draft',
                'twoDrafts',
                'draftAndNewDraft',
                'openTrial',
                'publishedElsewhere',
                'archivedEvent'
            ]);
        });
    });

    it('published: only who has a live published listing of the vertical', async () => {
        await withTestTransaction(async (tx) => {
            const people = {
                published: await person(tx),
                draft: await person(tx),
                deleted: await person(tx),
                otherVertical: await person(tx)
            };
            const add = (ownerId: string, rest: Partial<Parameters<typeof listing>[1]> = {}) =>
                listing(tx, { ownerId, vertical, status: PUBLISHED, ...rest });
            await add(people.published);
            await add(people.published);
            await add(people.draft, { status: DRAFT });
            await add(people.deleted, { deletedAt: daysFromNow(-1) });
            await add(people.otherVertical, { vertical: other });

            await expectMembers(tx, publishedKey, people, ['published']);
        });
    });

    it('down by billing: any vertical counts, a deleted listing does not', async () => {
        await withTestTransaction(async (tx) => {
            const people = {
                down: await person(tx),
                downTwice: await person(tx),
                published: await person(tx),
                deleted: await person(tx)
            };
            const status = UNPUBLISHED_BY_BILLING;
            await listing(tx, { ownerId: people.down, vertical, status });
            await listing(tx, { ownerId: people.downTwice, vertical, status });
            await listing(tx, { ownerId: people.downTwice, vertical: other, status });
            await listing(tx, { ownerId: people.published, vertical, status: PUBLISHED });
            await listing(tx, {
                ownerId: people.deleted,
                vertical,
                status,
                deletedAt: daysFromNow(-1)
            });

            await expectMembers(tx, 'listing_down_by_billing', people, ['down', 'downTwice']);
        });
    });
});

describe('direct email segments: no publication history yet', () => {
    it('leaves everybody out of never published: nobody knows what happened before', async () => {
        await withTestTransaction(async (tx) => {
            const known = await tx.execute(
                sql`SELECT 1 FROM domain_event WHERE event_type = 'listing.status_changed' LIMIT 1`
            );
            expect(known.rows).toHaveLength(0);
            const draft = await person(tx);
            await listing(tx, { ownerId: draft });
            await expectMembers(tx, 'accommodation_never_published', { draft }, []);
        });
    });
});

describe('direct email segments: trials', () => {
    it('ending soon: active trials that end from now to 7 days', async () => {
        await withTestTransaction(async (tx) => {
            const { TRIAL_ACTIVE, TRIAL_EXPIRED } = TrialStatusEnum;
            const cases = {
                now: [TRIAL_ACTIVE, NOW],
                sevenDays: [TRIAL_ACTIVE, daysFromNow(7)],
                later: [TRIAL_ACTIVE, daysFromNow(7, 1)],
                past: [TRIAL_ACTIVE, daysFromNow(0, -1)],
                expired: [TRIAL_EXPIRED, daysFromNow(3)]
            } as const;
            const people: Record<string, string> = {};
            for (const [name, [status, endsAt]] of Object.entries(cases)) {
                const userId = await person(tx);
                people[name] = userId;
                await trial(tx, { userId, status, endsAt });
            }
            // Two trials ending soon: once in the list.
            await trial(tx, {
                userId: people.now as string,
                status: TRIAL_ACTIVE,
                endsAt: daysFromNow(2),
                vertical: VENUE
            });

            await expectMembers(tx, 'trial_ending_soon', people, ['now', 'sevenDays']);
        });
    });

    it('expired and not subscribed: 60 days back and no live principal in that vertical', async () => {
        await withTestTransaction(async (tx) => {
            const people: Record<string, string> = {};
            const add = async (
                name: string,
                endsAt = daysFromNow(-5),
                status = TrialStatusEnum.TRIAL_EXPIRED
            ) => {
                const userId = await person(tx);
                people[name] = userId;
                await trial(tx, { userId, status, endsAt });
                return userId;
            };
            await add('expired');
            await add('sixtyDays', daysFromNow(-60));
            await add('older', daysFromNow(-60, -1));
            await add('stillActive', daysFromNow(-1), TrialStatusEnum.TRIAL_ACTIVE);
            for (const status of ['ACTIVE', 'GRACE_PERIOD', 'PAUSED', 'CANCEL_SCHEDULED']) {
                await subscription(tx, { userId: await add(status), status });
            }
            await subscription(tx, { userId: await add('cancelled'), status: 'CANCELLED' });
            await subscription(tx, {
                userId: await add('onlyAddOn'),
                status: 'ACTIVE',
                subscriptionClass: 'COMPLEMENTO'
            });
            await subscription(tx, {
                userId: await add('otherVertical'),
                status: 'ACTIVE',
                vertical: VENUE
            });

            await expectMembers(tx, 'trial_expired_not_subscribed', people, [
                'expired',
                'sixtyDays',
                'cancelled',
                'onlyAddOn',
                'otherVertical'
            ]);
        });
    });
});

describe('direct email segments: broken calendar', () => {
    it('needs a live published accommodation with an active calendar in error', async () => {
        await withTestTransaction(async (tx) => {
            const people: Record<string, string> = {};
            const add = async (
                name: string,
                input: {
                    readonly listing?: Partial<Parameters<typeof listing>[1]>;
                    readonly isActive?: boolean;
                    readonly lastSyncStatus?: 'ERROR' | 'OK' | 'PENDING';
                } = {}
            ) => {
                const ownerId = await person(tx);
                people[name] = ownerId;
                const accommodationId = await listing(tx, {
                    ownerId,
                    status: PUBLISHED,
                    ...input.listing
                });
                await tx.insert(accommodationCalendarSync).values({
                    accommodationId,
                    provider: 'GOOGLE_CALENDAR',
                    lastSyncStatus: input.lastSyncStatus ?? 'ERROR',
                    isActive: input.isActive ?? true,
                    accessTokenCiphertext: 'x',
                    accessTokenIv: 'x',
                    accessTokenAuthTag: 'x',
                    refreshTokenCiphertext: 'x',
                    refreshTokenIv: 'x',
                    refreshTokenAuthTag: 'x',
                    createdById: ownerId
                });
            };
            await add('broken');
            await add('disconnected', { isActive: false });
            await add('syncing', { lastSyncStatus: 'OK' });
            await add('draft', { listing: { status: DRAFT } });
            await add('deleted', { listing: { deletedAt: daysFromNow(-1) } });

            await expectMembers(tx, 'calendar_broken', people, ['broken']);
        });
    });
});
