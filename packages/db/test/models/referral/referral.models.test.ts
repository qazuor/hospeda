/**
 * Unit tests for the HOS-3055 referral models (mocked Drizzle client).
 *
 * The database-level rules (CHECKs, uniques, FKs) are covered against real
 * Postgres in `test/integration/hos3055-referral-schema.integration.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as dbUtils from '../../../src/client';
import {
    REFERRAL_PROGRAM_ROW_ID,
    ReferralCodeModel,
    ReferralModel,
    ReferralProgramModel,
    ReferralRewardModel
} from '../../../src/models/referral/index';

vi.mock('../../../src/utils/logger', () => ({
    logQuery: vi.fn(),
    logError: vi.fn()
}));

/** A chainable select stub resolving to `rows`. */
function selectReturning(rows: readonly unknown[]) {
    const limit = vi.fn().mockResolvedValue(rows);
    const where = vi.fn().mockReturnValue({ limit });
    const from = vi.fn().mockReturnValue({ where });
    const select = vi.fn().mockReturnValue({ from });
    return { client: { select }, select, from, where, limit };
}

/** A chainable insert stub resolving to `rows`. */
function insertReturning(rows: readonly unknown[]) {
    const returning = vi.fn().mockResolvedValue(rows);
    const onConflictDoNothing = vi.fn().mockReturnValue({ returning });
    const values = vi.fn().mockReturnValue({ onConflictDoNothing });
    const insert = vi.fn().mockReturnValue({ values });
    return { client: { insert }, insert, values, onConflictDoNothing, returning };
}

const programValues = {
    rewardMonths: 1,
    holdDays: 30,
    annualCapMonths: 6,
    cookieDays: 30,
    enabled: true
};

describe('HOS-3055 referral models', () => {
    let getDb: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        vi.clearAllMocks();
        getDb = vi.spyOn(dbUtils, 'getDb') as ReturnType<typeof vi.fn>;
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe('ReferralProgramModel', () => {
        it('reads the singleton row', async () => {
            // Arrange
            const row = { id: 1, ...programValues, updatedAt: new Date(), updatedBy: null };
            const stub = selectReturning([row]);
            getDb.mockReturnValue(stub.client);

            // Act
            const result = await new ReferralProgramModel().getProgram();

            // Assert
            expect(result).toEqual({ program: row });
            expect(stub.limit).toHaveBeenCalledWith(1);
        });

        it('reads null when the program was never seeded, with no default values', async () => {
            // Arrange
            getDb.mockReturnValue(selectReturning([]).client);

            // Act
            const result = await new ReferralProgramModel().getProgram();

            // Assert
            expect(result).toEqual({ program: null });
        });

        it('uses the caller transaction instead of the shared client', async () => {
            // Arrange
            const stub = selectReturning([]);

            // Act
            await new ReferralProgramModel().getProgram({ tx: stub.client as never });

            // Assert
            expect(stub.select).toHaveBeenCalledTimes(1);
            expect(getDb).not.toHaveBeenCalled();
        });

        it('inserts the given values on the fixed id and reports the insert', async () => {
            // Arrange
            const stub = insertReturning([{ id: REFERRAL_PROGRAM_ROW_ID }]);
            getDb.mockReturnValue(stub.client);

            // Act
            const result = await new ReferralProgramModel().insertIfMissing({
                values: programValues
            });

            // Assert
            expect(result).toEqual({ inserted: true });
            expect(stub.values).toHaveBeenCalledWith({ id: 1, ...programValues });
            expect(stub.onConflictDoNothing).toHaveBeenCalledTimes(1);
        });

        it('reports no insert when the row already exists', async () => {
            // Arrange
            getDb.mockReturnValue(insertReturning([]).client);

            // Act
            const result = await new ReferralProgramModel().insertIfMissing({
                values: programValues
            });

            // Assert
            expect(result).toEqual({ inserted: false });
        });
    });

    describe('lookups', () => {
        it('ReferralCodeModel finds by user and by code', async () => {
            // Arrange
            const row = { id: 'c1', userId: 'u1', code: 'AB3K9X2Q', createdAt: new Date() };
            getDb.mockReturnValue(selectReturning([row]).client);
            const model = new ReferralCodeModel();

            // Act
            const byUser = await model.findByUserId({ userId: 'u1' });
            const byCode = await model.findByCode({ code: 'AB3K9X2Q' });

            // Assert
            expect(byUser).toEqual({ referralCode: row });
            expect(byCode).toEqual({ referralCode: row });
        });

        it('ReferralCodeModel reads null for an unknown code', async () => {
            // Arrange
            getDb.mockReturnValue(selectReturning([]).client);

            // Act
            const result = await new ReferralCodeModel().findByCode({ code: 'ZZZZ9999' });

            // Assert
            expect(result).toEqual({ referralCode: null });
        });

        it('ReferralModel finds the referral of a referee', async () => {
            // Arrange
            const row = { id: 'r1', refereeUserId: 'u2', status: 'SIGNED_UP' };
            getDb.mockReturnValue(selectReturning([row]).client);

            // Act
            const result = await new ReferralModel().findByRefereeUserId({ refereeUserId: 'u2' });

            // Assert
            expect(result).toEqual({ referral: row });
        });

        it('ReferralRewardModel finds the reward of a referral', async () => {
            // Arrange
            getDb.mockReturnValue(selectReturning([]).client);

            // Act
            const result = await new ReferralRewardModel().findByReferralId({ referralId: 'r1' });

            // Assert
            expect(result).toEqual({ referralReward: null });
        });
    });
});
