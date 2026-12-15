/**
 * HOS-3056 (AC-5, AC-7) through the REAL Better Auth handler: an email signup
 * that carries the `hospeda_ref` cookie creates exactly one `SIGNED_UP`
 * referral, and the signup response clears the cookie. A signup with an
 * unknown code still succeeds and records nothing.
 */
import { randomUUID } from 'node:crypto';
import { eq, getDb, referralModel, referralProgramModel, referrals, users } from '@repo/db';
import { getOrCreateReferralCode } from '@repo/service-core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { getReferralCookieName } from '../../../src/lib/referral-cookie';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';

describe('signup referral attribution (Better Auth handler)', () => {
    let app: ReturnType<typeof initApp>;
    const headers = {
        'content-type': 'application/json',
        'user-agent': 'vitest',
        origin: 'http://localhost:4321'
    };

    beforeAll(async () => {
        vi.stubEnv('HOSPEDA_DISABLE_AUTH', 'false');
        validateApiEnv();
        await testDb.setup();
        app = initApp();
        // Test fixture values; production values are seed data (D4).
        await referralProgramModel.insertIfMissing({
            values: {
                rewardMonths: 1,
                holdDays: 30,
                annualCapMonths: 6,
                cookieDays: 30,
                enabled: true
            }
        });
    });

    afterAll(async () => {
        await testDb.teardown();
        vi.unstubAllEnvs();
        validateApiEnv();
    });

    async function createReferrer(): Promise<{ readonly userId: string; readonly code: string }> {
        const userId = randomUUID();
        await getDb()
            .insert(users)
            .values({
                id: userId,
                slug: `referrer-${userId}`,
                email: `referrer-${userId}@example.test`
            });
        const { code } = await getOrCreateReferralCode({ userId });
        return { userId, code };
    }

    async function signUp(cookie: string) {
        const email = `referee-${randomUUID()}@example.test`;
        const response = await app.request('/api/auth/sign-up/email', {
            method: 'POST',
            headers: { ...headers, cookie },
            body: JSON.stringify({
                email,
                password: `Pw-${randomUUID()}-Aa1!`,
                name: 'Referee Fixture'
            })
        });
        const [user] = await getDb()
            .select({ id: users.id })
            .from(users)
            .where(eq(users.email, email));
        return { response, refereeUserId: user?.id };
    }

    it('creates one SIGNED_UP referral and clears the cookie', async () => {
        const referrer = await createReferrer();
        const { name } = getReferralCookieName();

        const { response, refereeUserId } = await signUp(`${name}=${referrer.code.toLowerCase()}`);

        expect(response.status).toBe(200);
        expect(refereeUserId).toBeDefined();
        const rows = await getDb()
            .select()
            .from(referrals)
            .where(eq(referrals.refereeUserId, refereeUserId as string));
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            referrerUserId: referrer.userId,
            code: referrer.code,
            status: 'SIGNED_UP'
        });
        const setCookies = response.headers.getSetCookie();
        const cleared = setCookies.find((c) => c.startsWith(`${name}=`));
        expect(cleared).toBeDefined();
        expect(cleared).toMatch(/Max-Age=0/);
    });

    it('still signs up with an unknown code, recording nothing', async () => {
        const { name } = getReferralCookieName();

        const { response, refereeUserId } = await signUp(`${name}=NOSUCHCODE`);

        expect(response.status).toBe(200);
        const { referral } = await referralModel.findByRefereeUserId({
            refereeUserId: refereeUserId as string
        });
        expect(referral).toBeNull();
    });
});
