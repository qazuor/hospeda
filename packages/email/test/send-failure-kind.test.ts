/** HOS-3834: what a failed send proves about the message. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { renderMock } = vi.hoisted(() => ({ renderMock: vi.fn() }));
vi.mock('@react-email/render', () => ({ render: renderMock }));
const { logError } = vi.hoisted(() => ({ logError: vi.fn() }));
vi.mock('@repo/logger', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/logger')>()),
    createLogger: () => ({ error: logError, warn: vi.fn(), info: vi.fn(), debug: vi.fn() })
}));

import { sendEmail } from '../src/send.js';

const send = () =>
    sendEmail({
        client: { apiKey: 'test-key', baseUrl: 'https://api.test.example/v3' },
        to: 'test@example.com',
        subject: 'Test',
        react: { type: 'div', props: { children: 'Test' } } as never,
        attribution: { medium: 'transactional', templateKey: 'auth.reset-password' }
    });

describe('sendEmail failure kind', () => {
    const fetchMock = vi.fn();

    beforeEach(() => {
        fetchMock.mockReset();
        logError.mockReset();
        renderMock.mockReset();
        renderMock.mockResolvedValue('rendered');
        vi.stubGlobal('fetch', fetchMock);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it.each([
        { status: 429, failure: 'rate_limited', errorCode: 'provider_rejected' },
        { status: 400, failure: 'rejected', errorCode: 'provider_rejected' },
        { status: 401, failure: 'rejected', errorCode: 'not_configured' },
        { status: 500, failure: 'uncertain', errorCode: 'provider_rejected' },
        { status: 503, failure: 'uncertain', errorCode: 'provider_rejected' }
    ])('reads HTTP $status as $failure', async ({ status, failure, errorCode }) => {
        fetchMock.mockResolvedValue(new Response('{"message":"no"}', { status }));

        expect(await send()).toEqual({ success: false, error: 'no', failure, errorCode });
    });

    it('keeps a refusal as refused when its message is not a text', async () => {
        fetchMock.mockResolvedValue(new Response('{"message":7}', { status: 400 }));

        expect(await send()).toMatchObject({ success: false, failure: 'rejected' });
    });

    it.each([
        { name: 'a timeout', error: new DOMException('timed out', 'TimeoutError') },
        { name: 'a network error', error: new TypeError('fetch failed') }
    ])('reads $name as uncertain', async ({ error }) => {
        fetchMock.mockRejectedValue(error);

        expect(await send()).toMatchObject({ success: false, failure: 'uncertain' });
    });

    it('reads a 200 it cannot parse as uncertain', async () => {
        fetchMock.mockResolvedValue(new Response('<html>', { status: 200 }));

        expect(await send()).toMatchObject({ success: false, failure: 'uncertain' });
    });

    it.each([
        '{}',
        'null',
        '[]',
        '"ok"',
        '{"messageId":""}',
        '{"messageId":7}'
    ])('reads a 200 that confirms no message as uncertain: %s', async (body) => {
        fetchMock.mockResolvedValue(new Response(body, { status: 200 }));

        const result = await send();

        expect(result).toMatchObject({ success: false, failure: 'uncertain', unconfirmed: true });
        expect(result.messageId).toBeUndefined();
    });

    it.each([
        {
            name: 'a refusal',
            arrange: () =>
                fetchMock.mockResolvedValue(
                    new Response('{"message":"<test@example.com> is blocked"}', { status: 400 })
                ),
            error: '<[email]> is blocked'
        },
        {
            name: 'an exception',
            arrange: () => fetchMock.mockRejectedValue(new Error('to=test%40example.com refused')),
            error: 'to=[email] refused'
        }
    ])('names the recipient neither in the log nor in the error of $name', async (scenario) => {
        scenario.arrange();

        const result = await send();

        expect(result.error).toBe(scenario.error);
        expect(logError).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(logError.mock.calls)).not.toMatch(/example\.com/);
    });

    it.each([
        [
            'a refusal',
            () =>
                fetchMock.mockResolvedValue(
                    new Response('{"message":"token=secret-token"}', { status: 400 })
                )
        ],
        ['a network error', () => fetchMock.mockRejectedValue(new Error('token=secret-token'))],
        ['a rendering error', () => renderMock.mockRejectedValue(new Error('token=secret-token'))]
    ])('never logs the text of %s, which can quote an opt-out link', async (_label, arrange) => {
        arrange();

        await send();

        expect(logError).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(logError.mock.calls)).not.toContain('secret-token');
    });

    it('reads a failure before the provider is called as rejected', async () => {
        renderMock.mockRejectedValue(new Error('bad template'));

        expect(await send()).toMatchObject({ success: false, failure: 'rejected' });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('carries no failure on success', async () => {
        fetchMock.mockResolvedValue(new Response('{"messageId":"<id>"}', { status: 200 }));

        expect(await send()).toEqual({ success: true, messageId: '<id>' });
    });
});
