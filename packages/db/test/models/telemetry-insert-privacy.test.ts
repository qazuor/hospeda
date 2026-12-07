/**
 * HOS-2187: a failed telemetry insert must not leak its bound values.
 *
 * Drizzle's "Failed query" error embeds the statement and its parameters, which
 * for `entity_interactions` / `entity_favorite_activity` are the visitor hash or
 * the pseudonymous account key. The models must log and rethrow a value-free
 * error that keeps only the SQLSTATE.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbUtils from '../../src/client';
import { EntityFavoriteActivityModel } from '../../src/models/entity-favorite-activity/entity-favorite-activity.model';
import { EntityInteractionModel } from '../../src/models/entity-interaction/entity-interaction.model';
import { DbError, toSafeDbError } from '../../src/utils/error';
import * as dbLogger from '../../src/utils/logger';

vi.mock('../../src/utils/logger', () => ({
    logQuery: vi.fn(),
    logError: vi.fn(),
    dbLogger: { warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn() }
}));

const SECRET = 'secret-account-key-0123456789abcdef';

/** What Drizzle throws: a message with the statement and the bound values, SQLSTATE on `cause`. */
function driverError(): Error {
    const cause = Object.assign(new Error('connection terminated'), { code: '57P01' });
    return Object.assign(
        new Error(`Failed query: insert into "x" values ($1)\nparams: ${SECRET}`),
        { cause }
    );
}

function failingDb() {
    return {
        insert: () => ({
            values: () => ({ returning: () => Promise.reject(driverError()) })
        })
    } as never;
}

describe('toSafeDbError', () => {
    it('keeps only the SQLSTATE and never the statement or its values', () => {
        const safe = toSafeDbError(driverError());

        expect(safe.message).toBe('database operation failed (SQLSTATE 57P01)');
        expect(safe.message).not.toContain(SECRET);
    });

    it('has no SQLSTATE to report for an unknown error and still leaks nothing', () => {
        expect(toSafeDbError(new Error(`boom ${SECRET}`)).message).toBe(
            'database operation failed'
        );
    });
});

describe('telemetry insert failures (HOS-2187)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.spyOn(dbUtils, 'getDb').mockReturnValue(failingDb());
    });

    it('insertInteraction rethrows and logs without the visitor hash', async () => {
        const model = new EntityInteractionModel();

        const failure = await model
            .insertInteraction({
                entityType: 'VENUE',
                entityId: crypto.randomUUID(),
                kind: 'PHONE_CLICK' as never,
                visitorHash: SECRET
            })
            .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(DbError);
        expect(
            JSON.stringify([(failure as DbError).message, (failure as DbError).cause])
        ).not.toContain(SECRET);
        expect(JSON.stringify(vi.mocked(dbLogger.logError).mock.calls)).not.toContain(SECRET);
    });

    it('insertActivity rethrows and logs without the account key', async () => {
        const model = new EntityFavoriteActivityModel();
        vi.spyOn(dbUtils, 'getDb').mockReturnValue({
            insert: () => ({ values: () => Promise.reject(driverError()) })
        } as never);

        const failure = await model
            .insertActivity({
                entityType: 'VENUE',
                entityId: crypto.randomUUID(),
                accountKey: SECRET
            })
            .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(DbError);
        expect(
            JSON.stringify([(failure as DbError).message, (failure as DbError).cause])
        ).not.toContain(SECRET);
        expect(JSON.stringify(vi.mocked(dbLogger.logError).mock.calls)).not.toContain(SECRET);
    });
});
