/**
 * Unit tests for the HOS-3056 race-safe referral inserts (mocked Drizzle client).
 *
 * The real `ON CONFLICT` behaviour under concurrency is covered against
 * Postgres in `test/integration/hos3056-referral-inserts.integration.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbUtils from '../../../src/client';
import { ReferralCodeModel, ReferralModel } from '../../../src/models/referral/index';
import { referrals } from '../../../src/schemas/vertical/referral.dbschema';

vi.mock('../../../src/utils/logger', () => ({
    logQuery: vi.fn(),
    logError: vi.fn()
}));

/** A chainable insert stub resolving to `rows`. */
function insertReturning(rows: readonly unknown[]) {
    const returning = vi.fn().mockResolvedValue(rows);
    const onConflictDoNothing = vi.fn().mockReturnValue({ returning });
    const values = vi.fn().mockReturnValue({ onConflictDoNothing });
    const insert = vi.fn().mockReturnValue({ values });
    return { client: { insert }, insert, values, onConflictDoNothing, returning };
}

describe('HOS-3056 referral inserts', () => {
    let getDb: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        vi.clearAllMocks();
        getDb = vi.spyOn(dbUtils, 'getDb') as ReturnType<typeof vi.fn>;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe('ReferralCodeModel.insertIfAbsent', () => {
        it('returns the inserted row', async () => {
            // Arrange
            const row = { id: 'c1', userId: 'u1', code: 'AB3K9X2Q', createdAt: new Date() };
            const stub = insertReturning([row]);
            getDb.mockReturnValue(stub.client);

            // Act
            const result = await new ReferralCodeModel().insertIfAbsent({
                userId: 'u1',
                code: 'AB3K9X2Q'
            });

            // Assert
            expect(result).toEqual({ referralCode: row });
            expect(stub.values).toHaveBeenCalledWith({ userId: 'u1', code: 'AB3K9X2Q' });
            // No target: either unique rule (user or code) turns into a no-op.
            expect(stub.onConflictDoNothing).toHaveBeenCalledWith();
        });

        it('returns null when a unique rule refused the insert', async () => {
            // Arrange
            getDb.mockReturnValue(insertReturning([]).client);

            // Act
            const result = await new ReferralCodeModel().insertIfAbsent({
                userId: 'u1',
                code: 'AB3K9X2Q'
            });

            // Assert
            expect(result).toEqual({ referralCode: null });
        });

        it('uses the caller transaction instead of the shared client', async () => {
            // Arrange
            const stub = insertReturning([]);

            // Act
            await new ReferralCodeModel().insertIfAbsent({
                userId: 'u1',
                code: 'AB3K9X2Q',
                tx: stub.client as never
            });

            // Assert
            expect(stub.insert).toHaveBeenCalledTimes(1);
            expect(getDb).not.toHaveBeenCalled();
        });
    });

    describe('ReferralModel.insertSignedUpIfAbsent', () => {
        it('writes a SIGNED_UP row and no-ops on the referee conflict', async () => {
            // Arrange
            const row = { id: 'r1', refereeUserId: 'u2', status: 'SIGNED_UP' };
            const stub = insertReturning([row]);
            getDb.mockReturnValue(stub.client);

            // Act
            const result = await new ReferralModel().insertSignedUpIfAbsent({
                referrerUserId: 'u1',
                refereeUserId: 'u2',
                code: 'AB3K9X2Q'
            });

            // Assert
            expect(result).toEqual({ referral: row });
            expect(stub.values).toHaveBeenCalledWith({
                referrerUserId: 'u1',
                refereeUserId: 'u2',
                code: 'AB3K9X2Q',
                status: 'SIGNED_UP'
            });
            expect(stub.onConflictDoNothing).toHaveBeenCalledWith({
                target: referrals.refereeUserId
            });
        });

        it('returns null when the referee already has a referral', async () => {
            // Arrange
            getDb.mockReturnValue(insertReturning([]).client);

            // Act
            const result = await new ReferralModel().insertSignedUpIfAbsent({
                referrerUserId: 'u1',
                refereeUserId: 'u2',
                code: 'AB3K9X2Q'
            });

            // Assert
            expect(result).toEqual({ referral: null });
        });
    });

    describe('ReferralCodeModel.findByCodeWithOwner', () => {
        function joinReturning(rows: readonly unknown[]) {
            const limit = vi.fn().mockResolvedValue(rows);
            const where = vi.fn().mockReturnValue({ limit });
            const innerJoin = vi.fn().mockReturnValue({ where });
            const from = vi.fn().mockReturnValue({ innerJoin });
            const select = vi.fn().mockReturnValue({ from });
            return { client: { select }, innerJoin, limit };
        }

        it('returns the code with its owner status', async () => {
            const code = { id: 'c1', userId: 'u1', code: 'AB3K9X2Q', createdAt: new Date() };
            const deletedAt = new Date();
            const stub = joinReturning([
                { referralCode: code, deletedAt, banned: true, banExpires: null }
            ]);
            getDb.mockReturnValue(stub.client);

            const result = await new ReferralCodeModel().findByCodeWithOwner({ code: 'AB3K9X2Q' });

            expect(result).toEqual({
                referralCode: code,
                owner: { deletedAt, banned: true, banExpires: null }
            });
            expect(stub.innerJoin).toHaveBeenCalledTimes(1);
            expect(stub.limit).toHaveBeenCalledWith(1);
        });

        it('returns nulls for an unknown code', async () => {
            getDb.mockReturnValue(joinReturning([]).client);

            const result = await new ReferralCodeModel().findByCodeWithOwner({ code: 'ZZZZ9999' });

            expect(result).toEqual({ referralCode: null, owner: null });
        });
    });
});
