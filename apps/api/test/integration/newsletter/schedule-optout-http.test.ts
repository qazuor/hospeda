import { eq, getDb, newsletterSubscribers } from '@repo/db';
import { generateScheduleOptOutToken, generateUnsubscribeToken } from '@repo/service-core';
import { Hono } from 'hono';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { newsletterPublicRoutes } from '../../../src/routes/newsletter/public';
import { testDb } from '../../e2e/setup/test-database';

const secret = 'disposable-newsletter-http-fixture-key';
vi.mock('../../../src/utils/env', async (original) => {
    const actual = await original<typeof import('../../../src/utils/env')>();
    return {
        ...actual,
        env: {
            ...actual.env,
            HOSPEDA_NEWSLETTER_HMAC_SECRET: 'disposable-newsletter-http-fixture-key'
        }
    };
});

beforeAll(() => testDb.setup());
afterAll(() => testDb.teardown());

it('rejects a scoped token at the real global unsubscribe URL without changing the subscriber', async () => {
    const db = getDb();
    const subscriberId = crypto.randomUUID();
    await db
        .insert(newsletterSubscribers)
        .values({ id: subscriberId, email: `${subscriberId}@example.test`, status: 'active' });
    const read = () =>
        db.select().from(newsletterSubscribers).where(eq(newsletterSubscribers.id, subscriberId));
    const before = await read();
    const token = generateScheduleOptOutToken({
        subscriberId,
        scheduleId: crypto.randomUUID(),
        channel: 'email',
        secret
    });
    const path = '/api/v1/public/newsletter';
    const app = new Hono().route(path, newsletterPublicRoutes);

    const json = await app.request(`${path}/unsubscribe`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token })
    });
    expect(await read()).toEqual(before);
    const oneClick = await app.request(`${path}/unsubscribe?token=${encodeURIComponent(token)}`, {
        method: 'POST',
        body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' })
    });
    expect(await read()).toEqual(before);

    for (const response of [json, oneClick]) {
        expect(response.status).toBe(401);
        expect(await response.json()).toMatchObject({
            error: { code: 'UNAUTHORIZED', reason: 'NEWSLETTER_TOKEN_INVALID' }
        });
    }

    const global = generateUnsubscribeToken({ subscriberId, channel: 'email', secret });
    const control = await app.request(`${path}/unsubscribe?token=${encodeURIComponent(global)}`, {
        method: 'POST',
        body: new URLSearchParams({ 'List-Unsubscribe': 'One-Click' })
    });
    expect(control.status).toBe(200);
    expect(await read()).toMatchObject([{ status: 'unsubscribed' }]);
});
