/**
 * Integration test: PublicStatsReaderModel (HOS-3217 T-7).
 *
 * Contract of D-9 / D-3: only a live PUBLISHED listing counts, deleted and
 * unsent conversations never do, and a month is never counted twice at the
 * live/rollup edge (AC-4, AC-5). Counts are read as deltas so rows already in the
 * test database do not matter.
 */
import { getLocalDateString } from '@repo/utils';
import { afterAll, describe, expect, it } from 'vitest';
import {
    PUBLIC_STATS_ALL_INTERACTION_KINDS,
    PUBLIC_STATS_LIVE_WINDOW_MAX_DAYS,
    PublicStatsReaderModel,
    wholeMonthsInside
} from '../../src/models/platform/public-stats-reader.model.ts';
import { accommodations } from '../../src/schemas/accommodation/accommodation.dbschema.ts';
import { accommodationReviews } from '../../src/schemas/accommodation/accommodation_review.dbschema.ts';
import { conversations } from '../../src/schemas/conversation/conversations.dbschema.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { entityInteractions } from '../../src/schemas/entity-interaction/entity_interaction.dbschema.ts';
import { entityInteractionMonthlyRollups } from '../../src/schemas/entity-interaction/entity_interaction_monthly_rollup.dbschema.ts';
import { entityViews } from '../../src/schemas/entity-view/entity_view.dbschema.ts';
import { entityViewMonthlyRollups } from '../../src/schemas/entity-view/entity_view_monthly_rollup.dbschema.ts';
import { experiences } from '../../src/schemas/experience/experiences.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { venues } from '../../src/schemas/venue/venue.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => {
    await closeTestPool();
});

const reader = new PublicStatsReaderModel();
const STATUSES = [
    'DRAFT',
    'PUBLISHED',
    'UNPUBLISHED_BY_BILLING',
    'ARCHIVED',
    'MODERATED',
    'PURGED'
] as const;

async function seed(tx: DrizzleClient) {
    const [owner] = await tx.insert(users).values(testData.user()).returning({ id: users.id });
    const [destination] = await tx
        .insert(destinations)
        .values(testData.destination({ visibility: 'PUBLIC', moderationState: 'APPROVED' }))
        .returning({ id: destinations.id, name: destinations.name });
    if (!owner || !destination) throw new Error('fixture');
    const uid = crypto.randomUUID().slice(0, 8);
    const base = (status: string, tag: string, deleted = false) => ({
        ownerId: owner.id,
        destinationId: destination.id,
        publicationStatus: status as 'DRAFT',
        inactiveSince: new Date(),
        deadlinesVersion: 1,
        slug: `hos3217-${tag}-${status.toLowerCase()}${deleted ? '-del' : ''}-${uid}`,
        name: `${tag} ${status}`,
        summary: 'Listing for the HOS-3217 reader test.',
        description: 'Listing inserted for the HOS-3217 reader test.',
        ...(deleted ? { deletedAt: new Date() } : {})
    });
    const rows = (tag: string) => [
        ...STATUSES.map((s) => base(s, tag)),
        base('PUBLISHED', tag, true)
    ];
    const accs = await tx
        .insert(accommodations)
        .values(rows('acc').map((r) => ({ ...r, type: 'HOUSE' as const })))
        .returning({
            id: accommodations.id,
            status: accommodations.publicationStatus,
            del: accommodations.deletedAt
        });
    const vens = await tx
        .insert(venues)
        .values(
            rows('ven').map((r) => ({ ...r, type: 'RESTAURANT' as const, businessLines: ['food'] }))
        )
        .returning({ id: venues.id, status: venues.publicationStatus, del: venues.deletedAt });
    const exps = await tx
        .insert(experiences)
        .values(rows('exp').map((r) => ({ ...r, type: 'KAYAK_RENTAL' as const })))
        .returning({
            id: experiences.id,
            status: experiences.publicationStatus,
            del: experiences.deletedAt
        });
    const live = <T extends { status: string; del: Date | null }>(list: T[]) =>
        list.find((r) => r.status === 'PUBLISHED' && r.del === null);
    const draft = <T extends { status: string }>(list: T[]) =>
        list.find((r) => r.status === 'DRAFT');
    return {
        destination,
        liveAcc: live(accs)?.id as string,
        deletedAcc: accs.find((r) => r.status === 'PUBLISHED' && r.del !== null)?.id as string,
        draftAcc: draft(accs)?.id as string,
        liveVen: live(vens)?.id as string,
        liveExp: live(exps)?.id as string
    };
}

describe('PublicStatsReaderModel.countPublishedListings (D-9 contract per state)', () => {
    it('counts only the PUBLISHED, not deleted listing of each vertical', async () => {
        await withTestTransaction(async (tx) => {
            const before = {
                all: await reader.countPublishedListings({ scope: 'all', tx }),
                accommodation: await reader.countPublishedListings({ scope: 'accommodation', tx }),
                venue: await reader.countPublishedListings({ scope: 'venue', tx }),
                experience: await reader.countPublishedListings({ scope: 'experience', tx })
            };
            await seed(tx);
            // Seven rows per vertical (six statuses plus one deleted PUBLISHED); one counts.
            expect(
                (await reader.countPublishedListings({ scope: 'accommodation', tx })) -
                    before.accommodation
            ).toBe(1);
            expect(
                (await reader.countPublishedListings({ scope: 'venue', tx })) - before.venue
            ).toBe(1);
            expect(
                (await reader.countPublishedListings({ scope: 'experience', tx })) -
                    before.experience
            ).toBe(1);
            expect((await reader.countPublishedListings({ scope: 'all', tx })) - before.all).toBe(
                3
            );
        });
    });
});

describe('PublicStatsReaderModel.countInquiries and reviews', () => {
    it('counts only sent, not deleted conversations of the scope', async () => {
        await withTestTransaction(async (tx) => {
            const today = getLocalDateString({ instant: new Date() });
            const window = { from: today, to: today };
            const before = await reader.countInquiries({ scope: 'all', window, unit: 'day', tx });
            const beforeVen = await reader.countInquiries({
                scope: 'venue',
                window,
                unit: 'day',
                tx
            });
            const f = await seed(tx);
            await tx.insert(conversations).values([
                { accommodationId: f.liveAcc, status: 'PENDING_VERIFICATION' },
                { accommodationId: f.liveAcc, status: 'PENDING_OWNER' },
                { accommodationId: f.liveAcc, status: 'PENDING_OWNER', deletedAt: new Date() },
                { venueId: f.liveVen, status: 'PENDING_OWNER' },
                // About a listing the public cannot see: never an inquiry (D-3).
                { accommodationId: f.draftAcc, status: 'PENDING_OWNER' },
                { accommodationId: f.deletedAcc, status: 'PENDING_OWNER' }
            ]);
            const after = await reader.countInquiries({ scope: 'all', window, unit: 'day', tx });
            const afterVen = await reader.countInquiries({
                scope: 'venue',
                window,
                unit: 'day',
                tx
            });
            expect(after.total - before.total).toBe(2);
            expect(afterVen.total - beforeVen.total).toBe(1);
            expect(after.buckets.every((b) => /^\d{4}-\d{2}-\d{2}$/.test(b.key))).toBe(true);
        });
    });

    it('reads the review tables of every vertical and counts nothing in an empty window', async () => {
        await withTestTransaction(async (tx) => {
            const window = { from: '2031-01-01', to: '2031-12-31' };
            for (const scope of ['all', 'accommodation', 'venue', 'experience'] as const) {
                expect(await reader.countPublishedReviews({ scope, window, tx })).toBe(0);
            }
        });
    });
});

describe('PublicStatsReaderModel market-day boundaries', () => {
    // 2031-03-09 in Buenos Aires (UTC-3, no DST) runs from 03:00Z to 02:59:59.999Z the next day.
    const DAY = { from: '2031-03-09', to: '2031-03-09' };
    const NEXT = { from: '2031-03-10', to: '2031-03-10' };
    const at = (iso: string) => ({ status: 'PENDING_OWNER' as const, createdAt: new Date(iso) });

    it('buckets and bounds by the Buenos Aires day, not the UTC day', async () => {
        await withTestTransaction(async (tx) => {
            const f = await seed(tx);
            await tx.insert(conversations).values([
                // 23:30 ART on the 9th is 02:30 UTC on the 10th: still the 9th.
                { accommodationId: f.liveAcc, ...at('2031-03-10T02:30:00.000Z') },
                // The last millisecond of the 9th ART.
                { accommodationId: f.liveAcc, ...at('2031-03-10T02:59:59.999Z') },
                // The first millisecond of the 10th ART.
                { accommodationId: f.liveAcc, ...at('2031-03-10T03:00:00.000Z') },
                // The first millisecond of the 9th ART (00:00 ART).
                { accommodationId: f.liveAcc, ...at('2031-03-09T03:00:00.000Z') },
                // Just before the 9th began.
                { accommodationId: f.liveAcc, ...at('2031-03-09T02:59:59.999Z') }
            ]);
            const day = await reader.countInquiries({ scope: 'all', window: DAY, unit: 'day', tx });
            expect(day.total).toBe(3);
            expect(day.buckets).toEqual([{ key: '2031-03-09', value: 3 }]);
            const next = await reader.countInquiries({
                scope: 'all',
                window: NEXT,
                unit: 'day',
                tx
            });
            expect(next.buckets).toEqual([{ key: '2031-03-10', value: 1 }]);
        });
    });
});

describe('PublicStatsReaderModel live window limit', () => {
    async function viewOnce(tx: DrizzleClient) {
        const f = await seed(tx);
        await tx.insert(entityViews).values({
            entityType: 'DESTINATION',
            entityId: f.destination.id,
            visitorHash: 'edge',
            viewedAt: new Date('2031-02-10T15:00:00.000Z')
        });
        return f.destination.name;
    }

    it('reads raw rows up to 100 days and switches to whole months at 101', async () => {
        expect(PUBLIC_STATS_LIVE_WINDOW_MAX_DAYS).toBe(100);
        await withTestTransaction(async (tx) => {
            const name = await viewOnce(tx);
            // 2031-01-01 .. 2031-04-10 is 31 + 28 + 31 + 10 = 100 days.
            const hundred = await reader.topDestinations({
                window: { from: '2031-01-01', to: '2031-04-10' },
                tx
            });
            expect(hundred.granularity).toBe('day');
            expect(hundred.rows.map((r) => r.key)).toContain(name);
            // One day more: months.
            const over = await reader.topDestinations({
                window: { from: '2031-01-01', to: '2031-04-11' },
                tx
            });
            expect(over.granularity).toBe('month');
        });
    });
});

describe('PublicStatsReaderModel clicks and views', () => {
    it('deduplicates clicks in 30-minute buckets and ignores unpublished listings', async () => {
        await withTestTransaction(async (tx) => {
            const today = getLocalDateString({ instant: new Date() });
            const window = { from: today, to: today };
            const before = await reader.countContactClicks({ scope: 'accommodation', window, tx });
            const f = await seed(tx);
            const at = new Date();
            const row = (
                entityId: string,
                kind: 'WHATSAPP_CLICK' | 'PHONE_CLICK',
                visitor: string
            ) => ({
                entityType: 'ACCOMMODATION' as const,
                entityId,
                kind,
                visitorHash: visitor,
                occurredAt: at
            });
            await tx
                .insert(entityInteractions)
                .values([
                    row(f.liveAcc, 'WHATSAPP_CLICK', 'v-a'),
                    row(f.liveAcc, 'WHATSAPP_CLICK', 'v-a'),
                    row(f.liveAcc, 'PHONE_CLICK', 'v-b'),
                    row(f.draftAcc, 'WHATSAPP_CLICK', 'v-c')
                ]);
            const out = await reader.countContactClicks({ scope: 'accommodation', window, tx });
            const value = (r: typeof out, key: string) =>
                r.rows.find((x) => x.key === key)?.value ?? 0;
            expect(out.granularity).toBe('day');
            // v-a clicked twice in one bucket (1), the draft listing's click is excluded.
            expect(value(out, 'WHATSAPP_CLICK') - value(before, 'WHATSAPP_CLICK')).toBe(1);
            expect(value(out, 'PHONE_CLICK') - value(before, 'PHONE_CLICK')).toBe(1);
        });
    });

    it('never counts a month twice when a finalized rollup and raw rows both exist (AC-5)', async () => {
        await withTestTransaction(async (tx) => {
            const f = await seed(tx);
            const before = await reader.countContactClicks({
                scope: 'accommodation',
                window: { from: '2025-01-01', to: '2025-12-31' },
                tx
            });
            const march = new Date('2025-03-10T15:00:00.000Z');
            const april = new Date('2025-04-10T15:00:00.000Z');
            await tx.insert(entityInteractions).values([
                ...['v1', 'v2', 'v3'].map((v) => ({
                    entityType: 'ACCOMMODATION' as const,
                    entityId: f.liveAcc,
                    kind: 'WHATSAPP_CLICK' as const,
                    visitorHash: v,
                    occurredAt: march
                })),
                ...['v1', 'v2'].map((v) => ({
                    entityType: 'ACCOMMODATION' as const,
                    entityId: f.liveAcc,
                    kind: 'WHATSAPP_CLICK' as const,
                    visitorHash: v,
                    occurredAt: april
                }))
            ]);
            await tx.insert(entityInteractionMonthlyRollups).values({
                entityType: 'ACCOMMODATION',
                entityId: f.liveAcc,
                kind: 'WHATSAPP_CLICK',
                month: '2025-03-01',
                total: 5,
                uniqueVisitors: 5,
                finalizedAt: new Date('2025-04-02T00:00:00.000Z')
            });
            const after = await reader.countContactClicks({
                scope: 'accommodation',
                window: { from: '2025-01-01', to: '2025-12-31' },
                tx
            });
            const value = (r: typeof after) =>
                r.rows.find((x) => x.key === 'WHATSAPP_CLICK')?.value ?? 0;
            // March from the rollup (5, not 5 + 3) and April from raw rows (2).
            expect(value(after) - value(before)).toBe(7);
            expect(after.granularity).toBe('month');
        });
    });

    it('ranks destinations and listing categories by deduplicated views', async () => {
        await withTestTransaction(async (tx) => {
            const today = getLocalDateString({ instant: new Date() });
            const window = { from: today, to: today };
            const f = await seed(tx);
            const at = new Date();
            await tx.insert(entityViews).values([
                {
                    entityType: 'DESTINATION',
                    entityId: f.destination.id,
                    visitorHash: 'a',
                    viewedAt: at
                },
                {
                    entityType: 'DESTINATION',
                    entityId: f.destination.id,
                    visitorHash: 'b',
                    viewedAt: at
                },
                {
                    entityType: 'ACCOMMODATION',
                    entityId: f.liveAcc,
                    visitorHash: 'a',
                    viewedAt: at
                },
                {
                    entityType: 'ACCOMMODATION',
                    entityId: f.draftAcc,
                    visitorHash: 'a',
                    viewedAt: at
                }
            ]);
            const dest = await reader.topDestinations({ window, tx });
            expect(
                dest.rows.find((r) => r.key === f.destination.name)?.value
            ).toBeGreaterThanOrEqual(2);
            const cats = await reader.topCategories({ scope: 'accommodation', window, tx });
            expect(cats.rows.find((r) => r.key === 'HOUSE')?.value).toBeGreaterThanOrEqual(1);
            const all = await reader.topCategories({ scope: 'all', window, tx });
            expect(all.rows.some((r) => r.key === 'accommodation')).toBe(true);
        });
    });
});

describe('PublicStatsReaderModel public floor (destinations and reviews)', () => {
    /** Destinations that fail exactly one rule of the public floor, each with a distinct name. */
    async function seedHiddenDestinations(tx: DrizzleClient) {
        const tag = crypto.randomUUID().slice(0, 8);
        const make = async (label: string, over: Parameters<typeof testData.destination>[0]) => {
            const [row] = await tx
                .insert(destinations)
                .values(
                    testData.destination({
                        name: `${label}-${tag}`,
                        visibility: 'PUBLIC',
                        moderationState: 'APPROVED',
                        ...over
                    })
                )
                .returning({ id: destinations.id, name: destinations.name });
            if (!row) throw new Error('destination');
            return row;
        };
        return {
            visible: await make('visible', {}),
            hidden: [
                await make('private', { visibility: 'PRIVATE' }),
                await make('restricted', { visibility: 'RESTRICTED' }),
                await make('pending', { moderationState: 'PENDING' }),
                await make('rejected', { moderationState: 'REJECTED' }),
                await make('inactive', { lifecycleState: 'INACTIVE' }),
                await make('deleted', { deletedAt: new Date() })
            ]
        };
    }

    it('live branch: PRIVATE, RESTRICTED, unapproved, inactive and deleted destinations never rank', async () => {
        await withTestTransaction(async (tx) => {
            const today = getLocalDateString({ instant: new Date() });
            const { visible, hidden } = await seedHiddenDestinations(tx);
            const at = new Date();
            await tx.insert(entityViews).values(
                [visible, ...hidden].map((d) => ({
                    entityType: 'DESTINATION' as const,
                    entityId: d.id,
                    visitorHash: 'viewer',
                    viewedAt: at
                }))
            );
            const out = await reader.topDestinations({ window: { from: today, to: today }, tx });
            const keys = out.rows.map((r) => r.key);
            expect(keys).toContain(visible.name);
            for (const h of hidden) expect(keys).not.toContain(h.name);
            expect(out.granularity).toBe('day');
        });
    });

    it('rollup branch: the same destinations stay out when the months come from rollups', async () => {
        await withTestTransaction(async (tx) => {
            const { visible, hidden } = await seedHiddenDestinations(tx);
            await tx.insert(entityViewMonthlyRollups).values(
                [visible, ...hidden].map((d) => ({
                    entityType: 'DESTINATION' as const,
                    entityId: d.id,
                    month: '2025-03-01',
                    total: 40,
                    uniqueVisitors: 30
                }))
            );
            const out = await reader.topDestinations({
                window: { from: '2025-01-01', to: '2025-12-31' },
                tx
            });
            const keys = out.rows.map((r) => r.key);
            expect(out.granularity).toBe('month');
            expect(keys).toContain(visible.name);
            for (const h of hidden) expect(keys).not.toContain(h.name);
        });
    });

    it('a destination under a hidden ancestor does not rank', async () => {
        await withTestTransaction(async (tx) => {
            const today = getLocalDateString({ instant: new Date() });
            const tag = crypto.randomUUID().slice(0, 8);
            const [parent] = await tx
                .insert(destinations)
                .values(
                    testData.destination({
                        name: `parent-${tag}`,
                        visibility: 'PRIVATE',
                        moderationState: 'APPROVED'
                    })
                )
                .returning({ id: destinations.id });
            if (!parent) throw new Error('parent');
            const [child] = await tx
                .insert(destinations)
                .values(
                    testData.destination({
                        name: `child-${tag}`,
                        visibility: 'PUBLIC',
                        moderationState: 'APPROVED',
                        pathIds: parent.id
                    })
                )
                .returning({ id: destinations.id, name: destinations.name });
            if (!child) throw new Error('child');
            await tx.insert(entityViews).values({
                entityType: 'DESTINATION',
                entityId: child.id,
                visitorHash: 'viewer',
                viewedAt: new Date()
            });
            const out = await reader.topDestinations({ window: { from: today, to: today }, tx });
            expect(out.rows.map((r) => r.key)).not.toContain(child.name);
        });
    });

    it('counts only approved, active, not deleted reviews of a published listing', async () => {
        await withTestTransaction(async (tx) => {
            const today = getLocalDateString({ instant: new Date() });
            const window = { from: today, to: today };
            const before = await reader.countPublishedReviews({
                scope: 'accommodation',
                window,
                tx
            });
            const f = await seed(tx);
            const authors = await tx
                .insert(users)
                .values(Array.from({ length: 6 }, () => testData.user()))
                .returning({ id: users.id });
            const review = (
                index: number,
                accommodationId: string,
                over: Record<string, unknown> = {}
            ) => ({
                accommodationId,
                userId: authors[index]?.id as string,
                rating: {} as never,
                ...over
            });
            await tx
                .insert(accommodationReviews)
                .values([
                    review(0, f.liveAcc),
                    review(1, f.liveAcc, { moderationState: 'PENDING' }),
                    review(2, f.liveAcc, { moderationState: 'REJECTED' }),
                    review(3, f.liveAcc, { lifecycleState: 'INACTIVE' }),
                    review(4, f.liveAcc, { deletedAt: new Date() }),
                    review(5, f.draftAcc)
                ]);
            const after = await reader.countPublishedReviews({
                scope: 'accommodation',
                window,
                tx
            });
            expect(after - before).toBe(1);
        });
    });
});

describe('wholeMonthsInside', () => {
    it('keeps only calendar months fully inside the window', () => {
        expect(wholeMonthsInside({ window: { from: '2025-12-24', to: '2026-12-23' } })).toEqual([
            '2026-01-01',
            '2026-02-01',
            '2026-03-01',
            '2026-04-01',
            '2026-05-01',
            '2026-06-01',
            '2026-07-01',
            '2026-08-01',
            '2026-09-01',
            '2026-10-01',
            '2026-11-01'
        ]);
        expect(
            wholeMonthsInside({ window: { from: '2026-01-01', to: '2026-12-31' } })
        ).toHaveLength(12);
        expect(wholeMonthsInside({ window: { from: '2026-01-05', to: '2026-01-20' } })).toEqual([]);
    });
});

describe('PublicStatsReaderModel detailed mode reads (HOS-3217 F2)', () => {
    it('counts every interaction kind only when asked, leaving the public figure on phone and WhatsApp', async () => {
        await withTestTransaction(async (tx) => {
            const today = getLocalDateString({ instant: new Date() });
            const window = { from: today, to: today };
            const f = await seed(tx);
            const at = new Date();
            const row = (kind: 'MAP_CLICK' | 'WEBSITE_CLICK' | 'PHONE_CLICK', visitor: string) => ({
                entityType: 'ACCOMMODATION' as const,
                entityId: f.liveAcc,
                kind,
                visitorHash: visitor,
                occurredAt: at
            });
            await tx
                .insert(entityInteractions)
                .values([
                    row('MAP_CLICK', 'v-1'),
                    row('MAP_CLICK', 'v-2'),
                    row('WEBSITE_CLICK', 'v-3'),
                    row('PHONE_CLICK', 'v-4'),
                    row('UNIT_GROUP_VIEW', 'v-5')
                ]);
            const keys = (r: { rows: readonly { key: string }[] }) => r.rows.map((x) => x.key);
            const publicFigure = await reader.countContactClicks({
                scope: 'accommodation',
                window,
                tx
            });
            expect(keys(publicFigure)).not.toContain('MAP_CLICK');
            expect(keys(publicFigure)).not.toContain('WEBSITE_CLICK');
            const detailed = await reader.countContactClicks({
                scope: 'accommodation',
                window,
                kinds: PUBLIC_STATS_ALL_INTERACTION_KINDS,
                limit: 50,
                tx
            });
            const value = (key: string) => detailed.rows.find((r) => r.key === key)?.value ?? 0;
            expect(value('MAP_CLICK')).toBeGreaterThanOrEqual(2);
            expect(value('WEBSITE_CLICK')).toBeGreaterThanOrEqual(1);
            expect(value('PHONE_CLICK')).toBeGreaterThanOrEqual(1);
            expect(keys(detailed)).not.toContain('EVENT_IMPRESSION');
            expect(keys(detailed)).not.toContain('UNIT_GROUP_VIEW');
        });
    });

    it('splits the published stock by listing type and adds up to the headline figure', async () => {
        await withTestTransaction(async (tx) => {
            await seed(tx);
            const byVertical = await reader.countPublishedListingsByType({ scope: 'all', tx });
            const total = await reader.countPublishedListings({ scope: 'all', tx });
            expect(byVertical.reduce((acc, r) => acc + r.value, 0)).toBe(total);
            const byType = await reader.countPublishedListingsByType({
                scope: 'accommodation',
                tx
            });
            expect(byType.find((r) => r.key === 'HOUSE')?.value).toBeGreaterThanOrEqual(1);
            expect(byType.reduce((acc, r) => acc + r.value, 0)).toBe(
                await reader.countPublishedListings({ scope: 'accommodation', tx })
            );
        });
    });
});

describe('PublicStatsReaderModel published-listings CTE per scope (HOS-3217 regression)', () => {
    /**
     * Every UNION branch of the CTE must name its columns. The column names of a
     * UNION come from its FIRST select, so a venue-only or experience-only scope
     * (whose first select is unaliased) used to lack `entity_type` and `label`.
     */
    const SCOPES = ['all', 'accommodation', 'venue', 'experience'] as const;
    const LIVE = (() => {
        const today = getLocalDateString({ instant: new Date() });
        return { from: today, to: today };
    })();
    const MONTHS = { from: '2026-01-01', to: '2026-06-30' };

    it.each(SCOPES)('countPublishedListingsByType runs for scope %s', async (scope) => {
        await withTestTransaction(async (tx) => {
            await seed(tx);
            const rows = await reader.countPublishedListingsByType({ scope, tx });
            expect(rows.length).toBeGreaterThan(0);
            expect(rows.reduce((acc, r) => acc + r.value, 0)).toBe(
                await reader.countPublishedListings({ scope, tx })
            );
        });
    });

    it('labels venue and experience listings by their own type', async () => {
        await withTestTransaction(async (tx) => {
            await seed(tx);
            const venue = await reader.countPublishedListingsByType({ scope: 'venue', tx });
            const experience = await reader.countPublishedListingsByType({
                scope: 'experience',
                tx
            });
            expect(venue.find((r) => r.key === 'RESTAURANT')?.value).toBeGreaterThanOrEqual(1);
            expect(experience.find((r) => r.key === 'KAYAK_RENTAL')?.value).toBeGreaterThanOrEqual(
                1
            );
        });
    });

    it.each(
        SCOPES
    )('topCategories and countContactClicks run for scope %s (live)', async (scope) => {
        await withTestTransaction(async (tx) => {
            await seed(tx);
            await expect(reader.topCategories({ scope, window: LIVE, tx })).resolves.toBeDefined();
            await expect(
                reader.countContactClicks({ scope, window: LIVE, tx })
            ).resolves.toBeDefined();
        });
    });

    it.each(
        SCOPES
    )('topCategories and countContactClicks run for scope %s (monthly window)', async (scope) => {
        await withTestTransaction(async (tx) => {
            await seed(tx);
            await expect(
                reader.topCategories({ scope, window: MONTHS, tx })
            ).resolves.toBeDefined();
            await expect(
                reader.countContactClicks({ scope, window: MONTHS, tx })
            ).resolves.toBeDefined();
        });
    });

    it('ranks a venue and an experience by their listing type in their own scope', async () => {
        await withTestTransaction(async (tx) => {
            const f = await seed(tx);
            const at = new Date();
            await tx.insert(entityViews).values([
                { entityType: 'VENUE', entityId: f.liveVen, visitorHash: 'a', viewedAt: at },
                { entityType: 'EXPERIENCE', entityId: f.liveExp, visitorHash: 'a', viewedAt: at }
            ]);
            const venue = await reader.topCategories({ scope: 'venue', window: LIVE, tx });
            const experience = await reader.topCategories({
                scope: 'experience',
                window: LIVE,
                tx
            });
            expect(venue.rows.find((r) => r.key === 'RESTAURANT')?.value).toBeGreaterThanOrEqual(1);
            expect(
                experience.rows.find((r) => r.key === 'KAYAK_RENTAL')?.value
            ).toBeGreaterThanOrEqual(1);
        });
    });
});

describe('PublicStatsReaderModel monthly granularity keeps partial months (HOS-3231)', () => {
    // Fixed clock of the scenario: a run on 2031-12-25, so snapshotDate is the 24th.
    const THIS_YEAR = { from: '2031-01-01', to: '2031-12-24' };
    const LAST_12M = { from: '2030-12-25', to: '2031-12-24' };
    // The same data read at day granularity (each window is under the live limit).
    const DAY_WINDOWS = [
        { from: '2030-12-25', to: '2030-12-31' },
        { from: '2031-11-01', to: '2031-11-30' },
        { from: '2031-12-01', to: '2031-12-24' }
    ] as const;
    const INSTANTS = [
        '2030-12-20T15:00:00.000Z', // before last12m
        '2030-12-28T15:00:00.000Z', // partial head month of last12m
        '2031-11-10T15:00:00.000Z', // previous month
        '2031-12-10T15:00:00.000Z', // current, partial month
        '2031-12-24T15:00:00.000Z', // snapshot date itself
        '2031-12-28T15:00:00.000Z' // after the window
    ] as const;

    const sum = (r: { rows: readonly { value: number }[] }) =>
        r.rows.reduce((acc, row) => acc + row.value, 0);

    it('totals the same contacts as the day data, public and detailed kinds', async () => {
        await withTestTransaction(async (tx) => {
            const f = await seed(tx);
            const read = async (
                window: { from: string; to: string },
                kinds?: readonly string[]
            ) => {
                const out = await reader.countContactClicks({
                    scope: 'accommodation',
                    window,
                    ...(kinds ? { kinds } : {}),
                    tx
                });
                return { granularity: out.granularity, total: sum(out) };
            };
            const kindSets = [undefined, PUBLIC_STATS_ALL_INTERACTION_KINDS];
            const windows = [THIS_YEAR, LAST_12M, ...DAY_WINDOWS];
            const readAll = () =>
                Promise.all(kindSets.flatMap((k) => windows.map((w) => read(w, k))));
            const before = await readAll();

            await tx.insert(entityInteractions).values(
                INSTANTS.map((iso) => ({
                    entityType: 'ACCOMMODATION' as const,
                    entityId: f.liveAcc,
                    kind: 'WHATSAPP_CLICK' as const,
                    visitorHash: `v-${iso}`,
                    occurredAt: new Date(iso)
                }))
            );

            const after = await readAll();
            for (const [i] of kindSets.entries()) {
                const [thisYear, last12m, decHead, november, december] = windows.map((_, j) => {
                    const at = i * windows.length + j;
                    return {
                        granularity: after[at]?.granularity,
                        total: (after[at]?.total ?? 0) - (before[at]?.total ?? 0)
                    };
                });
                expect(november).toEqual({ granularity: 'day', total: 1 });
                expect(december).toEqual({ granularity: 'day', total: 2 });
                expect(decHead).toEqual({ granularity: 'day', total: 1 });
                expect(thisYear).toEqual({ granularity: 'month', total: 3 });
                expect(last12m).toEqual({ granularity: 'month', total: 4 });
            }
        });
    });

    it('takes partial months from raw rows, never from a whole-month rollup', async () => {
        await withTestTransaction(async (tx) => {
            const f = await seed(tx);
            const read = async () =>
                sum(
                    await reader.countContactClicks({
                        scope: 'accommodation',
                        window: THIS_YEAR,
                        tx
                    })
                );
            const before = await read();
            await tx.insert(entityInteractions).values({
                entityType: 'ACCOMMODATION',
                entityId: f.liveAcc,
                kind: 'WHATSAPP_CLICK',
                visitorHash: 'v-in',
                occurredAt: new Date('2031-12-10T15:00:00.000Z')
            });
            // Covers the whole of December, days after the window included.
            await tx.insert(entityInteractionMonthlyRollups).values({
                entityType: 'ACCOMMODATION',
                entityId: f.liveAcc,
                kind: 'WHATSAPP_CLICK',
                month: '2031-12-01',
                total: 9,
                uniqueVisitors: 9,
                finalizedAt: new Date('2032-01-02T00:00:00.000Z')
            });
            expect((await read()) - before).toBe(1);
        });
    });

    it('includes the current month in the view rankings too', async () => {
        await withTestTransaction(async (tx) => {
            const f = await seed(tx);
            await tx.insert(entityViews).values({
                entityType: 'DESTINATION',
                entityId: f.destination.id,
                visitorHash: 'current-month',
                viewedAt: new Date('2031-12-10T15:00:00.000Z')
            });
            const out = await reader.topDestinations({ window: THIS_YEAR, tx, limit: 1000 });
            expect(out.granularity).toBe('month');
            expect(out.rows.find((r) => r.key === f.destination.name)?.value).toBe(1);
        });
    });
});
