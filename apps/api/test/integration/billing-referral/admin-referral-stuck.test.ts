import {
    emailOutbox,
    eq,
    getDb,
    inArray,
    referralPrograms,
    referralRewards,
    referrals,
    users
} from '@repo/db';
import { AdminReferralRewardResolveResponseSchema, PermissionEnum } from '@repo/schemas';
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
const NOW = new Date('2026-12-15T12:00:00.000Z');
const clock = { now: () => new Date(NOW) };
/** Older than the 30-minute stale window of an in-flight claim. */
const STALE = new Date(NOW.getTime() - 31 * 60 * 1000);
const FULL = [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.BILLING_MANAGE_REFERRALS];
const OPERATIONS = ['mark-applied', 'retry'] as const;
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
            email: `ref-stuck-${label}-${crypto.randomUUID()}@example.test`,
            displayName: `Ref ${label}`,
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning({ id: users.id });
    if (!user) throw new Error('Expected user');
    userIds.push(user.id);
    return user.id;
}

/** A REWARDED referral whose reward carries the given claim marker. */
async function makeReward(input: {
    readonly marker: string | null;
    readonly at?: Date | null;
    readonly status?: 'PENDING_APPLICATION' | 'APPLIED';
}) {
    const referrerUserId = await makeUser('referrer');
    const refereeUserId = await makeUser('referee');
    const [referral] = await getDb()
        .insert(referrals)
        .values({
            referrerUserId,
            refereeUserId,
            code: 'STUCK001',
            status: 'REWARDED',
            rewardedAt: STALE
        })
        .returning({ id: referrals.id });
    if (!referral) throw new Error('Expected referral');
    referralIds.push(referral.id);
    const status = input.status ?? 'PENDING_APPLICATION';
    const [reward] = await getDb()
        .insert(referralRewards)
        .values({
            referralId: referral.id,
            referrerUserId,
            kind: 'BANKED_MONTH',
            status,
            months: 1,
            lastRefusalReason: input.marker,
            lastAttemptAt: input.at === undefined ? STALE : input.at,
            appliedAt: status === 'APPLIED' ? STALE : null,
            createdAt: STALE
        })
        .returning({ id: referralRewards.id });
    if (!reward) throw new Error('Expected reward');
    return { referralId: referral.id, rewardId: reward.id, referrerUserId };
}

/** A stuck S9 claim on a subscription with no grant and no pause: retry is provably safe. */
const s9 = () => `STUCK_IN_FLIGHT:COURTESY:${crypto.randomUUID()}:none:0:n`;
/** A stuck S34 claim: the provider effect is unknown. */
const s34 = () => `STUCK_IN_FLIGHT:COURTESY:${crypto.randomUUID()}:${crypto.randomUUID()}:1:n`;

/** The billing-mutation audit entries written so far (access denials are audited too). */
function billingMutations(): unknown[] {
    return audit.mock.calls
        .map((call) => call[0] as { auditEvent?: unknown })
        .filter((entry) => entry.auditEvent === AuditEventType.BILLING_MUTATION);
}

async function rewardRow(rewardId: string) {
    const [row] = await getDb()
        .select()
        .from(referralRewards)
        .where(eq(referralRewards.id, rewardId));
    return row;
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

describe('HOS-3105 admin stuck referral reward routes', () => {
    let app: ReturnType<typeof initApp>;
    let adminId: string;
    let adminHeaders: ReturnType<typeof headers>;
    let originalProgram: typeof referralPrograms.$inferSelect | undefined;

    const post = (path: string, h: ReturnType<typeof headers>, body: unknown) =>
        app.request(path, {
            method: 'POST',
            headers: h,
            body: typeof body === 'string' ? body : JSON.stringify(body)
        });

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
        if (!originalProgram)
            await getDb().delete(referralPrograms).where(eq(referralPrograms.id, 1));
        await getDb().delete(emailOutbox).where(inArray(emailOutbox.recipientUserId, userIds));
        await getDb().delete(users).where(inArray(users.id, userIds));
        await testDb.teardown();
    });

    describe('error contract: 401 → 403 → 400 → 404 → 409', () => {
        it.each(
            OPERATIONS
        )('%s: 401 and 403 come before the body, the lookup and any write', async (op) => {
            const { rewardId } = await makeReward({ marker: s9() });
            const noPermission = headers({
                id: adminId,
                role: 'ADMIN',
                permissions: [PermissionEnum.ACCESS_PANEL_ADMIN]
            });
            const otherPermission = headers({
                id: adminId,
                role: 'ADMIN',
                permissions: [
                    PermissionEnum.ACCESS_PANEL_ADMIN,
                    PermissionEnum.BILLING_MANAGE_PROMO_CODES
                ]
            });
            const unknown = `${BASE}/rewards/${crypto.randomUUID()}/${op}`;
            const known = `${BASE}/rewards/${rewardId}/${op}`;
            const statuses = await Promise.all([
                post(known, headers(), { reason: 'x' }),
                post(unknown, headers(), {}),
                post(known, noPermission, { reason: 'x' }),
                post(unknown, noPermission, {}),
                post(known, otherPermission, { reason: 'x' })
            ]);
            expect(statuses.map((r) => r.status)).toEqual([401, 401, 403, 403, 403]);
            expect((await rewardRow(rewardId))?.lastRefusalReason).toMatch(/^STUCK_IN_FLIGHT:/);
            expect(billingMutations()).toEqual([]);
        });

        it.each(
            OPERATIONS
        )('%s: 400 for a missing, blank or extra-keyed reason and a malformed id, before the lookup', async (op) => {
            const { rewardId } = await makeReward({ marker: s9() });
            for (const body of [{}, { reason: '   ' }, { reason: 'ok', extra: 1 }, 'nope']) {
                const response = await post(
                    `${BASE}/rewards/${rewardId}/${op}`,
                    adminHeaders,
                    body
                );
                expect(response.status).toBe(400);
            }
            const unknownNoReason = await post(
                `${BASE}/rewards/${crypto.randomUUID()}/${op}`,
                adminHeaders,
                {}
            );
            expect(unknownNoReason.status).toBe(400);
            const malformed = await post(`${BASE}/rewards/not-a-uuid/${op}`, adminHeaders, {
                reason: 'x'
            });
            expect(malformed.status).toBe(400);
            expect((await rewardRow(rewardId))?.lastRefusalReason).toMatch(/^STUCK_IN_FLIGHT:/);
        });

        it.each(OPERATIONS)('%s: 404 for an unknown reward', async (op) => {
            const response = await post(
                `${BASE}/rewards/${crypto.randomUUID()}/${op}`,
                adminHeaders,
                { reason: 'x' }
            );
            expect(response.status).toBe(404);
            expect((await response.json()).error).toMatchObject({
                code: 'NOT_FOUND',
                reason: 'REFERRAL_REWARD_NOT_FOUND'
            });
        });

        it.each(OPERATIONS)('%s: 409 REFERRAL_REWARD_IN_FLIGHT for a fresh claim', async (op) => {
            const marker = `IN_FLIGHT:COURTESY:${crypto.randomUUID()}:none:0:n`;
            const { rewardId } = await makeReward({ marker, at: NOW });
            const response = await post(`${BASE}/rewards/${rewardId}/${op}`, adminHeaders, {
                reason: 'x'
            });
            expect(response.status).toBe(409);
            expect((await response.json()).error).toMatchObject({
                code: 'ALREADY_EXISTS',
                reason: 'REFERRAL_REWARD_IN_FLIGHT'
            });
            expect((await rewardRow(rewardId))?.lastRefusalReason).toBe(marker);
        });

        it.each(
            OPERATIONS
        )('%s: 409 REFERRAL_REWARD_NOT_STUCK for a reward that is not stuck', async (op) => {
            const cases = [
                await makeReward({ marker: null, at: null }),
                await makeReward({ marker: 'COURTESY_LOST_RACE' }),
                await makeReward({ marker: `IN_FLIGHT:COURTESY:${crypto.randomUUID()}:none:0:n` }),
                await makeReward({ marker: null, status: 'APPLIED' })
            ];
            for (const { rewardId } of cases) {
                const response = await post(`${BASE}/rewards/${rewardId}/${op}`, adminHeaders, {
                    reason: 'x'
                });
                expect(response.status).toBe(409);
                expect((await response.json()).error).toMatchObject({
                    code: 'ALREADY_EXISTS',
                    reason: 'REFERRAL_REWARD_NOT_STUCK'
                });
            }
        });

        it.each(
            OPERATIONS
        )('%s: 409 REFERRAL_REWARD_CLAIM_UNREADABLE for a malformed stuck claim', async (op) => {
            const { rewardId } = await makeReward({ marker: 'STUCK_IN_FLIGHT:garbage' });
            const response = await post(`${BASE}/rewards/${rewardId}/${op}`, adminHeaders, {
                reason: 'x'
            });
            expect(response.status).toBe(409);
            expect((await response.json()).error).toMatchObject({
                reason: 'REFERRAL_REWARD_CLAIM_UNREADABLE'
            });
        });
    });

    describe('mark applied', () => {
        it('applies the stuck reward, enqueues the mail and audits operator, reason and claim', async () => {
            // Arrange
            const marker = s34();
            const { rewardId, referralId, referrerUserId } = await makeReward({ marker });

            // Act
            const response = await post(`${BASE}/rewards/${rewardId}/mark-applied`, adminHeaders, {
                reason: 'Checked in MercadoPago: paused'
            });

            // Assert
            expect(response.status).toBe(200);
            expect(
                AdminReferralRewardResolveResponseSchema.parse((await response.json()).data)
            ).toEqual({
                rewardId,
                referralId,
                status: 'APPLIED',
                kind: 'COURTESY_MONTH',
                resolvedAt: NOW.toISOString(),
                resolvedBy: adminId
            });
            expect(await rewardRow(rewardId)).toMatchObject({
                status: 'APPLIED',
                kind: 'COURTESY_MONTH',
                appliedAt: NOW,
                lastRefusalReason: null
            });
            const mails = await getDb()
                .select({ dedupKey: emailOutbox.dedupKey })
                .from(emailOutbox)
                .where(eq(emailOutbox.recipientUserId, referrerUserId));
            expect(mails).toHaveLength(1);
            expect(billingMutations()).toEqual([
                {
                    auditEvent: AuditEventType.BILLING_MUTATION,
                    actorId: adminId,
                    action: 'update',
                    resourceType: 'referral_reward',
                    resourceId: rewardId,
                    metadata: {
                        operation: 'mark-applied',
                        note: 'Checked in MercadoPago: paused',
                        referralId,
                        previousClaim: marker,
                        status: 'APPLIED',
                        courtesyGrantId: null
                    }
                }
            ]);
        });
    });

    describe('retry', () => {
        it('clears a provably empty claim for the sweep and audits it', async () => {
            const marker = s9();
            const { rewardId, referralId } = await makeReward({ marker });
            const response = await post(`${BASE}/rewards/${rewardId}/retry`, adminHeaders, {
                reason: 'Nothing landed'
            });
            expect(response.status).toBe(200);
            expect((await response.json()).data).toMatchObject({
                rewardId,
                status: 'PENDING_APPLICATION'
            });
            expect(await rewardRow(rewardId)).toMatchObject({
                status: 'PENDING_APPLICATION',
                lastRefusalReason: null,
                lastAttemptAt: null
            });
            expect(billingMutations()).toHaveLength(1);
            expect(billingMutations()[0]).toMatchObject({
                actorId: adminId,
                resourceId: rewardId,
                metadata: {
                    operation: 'retry',
                    note: 'Nothing landed',
                    referralId,
                    previousClaim: marker,
                    status: 'PENDING_APPLICATION'
                }
            });
        });

        it('409s REFERRAL_REWARD_RETRY_UNSAFE when the provider effect is unknown, and writes nothing', async () => {
            const marker = s34();
            const { rewardId } = await makeReward({ marker });
            const response = await post(`${BASE}/rewards/${rewardId}/retry`, adminHeaders, {
                reason: 'x'
            });
            expect(response.status).toBe(409);
            expect((await response.json()).error).toMatchObject({
                code: 'ALREADY_EXISTS',
                reason: 'REFERRAL_REWARD_RETRY_UNSAFE'
            });
            expect(await rewardRow(rewardId)).toMatchObject({
                lastRefusalReason: marker,
                lastAttemptAt: STALE
            });
            expect(billingMutations()).toEqual([]);
        });
    });
});
