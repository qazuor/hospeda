/**
 * HOS-3056: the referral inserts are race-safe against real Postgres. Two
 * concurrent writers on separate pool connections never raise; the unique
 * rules decide the winner and the loser reads `null`.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { ReferralCodeModel, ReferralModel } from '../../src/models/referral/index.ts';
import { closeTestPool, getTestDb, getTestPool } from './helpers.ts';

afterAll(closeTestPool);

/** Creates committed users and returns their ids plus a cleanup. */
async function withUsers(
    count: number,
    body: (ids: readonly string[]) => Promise<void>
): Promise<void> {
    const pool = getTestPool();
    const ids = Array.from({ length: count }, () => crypto.randomUUID());
    for (const id of ids) {
        await pool.query('INSERT INTO users (id, slug, email) VALUES ($1, $2, $3)', [
            id,
            `hos3056-${id}`,
            `hos3056-${id}@example.test`
        ]);
    }
    try {
        await body(ids);
    } finally {
        await pool.query(
            'DELETE FROM referral WHERE referee_user_id = ANY($1) OR referrer_user_id = ANY($1)',
            [ids]
        );
        await pool.query('DELETE FROM referral_code WHERE user_id = ANY($1)', [ids]);
        await pool.query('DELETE FROM users WHERE id = ANY($1)', [ids]);
    }
}

/** A code unlikely to collide with any other test row. */
function uniqueCode(): string {
    return `T${crypto.randomUUID().replace(/-/g, '').slice(0, 11).toUpperCase()}`;
}

describe('HOS-3056 ReferralCodeModel.insertIfAbsent', () => {
    it('lets exactly one of two concurrent inserts for the same user win', async () => {
        await withUsers(1, async ([userId]) => {
            const model = new ReferralCodeModel();
            const tx = getTestDb();

            const results = await Promise.all([
                model.insertIfAbsent({ userId: userId as string, code: uniqueCode(), tx }),
                model.insertIfAbsent({ userId: userId as string, code: uniqueCode(), tx })
            ]);

            const winners = results.filter((r) => r.referralCode !== null);
            expect(winners).toHaveLength(1);
            const stored = await model.findByUserId({ userId: userId as string, tx });
            expect(stored.referralCode?.code).toBe(winners[0]?.referralCode?.code);
        });
    });

    it('turns a code already owned by another user into null, not an error', async () => {
        await withUsers(2, async ([first, second]) => {
            const model = new ReferralCodeModel();
            const tx = getTestDb();
            const code = uniqueCode();
            await model.insertIfAbsent({ userId: first as string, code, tx });

            const result = await model.insertIfAbsent({ userId: second as string, code, tx });

            expect(result).toEqual({ referralCode: null });
            expect((await model.findByUserId({ userId: second as string, tx })).referralCode).toBe(
                null
            );
        });
    });
});

describe('HOS-3056 ReferralModel.insertSignedUpIfAbsent', () => {
    it('writes one SIGNED_UP row when two signups of the same referee race', async () => {
        await withUsers(3, async ([referrerA, referrerB, referee]) => {
            const model = new ReferralModel();
            const tx = getTestDb();

            const results = await Promise.all([
                model.insertSignedUpIfAbsent({
                    referrerUserId: referrerA as string,
                    refereeUserId: referee as string,
                    code: uniqueCode(),
                    tx
                }),
                model.insertSignedUpIfAbsent({
                    referrerUserId: referrerB as string,
                    refereeUserId: referee as string,
                    code: uniqueCode(),
                    tx
                })
            ]);

            expect(results.filter((r) => r.referral !== null)).toHaveLength(1);
            const { rows } = await getTestPool().query<{ status: string }>(
                'SELECT status FROM referral WHERE referee_user_id = $1',
                [referee]
            );
            expect(rows).toEqual([{ status: 'SIGNED_UP' }]);
        });
    });
});

describe('HOS-3056 ReferralCodeModel.findByCodeWithOwner', () => {
    it('reports the owner soft delete and ban as stored', async () => {
        await withUsers(1, async ([userId]) => {
            const model = new ReferralCodeModel();
            const tx = getTestDb();
            const code = uniqueCode();
            await model.insertIfAbsent({ userId: userId as string, code, tx });
            const banExpires = new Date('2030-01-01T00:00:00.000Z');
            await getTestPool().query(
                'UPDATE users SET deleted_at = now(), banned = true, ban_expires = $2 WHERE id = $1',
                [userId, banExpires]
            );

            const result = await model.findByCodeWithOwner({ code, tx });

            expect(result.referralCode?.userId).toBe(userId);
            expect(result.owner?.deletedAt).toBeInstanceOf(Date);
            expect(result.owner?.banned).toBe(true);
            expect(result.owner?.banExpires?.toISOString()).toBe(banExpires.toISOString());
        });
    });

    it('returns nulls for a code nobody owns', async () => {
        const result = await new ReferralCodeModel().findByCodeWithOwner({
            code: uniqueCode(),
            tx: getTestDb()
        });
        expect(result).toEqual({ referralCode: null, owner: null });
    });
});
