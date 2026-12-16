import {
    eq,
    getDb,
    inArray,
    promoCodes,
    referralPrograms,
    referralRewards,
    referrals,
    users
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
    getReferralProgram,
    listReferrals,
    updateReferralProgram,
    voidReferral,
    voidReferralReward
} from '../../../src/services';
import type { Actor } from '../../../src/types/index.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

const now = new Date('2026-12-15T12:00:00.000Z');
const clock = { now: () => new Date(now) };
const userIds: string[] = [];
const systemActor: Actor = {
    id: crypto.randomUUID(),
    roles: [],
    permissions: [PermissionEnum.BILLING_MANAGE_REFERRALS],
    _isSystemActor: true
};
const referralIds: string[] = [];
/** HOS-3104: promo codes the pointer tests create. */
const promoCodeIds: string[] = [];
const CLAIM = 'IN_FLIGHT:COURTESY:00000000-0000-4000-8000-000000000000:none:0:nonce';
let admin: Actor;
let adminId = '';
let originalProgram: typeof referralPrograms.$inferSelect | undefined;

async function makeUser(label: string): Promise<string> {
    const [user] = await getDb()
        .insert(users)
        .values({
            email: `referral-${label}-${crypto.randomUUID()}@example.test`,
            displayName: `Referral ${label}`,
            lifecycleState: 'ACTIVE'
        })
        .returning({ id: users.id });
    if (!user) throw new Error('Could not create user fixture');
    userIds.push(user.id);
    return user.id;
}

async function makeReferral(input: {
    readonly status: string;
    readonly rewardStatus?: 'PENDING_APPLICATION' | 'APPLIED' | 'OVER_CAP';
    readonly lastRefusalReason?: string;
    readonly lastAttemptAt?: Date;
}) {
    const referrerId = await makeUser('referrer');
    const refereeId = await makeUser('referee');
    const voided = input.status === 'VOIDED';
    const [referral] = await getDb()
        .insert(referrals)
        .values({
            referrerUserId: referrerId,
            refereeUserId: refereeId,
            code: 'ABC123',
            status: input.status,
            voidedAt: voided ? now : null,
            voidedReason: voided ? 'SELF' : null
        })
        .returning();
    if (!referral) throw new Error('Could not create referral fixture');
    referralIds.push(referral.id);
    let rewardId: string | null = null;
    if (input.rewardStatus) {
        const [reward] = await getDb()
            .insert(referralRewards)
            .values({
                referralId: referral.id,
                referrerUserId: referrerId,
                kind: 'COURTESY_MONTH',
                status: input.rewardStatus,
                months: 1,
                lastRefusalReason: input.lastRefusalReason ?? null,
                lastAttemptAt: input.lastAttemptAt ?? null,
                appliedAt: input.rewardStatus === 'APPLIED' ? now : null
            })
            .returning();
        if (!reward) throw new Error('Could not create reward fixture');
        rewardId = reward.id;
    }
    return { referralId: referral.id, referrerId, rewardId };
}

beforeAll(async () => {
    getServiceTestDb();
    adminId = await makeUser('admin');
    admin = { id: adminId, roles: [], permissions: [PermissionEnum.BILLING_MANAGE_REFERRALS] };
    const [existing] = await getDb()
        .select()
        .from(referralPrograms)
        .where(eq(referralPrograms.id, 1));
    originalProgram = existing;
    if (!existing) {
        await getDb().insert(referralPrograms).values({
            id: 1,
            rewardMonths: 1,
            holdDays: 30,
            annualCapMonths: 6,
            cookieDays: 30,
            enabled: true
        });
    }
});
afterEach(async () => {
    if (referralIds.length > 0) {
        await getDb()
            .delete(referralRewards)
            .where(inArray(referralRewards.referralId, referralIds));
        await getDb().delete(referrals).where(inArray(referrals.id, referralIds));
        referralIds.splice(0);
    }
});
afterAll(async () => {
    if (originalProgram) {
        await getDb()
            .update(referralPrograms)
            .set({ ...originalProgram })
            .where(eq(referralPrograms.id, 1));
    } else {
        await getDb().delete(referralPrograms).where(eq(referralPrograms.id, 1));
    }
    if (promoCodeIds.length > 0) {
        await getDb().update(referralPrograms).set({ refereePromoCodeId: null });
        await getDb().delete(promoCodes).where(inArray(promoCodes.id, promoCodeIds));
    }
    if (userIds.length > 0) {
        await getDb().update(referralPrograms).set({ updatedBy: null });
        await getDb().delete(users).where(inArray(users.id, userIds));
    }
    await closeServiceTestPool();
});

describe('HOS-3059 referral admin service', () => {
    describe('authorization', () => {
        it('refuses a missing actor, a system actor and an actor without the permission before any lookup', async () => {
            const missing = { id: crypto.randomUUID() };
            const noPermission: Actor = {
                id: adminId,
                roles: [],
                permissions: [PermissionEnum.BILLING_MANAGE_PROMO_CODES]
            };
            for (const actor of [undefined, systemActor, noPermission]) {
                await expect(
                    listReferrals({ actor, query: { page: 1, pageSize: 20 } })
                ).rejects.toMatchObject({ reason: 'REFERRAL_ADMIN_FORBIDDEN' });
                await expect(
                    voidReferral({ actor, referralId: missing.id }, { clock })
                ).rejects.toMatchObject({ reason: 'REFERRAL_ADMIN_FORBIDDEN' });
                await expect(
                    voidReferralReward({ actor, rewardId: missing.id }, { clock })
                ).rejects.toMatchObject({ reason: 'REFERRAL_ADMIN_FORBIDDEN' });
                await expect(getReferralProgram({ actor })).rejects.toMatchObject({
                    reason: 'REFERRAL_ADMIN_FORBIDDEN'
                });
                await expect(
                    updateReferralProgram(
                        { actor, values: { enabled: false }, expectedUpdatedAt: new Date() },
                        { clock }
                    )
                ).rejects.toMatchObject({ reason: 'REFERRAL_ADMIN_FORBIDDEN' });
            }
        });
    });

    describe('listReferrals', () => {
        it('filters by status and referrer, joins the reward summary and paginates', async () => {
            const a = await makeReferral({
                status: 'QUALIFIED',
                rewardStatus: 'PENDING_APPLICATION'
            });
            await makeReferral({ status: 'SIGNED_UP' });
            const byReferrer = await listReferrals({
                actor: admin,
                query: { page: 1, pageSize: 20, referrerUserId: a.referrerId }
            });
            expect(byReferrer.total).toBe(1);
            expect(byReferrer.items[0]).toMatchObject({
                id: a.referralId,
                status: 'QUALIFIED',
                reward: {
                    id: a.rewardId,
                    kind: 'COURTESY_MONTH',
                    status: 'PENDING_APPLICATION',
                    months: 1
                }
            });
            expect(byReferrer.items[0]?.referrerEmail).toContain('referral-referrer');
            const byStatus = await listReferrals({
                actor: admin,
                query: { page: 1, pageSize: 1, status: 'SIGNED_UP' }
            });
            expect(byStatus.items.every((item) => item.status === 'SIGNED_UP')).toBe(true);
            expect(byStatus.items.length).toBeLessThanOrEqual(1);
            expect(byStatus.total).toBeGreaterThanOrEqual(1);
        });
    });

    describe('listReferrals needsReview', () => {
        it('flags a STUCK_IN_FLIGHT reward and nothing else', async () => {
            const stuck = await makeReferral({
                status: 'QUALIFIED',
                rewardStatus: 'PENDING_APPLICATION',
                lastRefusalReason: 'STUCK_IN_FLIGHT:TRIAL:ACCOMMODATION:n1'
            });
            const claimed = await makeReferral({
                status: 'QUALIFIED',
                rewardStatus: 'PENDING_APPLICATION',
                lastRefusalReason: 'IN_FLIGHT:TRIAL:ACCOMMODATION:n2'
            });
            const plain = await makeReferral({
                status: 'QUALIFIED',
                rewardStatus: 'PENDING_APPLICATION'
            });
            const flag = async (referrerId: string) =>
                (
                    await listReferrals({
                        actor: admin,
                        query: { page: 1, pageSize: 20, referrerUserId: referrerId }
                    })
                ).items[0]?.reward?.needsReview;
            expect(await flag(stuck.referrerId)).toBe(true);
            expect(await flag(claimed.referrerId)).toBe(false);
            expect(await flag(plain.referrerId)).toBe(false);
        });
    });

    describe('voidReferral', () => {
        it.each([
            'SIGNED_UP',
            'QUALIFYING',
            'QUALIFIED'
        ])('voids a %s referral with reason ADMIN', async (status) => {
            const { referralId } = await makeReferral({ status });
            const result = await voidReferral({ actor: admin, referralId }, { clock });
            expect(result).toEqual({
                referralId,
                voidedAt: now,
                voidedBy: adminId,
                rewardVoided: false
            });
            const [row] = await getDb()
                .select()
                .from(referrals)
                .where(eq(referrals.id, referralId));
            expect(row).toMatchObject({
                status: 'VOIDED',
                voidedReason: 'ADMIN',
                voidedBy: adminId,
                voidedAt: now
            });
        });

        it('voids the pending reward with a QUALIFIED referral so the sweep cannot grant it', async () => {
            const { referralId, rewardId } = await makeReferral({
                status: 'QUALIFIED',
                rewardStatus: 'PENDING_APPLICATION'
            });
            const result = await voidReferral({ actor: admin, referralId }, { clock });
            expect(result.rewardVoided).toBe(true);
            const [reward] = await getDb()
                .select()
                .from(referralRewards)
                .where(eq(referralRewards.id, rewardId as string));
            expect(reward).toMatchObject({ status: 'VOIDED', voidedBy: adminId, voidedAt: now });
        });

        it.each([
            'REWARDED',
            'VOIDED'
        ])('rejects a %s referral and changes nothing', async (status) => {
            const { referralId } = await makeReferral({ status });
            await expect(
                voidReferral({ actor: admin, referralId }, { clock })
            ).rejects.toMatchObject({ reason: 'REFERRAL_NOT_VOIDABLE' });
            const [row] = await getDb()
                .select()
                .from(referrals)
                .where(eq(referrals.id, referralId));
            expect(row?.status).toBe(status);
            expect(row?.voidedBy).toBeNull();
        });

        it('rejects a referral whose reward is already APPLIED (AC-21)', async () => {
            const { referralId, rewardId } = await makeReferral({
                status: 'QUALIFIED',
                rewardStatus: 'APPLIED'
            });
            await expect(
                voidReferral({ actor: admin, referralId }, { clock })
            ).rejects.toMatchObject({ reason: 'REFERRAL_NOT_VOIDABLE' });
            const [reward] = await getDb()
                .select()
                .from(referralRewards)
                .where(eq(referralRewards.id, rewardId as string));
            expect(reward?.status).toBe('APPLIED');
        });

        it('refuses while the reward has a fresh in-flight claim and leaves both rows untouched', async () => {
            const { referralId, rewardId } = await makeReferral({
                status: 'QUALIFIED',
                rewardStatus: 'PENDING_APPLICATION',
                lastRefusalReason: CLAIM,
                lastAttemptAt: new Date(now.getTime() - 5 * 60 * 1000)
            });
            await expect(
                voidReferral({ actor: admin, referralId }, { clock })
            ).rejects.toMatchObject({ reason: 'REFERRAL_REWARD_IN_FLIGHT' });
            const [referral] = await getDb()
                .select()
                .from(referrals)
                .where(eq(referrals.id, referralId));
            const [reward] = await getDb()
                .select()
                .from(referralRewards)
                .where(eq(referralRewards.id, rewardId as string));
            expect(referral?.status).toBe('QUALIFIED');
            expect(reward?.status).toBe('PENDING_APPLICATION');
        });

        it('voids the referral and its reward when the in-flight claim is stale', async () => {
            const { referralId } = await makeReferral({
                status: 'QUALIFIED',
                rewardStatus: 'PENDING_APPLICATION',
                lastRefusalReason: CLAIM,
                lastAttemptAt: new Date(now.getTime() - 31 * 60 * 1000)
            });
            const result = await voidReferral({ actor: admin, referralId }, { clock });
            expect(result.rewardVoided).toBe(true);
        });

        it('answers REFERRAL_NOT_FOUND for an unknown id', async () => {
            await expect(
                voidReferral({ actor: admin, referralId: crypto.randomUUID() }, { clock })
            ).rejects.toMatchObject({ reason: 'REFERRAL_NOT_FOUND' });
        });
    });

    describe('voidReferralReward', () => {
        it('voids a PENDING_APPLICATION reward and records the actor', async () => {
            const { rewardId, referralId } = await makeReferral({
                status: 'QUALIFIED',
                rewardStatus: 'PENDING_APPLICATION'
            });
            const result = await voidReferralReward(
                { actor: admin, rewardId: rewardId as string },
                { clock }
            );
            expect(result).toEqual({ rewardId, referralId, voidedAt: now, voidedBy: adminId });
        });

        it.each([
            'APPLIED',
            'OVER_CAP'
        ] as const)('refuses a %s reward and leaves it untouched', async (rewardStatus) => {
            const { rewardId } = await makeReferral({ status: 'REWARDED', rewardStatus });
            await expect(
                voidReferralReward({ actor: admin, rewardId: rewardId as string }, { clock })
            ).rejects.toMatchObject({ reason: 'REFERRAL_REWARD_NOT_VOIDABLE' });
            const [reward] = await getDb()
                .select()
                .from(referralRewards)
                .where(eq(referralRewards.id, rewardId as string));
            expect(reward).toMatchObject({ status: rewardStatus, voidedAt: null, voidedBy: null });
        });

        it('refuses a reward whose in-flight claim is fresh and leaves it untouched', async () => {
            const { rewardId } = await makeReferral({
                status: 'QUALIFIED',
                rewardStatus: 'PENDING_APPLICATION',
                lastRefusalReason: CLAIM,
                lastAttemptAt: new Date(now.getTime() - 5 * 60 * 1000)
            });
            await expect(
                voidReferralReward({ actor: admin, rewardId: rewardId as string }, { clock })
            ).rejects.toMatchObject({ reason: 'REFERRAL_REWARD_IN_FLIGHT' });
            const [reward] = await getDb()
                .select()
                .from(referralRewards)
                .where(eq(referralRewards.id, rewardId as string));
            expect(reward).toMatchObject({ status: 'PENDING_APPLICATION', voidedAt: null });
        });

        it('voids a reward whose in-flight claim is older than 30 minutes', async () => {
            const { rewardId } = await makeReferral({
                status: 'QUALIFIED',
                rewardStatus: 'PENDING_APPLICATION',
                lastRefusalReason: CLAIM,
                lastAttemptAt: new Date(now.getTime() - 31 * 60 * 1000)
            });
            const result = await voidReferralReward(
                { actor: admin, rewardId: rewardId as string },
                { clock }
            );
            expect(result.rewardId).toBe(rewardId);
        });

        it('answers REFERRAL_REWARD_NOT_FOUND for an unknown id', async () => {
            await expect(
                voidReferralReward({ actor: admin, rewardId: crypto.randomUUID() }, { clock })
            ).rejects.toMatchObject({ reason: 'REFERRAL_REWARD_NOT_FOUND' });
        });
    });

    describe('program', () => {
        it('reads, partially updates and records the editor and the clock time', async () => {
            const before = await getReferralProgram({ actor: admin });
            const updated = await updateReferralProgram(
                {
                    actor: admin,
                    values: { holdDays: 0, enabled: false },
                    expectedUpdatedAt: new Date(before.updatedAt)
                },
                { clock }
            );
            expect(updated).toMatchObject({
                id: 1,
                holdDays: 0,
                enabled: false,
                rewardMonths: before.rewardMonths,
                annualCapMonths: before.annualCapMonths,
                cookieDays: before.cookieDays,
                updatedBy: adminId
            });
            expect(updated.updatedAt).toBeInstanceOf(Date);
            expect(await getReferralProgram({ actor: admin })).toEqual(updated);
        });

        it('rejects invalid merged values and keeps the stored row', async () => {
            const before = await getReferralProgram({ actor: admin });
            await expect(
                updateReferralProgram(
                    {
                        actor: admin,
                        values: { rewardMonths: 5, annualCapMonths: 3 },
                        expectedUpdatedAt: new Date(before.updatedAt)
                    },
                    { clock }
                )
            ).rejects.toMatchObject({ reason: 'INVALID_REFERRAL_PROGRAM_INPUT' });
            expect(await getReferralProgram({ actor: admin })).toEqual(before);
        });

        it('refuses a second update based on the same stale updatedAt and keeps the first', async () => {
            const before = await getReferralProgram({ actor: admin });
            const expectedUpdatedAt = new Date(before.updatedAt);
            await updateReferralProgram(
                { actor: admin, values: { cookieDays: 11 }, expectedUpdatedAt },
                { clock }
            );
            await expect(
                updateReferralProgram(
                    { actor: admin, values: { cookieDays: 22 }, expectedUpdatedAt },
                    { clock }
                )
            ).rejects.toMatchObject({ reason: 'REFERRAL_PROGRAM_STALE' });
            expect((await getReferralProgram({ actor: admin })).cookieDays).toBe(11);
        });

        describe('HOS-3104 referee discount pointer', () => {
            async function insertCode(input: {
                readonly systemPurpose: 'REFERRAL_REFEREE' | null;
                readonly closedAt?: Date | null;
            }): Promise<string> {
                const [code] = await getDb()
                    .insert(promoCodes)
                    .values({
                        code: `PTR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
                        effectKind: 'DISCOUNT',
                        discountKind: 'PERCENTAGE',
                        value: 30,
                        durationKind: 'FIRST_CHARGE',
                        allVerticals: true,
                        validFrom: new Date('2026-01-01T00:00:00.000Z'),
                        stackable: false,
                        usableWithAnotherActive: false,
                        systemPurpose: input.systemPurpose,
                        closedAt: input.closedAt ?? null,
                        closedBy: input.closedAt ? adminId : null
                    })
                    .returning({ id: promoCodes.id });
                if (!code) throw new Error('code missing');
                promoCodeIds.push(code.id);
                return code.id;
            }

            it('points the program at an open REFERRAL_REFEREE code, and back to none', async () => {
                const codeId = await insertCode({ systemPurpose: 'REFERRAL_REFEREE' });
                const before = await getReferralProgram({ actor: admin });
                const pointed = await updateReferralProgram(
                    {
                        actor: admin,
                        values: { refereePromoCodeId: codeId },
                        expectedUpdatedAt: new Date(before.updatedAt)
                    },
                    { clock }
                );
                expect(pointed.refereePromoCodeId).toBe(codeId);
                const cleared = await updateReferralProgram(
                    {
                        actor: admin,
                        values: { refereePromoCodeId: null },
                        expectedUpdatedAt: new Date(pointed.updatedAt)
                    },
                    { clock }
                );
                expect(cleared.refereePromoCodeId).toBeNull();
            });

            it.each([
                ['a code people can type', { systemPurpose: null }],
                ['a closed referee code', { systemPurpose: 'REFERRAL_REFEREE', closedAt: now }]
            ] as const)('refuses %s and keeps the stored row', async (_label, code) => {
                const codeId = await insertCode(code);
                const before = await getReferralProgram({ actor: admin });
                await expect(
                    updateReferralProgram(
                        {
                            actor: admin,
                            values: { refereePromoCodeId: codeId },
                            expectedUpdatedAt: new Date(before.updatedAt)
                        },
                        { clock }
                    )
                ).rejects.toMatchObject({ reason: 'INVALID_REFERRAL_PROGRAM_INPUT' });
                expect(await getReferralProgram({ actor: admin })).toEqual(before);
            });

            it('refuses an unknown code id', async () => {
                const before = await getReferralProgram({ actor: admin });
                await expect(
                    updateReferralProgram(
                        {
                            actor: admin,
                            values: { refereePromoCodeId: crypto.randomUUID() },
                            expectedUpdatedAt: new Date(before.updatedAt)
                        },
                        { clock }
                    )
                ).rejects.toMatchObject({ reason: 'INVALID_REFERRAL_PROGRAM_INPUT' });
            });
        });

        it('lets exactly one of two concurrent updates from the same read win', async () => {
            const before = await getReferralProgram({ actor: admin });
            const expectedUpdatedAt = new Date(before.updatedAt);
            const results = await Promise.allSettled(
                [31, 32].map((cookieDays) =>
                    updateReferralProgram(
                        { actor: admin, values: { cookieDays }, expectedUpdatedAt },
                        { clock }
                    )
                )
            );
            expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
            const rejected = results.find((r) => r.status === 'rejected');
            expect(rejected).toMatchObject({ reason: { reason: 'REFERRAL_PROGRAM_STALE' } });
        });
    });
});
