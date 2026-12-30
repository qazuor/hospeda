/**
 * Eligibility matrix of the public feed read and the token lifecycle (HOS-2588).
 *
 * The database is faked at the query-builder level: the first `select` is the
 * token lookup (joined with the listing), the second is the occupancy read.
 * What is asserted is the decision made on top of those rows.
 */

import { OccupancySourceEnum, PublicationStatusEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER_OWNER = '22222222-2222-4222-8222-222222222222';
const ACCOMMODATION = '33333333-3333-4333-8333-333333333333';
const TOKEN = 'Q'.repeat(43);

const state = vi.hoisted(() => ({
    selects: [] as unknown[][],
    entitlement: 1 as number | undefined,
    effectiveSetError: null as Error | null,
    upsertValues: null as Record<string, unknown> | null,
    upsertSet: null as Record<string, unknown> | null,
    updateRows: [{ id: 'x' }] as unknown[],
    occupancyWhere: null as unknown
}));

function chain(rows: () => unknown[]) {
    const builder: Record<string, unknown> = {};
    for (const name of ['from', 'innerJoin', 'leftJoin', 'where', 'orderBy', 'limit', 'for']) {
        builder[name] = (arg?: unknown) => {
            if (name === 'where') state.occupancyWhere = arg;
            return builder;
        };
    }
    // biome-ignore lint/suspicious/noThenProperty: the fake builder is awaited like a drizzle query.
    builder.then = (resolve: (value: unknown[]) => unknown) => resolve(rows());
    return builder;
}

/** A table whose every column is its own name; enough for the builder fake. */
const table = (name: string) => new Proxy({}, { get: (_t, column) => `${name}.${String(column)}` });
const operator =
    (name: string) =>
    (...args: unknown[]) => ({ op: name, args });

const fakeDb = {
    select: () => chain(() => state.selects.shift() ?? []),
    insert: () => ({
        values: (values: Record<string, unknown>) => {
            state.upsertValues = values;
            return {
                onConflictDoUpdate: ({ set }: { set: Record<string, unknown> }) => {
                    state.upsertSet = set;
                    return {
                        returning: async () => [
                            { issuedAt: values.issuedAt, rotatedAt: values.rotatedAt }
                        ]
                    };
                }
            };
        }
    }),
    update: () => ({
        set: () => ({ where: () => ({ returning: async () => state.updateRows }) })
    }),
    transaction: async (work: (tx: unknown) => unknown): Promise<unknown> => work(fakeDb)
};

vi.mock('@repo/db', () => ({
    accommodationCalendarExport: table('accommodation_calendar_export'),
    accommodationOccupancy: table('accommodation_occupancy'),
    accommodations: table('accommodations'),
    accommodationUnits: table('accommodation_unit'),
    and: operator('and'),
    asc: operator('asc'),
    eq: operator('eq'),
    gte: operator('gte'),
    isNull: operator('isNull'),
    lt: operator('lt'),
    matchesUnit: operator('matchesUnit'),
    getDb: () => fakeDb
}));

vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        // Simulate a still-granting cached snapshot after live coverage ends.
        effectiveSet: async () => ({ entitlements: { get: () => 1 } }),
        freshEffectiveSet: async () => {
            if (state.effectiveSetError) throw state.effectiveSetError;
            return { entitlements: { get: () => state.entitlement } };
        }
    })
}));

const {
    getCalendarExportState,
    issueCalendarExport,
    readCalendarExportFeed,
    revokeCalendarExport
} = await import('../../../src/services/calendar-export/calendar-export.service');
const { hashCalendarExportToken } = await import(
    '../../../src/services/calendar-export/calendar-export-token'
);

const liveRow = {
    accommodationId: ACCOMMODATION,
    unitId: null,
    liveUnitId: null,
    uidScope: null,
    exportOwnerId: OWNER,
    revokedAt: null,
    currentOwnerId: OWNER,
    deletedAt: null,
    publicationStatus: PublicationStatusEnum.PUBLISHED
};

function seed({ row = liveRow as Record<string, unknown> | null, blocks = [] as unknown[] } = {}) {
    state.selects = [row ? [row] : [], blocks];
}

beforeEach(() => {
    state.entitlement = 1;
    state.effectiveSetError = null;
    state.upsertValues = null;
    state.upsertSet = null;
    state.updateRows = [{ id: 'x' }];
    seed();
});

describe('readCalendarExportFeed', () => {
    it('serves an empty but valid calendar for an eligible listing with no blocks', async () => {
        const result = await readCalendarExportFeed({ token: TOKEN, today: '2026-12-06' });

        expect(result.kind).toBe('ok');
        if (result.kind === 'ok') {
            expect(result.body).toContain('BEGIN:VCALENDAR');
            expect(result.body).not.toContain('BEGIN:VEVENT');
            expect(result.etag).toMatch(/^"[0-9a-f]{32}"$/);
        }
    });

    it('serializes the blocks it reads and keeps the ETag stable while unchanged', async () => {
        const block = { date: '2026-12-10', updatedAt: new Date('2026-12-01T00:00:00Z') };
        seed({ blocks: [block] });
        const first = await readCalendarExportFeed({ token: TOKEN, today: '2026-12-06' });
        seed({ blocks: [block] });
        const second = await readCalendarExportFeed({ token: TOKEN, today: '2026-12-06' });
        seed({ blocks: [] });
        const emptied = await readCalendarExportFeed({ token: TOKEN, today: '2026-12-06' });

        expect(first.kind === 'ok' && first.body).toContain('DTSTART;VALUE=DATE:20261210');
        expect(first).toEqual(second);
        expect(emptied.kind === 'ok' && first.kind === 'ok' && emptied.etag !== first.etag).toBe(
            true
        );
    });

    it.each([
        ['an unknown token', { row: null }],
        ['a revoked feed', { row: { ...liveRow, revokedAt: new Date() } }],
        ['a deleted listing', { row: { ...liveRow, deletedAt: new Date() } }],
        [
            'an archived listing',
            { row: { ...liveRow, publicationStatus: PublicationStatusEnum.ARCHIVED } }
        ],
        [
            'a purged listing',
            { row: { ...liveRow, publicationStatus: PublicationStatusEnum.PURGED } }
        ],
        ['a listing that changed owner', { row: { ...liveRow, currentOwnerId: OTHER_OWNER } }]
    ])('answers not_found for %s', async (_name, input) => {
        seed(input);

        expect(await readCalendarExportFeed({ token: TOKEN })).toEqual({ kind: 'not_found' });
    });

    it('answers not_found once the owner lost the entitlement even if the cache still grants it', async () => {
        state.entitlement = undefined;

        expect(await readCalendarExportFeed({ token: TOKEN })).toEqual({ kind: 'not_found' });
    });

    it('answers not_found for a malformed token without touching the database', async () => {
        seed({ blocks: [{ date: '2026-12-10', updatedAt: new Date() }] });

        expect(await readCalendarExportFeed({ token: 'short' })).toEqual({ kind: 'not_found' });
        expect(state.selects).toHaveLength(2);
    });

    it('throws on a backend failure instead of serving an empty calendar', async () => {
        state.effectiveSetError = new Error('billing read down');

        await expect(readCalendarExportFeed({ token: TOKEN })).rejects.toThrow('billing read down');
    });

    it('only ever asks for manual occupancy', async () => {
        await readCalendarExportFeed({ token: TOKEN, today: '2026-12-06' });

        expect(
            JSON.stringify(state.occupancyWhere, (_k, v) => (typeof v === 'bigint' ? 0 : v))
        ).toContain(OccupancySourceEnum.MANUAL);
    });
});

describe('issueCalendarExport', () => {
    const live = [{ deletedAt: null }];
    beforeEach(() => {
        state.selects = [live, live];
    });

    it.each([
        ['is not there', []],
        ['was deleted while this waited for it', [{ deletedAt: new Date() }]]
    ])('issues nothing for a listing that %s (HOS-4052)', async (_what, rows) => {
        state.selects = [rows];
        state.upsertValues = null;

        await expect(
            issueCalendarExport({ accommodationId: ACCOMMODATION, unitId: null, ownerId: OWNER })
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });
        expect(state.upsertValues).toBeNull();
    });

    it('stores only the digest, pins the owner and returns the raw token once', async () => {
        const now = new Date('2026-12-06T10:00:00Z');

        const issued = await issueCalendarExport({
            accommodationId: ACCOMMODATION,
            unitId: null,
            ownerId: OWNER,
            now
        });

        expect(issued.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(state.upsertValues).toMatchObject({
            accommodationId: ACCOMMODATION,
            unitId: null,
            ownerId: OWNER,
            tokenDigest: hashCalendarExportToken({ token: issued.token }).digest
        });
        expect(JSON.stringify(state.upsertValues)).not.toContain(issued.token);
    });

    it('regenerates in one upsert that replaces the digest and clears a revocation', async () => {
        await issueCalendarExport({ accommodationId: ACCOMMODATION, unitId: null, ownerId: OWNER });

        expect(state.upsertSet).toMatchObject({
            ownerId: OWNER,
            revokedAt: null,
            tokenDigest: (state.upsertValues as { tokenDigest: string }).tokenDigest
        });
    });

    it('issues nothing for a unit that is no longer live once the listing is locked', async () => {
        state.selects = [live, []];
        state.upsertValues = null;

        await expect(
            issueCalendarExport({
                accommodationId: ACCOMMODATION,
                unitId: OTHER_OWNER,
                ownerId: OWNER
            })
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });
        expect(state.upsertValues).toBeNull();
    });

    it('mints a different token on every call', async () => {
        const a = await issueCalendarExport({
            accommodationId: ACCOMMODATION,
            unitId: null,
            ownerId: OWNER
        });
        const b = await issueCalendarExport({
            accommodationId: ACCOMMODATION,
            unitId: null,
            ownerId: OWNER
        });

        expect(a.token).not.toBe(b.token);
    });
});

describe('revokeCalendarExport', () => {
    beforeEach(() => {
        state.selects = [[{ deletedAt: null }], [{ deletedAt: null }]];
    });

    it('answers that a deleted listing does not exist (HOS-4052)', async () => {
        state.selects = [[{ deletedAt: new Date() }]];
        await expect(
            revokeCalendarExport({ accommodationId: ACCOMMODATION, unitId: null })
        ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    });

    it('reports whether a live feed was revoked, and stays idempotent', async () => {
        expect(
            await revokeCalendarExport({ accommodationId: ACCOMMODATION, unitId: null })
        ).toEqual({
            revoked: true
        });

        state.updateRows = [];

        expect(
            await revokeCalendarExport({ accommodationId: ACCOMMODATION, unitId: null })
        ).toEqual({
            revoked: false
        });
    });
});

describe('getCalendarExportState', () => {
    it('is inactive when none was ever issued', async () => {
        state.selects = [[]];

        expect(
            await getCalendarExportState({
                accommodationId: ACCOMMODATION,
                unitId: null,
                ownerId: OWNER
            })
        ).toEqual({
            active: false,
            issuedAt: null,
            rotatedAt: null
        });
    });

    it('is inactive after a revocation and never exposes a token or digest', async () => {
        const at = new Date('2026-12-06T10:00:00Z');
        state.selects = [[{ ownerId: OWNER, revokedAt: at, issuedAt: at, rotatedAt: at }]];

        const status = await getCalendarExportState({
            accommodationId: ACCOMMODATION,
            unitId: null,
            ownerId: OWNER
        });

        expect(status.active).toBe(false);
        expect(Object.keys(status).sort()).toEqual(['active', 'issuedAt', 'rotatedAt']);
    });

    it('reports a link issued by the previous owner as none after a transfer', async () => {
        const at = new Date('2026-12-06T10:00:00Z');
        state.selects = [[{ ownerId: OTHER_OWNER, revokedAt: null, issuedAt: at, rotatedAt: at }]];

        expect(
            await getCalendarExportState({
                accommodationId: ACCOMMODATION,
                unitId: null,
                ownerId: OWNER
            })
        ).toEqual({
            active: false,
            issuedAt: null,
            rotatedAt: null
        });
    });

    it('reports the link active for the owner who issued it', async () => {
        const at = new Date('2026-12-06T10:00:00Z');
        state.selects = [[{ ownerId: OWNER, revokedAt: null, issuedAt: at, rotatedAt: at }]];

        const status = await getCalendarExportState({
            accommodationId: ACCOMMODATION,
            unitId: null,
            ownerId: OWNER
        });

        expect(status.active).toBe(true);
    });
});
