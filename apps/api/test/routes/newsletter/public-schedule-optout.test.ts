import { createHmac } from 'node:crypto';
import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import { scheduleOptOutPostHandler } from '../../../src/routes/newsletter/public/schedule-optout-post';

const record = vi.hoisted(() => vi.fn());
vi.mock('@repo/db', async (original) => ({
    ...(await original<typeof import('@repo/db')>()),
    NewsletterScheduleOptOutModel: class {
        record = record;
    }
}));
vi.mock('../../../src/utils/env', () => ({
    env: {
        HOSPEDA_NEWSLETTER_HMAC_SECRET: 'new-key',
        HOSPEDA_NEWSLETTER_HMAC_SECRET_PREV: 'previous-key'
    }
}));

const sid = '34285f50-b17d-4f15-bf3d-e0931ae78101';
const sch = 'ca6b18f5-b23d-4b21-866c-8ec89c673bf0';
const app = new Hono().post('/schedule-optout', scheduleOptOutPostHandler);
const post = (body: unknown) =>
    app.request('/schedule-optout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
    });
const sign = (fields: Record<string, string>) => {
    const body = Buffer.from(JSON.stringify({ sid, ch: 'email', ...fields })).toString('base64url');
    return `${body}.${createHmac('sha256', 'previous-key').update(body).digest('base64url')}`;
};

it('accepts previous-key scoped tokens and reports idempotency', async () => {
    record
        .mockReset()
        .mockResolvedValueOnce({ inserted: true, publicName: 'Weekly' })
        .mockResolvedValueOnce({ inserted: false, publicName: 'Weekly' });
    const token = sign({ sch, scp: 'schedule_optout' });

    const first = await post({ token });
    const second = await post({ token });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await first.json()).toMatchObject({
        data: { status: 'opted_out', publicName: 'Weekly' }
    });
    expect(await second.json()).toMatchObject({
        data: { status: 'already_opted_out', publicName: 'Weekly' }
    });
    expect(record.mock.calls).toEqual(
        Array.from({ length: 2 }, () => [{ subscriberId: sid, scheduleId: sch, channel: 'email' }])
    );
});

it.each([
    { token: undefined, status: 400 },
    { token: 'x'.repeat(1025), status: 400 },
    { token: sign({}), status: 401 }
])('rejects invalid input with HTTP $status before persistence', async ({ token, status }) => {
    record.mockReset();

    const response = await post({ token });

    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({
        error: {
            code: status === 400 ? 'VALIDATION_ERROR' : 'UNAUTHORIZED',
            reason: 'NEWSLETTER_TOKEN_INVALID'
        }
    });
    expect(record.mock.calls).toEqual([]);
});

it('returns NOT_FOUND for a valid scoped token whose target does not exist', async () => {
    record.mockReset().mockResolvedValue(undefined);

    const response = await post({ token: sign({ sch, scp: 'schedule_optout' }) });

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: { code: 'NOT_FOUND' } });
    expect(record.mock.calls).toEqual([[{ subscriberId: sid, scheduleId: sch, channel: 'email' }]]);
});

it('rejects non-JSON content before persistence, even if the body is valid JSON', async () => {
    record.mockReset();

    const response = await app.request('/schedule-optout', {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: JSON.stringify({ token: sign({ sch, scp: 'schedule_optout' }) })
    });

    expect(response.status).toBe(400);
    expect(record.mock.calls).toEqual([]);
});
