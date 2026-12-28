/**
 * HOS-4082: a failed calendar query must not leak its bound values.
 *
 * Drizzle writes the parameters into the error message. In this table they are token
 * ciphertexts, calendar and account digests, and calendar ids, which are email addresses.
 */
import { CalendarSyncStatusEnum, OccupancySourceEnum } from '@repo/schemas';
import { DrizzleQueryError } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccommodationCalendarSyncModel } from '../../../src/models/accommodation/accommodationCalendarSync.model';
import type { DrizzleClient } from '../../../src/types';
import { DbError } from '../../../src/utils/error';
import * as dbLogger from '../../../src/utils/logger';

vi.mock('../../../src/utils/logger', () => ({
    logQuery: vi.fn(),
    logError: vi.fn(),
    dbLogger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() }
}));

/** Account fingerprint, and the text a leak check looks for first. */
const SECRET = 'a1'.repeat(32);
const ADDRESS = 'host@example.test';
const TOKEN = 'ya29.synthetic-access-token';
const CIPHERTEXT = 'c3ludGhldGljLWNpcGhlcnRleHQ=';
const VALUES = [SECRET, ADDRESS, TOKEN, CIPHERTEXT];

/** A client whose every query fails as Drizzle fails, with the secret in its parameters. */
function failingClient(): DrizzleClient {
    const cause = Object.assign(new Error(`Key (feed_digest)=(${VALUES}) already exists`), {
        code: '23505',
        constraint: 'some_uq',
        detail: `Key (feed_digest)=(${VALUES}) already exists.`
    });
    const failure = new DrizzleQueryError('update "x" set "y" = $1', VALUES, cause);
    const query: object = new Proxy(() => undefined, {
        get: (_target, key) =>
            key === 'then'
                ? (_resolve: unknown, reject: (error: unknown) => void) => reject(failure)
                : () => query
    });
    return query as DrizzleClient;
}

const model = new AccommodationCalendarSyncModel();
const connectionId = 'conn-1';
const scope = {
    accommodationId: 'acc-1',
    unitId: 'unit-1',
    provider: OccupancySourceEnum.GOOGLE_CALENDAR
};
const token = { accessTokenCiphertext: CIPHERTEXT, accessTokenIv: 'iv', accessTokenAuthTag: 'tag' };

describe('calendar queries that fail (HOS-4082)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it.each<[string, (tx: DrizzleClient) => Promise<unknown>]>([
        ['find', (tx) => model.findByAccommodationAndProvider(scope, tx)],
        ['upsert', (tx) => model.upsertConnection({ ...scope, ...token, createdById: 'u' }, tx)],
        [
            'sync state',
            (tx) =>
                model.updateSyncState(
                    {
                        connectionId,
                        lastSyncAt: new Date(),
                        lastSyncStatus: CalendarSyncStatusEnum.ERROR
                    },
                    tx
                )
        ],
        ['tokens', (tx) => model.updateTokens({ connectionId, ...token }, tx)],
        [
            'calendar',
            (tx) =>
                model.updateExternalCalendarId(
                    { connectionId, externalCalendarId: ADDRESS, feedDigest: SECRET },
                    tx
                )
        ],
        ['deactivate', (tx) => model.deactivate({ connectionId }, tx)],
        ['delete', (tx) => model.deleteConnection({ connectionId }, tx)],
        ['cascade', (tx) => model.deactivateAllByAccommodation(scope, tx)],
        ['list', (tx) => model.findAllByAccommodation(scope, tx)],
        [
            'failure mark',
            (tx) => model.markRevocationFailed({ connectionId, errorMessage: 'x' }, tx)
        ],
        ['sweep', (tx) => model.findAllActiveByProvider(scope, tx)],
        ['admin list', (tx) => model.listForAdmin({ page: 1, pageSize: 10 }, tx)]
    ])('%s logs and rethrows the SQLSTATE without any value', async (_name, run) => {
        const failure = await run(failingClient()).catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(DbError);
        const { message, stack, params, cause } = failure as DbError;
        const logged = vi
            .mocked(dbLogger.logError)
            .mock.calls.map(([table, action, data, error]) => [
                table,
                action,
                data,
                error.message,
                error.stack
            ]);
        const { message: causeMessage, stack: causeStack } = cause as Error;
        const everything = JSON.stringify([
            message,
            stack,
            params,
            cause,
            causeMessage,
            causeStack,
            logged
        ]);

        expect(logged).toHaveLength(1);
        expect(everything).toContain('SQLSTATE 23505');
        expect(VALUES.filter((value) => everything.includes(value))).toEqual([]);
        // What the API needs to answer a conflict.
        expect(cause).toMatchObject({ code: '23505', constraint: 'some_uq' });
    });
});
