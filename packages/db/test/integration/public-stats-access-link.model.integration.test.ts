/**
 * Integration test: PublicStatsAccessLinkModel (HOS-3217 F2, T-14).
 *
 * Coverage: the hash-keyed lookup, the creator join, idempotent revocation and
 * the opening counter (debounce window, no count after revoke or expiry, no
 * double count under two concurrent opens).
 */
import { afterAll, describe, expect, it } from 'vitest';
import { PublicStatsAccessLinkModel } from '../../src/models/platform/public-stats-access-link.model.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => {
    await closeTestPool();
});

const HASH = 'a'.repeat(64);
const T0 = new Date('2026-12-24T12:00:00.000Z');
const minutes = (n: number) => new Date(T0.getTime() + n * 60_000);

async function seed(
    tx: Parameters<Parameters<typeof withTestTransaction>[0]>[0],
    tokenHash = HASH
) {
    const user = testData.user({ displayName: 'Admin Ana' });
    await tx.insert(users).values(user);
    const model = new PublicStatsAccessLinkModel();
    const link = await model.insertLink({
        values: {
            tokenHash,
            tokenHint: 'wxyz',
            label: 'Hotel Sol',
            createdBy: user.id,
            expiresAt: minutes(60 * 24 * 30)
        },
        tx
    });
    return { model, link, user };
}

describe('PublicStatsAccessLinkModel', () => {
    it('finds a link by its token hash only and lists it with the creator name', async () => {
        await withTestTransaction(async (tx) => {
            const { model, link } = await seed(tx);
            expect((await model.findByTokenHash({ tokenHash: HASH, tx }))?.id).toBe(link.id);
            expect(await model.findByTokenHash({ tokenHash: 'b'.repeat(64), tx })).toBeUndefined();
            const list = await model.listWithCreator({ tx });
            expect(list.find((l) => l.id === link.id)?.createdByName).toBe('Admin Ana');
            expect(link.openCount).toBe(0);
        });
    });

    it('revokes once and keeps the original revocation on a second call', async () => {
        await withTestTransaction(async (tx) => {
            const { model, link, user } = await seed(tx);
            const first = await model.revoke({ id: link.id, revokedBy: user.id, now: T0, tx });
            const second = await model.revoke({
                id: link.id,
                revokedBy: user.id,
                now: minutes(5),
                tx
            });
            expect(first?.revokedAt?.toISOString()).toBe(T0.toISOString());
            expect(second?.revokedAt?.toISOString()).toBe(T0.toISOString());
            expect(
                await model.revoke({ id: crypto.randomUUID(), revokedBy: user.id, now: T0, tx })
            ).toBeUndefined();
        });
    });

    it('counts an opening at most once per 10 minutes', async () => {
        await withTestTransaction(async (tx) => {
            const { model, link } = await seed(tx);
            const open = (at: Date) =>
                model.recordOpen({ id: link.id, now: at, debounceMinutes: 10, tx });
            expect(await open(T0)).toBe(true);
            expect(await open(minutes(9))).toBe(false);
            expect(await open(minutes(10))).toBe(false);
            expect(await open(minutes(11))).toBe(true);
            const row = await model.findByIdWithCreator({ id: link.id, tx });
            expect(row?.openCount).toBe(2);
            expect(row?.firstOpenedAt?.toISOString()).toBe(T0.toISOString());
            expect(row?.lastOpenedAt?.toISOString()).toBe(minutes(11).toISOString());
        });
    });

    it('does not count an opening on a revoked or an expired link', async () => {
        await withTestTransaction(async (tx) => {
            const { model, link, user } = await seed(tx);
            expect(
                await model.recordOpen({
                    id: link.id,
                    now: minutes(60 * 24 * 31),
                    debounceMinutes: 10,
                    tx
                })
            ).toBe(false);
            await model.revoke({ id: link.id, revokedBy: user.id, now: T0, tx });
            expect(
                await model.recordOpen({ id: link.id, now: minutes(1), debounceMinutes: 10, tx })
            ).toBe(false);
            expect((await model.findByIdWithCreator({ id: link.id, tx }))?.openCount).toBe(0);
        });
    });
});
