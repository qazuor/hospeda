/**
 * What a change of coverage does to complexes and hotels on the production ports (HOS-4487): the
 * real lock, plan catalog, coverage and address rule, and one connection per request. The rules
 * themselves are in `packages/verticals/test/publication/unit-coverage*.test.ts`.
 */
import { randomUUID } from 'node:crypto';
import {
    accommodations,
    accommodationUnits,
    asc,
    emailOutbox,
    eq,
    getDb,
    inArray,
    listingPublicationModel,
    sql
} from '@repo/db';
import { LimitKeyEnum, PermissionEnum, PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { AccommodationUnitService } from '@repo/service-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { recalculateCoverage } from '../../../../../packages/verticals/src/publication/coverage-recalculation';
import { liftModeration } from '../../../../../packages/verticals/src/publication/lift-moderation';
import { takeDownListing } from '../../../../../packages/verticals/src/publication/moderate-listing';
import type { PublicationTransaction } from '../../../../../packages/verticals/src/publication/publication-types';
import { publishListing } from '../../../../../packages/verticals/src/publication/publish-listing';
import { trialMachineExpiryJob } from '../../../src/cron/jobs/trial-machine-expiry.job';
import { injectClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import {
    drainListingCoverageRecalculations,
    subscribeListingCoverageRecalculation
} from '../../../src/utils/listing-publication/coverage-listener';
import { getListingPublicationPorts } from '../../../src/utils/listing-publication/ports';
import { recalculateAfterRepair } from '../../../src/utils/listing-publication/repair-recalculation';
import { apiLogger } from '../../../src/utils/logger';
import { testDb } from '../../e2e/setup/test-database';
import {
    createListing,
    createOwner,
    createTrial,
    createVerticalDestination,
    ensureAccommodationCatalog
} from './publication-routes.helpers';
import { ownerWithPlan, seedUnits } from './unit-publication.helpers';

const vertical: VerticalEnum.ACCOMMODATION = VerticalEnum.ACCOMMODATION;
const NOW = new Date('2026-10-10T12:00:00.000Z');
const { DRAFT, PUBLISHED, UNPUBLISHED_BY_BILLING, ARCHIVED } = PublicationStatusEnum;
const CAP = LimitKeyEnum.MAX_COMPLEX_UNITS;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    injectClock({ clock: { now: () => NOW } });
});
beforeEach(async () => {
    await testDb.clean();
    await ensureAccommodationCatalog();
});
afterAll(async () => testDb.teardown());

/** The production ports, with some port of the transaction replaced when asked. */
function portsWith(input: {
    readonly replace?: Partial<PublicationTransaction>;
    /** Runs with everything written and not committed yet. */
    readonly beforeCommit?: () => Promise<void>;
}) {
    const ports = getListingPublicationPorts();
    return {
        ...ports,
        unitOfWork: {
            runLocked: <T>(
                args: Parameters<typeof ports.unitOfWork.runLocked>[0],
                work: (tx: PublicationTransaction) => Promise<T>
            ) =>
                ports.unitOfWork.runLocked(args, async (tx) => {
                    const result = await work({ ...tx, ...input.replace });
                    await input.beforeCommit?.();
                    return result;
                })
        }
    };
}

const recalculate = (
    userId: string,
    input: Parameters<typeof portsWith>[0] & { readonly keepUnitIds?: ReadonlySet<string> } = {}
) =>
    recalculateCoverage({
        ...portsWith(input),
        userId,
        vertical,
        correlationId: randomUUID(),
        ...(input.keepUnitIds ? { keepUnitIds: input.keepUnitIds } : {})
    });

const publish = (
    input: Parameters<typeof portsWith>[0] & {
        readonly ownerId: string;
        readonly listingId: string;
    }
) =>
    publishListing({
        ...portsWith(input),
        userId: input.ownerId,
        vertical,
        listingId: input.listingId,
        event: 'listing_published',
        emailPseudonym: randomUUID().replaceAll('-', '').repeat(2),
        correlationId: randomUUID()
    });

const unitsOf = (listingId: string) =>
    getDb()
        .select()
        .from(accommodationUnits)
        .where(eq(accommodationUnits.accommodationId, listingId))
        .orderBy(asc(accommodationUnits.sortOrder));

const statusesOf = async (listingId: string) =>
    (await unitsOf(listingId)).map(({ status }) => status);

async function listingOf(listingId: string) {
    const [row] = await getDb()
        .select({
            status: accommodations.publicationStatus,
            price: accommodations.price,
            extraInfo: accommodations.extraInfo
        })
        .from(accommodations)
        .where(eq(accommodations.id, listingId));
    if (!row) throw new Error('Listing not found');
    return row;
}

const noticesOf = async (ownerId: string) =>
    (
        await getDb().select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, ownerId))
    ).filter(({ template }) => template === 'verticals.listing-restitution');

/** Gives the units, in order, a first publication on consecutive days. The first is the oldest. */
async function age(unitIds: readonly string[], firstDay = 1): Promise<void> {
    for (const [index, id] of unitIds.entries())
        await getDb()
            .update(accommodationUnits)
            .set({ firstPublishedAt: new Date(Date.UTC(2026, 0, firstDay + index)) })
            .where(eq(accommodationUnits.id, id));
}

const store = (unitIds: readonly string[]) =>
    getDb()
        .update(accommodationUnits)
        .set({ status: 'STORED', storedAt: NOW })
        .where(inArray(accommodationUnits.id, [...unitIds]));

const setBroken = (unitIds: readonly string[]) =>
    getDb()
        .update(accommodationUnits)
        .set({ outOfService: true })
        .where(inArray(accommodationUnits.id, [...unitIds]));

/** Records how the listing got archived, as the inactivity job does. */
const archivedFrom = (listingId: string, from: PublicationStatusEnum) =>
    getDb().transaction((tx) =>
        listingPublicationModel.insertStatusChangedEvent({
            tx: tx as never,
            vertical,
            listingId,
            from,
            to: ARCHIVED,
            actorType: 'job',
            correlationId: randomUUID()
        })
    );

/** Whether some connection of this database waits for an advisory lock. */
async function someoneWaitsForTheLock(): Promise<boolean> {
    const { rows } = await getDb().execute<{ waiting: boolean }>(sql`
        SELECT EXISTS (
            SELECT 1 FROM pg_locks
            WHERE locktype = 'advisory' AND NOT granted
              AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
        ) AS waiting`);
    return rows[0]?.waiting === true;
}

/**
 * Starts the second request with the first one written and not committed, and lets the first one
 * commit only when the second waits for it. Requests just started together prove nothing.
 */
async function race<T>(
    first: (beforeCommit: () => Promise<void>) => Promise<unknown>,
    second: () => Promise<T>
): Promise<T> {
    let running: Promise<T> | undefined;
    let ended = false;
    await first(async () => {
        running = second().finally(() => {
            ended = true;
        });
        await vi.waitUntil(async () => ended || (await someoneWaitsForTheLock()), {
            timeout: 10_000
        });
        expect(ended).toBe(false);
    });
    if (!running) throw new Error('The second request never started');
    return running;
}

describe('losing the coverage', () => {
    it('the cron ends the trial: the listing is hidden and nothing else changes (AC-15.4)', async () => {
        const { id: ownerId } = await createOwner();
        // 25 days from there: it ended before NOW.
        await createTrial({
            userId: ownerId,
            status: 'TRIAL_ACTIVE',
            now: new Date('2026-09-01T00:00:00.000Z')
        });
        const { listingId } = await seedUnits({ ownerId, published: 2, drafts: 1 });
        const before = await unitsOf(listingId);
        const stop = subscribeListingCoverageRecalculation();
        try {
            const result = await trialMachineExpiryJob.handler({
                logger: apiLogger,
                startedAt: new Date(),
                dryRun: false
            } as never);
            // Not `success`: it also needs the packs of the trial, and this suite has no provider.
            expect(result.details).toMatchObject({ expired: 1, failed: 0 });
            await drainListingCoverageRecalculations();
        } finally {
            stop();
        }
        expect((await listingOf(listingId)).status).toBe(UNPUBLISHED_BY_BILLING);
        expect(await unitsOf(listingId)).toEqual(before);
    });
});

describe('a different cap', () => {
    it('going down keeps the oldest, and the chosen first (AC-16.5)', async () => {
        const ownerId = await ownerWithPlan({ [CAP]: 2 });
        const { listingId, published } = await seedUnits({ ownerId, published: 4, drafts: 1 });
        const [first = '', second = '', third = '', fourth = ''] = published;
        await age([second, first, fourth, third]);
        const [draft = ''] = (await unitsOf(listingId))
            .filter(({ status }) => status === 'DRAFT')
            .map(({ id }) => id);

        // Chosen: one that is published, one hidden and one that does not exist.
        await recalculate(ownerId, { keepUnitIds: new Set([third, draft, randomUUID()]) });

        const rows = await unitsOf(listingId);
        expect(rows.map(({ status }) => status)).toEqual([
            'STORED',
            'PUBLISHED',
            'PUBLISHED',
            'STORED',
            'DRAFT'
        ]);
        expect(rows.map(({ storedAt }) => storedAt)).toEqual([NOW, null, null, NOW, null]);
        expect((await listingOf(listingId)).status).toBe(PUBLISHED);
    });

    it('going up brings them back, oldest first, up to the cap (AC-16.6)', async () => {
        const ownerId = await ownerWithPlan({ [CAP]: 3 });
        const { listingId, published } = await seedUnits({ ownerId, published: 5 });
        await age([...published].reverse());
        await store(published.slice(1));

        await recalculate(ownerId);

        expect(await statusesOf(listingId)).toEqual([
            'PUBLISHED',
            'STORED',
            'STORED',
            'PUBLISHED',
            'PUBLISHED'
        ]);
    });

    it('moving to a common plan stores them all and hides the listing (AC-16.7)', async () => {
        const ownerId = await ownerWithPlan({ [LimitKeyEnum.MAX_ACCOMMODATIONS]: 3 }, 'SINGLE');
        const { listingId } = await seedUnits({ ownerId, published: 3 });

        await recalculate(ownerId);

        expect((await listingOf(listingId)).status).toBe(UNPUBLISHED_BY_BILLING);
        expect(await statusesOf(listingId)).toEqual(['STORED', 'STORED', 'STORED']);
    });

    it('a second run changes no unit and sends no notice (AC-16.12)', async () => {
        const ownerId = await ownerWithPlan({ [CAP]: 2 });
        const back = { ownerId, status: UNPUBLISHED_BY_BILLING, complete: true };
        const a = await seedUnits({ ...back, published: 2 });
        const b = await seedUnits({ ownerId, published: 1 });
        await age([...a.published, ...b.published]);

        expect(await recalculate(ownerId)).toMatchObject({
            restored: [a.listingId],
            lowered: [b.listingId]
        });
        const state = async () => [
            await unitsOf(a.listingId),
            await unitsOf(b.listingId),
            await listingOf(a.listingId),
            await listingOf(b.listingId)
        ];
        const before = await state();
        expect(await noticesOf(ownerId)).toHaveLength(1);

        expect(await recalculate(ownerId)).toMatchObject({ restored: [], lowered: [] });
        expect(await state()).toEqual(before);
        expect(await noticesOf(ownerId)).toHaveLength(1);
    });
});

describe('a publication at the same time (AC-16.13)', () => {
    const publishedOf = async (ownerId: string) => {
        const { rows } = await getDb().execute<{ total: number }>(sql`
            SELECT count(*)::int AS total FROM accommodation_unit u
            JOIN accommodations a ON a.id = u.accommodation_id
            WHERE a.owner_id = ${ownerId} AND a.publication_status = 'PUBLISHED'
              AND u.status = 'PUBLISHED'`);
        return rows[0]?.total;
    };

    it('the one that began before the downgrade is counted by it', async () => {
        const ownerId = await ownerWithPlan({ [CAP]: 2 });
        await seedUnits({ ownerId, published: 2 });
        const { listingId } = await seedUnits({ ownerId, drafts: 1, status: DRAFT });

        await race(
            async (beforeCommit) =>
                expect(
                    await publish({
                        ownerId,
                        listingId,
                        beforeCommit,
                        // It read the plan of before.
                        replace: { readUnitLimit: async () => 8 }
                    })
                ).toMatchObject({ published: true }),
            () => recalculate(ownerId)
        );
        expect(await publishedOf(ownerId)).toBe(2);
    });

    it('the one that began after sees the units that came back', async () => {
        const ownerId = await ownerWithPlan({ [CAP]: 2 });
        const { published } = await seedUnits({ ownerId, published: 2 });
        await store(published.slice(1));
        const { listingId } = await seedUnits({ ownerId, drafts: 1, status: DRAFT });

        const result = await race(
            (beforeCommit) => recalculate(ownerId, { beforeCommit }),
            () => publish({ ownerId, listingId })
        );
        expect(result).toMatchObject({ published: false, reason: 'LIMIT_REACHED' });
        expect(await publishedOf(ownerId)).toBe(2);
    });
});

describe('which listings come back', () => {
    it('one archived after losing the coverage does, one from a draft does not (AC-16.15, AC-16.16)', async () => {
        const ownerId = await ownerWithPlan({ [CAP]: 2 });
        const archived = { ownerId, status: ARCHIVED, published: 3, complete: true };
        const fromDraft = await seedUnits(archived);
        const returns = await seedUnits(archived);
        // The one that stays archived has the oldest units, so it would win the places.
        await age([...fromDraft.published, ...returns.published]);
        await archivedFrom(fromDraft.listingId, DRAFT);
        await archivedFrom(returns.listingId, UNPUBLISHED_BY_BILLING);

        expect(await recalculate(ownerId)).toMatchObject({
            restoredFromArchived: [returns.listingId]
        });

        expect((await listingOf(returns.listingId)).status).toBe(PUBLISHED);
        expect(await statusesOf(returns.listingId)).toEqual(['PUBLISHED', 'PUBLISHED', 'STORED']);
        expect((await listingOf(fromDraft.listingId)).status).toBe(ARCHIVED);
        const [notice] = await noticesOf(ownerId);
        expect(notice?.payload).toMatchObject({ restoredListingIds: [returns.listingId] });
    });

    it('an incomplete one, or one with its address taken, leaves its places (HOS-1810)', async () => {
        const ownerId = await ownerWithPlan({
            [CAP]: 1,
            [LimitKeyEnum.MAX_ACCOMMODATIONS]: 1
        });
        const hidden = { ownerId, status: UNPUBLISHED_BY_BILLING, published: 1 };
        const incomplete = await seedUnits({ ...hidden, complete: false });
        const sameAddress = await seedUnits({ ...hidden, complete: true });
        const next = await seedUnits({ ...hidden, complete: true });
        const neighbour = await createListing({
            ownerId,
            destinationId: await createVerticalDestination(),
            status: PUBLISHED
        });
        await getDb()
            .update(accommodations)
            .set({ locationKey: 'same' })
            .where(inArray(accommodations.id, [neighbour, sameAddress.listingId]));
        await age([...incomplete.published, ...sameAddress.published, ...next.published]);

        expect(await recalculate(ownerId)).toMatchObject({ restored: [next.listingId] });
        expect(await statusesOf(sameAddress.listingId)).toEqual(['PUBLISHED']);
        expect((await listingOf(neighbour)).status).toBe(PUBLISHED);
    });
});

describe('units in repair', () => {
    it('they keep their place, and the listing returns when the repair ends (AC-16.17)', async () => {
        const ownerId = await ownerWithPlan({ [CAP]: 2 });
        const x = await seedUnits({ ownerId, published: 1, complete: true });
        const y = await seedUnits({ ownerId, published: 2 });
        const [repaired = ''] = x.published;
        await age([repaired, ...y.published]);
        await setBroken([repaired]);
        await store(y.published.slice(1));

        for (const _run of [1, 2]) {
            await recalculate(ownerId);
            expect((await listingOf(x.listingId)).status).toBe(UNPUBLISHED_BY_BILLING);
            expect(await statusesOf(x.listingId)).toEqual(['PUBLISHED']);
            expect(await statusesOf(y.listingId)).toEqual(['PUBLISHED', 'STORED']);
        }

        const service = new AccommodationUnitService({ logger: apiLogger });
        const { error } = await service.patch({
            actor: {
                id: ownerId,
                roles: [],
                permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
            } as never,
            accommodationId: x.listingId,
            unitId: repaired,
            data: { outOfService: false }
        });
        expect(error).toBeUndefined();
        expect((await listingOf(x.listingId)).status).toBe(UNPUBLISHED_BY_BILLING);

        await recalculateAfterRepair({ accommodationId: x.listingId });

        expect((await listingOf(x.listingId)).status).toBe(PUBLISHED);
        expect(await statusesOf(y.listingId)).toEqual(['PUBLISHED', 'STORED']);
    });

    it('its end leaves the common listings of the owner as they were (AC-16.17)', async () => {
        // There is room for both common listings: only the recalculation of the coverage uses it.
        const ownerId = await ownerWithPlan({ [CAP]: 1, [LimitKeyEnum.MAX_ACCOMMODATIONS]: 5 });
        const complex = await seedUnits({
            ownerId,
            published: 1,
            complete: true,
            status: UNPUBLISHED_BY_BILLING
        });
        const common = await Promise.all(
            [UNPUBLISHED_BY_BILLING, PUBLISHED].map(async (status) =>
                createListing({
                    ownerId,
                    destinationId: await createVerticalDestination(),
                    status
                })
            )
        );
        await getDb()
            .update(accommodations)
            .set({ inactiveSince: new Date('2026-08-01T00:00:00.000Z') })
            .where(inArray(accommodations.id, common));
        const commonRows = () =>
            getDb()
                .select({
                    id: accommodations.id,
                    status: accommodations.publicationStatus,
                    inactiveSince: accommodations.inactiveSince,
                    deadlinesVersion: accommodations.deadlinesVersion
                })
                .from(accommodations)
                .where(inArray(accommodations.id, common))
                .orderBy(asc(accommodations.id));
        // A newer version of the deadlines, so that a restarted clock would show in the version too.
        await getDb().execute(sql`
            INSERT INTO vertical_deadline_version (version, "values")
            SELECT version + 1, "values" FROM vertical_deadline_version
            ORDER BY version DESC LIMIT 1`);
        const before = await commonRows();

        await recalculateAfterRepair({ accommodationId: complex.listingId });

        expect((await listingOf(complex.listingId)).status).toBe(PUBLISHED);
        expect(await commonRows()).toEqual(before);
        expect((await noticesOf(ownerId)).map(({ payload }) => payload)).toMatchObject([
            { restoredListingIds: [complex.listingId], notRestoredListingIds: [] }
        ]);
    });

    it('a failure is logged and does not reach who ended the repair', async () => {
        const logged = vi.spyOn(apiLogger, 'error').mockImplementation(() => undefined);
        await expect(
            recalculateAfterRepair({ accommodationId: 'not-a-uuid' })
        ).resolves.toBeUndefined();
        expect(logged).toHaveBeenCalledOnce();
        logged.mockRestore();
    });
});

it('moderating and lifting recompute what the listing shows, both ways', async () => {
    const ownerId = await ownerWithPlan({ [CAP]: 1 });
    const { listingId, published } = await seedUnits({ ownerId, published: 2, complete: true });
    await age(published);
    // The cheap group only has a draft: it counts while the listing is not published.
    const [cheap] = await getDb()
        .execute<{ id: string }>(sql`
            INSERT INTO accommodation_unit_group
                (accommodation_id, name, price_minor, capacity, bedrooms, bathrooms)
            VALUES (${listingId}, 'Chica', 50000, 2, 1, 1) RETURNING id`)
        .then(({ rows }) => rows);
    await getDb()
        .insert(accommodationUnits)
        .values({ accommodationId: listingId, unitGroupId: cheap?.id ?? '', name: 'Chica 1' });
    const ports = getListingPublicationPorts();
    const { id: adminId } = await createOwner();
    const common = {
        ...ports,
        adminId,
        ownerId,
        vertical,
        listingId,
        reason: 'Reason',
        correlationId: randomUUID()
    };

    expect(await takeDownListing(common)).toMatchObject({ ok: true });
    const down = await listingOf(listingId);
    expect(await liftModeration({ ...common, keepFixRequest: false })).toMatchObject({
        ok: true,
        publicationStatus: PUBLISHED
    });
    const up = await listingOf(listingId);

    expect(down.price).toMatchObject({ price: 500 });
    expect(up.price).toMatchObject({ price: 1000 });
    expect(await statusesOf(listingId)).toEqual(
        expect.arrayContaining(['PUBLISHED', 'STORED', 'DRAFT'])
    );
});
