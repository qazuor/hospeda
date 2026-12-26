/** HOS-3834: what a failed send proves about the message. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { renderMock } = vi.hoisted(() => ({ renderMock: vi.fn() }));
vi.mock('@react-email/render', () => ({ render: renderMock }));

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
        renderMock.mockReset();
        renderMock.mockResolvedValue('rendered');
        vi.stubGlobal('fetch', fetchMock);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it.each([
        { status: 429, failure: 'rate_limited' },
        { status: 400, failure: 'rejected' },
        { status: 401, failure: 'rejected' },
        { status: 500, failure: 'uncertain' },
        { status: 503, failure: 'uncertain' }
    ])('reads HTTP $status as $failure', async ({ status, failure }) => {
        fetchMock.mockResolvedValue(new Response('{"message":"no"}', { status }));

        expect(await send()).toEqual({ success: false, error: 'no', failure });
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
