import { eq, getDb, inArray, referralPrograms, referralRewards, referrals, users } from '@repo/db';
import {
    AdminReferralProgramSchema,
    AdminReferralRewardVoidResponseSchema,
    AdminReferralSchema,
    AdminReferralVoidResponseSchema,
    PermissionEnum
} from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { AuditEventType } from '../../../src/utils/audit-logger';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';

const audit = vi.hoisted(() => vi.fn());
vi.mock('../../../src/utils/audit-logger', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    auditLog: audit
}));

const BASE = '/api/v1/admin/billing/referrals';
const clock = { now: () => new Date('2026-12-15T12:00:00.000Z') };
const FULL = [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.BILLING_MANAGE_REFERRALS];
const userIds: string[] = [];
const referralIds: string[] = [];

function headers(input?: { id: string; role: string; permissions: readonly PermissionEnum[] }) {
    const base = { 'content-type': 'application/json', 'user-agent': 'vitest' };
    if (!input) return base;
    return {
        ...base,
        'x-mock-actor-id': input.id,
        'x-mock-actor-role': input.role,
        'x-mock-actor-permissions': JSON.stringify(input.permissions)
    };
}

async function makeUser(label: string) {
    const [user] = await getDb()
        .insert(users)
        .values({
            email: `ref-api-${label}-${crypto.randomUUID()}@example.test`,
            displayName: `Ref ${label}`,
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning({ id: users.id });
    if (!user) throw new Error('Expected user');
    userIds.push(user.id);
    return user.id;
}

async function makeReferral(status: string, rewardStatus?: 'PENDING_APPLICATION' | 'APPLIED') {
    const referrerUserId = await makeUser('referrer');
    const refereeUserId = await makeUser('referee');
    const [referral] = await getDb()
        .insert(referrals)
        .values({
            referrerUserId,
            refereeUserId,
            code: 'APITEST1',
            status,
            voidedAt: status === 'VOIDED' ? clock.now() : null,
            voidedReason: status === 'VOIDED' ? 'SELF' : null
        })
        .returning({ id: referrals.id });
    if (!referral) throw new Error('Expected referral');
    referralIds.push(referral.id);
    let rewardId: string | null = null;
    if (rewardStatus) {
        const [reward] = await getDb()
            .insert(referralRewards)
            .values({
                referralId: referral.id,
                referrerUserId,
                kind: 'COURTESY_MONTH',
                status: rewardStatus,
                months: 1,
                appliedAt: rewardStatus === 'APPLIED' ? clock.now() : null
            })
            .returning({ id: referralRewards.id });
        rewardId = reward?.id ?? null;
    }
    return { referralId: referral.id, referrerUserId, rewardId };
}

async function cleanup() {
    if (referralIds.length > 0) {
        await getDb()
            .delete(referralRewards)
            .where(inArray(referralRewards.referralId, referralIds));
        await getDb().delete(referrals).where(inArray(referrals.id, referralIds));
        referralIds.splice(0);
    }
}

describe('HOS-3059 admin referral routes', () => {
    let app: ReturnType<typeof initApp>;
    let adminId: string;
    let adminHeaders: ReturnType<typeof headers>;
    let originalProgram: typeof referralPrograms.$inferSelect | undefined;

    beforeAll(async () => {
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        await testDb.setup();
        validateApiEnv();
        app = initApp({ clock });
        adminId = await makeUser('admin');
        adminHeaders = headers({ id: adminId, role: 'SUPER_ADMIN', permissions: FULL });
        [originalProgram] = await getDb()
            .select()
            .from(referralPrograms)
            .where(eq(referralPrograms.id, 1));
        if (!originalProgram) {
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
        await cleanup();
        audit.mockClear();
    });
    afterAll(async () => {
        await cleanup();
        if (originalProgram) {
            await getDb()
                .update(referralPrograms)
                .set({ ...originalProgram })
                .where(eq(referralPrograms.id, 1));
        } else {
            await getDb().delete(referralPrograms).where(eq(referralPrograms.id, 1));
        }
        await getDb().update(referralPrograms).set({ updatedBy: null });
        await getDb().delete(users).where(inArray(users.id, userIds));
        await testDb.teardown();
    });

    describe('401 and 403 come before any lookup, body parsing or write', () => {
        it('answers 401 to a guest and 403 to admins without BILLING_MANAGE_REFERRALS on every route', async () => {
            const target = await makeReferral('QUALIFIED', 'PENDING_APPLICATION');
            const actors = [
                { h: headers(), expected: 401 },
                {
                    h: headers({
                        id: adminId,
                        role: 'ADMIN',
                        permissions: [PermissionEnum.ACCESS_PANEL_ADMIN]
                    }),
                    expected: 403
                },
                {
                    h: headers({
                        id: adminId,
                        role: 'ADMIN',
                        permissions: [
                            PermissionEnum.ACCESS_PANEL_ADMIN,
                            PermissionEnum.BILLING_MANAGE_PROMO_CODES
                        ]
                    }),
                    expected: 403
                }
            ];
            for (const { h, expected } of actors) {
                const answers = await Promise.all([
                    app.request(BASE, { headers: h }),
                    app.request(`${BASE}/program`, { headers: h }),
                    app.request(`${BASE}/program`, {
                        method: 'PATCH',
                        headers: h,
                        body: JSON.stringify({ enabled: 'nope' })
                    }),
                    app.request(`${BASE}/${target.referralId}/void`, {
                        method: 'POST',
                        headers: h,
                        body: '{}'
                    }),
                    app.request(`${BASE}/rewards/${target.rewardId}/void`, {
                        method: 'POST',
                        headers: h,
                        body: '{}'
                    }),
                    app.request(`${BASE}/${crypto.randomUUID()}/void`, {
                        method: 'POST',
                        headers: h,
                        body: '{}'
                    })
                ]);
                expect(answers.map((a) => a.status)).toEqual(Array(6).fill(expected));
            }
            const [row] = await getDb()
                .select()
                .from(referrals)
                .where(eq(referrals.id, target.referralId));
            expect(row?.status).toBe('QUALIFIED');
        });
    });

    describe('list', () => {
        it('lists with filters and the reward summary, and rejects a bad filter with 400', async () => {
            const a = await makeReferral('QUALIFIED', 'PENDING_APPLICATION');
            await makeReferral('SIGNED_UP');
            const response = await app.request(
                `${BASE}?referrerUserId=${a.referrerUserId}&status=QUALIFIED`,
                { headers: adminHeaders }
            );
            expect(response.status).toBe(200);
            const body = await response.json();
            const items = body.data.items.map((item: unknown) => AdminReferralSchema.parse(item));
            expect(items).toHaveLength(1);
            expect(items[0]).toMatchObject({
                id: a.referralId,
                reward: { id: a.rewardId, status: 'PENDING_APPLICATION' }
            });
            expect(body.data.pagination.total).toBe(1);

            const bad = await app.request(`${BASE}?status=NOPE`, { headers: adminHeaders });
            expect(bad.status).toBe(400);
        });
    });

    describe('void a referral', () => {
        it('voids with a note, audits it, and 409s a repeat', async () => {
            const { referralId } = await makeReferral('QUALIFYING');
            const path = `${BASE}/${referralId}/void`;
            const response = await app.request(path, {
                method: 'POST',
                headers: adminHeaders,
                body: JSON.stringify({ reason: 'Abuse detected' })
            });
            expect(response.status).toBe(200);
            expect(
                AdminReferralVoidResponseSchema.parse((await response.json()).data)
            ).toMatchObject({ referralId, voidedBy: adminId, rewardVoided: false });
            const [row] = await getDb()
                .select()
                .from(referrals)
                .where(eq(referrals.id, referralId));
            expect(row).toMatchObject({
                status: 'VOIDED',
                voidedReason: 'ADMIN',
                voidedBy: adminId
            });
            expect(audit).toHaveBeenCalledWith(
                expect.objectContaining({
                    auditEvent: AuditEventType.BILLING_MUTATION,
                    resourceType: 'referral',
                    resourceId: referralId,
                    metadata: expect.objectContaining({ note: 'Abuse detected' })
                })
            );

            const repeated = await app.request(path, {
                method: 'POST',
                headers: adminHeaders,
                body: JSON.stringify({ reason: 'again' })
            });
            expect(repeated.status).toBe(409);
            expect((await repeated.json()).error).toMatchObject({
                code: 'ALREADY_EXISTS',
                reason: 'REFERRAL_NOT_VOIDABLE'
            });
        });

        it('400s a missing or blank reason and writes nothing', async () => {
            const { referralId } = await makeReferral('SIGNED_UP');
            for (const body of [{}, { reason: '   ' }, { reason: 'ok', extra: 1 }]) {
                const response = await app.request(`${BASE}/${referralId}/void`, {
                    method: 'POST',
                    headers: adminHeaders,
                    body: JSON.stringify(body)
                });
                expect(response.status).toBe(400);
            }
            const [row] = await getDb()
                .select()
                .from(referrals)
                .where(eq(referrals.id, referralId));
            expect(row?.status).toBe('SIGNED_UP');
        });

        it('404s an unknown referral and 400s a malformed id', async () => {
            const missing = await app.request(`${BASE}/${crypto.randomUUID()}/void`, {
                method: 'POST',
                headers: adminHeaders,
                body: JSON.stringify({ reason: 'x' })
            });
            expect(missing.status).toBe(404);
            expect((await missing.json()).error).toMatchObject({
                code: 'NOT_FOUND',
                reason: 'REFERRAL_NOT_FOUND'
            });
            const malformed = await app.request(`${BASE}/not-a-uuid/void`, {
                method: 'POST',
                headers: adminHeaders,
                body: JSON.stringify({ reason: 'x' })
            });
            expect(malformed.status).toBe(400);
        });

        it('409s a REWARDED referral and one whose reward is APPLIED', async () => {
            const rewarded = await makeReferral('REWARDED');
            const applied = await makeReferral('QUALIFIED', 'APPLIED');
            for (const { referralId } of [rewarded, applied]) {
                const response = await app.request(`${BASE}/${referralId}/void`, {
                    method: 'POST',
                    headers: adminHeaders,
                    body: JSON.stringify({ reason: 'x' })
                });
                expect(response.status).toBe(409);
            }
        });
    });

    describe('void a reward', () => {
        it('voids a pending reward and refuses an applied one (AC-21)', async () => {
            const pending = await makeReferral('QUALIFIED', 'PENDING_APPLICATION');
            const applied = await makeReferral('REWARDED', 'APPLIED');
            const ok = await app.request(`${BASE}/rewards/${pending.rewardId}/void`, {
                method: 'POST',
                headers: adminHeaders,
                body: JSON.stringify({})
            });
            expect(ok.status).toBe(200);
            expect(
                AdminReferralRewardVoidResponseSchema.parse((await ok.json()).data)
            ).toMatchObject({ rewardId: pending.rewardId, voidedBy: adminId });
            const refused = await app.request(`${BASE}/rewards/${applied.rewardId}/void`, {
                method: 'POST',
                headers: adminHeaders,
                body: JSON.stringify({})
            });
            expect(refused.status).toBe(409);
            expect((await refused.json()).error).toMatchObject({
                code: 'ALREADY_EXISTS',
                reason: 'REFERRAL_REWARD_NOT_VOIDABLE'
            });
            const [row] = await getDb()
                .select()
                .from(referralRewards)
                .where(eq(referralRewards.id, applied.rewardId as string));
            expect(row?.status).toBe('APPLIED');
        });

        it('404s an unknown reward', async () => {
            const response = await app.request(`${BASE}/rewards/${crypto.randomUUID()}/void`, {
                method: 'POST',
                headers: adminHeaders,
                body: JSON.stringify({})
            });
            expect(response.status).toBe(404);
            expect((await response.json()).error).toMatchObject({
                reason: 'REFERRAL_REWARD_NOT_FOUND'
            });
        });
    });

    describe('program', () => {
        const fetchProgram = async () =>
            AdminReferralProgramSchema.parse(
                (await (await app.request(`${BASE}/program`, { headers: adminHeaders })).json())
                    .data
            );
        const patch = (body: unknown) =>
            app.request(`${BASE}/program`, {
                method: 'PATCH',
                headers: adminHeaders,
                body: JSON.stringify(body)
            });

        it('reads and patches the values and records the editor', async () => {
            const before = await fetchProgram();
            const patched = await patch({
                holdDays: 0,
                enabled: !before.enabled,
                expectedUpdatedAt: before.updatedAt
            });
            expect(patched.status).toBe(200);
            const after = AdminReferralProgramSchema.parse((await patched.json()).data);
            expect(after).toMatchObject({
                holdDays: 0,
                enabled: !before.enabled,
                rewardMonths: before.rewardMonths,
                updatedBy: adminId
            });
        });

        it('400s invalid, overflowing, unknown and empty bodies and keeps the stored values', async () => {
            const read = await fetchProgram();
            const expectedUpdatedAt = read.updatedAt;
            for (const body of [
                { rewardMonths: 0 },
                { holdDays: -1 },
                { holdDays: 2_147_483_648 },
                { holdDays: 366 },
                { rewardMonths: 13 },
                { annualCapMonths: 121 },
                { cookieDays: 366 },
                { bogus: 1 },
                {},
                { holdDays: 5 }
            ]) {
                const response = await patch(
                    'holdDays' in body && Object.keys(body).length === 1 && body.holdDays === 5
                        ? body
                        : { ...body, expectedUpdatedAt }
                );
                expect(response.status).toBe(400);
            }
            expect(await fetchProgram()).toEqual(read);
        });

        it('422s a cap below the reward months and keeps the stored values', async () => {
            const read = await fetchProgram();
            const response = await patch({
                rewardMonths: 5,
                annualCapMonths: 3,
                expectedUpdatedAt: read.updatedAt
            });
            expect(response.status).toBe(422);
            expect((await response.json()).error).toMatchObject({
                code: 'VALIDATION_ERROR',
                reason: 'INVALID_REFERRAL_PROGRAM_INPUT'
            });
            expect(await fetchProgram()).toEqual(read);
        });

        it('409s the second of two updates based on the same stale updatedAt', async () => {
            const read = await fetchProgram();
            const first = await patch({ cookieDays: 41, expectedUpdatedAt: read.updatedAt });
            expect(first.status).toBe(200);
            const second = await patch({ cookieDays: 42, expectedUpdatedAt: read.updatedAt });
            expect(second.status).toBe(409);
            expect((await second.json()).error).toMatchObject({
                code: 'ALREADY_EXISTS',
                reason: 'REFERRAL_PROGRAM_STALE'
            });
            expect((await fetchProgram()).cookieDays).toBe(41);
        });
    });
});
