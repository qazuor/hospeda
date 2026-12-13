/**
 * HOS-2966 `POST /api/v1/admin/trials/reopen` against a real database: AC-1 to
 * AC-7 at the route, and AC-5 through the real coverage notice and the
 * production listener (`subscribeListingCoverageRecalculation`). Only the
 * publish limit is pinned, so the test does not depend on the plan catalog
 * rows other suites truncate.
 */
import { randomUUID } from 'node:crypto';
import {
    AccommodationModel,
    accommodationMedia,
    accommodations,
    and,
    destinations,
    domainEvent,
    emailOutbox,
    eq,
    getDb,
    inArray,
    plans,
    planVersions,
    trials,
    users
} from '@repo/db';
import { NotificationType } from '@repo/notifications';
import { type Accommodation, PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { computeRecoveryMilestones } from '@repo/verticals';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { listingPublicationModel } from '../../../../../packages/db/src/models/listing/listing-publication.model';
import { LISTING_RESTITUTION_TEMPLATE } from '../../../../../packages/verticals/src/publication/publication-notices';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { subscribeListingCoverageRecalculation } from '../../../src/utils/listing-publication/coverage-listener';
import { buildTrialCampaignOutbox } from '../../../src/utils/trial/trial-campaign-outbox';
import { testDb } from '../../e2e/setup/test-database';

vi.mock('../../../src/utils/listing-access/ports', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../src/utils/listing-access/ports')>();
    return {
        ...actual,
        getListingAccessPorts: () => ({
            ...actual.getListingAccessPorts(),
            effectiveSet: async () => ({ limits: { get: () => 3 } })
        })
    };
});

const path = '/api/v1/admin/trials/reopen';
const day = 86_400_000;
/** 20:00, while the trial started at 13:00: `ends_at - started_at` is never whole days. */
const now = new Date('2026-12-10T20:00:00.000Z');
const startedAt = new Date('2026-10-01T13:00:00.000Z');
const expiredEndsAt = new Date('2026-10-31T13:00:00.000Z');
const clock = { now: () => now };
const app = initApp({ clock });
const RECOVERY_TEMPLATES = [
    NotificationType.TRIAL_WIN_BACK_1D,
    NotificationType.TRIAL_WIN_BACK_5D,
    NotificationType.TRIAL_WIN_BACK_15D,
    NotificationType.TRIAL_WIN_BACK_30D,
    NotificationType.TRIAL_WIN_BACK_60D
] as string[];

async function trialPlan() {
    const db = getDb();
    const [existingPlan] = await db
        .select()
        .from(plans)
        .where(and(eq(plans.vertical, 'accommodation'), eq(plans.role, 'trial')))
        .limit(1);
    const plan =
        existingPlan ??
        (
            await db
                .insert(plans)
                .values({
                    vertical: 'accommodation',
                    slug: `admin-reopen-trial-${randomUUID()}`,
                    name: 'Administrative reopen trial',
                    role: 'trial'
                })
                .returning()
        )[0];
    if (!plan) throw new Error('Missing trial plan');
    const [existingVersion] = await db
        .select()
        .from(planVersions)
        .where(and(eq(planVersions.planId, plan.id), eq(planVersions.current, true)))
        .limit(1);
    const version =
        existingVersion ??
        (
            await db
                .insert(planVersions)
                .values({
                    planId: plan.id,
                    vertical: 'accommodation',
                    rank: 0,
                    sellable: false,
                    current: true,
                    trialDays: 30,
                    allowsPause: false
                })
                .returning()
        )[0];
    if (!version) throw new Error('Missing trial plan version');
    return { plan, version };
}

async function fixture(options: { status?: string; withTrial?: boolean } = {}) {
    const db = getDb();
    const [user] = await db
        .insert(users)
        .values({
            email: `reopen-${randomUUID()}@example.test`,
            displayName: 'Reopen subject',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning();
    if (!user) throw new Error('Missing user');
    if (options.withTrial === false) return { user, trial: undefined };
    const { plan, version } = await trialPlan();
    const [trial] = await db
        .insert(trials)
        .values({
            userId: user.id,
            vertical: 'accommodation',
            status: options.status ?? 'TRIAL_EXPIRED',
            trialPlanId: plan.id,
            floorEntitlementsVersionId: version.id,
            floorLimitsVersionId: version.id,
            floorTrialPlanVersionId: version.id,
            startedAt,
            endsAt: expiredEndsAt,
            emailPseudonym: randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', ''),
            deadlinesVersion: 1
        })
        .returning();
    return { user, trial };
}

async function unpublishedListing(ownerId: string): Promise<string> {
    const db = getDb();
    const [destination] = await db
        .insert(destinations)
        .values({
            name: `Reopen ${randomUUID()}`,
            slug: `reopen-${randomUUID()}`,
            destinationType: 'CITY',
            level: 5,
            path: `/reopen-${randomUUID()}`,
            pathIds: randomUUID(),
            summary: 'Fixture',
            description: 'Fixture',
            location: { coordinates: { lat: '-32.49', long: '-58.23' } }
        })
        .returning({ id: destinations.id });
    if (!destination) throw new Error('Missing destination');
    const listing = await new AccommodationModel().create(
        {
            name: 'Reopen cabin',
            slug: `reopen-${randomUUID()}`,
            summary: 'Fixture',
            description: 'Fixture',
            ownerId,
            destinationId: destination.id,
            type: 'CABIN',
            publicationStatus: PublicationStatusEnum.UNPUBLISHED_BY_BILLING,
            extraInfo: { capacity: 4, bedrooms: 2, bathrooms: 1 },
            policies: { paymentMethods: ['cash'], minNights: 1 }
        } as Partial<Accommodation>,
        db
    );
    await db.insert(accommodationMedia).values({
        accommodationId: listing.id,
        url: 'https://example.test/reopen-featured.jpg',
        moderationState: 'APPROVED',
        state: 'visible',
        isFeatured: true,
        sortOrder: 0
    });
    await listingPublicationModel.insertStatusChangedEvent({
        tx: db,
        vertical: VerticalEnum.ACCOMMODATION,
        listingId: listing.id,
        from: PublicationStatusEnum.DRAFT,
        to: PublicationStatusEnum.PUBLISHED,
        actorType: 'owner',
        actorId: ownerId,
        correlationId: randomUUID(),
        occurredAt: new Date('2026-10-02T00:00:00.000Z')
    });
    return listing.id;
}

/** Schedules the T3 recovery campaign through the production outbox adapter. */
async function scheduleRecovery(userId: string, vertical: VerticalEnum) {
    await getDb().transaction(async (tx) => {
        await buildTrialCampaignOutbox({ tx, clock }).scheduleRecoveryCampaign({
            userId,
            vertical,
            expiredAt: expiredEndsAt,
            deadlinesVersion: 1,
            milestones: computeRecoveryMilestones({ expiredAt: expiredEndsAt })
        });
    });
}

function outboxOf(userId: string) {
    return getDb().select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, userId));
}

function request(body: unknown, options: { actorId?: string; permissions?: string } = {}) {
    return app.request(path, {
        method: 'POST',
        headers: options.actorId
            ? {
                  'content-type': 'application/json',
                  'user-agent': 'vitest',
                  'x-mock-actor-id': options.actorId,
                  'x-mock-actor-role': 'SUPER_ADMIN',
                  'x-mock-actor-permissions':
                      options.permissions ??
                      '["access.panelAdmin","access.apiAdmin","trial.extend"]'
              }
            : { 'content-type': 'application/json', 'user-agent': 'vitest' },
        body: JSON.stringify(body)
    });
}

async function waitFor<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
    let value = await read();
    for (let attempt = 0; attempt < 80 && !done(value); attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 25));
        value = await read();
    }
    return value;
}

beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    await testDb.clean();
    validateApiEnv();
});
afterAll(async () => {
    await testDb.clean();
    await testDb.teardown();
});

describe('HOS-2966 POST /admin/trials/reopen', () => {
    it('AC-1..5, AC-7: reopens, swaps campaigns, audits once and republishes through the listener', async () => {
        // Arrange
        const { user, trial } = await fixture();
        if (!trial) throw new Error('Missing trial');
        const listingId = await unpublishedListing(user.id);
        await scheduleRecovery(user.id, VerticalEnum.ACCOMMODATION);
        await scheduleRecovery(user.id, VerticalEnum.VENUE);
        const actorId = randomUUID();
        const endsAt = new Date(now.getTime() + 60 * day);
        const stop = subscribeListingCoverageRecalculation();
        try {
            // Act
            const response = await request(
                { userId: user.id, vertical: 'accommodation', days: 60, reason: ' bonus ' },
                { actorId }
            );

            // Assert: the response (AC-7: a rounded, integer total).
            expect(response.status).toBe(200);
            const data = (await response.json()).data;
            expect(data).toEqual({
                previousEndsAt: expiredEndsAt.toISOString(),
                endsAt: endsAt.toISOString(),
                totalDays: Math.round((endsAt.getTime() - startedAt.getTime()) / day)
            });
            expect(Number.isInteger(data.totalDays)).toBe(true);
            expect(Number.isInteger((endsAt.getTime() - startedAt.getTime()) / day)).toBe(false);

            // AC-1: the row.
            const [stored] = await getDb().select().from(trials).where(eq(trials.id, trial.id));
            expect(stored?.status).toBe('TRIAL_ACTIVE');
            expect(stored?.endsAt?.toISOString()).toBe(endsAt.toISOString());
            expect(stored?.startedAt?.toISOString()).toBe(startedAt.toISOString());

            // AC-4: exactly one audit event.
            const events = await getDb()
                .select()
                .from(domainEvent)
                .where(
                    and(eq(domainEvent.entityType, 'trial'), eq(domainEvent.entityId, trial.id))
                );
            expect(events).toHaveLength(1);
            expect(events[0]).toMatchObject({
                eventType: 'trial.reopened',
                actorType: 'admin',
                actorId,
                reason: 'bonus'
            });
            expect(events[0]?.changes).toEqual([
                { field: 'status', old: 'TRIAL_EXPIRED', new: 'TRIAL_ACTIVE' },
                {
                    field: 'endsAt',
                    old: expiredEndsAt.toISOString(),
                    new: endsAt.toISOString()
                },
                { field: 'days', new: 60 },
                { field: 'origin', new: 'SUPER_ADMIN' }
            ]);

            // AC-2: the recovery rows no longer name this vertical; shared ones keep the venue.
            const rows = await outboxOf(user.id);
            const recovery = rows.filter((row) => RECOVERY_TEMPLATES.includes(row.template));
            expect(recovery.length).toBeGreaterThan(0);
            for (const row of recovery) {
                const verticals = (row.payload.verticals ?? []) as string[];
                if (row.status === 'pending') {
                    expect(verticals).toEqual([VerticalEnum.VENUE]);
                } else {
                    expect(row.status).toBe('failed');
                    expect(row.lastError).toBe('cancelled:trial-reopened');
                }
            }
            expect(recovery.some((row) => row.status === 'pending')).toBe(true);

            // AC-3: PRE_EXPIRY milestones against the new end.
            const preExpiry = rows.filter((row) => row.template.startsWith('trial_ending_'));
            expect(preExpiry.length).toBeGreaterThan(0);
            expect(preExpiry.every((row) => row.status === 'pending')).toBe(true);
            expect(preExpiry.map((row) => row.payload.targetDate)).toContain('2027-02-08');

            // AC-5: coverage CHANGED reaches the listener, which republishes and notifies.
            const [listing] = await waitFor(
                () =>
                    getDb()
                        .select({ status: accommodations.publicationStatus })
                        .from(accommodations)
                        .where(eq(accommodations.id, listingId)),
                (value) => value[0]?.status === PublicationStatusEnum.PUBLISHED
            );
            expect(listing?.status).toBe(PublicationStatusEnum.PUBLISHED);
            const restitution = await waitFor(
                () =>
                    getDb()
                        .select()
                        .from(emailOutbox)
                        .where(
                            and(
                                eq(emailOutbox.recipientUserId, user.id),
                                eq(emailOutbox.template, LISTING_RESTITUTION_TEMPLATE)
                            )
                        ),
                (value) => value.length === 1
            );
            expect(restitution).toHaveLength(1);
            expect(restitution[0]?.payload).toMatchObject({ restoredListingIds: [listingId] });
        } finally {
            stop();
        }
    });

    it.each([
        'TRIAL_ACTIVE',
        'TRIAL_CONVERTED'
    ])('AC-6: %s answers 409 CONFLICT TRIAL_NOT_EXPIRED and changes nothing', async (status) => {
        const { user, trial } = await fixture({ status });
        if (!trial) throw new Error('Missing trial');
        const response = await request(
            { userId: user.id, vertical: 'accommodation', days: 10, reason: 'repair' },
            { actorId: randomUUID() }
        );
        expect(response.status).toBe(409);
        const body = await response.json();
        expect(body.error.code).toBe('CONFLICT');
        expect(body.error.details).toEqual({ reason: 'TRIAL_NOT_EXPIRED', status });
        const [stored] = await getDb().select().from(trials).where(eq(trials.id, trial.id));
        expect(stored?.status).toBe(status);
        expect(stored?.endsAt?.toISOString()).toBe(expiredEndsAt.toISOString());
        expect(
            await getDb().select().from(domainEvent).where(eq(domainEvent.entityId, trial.id))
        ).toHaveLength(0);
    });

    it('AC-6: a user without a trial answers 404', async () => {
        const { user } = await fixture({ withTrial: false });
        const response = await request(
            { userId: user.id, vertical: 'accommodation', days: 10, reason: 'repair' },
            { actorId: randomUUID() }
        );
        expect(response.status).toBe(404);
        expect((await response.json()).error.code).toBe('NOT_FOUND');
    });

    it('AC-6: missing TRIAL_EXTEND answers 403 and self-account answers 403', async () => {
        const { user, trial } = await fixture();
        if (!trial) throw new Error('Missing trial');
        const body = { userId: user.id, vertical: 'accommodation', days: 10, reason: 'repair' };
        const noPermission = await request(body, {
            actorId: randomUUID(),
            permissions: '["access.panelAdmin","access.apiAdmin"]'
        });
        expect(noPermission.status).toBe(403);
        const self = await request(body, { actorId: user.id });
        expect(self.status).toBe(403);
        expect((await self.json()).error.code).toBe('FORBIDDEN');
        const [stored] = await getDb().select().from(trials).where(eq(trials.id, trial.id));
        expect(stored?.status).toBe('TRIAL_EXPIRED');
    });

    it('AC-6: an absent session answers 401', async () => {
        const { user } = await fixture();
        const response = await request({
            userId: user.id,
            vertical: 'accommodation',
            days: 10,
            reason: 'repair'
        });
        expect(response.status).toBe(401);
    });

    it.each([
        { days: 0, reason: 'repair' },
        { days: 366, reason: 'repair' },
        { days: 1.5, reason: 'repair' },
        { days: 10, reason: '   ' }
    ])('AC-6: rejects days=$days reason=$reason with 400 and no write', async (patch) => {
        const { user, trial } = await fixture();
        if (!trial) throw new Error('Missing trial');
        const response = await request(
            { userId: user.id, vertical: 'accommodation', ...patch },
            { actorId: randomUUID() }
        );
        expect(response.status).toBe(400);
        expect((await response.json()).error.code).toBe('VALIDATION_ERROR');
        const [stored] = await getDb().select().from(trials).where(eq(trials.id, trial.id));
        expect(stored?.status).toBe('TRIAL_EXPIRED');
        expect(
            await getDb()
                .select()
                .from(domainEvent)
                .where(inArray(domainEvent.entityId, [trial.id]))
        ).toHaveLength(0);
    });
});
