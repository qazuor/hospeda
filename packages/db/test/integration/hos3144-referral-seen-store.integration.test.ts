/**
 * HOS-3144: the referrer's «referrals last seen at» marker against a real
 * Postgres. The write must merge ONE key into `users.settings` and keep every
 * sibling namespace, and the reads must round-trip the instant.
 */
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { ReferralSeenStore } from '../../src/models/referral/index.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(closeTestPool);

const SEEN_AT = new Date('2026-12-18T10:00:00.000Z');

describe('HOS-3144 ReferralSeenStore', () => {
    it('reads null for a user who never opened the page', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const row = testData.user({});
            await tx.insert(users).values(row);

            // Act
            const { seenAt } = await new ReferralSeenStore().readSeenAt({ userId: row.id, tx });

            // Assert
            expect(seenAt).toBeNull();
        });
    });

    it('writes the marker, reads it back and keeps the sibling settings', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const row = testData.user({});
            await tx.insert(users).values(row);
            const before = (
                await tx
                    .select({ settings: users.settings })
                    .from(users)
                    .where(eq(users.id, row.id))
            )[0]?.settings;
            const store = new ReferralSeenStore();

            // Act
            const written = await store.writeSeenAt({ userId: row.id, seenAt: SEEN_AT, tx });
            const { updated } = written;
            const { seenAt } = await store.readSeenAt({ userId: row.id, tx });
            const after = (
                await tx
                    .select({ settings: users.settings })
                    .from(users)
                    .where(eq(users.id, row.id))
            )[0]?.settings;

            // Assert
            expect(updated).toBe(true);
            expect(seenAt?.toISOString()).toBe(SEEN_AT.toISOString());
            expect(written.seenAt?.toISOString()).toBe(SEEN_AT.toISOString());
            expect(after).toEqual({ ...before, referralsSeenAt: SEEN_AT.toISOString() });
        });
    });

    it('does not write a soft-deleted user', async () => {
        await withTestTransaction(async (tx) => {
            const row = testData.user({ deletedAt: SEEN_AT });
            await tx.insert(users).values(row);

            const { updated } = await new ReferralSeenStore().writeSeenAt({
                userId: row.id,
                seenAt: SEEN_AT,
                tx
            });

            expect(updated).toBe(false);
        });
    });

    it('never moves the marker backwards (a stale tab posting an older readAt)', async () => {
        await withTestTransaction(async (tx) => {
            // Arrange
            const row = testData.user({});
            await tx.insert(users).values(row);
            const store = new ReferralSeenStore();
            const earlier = new Date(SEEN_AT.getTime() - 60_000);
            const later = new Date(SEEN_AT.getTime() + 60_000);
            await store.writeSeenAt({ userId: row.id, seenAt: SEEN_AT, tx });

            // Act
            const stale = await store.writeSeenAt({ userId: row.id, seenAt: earlier, tx });
            const afterStale = await store.readSeenAt({ userId: row.id, tx });
            const fresh = await store.writeSeenAt({ userId: row.id, seenAt: later, tx });

            // Assert
            expect(stale.seenAt?.toISOString()).toBe(SEEN_AT.toISOString());
            expect(afterStale.seenAt?.toISOString()).toBe(SEEN_AT.toISOString());
            expect(fresh.seenAt?.toISOString()).toBe(later.toISOString());
        });
    });
});
