/**
 * HOS-3026 against PostgreSQL: the internal test account flag on `users`.
 *
 * - `UserModel.setInternalAccount` writes the flag with who set it and when, is a
 *   no-op on the state the row already has, and answers `null` for a missing or
 *   soft-deleted user.
 * - `UserModel.getAdminStats` (`GET /api/v1/admin/users/stats`) leaves internal
 *   accounts out of both aggregations: users by role and the new-user trend.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { UserModel } from '../../src/models/user/user.model.ts';
import { userRole } from '../../src/schemas/user/r_user_role.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(closeTestPool);

const model = new UserModel();

describe('HOS-3026 UserModel.setInternalAccount', () => {
    it('marks, records who and when, and unmarks', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const admin = testData.user();
            const target = testData.user();
            await tx.insert(users).values([admin, target]);

            // Act
            const marked = await model.setInternalAccount({
                userId: target.id,
                internal: true,
                markedById: admin.id,
                tx
            });
            const repeated = await model.setInternalAccount({
                userId: target.id,
                internal: true,
                markedById: target.id,
                tx
            });
            const unmarked = await model.setInternalAccount({
                userId: target.id,
                internal: false,
                markedById: admin.id,
                tx
            });

            // Assert
            expect(marked?.changed).toBe(true);
            expect(marked?.marker.isInternalAccount).toBe(true);
            expect(marked?.marker.internalAccountMarkedById).toBe(admin.id);
            expect(marked?.marker.internalAccountMarkedAt).toBeInstanceOf(Date);
            // A repeated mark rewrites nothing: still the first marker, changed false.
            expect(repeated).toEqual({ marker: marked?.marker, changed: false });
            expect(unmarked?.changed).toBe(true);
            expect(unmarked?.marker.isInternalAccount).toBe(false);
            expect(unmarked?.marker.internalAccountMarkedById).toBe(admin.id);
        });
    });

    it('answers null for a missing or soft-deleted user', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const deleted = testData.user({ deletedAt: new Date() });
            await tx.insert(users).values(deleted);

            // Act
            const missing = await model.setInternalAccount({
                userId: crypto.randomUUID(),
                internal: true,
                markedById: deleted.id,
                tx
            });
            const gone = await model.setInternalAccount({
                userId: deleted.id,
                internal: true,
                markedById: deleted.id,
                tx
            });

            // Assert
            expect(missing).toBeNull();
            expect(gone).toBeNull();
        });
    });

    it('defaults to an unmarked account', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange / Act
            const user = testData.user();
            const [row] = await tx.insert(users).values(user).returning();

            // Assert
            expect(row?.isInternalAccount).toBe(false);
            expect(row?.internalAccountMarkedAt).toBeNull();
            expect(row?.internalAccountMarkedById).toBeNull();
        });
    });

    it('unmarking an unmarked account is a no-op that writes no marker', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const admin = testData.user();
            const user = testData.user();
            await tx.insert(users).values([admin, user]);

            // Act
            const result = await model.setInternalAccount({
                userId: user.id,
                internal: false,
                markedById: admin.id,
                tx
            });

            // Assert
            expect(result).toEqual({
                marker: {
                    isInternalAccount: false,
                    internalAccountMarkedAt: null,
                    internalAccountMarkedById: null
                },
                changed: false
            });
        });
    });
});

describe('HOS-3026 UserModel.getAdminStats excludes internal accounts', () => {
    it('counts a normal account by role and in the trend, and never an internal one', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange: the baseline of whatever the database already holds.
            const before = await model.getAdminStats(tx);
            const normal = testData.user();
            const internal = testData.user({ isInternalAccount: true });
            await tx.insert(users).values([normal, internal]);
            await tx.insert(userRole).values([
                { userId: normal.id, role: 'HOST' },
                { userId: internal.id, role: 'HOST' }
            ] as (typeof userRole.$inferInsert)[]);

            // Act
            const after = await model.getAdminStats(tx);

            // Assert: exactly one more HOST and one more new user this month.
            expect(after.byRole.HOST ?? 0).toBe((before.byRole.HOST ?? 0) + 1);
            const total = (stats: typeof after) =>
                stats.newUsersTrend.reduce((sum, bucket) => sum + bucket.count, 0);
            expect(total(after)).toBe(total(before) + 1);
        });
    });
});
