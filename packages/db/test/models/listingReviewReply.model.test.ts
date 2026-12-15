/**
 * @file listingReviewReply.model.test.ts
 * @description Unit tests for the venue and experience review reply models
 * (HOS-2707), run over both with one parametrized suite.
 *
 * The query is mocked, so these tests do not prove the SQL selects the right
 * rows. They pin the wiring with no other guard: page and count share ONE
 * WHERE condition, the ordering carries its tiebreak, pagination arithmetic is
 * right, and the reviewer name is composed.
 */

import { getTableConfig, PgDialect } from 'drizzle-orm/pg-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbUtils from '../../src/client';
import { ExperienceReviewReplyModel } from '../../src/models/experience/experienceReviewReply.model';
import { VenueReviewReplyModel } from '../../src/models/venue/venueReviewReply.model';
import { experienceReviewReplies } from '../../src/schemas/experience/experience_review_reply.dbschema';
import { venueReviewReplies } from '../../src/schemas/venue/venue_review_reply.dbschema';

vi.mock('../../src/utils/logger', () => ({ logQuery: vi.fn(), logError: vi.fn() }));

interface Recorded {
    pageWhere: unknown[];
    countWhere: unknown[];
    orderBy: unknown[][];
    limit: unknown[];
    offset: unknown[];
    projections: unknown[];
}

/** A db double: the first `select()` serves the page query, the second the count. */
function createDbDouble(rows: unknown[], total: number) {
    const recorded: Recorded = {
        pageWhere: [],
        countWhere: [],
        orderBy: [],
        limit: [],
        offset: [],
        projections: []
    };
    let call = 0;
    const db = {
        select: vi.fn((projection?: unknown) => {
            call += 1;
            recorded.projections.push(projection);
            const isPage = call === 1;
            const chain: Record<string, unknown> = {};
            chain.from = vi.fn(() => chain);
            chain.innerJoin = vi.fn(() => chain);
            chain.leftJoin = vi.fn(() => chain);
            chain.where = vi.fn((clause: unknown) => {
                if (!isPage) {
                    recorded.countWhere.push(clause);
                    return Promise.resolve([{ value: total }]);
                }
                recorded.pageWhere.push(clause);
                return {
                    orderBy: (...args: unknown[]) => {
                        recorded.orderBy.push(args);
                        return {
                            limit: (l: unknown) => {
                                recorded.limit.push(l);
                                return {
                                    offset: (o: unknown) => {
                                        recorded.offset.push(o);
                                        return Promise.resolve(rows);
                                    }
                                };
                            }
                        };
                    }
                };
            });
            return chain;
        })
    };
    return { db, recorded };
}

const adminRow = {
    id: 'reply-1',
    reviewId: 'review-1',
    content: 'Gracias por tu visita.',
    moderationState: 'PENDING',
    moderationReason: null,
    moderatedAt: null,
    createdAt: new Date('2026-11-27T10:00:00.000Z'),
    editedAt: null,
    listingId: 'listing-1',
    reviewTitle: 'Muy buen lugar',
    reviewContent: 'Todo excelente.',
    reviewAverageRating: 4.5,
    reviewerDisplayName: null,
    reviewerFirstName: 'Ana',
    reviewerLastName: 'Pérez'
};

const CASES = [
    { name: 'venue', create: () => new VenueReviewReplyModel(), table: venueReviewReplies },
    {
        name: 'experience',
        create: () => new ExperienceReviewReplyModel(),
        table: experienceReviewReplies
    }
] as const;

describe.each(CASES)('$name review reply model', ({ name, create, table }) => {
    let model: ReturnType<typeof create>;
    let getDb: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        model = create();
        vi.clearAllMocks();
        getDb = vi.spyOn(dbUtils, 'getDb') as ReturnType<typeof vi.fn>;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('is bound to its own table and keeps one LIVE reply per review', () => {
        const config = getTableConfig(table);
        expect(config.name).toBe(`${name}_review_replies`);
        const unique = config.indexes.find((i) => i.config.unique);
        expect(unique?.config.where).toBeDefined();
        expect(unique?.config.columns.map((c) => (c as { name: string }).name)).toEqual([
            'review_id'
        ]);
        const moderation = config.columns.find((c) => c.name === 'moderation_state');
        expect(moderation?.default).toBe('APPROVED');
    });

    describe('findAdminList', () => {
        it('composes the reviewer name and prefers the display name', async () => {
            const first = createDbDouble([adminRow], 1);
            getDb.mockReturnValue(first.db);
            const composed = await model.findAdminList({ page: 1, pageSize: 20 });
            expect(composed.total).toBe(1);
            expect(composed.items[0]?.reviewerName).toBe('Ana Pérez');
            expect(composed.items[0]?.listingId).toBe('listing-1');

            const second = createDbDouble([{ ...adminRow, reviewerDisplayName: 'anita' }], 1);
            getDb.mockReturnValue(second.db);
            const preferred = await model.findAdminList({ page: 1, pageSize: 20 });
            expect(preferred.items[0]?.reviewerName).toBe('anita');
        });

        it('filters the page and the count with the SAME condition', async () => {
            const { db, recorded } = createDbDouble([], 0);
            getDb.mockReturnValue(db);
            await model.findAdminList({ page: 1, pageSize: 20 });
            expect(recorded.pageWhere).toHaveLength(1);
            expect(recorded.countWhere[0]).toBe(recorded.pageWhere[0]);
        });

        it('orders with an id tiebreak and turns page/pageSize into limit/offset', async () => {
            const { db, recorded } = createDbDouble([], 0);
            getDb.mockReturnValue(db);
            await model.findAdminList({ page: 3, pageSize: 10 });
            expect(recorded.orderBy[0]).toHaveLength(2);
            expect(recorded.limit[0]).toBe(10);
            expect(recorded.offset[0]).toBe(20);
        });
    });

    describe('findReceivedByListing', () => {
        it('shares ONE condition between the page and its count', async () => {
            const { db, recorded } = createDbDouble([], 0);
            getDb.mockReturnValue(db);
            await model.findReceivedByListing({
                listingId: 'l-1',
                unanswered: true,
                page: 2,
                pageSize: 5
            });
            expect(recorded.countWhere[0]).toBe(recorded.pageWhere[0]);
            expect(recorded.limit[0]).toBe(5);
            expect(recorded.offset[0]).toBe(5);
        });
    });

    describe('read helpers short-circuit on an empty id list', () => {
        it('answers [] without touching the database', async () => {
            expect(await model.findPublicByReviewIds({ reviewIds: [] })).toEqual([]);
            expect(await model.findOwnerViewByReviewIds({ reviewIds: [] })).toEqual([]);
            expect(getDb).not.toHaveBeenCalled();
        });
    });
});

/** A db double for a single `select().from().where()` read; records the WHERE it was given. */
function createWhereOnlyDouble(rows: unknown[]) {
    const wheres: unknown[] = [];
    const db = {
        select: vi.fn(() => ({
            from: vi.fn(() => ({
                where: vi.fn(async (clause: unknown) => {
                    wheres.push(clause);
                    return rows;
                })
            }))
        }))
    };
    return { db, wheres };
}

const renderWhere = (clause: unknown) =>
    new PgDialect().sqlToQuery(clause as Parameters<PgDialect['sqlToQuery']>[0]);

describe.each(CASES)('$name reply visibility filters', ({ create }) => {
    let getDb: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        vi.clearAllMocks();
        getDb = vi.spyOn(dbUtils, 'getDb') as ReturnType<typeof vi.fn>;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('the PUBLIC read asks for APPROVED, live replies only (no PENDING, REJECTED or deleted)', async () => {
        const { db, wheres } = createWhereOnlyDouble([]);
        getDb.mockReturnValue(db);

        await create().findPublicByReviewIds({ reviewIds: ['review-1'] });

        const { sql, params } = renderWhere(wheres[0]);
        expect(params).toContain('APPROVED');
        expect(params).not.toContain('PENDING');
        expect(params).not.toContain('REJECTED');
        expect(sql).toContain('"moderation_state" =');
        expect(sql.toLowerCase()).toContain('"deleted_at" is null');
        expect(params).toContain('review-1');
    });

    it('the OWNER read keeps every moderation state but still hides deleted replies', async () => {
        const { db, wheres } = createWhereOnlyDouble([]);
        getDb.mockReturnValue(db);

        await create().findOwnerViewByReviewIds({ reviewIds: ['review-1'] });

        const { sql, params } = renderWhere(wheres[0]);
        expect(sql).not.toContain('moderation_state');
        expect(params).not.toContain('APPROVED');
        expect(sql.toLowerCase()).toContain('"deleted_at" is null');
    });
});
