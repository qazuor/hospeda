/**
 * @file app-email-log.test.ts
 * @description HOS-3773 (AC-F7b-1.6): what `sendAppEmail` hands to the send log for each
 * outcome of the provider, and that a broken log never touches the mail. The real
 * `sendEmail` runs over a mocked `fetch`. The stored rows themselves are read back in
 * `test/integration/email/app-email-log.integration.test.ts`.
 */
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    record: vi.fn(),
    logError: vi.fn(),
    env: {} as Record<string, string | undefined>
}));

vi.mock('../../src/utils/env', () => ({ env: mocks.env }));
vi.mock('../../src/utils/logger', () => ({ apiLogger: { error: mocks.logError } }));
vi.mock('@repo/db', () => ({ notificationLogModel: { recordAppEmail: mocks.record } }));

const { sendAppEmail } = await import('../../src/utils/email-sender');

const ONE_TIME_CODE = 'one-time-code-in-the-link';
const LINK = `https://hospeda.test/es/auth/verify?code=${ONE_TIME_CODE}`;
const PROVIDER = { apiKey: 'k', baseUrl: 'https://brevo.test/v3', recipientAllowlist: '' };

const fetchMock = vi.fn();

function send(overrides: Partial<Parameters<typeof sendAppEmail>[0]> = {}) {
    return sendAppEmail({
        client: PROVIDER,
        to: 'ana@example.com',
        subject: 'Verificá tu correo',
        react: createElement('a', { href: LINK }, LINK),
        attribution: { medium: 'transactional', templateKey: 'auth.verify-email' },
        ...overrides
    });
}

/** A Brevo answer with a JSON body. */
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe('sendAppEmail send log', () => {
    beforeEach(() => {
        mocks.record.mockReset().mockResolvedValue(undefined);
        mocks.logError.mockReset();
        fetchMock.mockReset().mockResolvedValue(answer(201, { messageId: '<m@brevo>' }));
        vi.stubGlobal('fetch', fetchMock);
        for (const key of Object.keys(mocks.env)) delete mocks.env[key];
    });
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('records an accepted mail with its message id and decorated subject', async () => {
        mocks.env.HOSPEDA_DEPLOY_ENV = 'preview';

        const result = await send();

        expect(result).toEqual({ success: true, messageId: '<m@brevo>' });
        expect(mocks.record).toHaveBeenCalledTimes(1);
        expect(mocks.record).toHaveBeenCalledWith({
            recipients: ['ana@example.com'],
            templateKey: 'auth.verify-email',
            subject: '[STAGING] Verificá tu correo',
            status: 'sent',
            errorCode: null,
            providerMessageId: '<m@brevo>',
            at: expect.any(Date)
        });
    });

    it.each([
        ['provider_rejected', () => Promise.resolve(answer(400, { message: `bad ${LINK}` }))],
        ['not_configured', () => Promise.resolve(answer(401, { message: 'Key not found' }))],
        [
            'provider_timeout',
            () => Promise.reject(new DOMException(`aborted ${LINK}`, 'TimeoutError'))
        ],
        ['unknown', () => Promise.reject(new Error(`socket ${LINK}`))]
    ])('records a failure as %s, with no id and none of the error text', async (code, respond) => {
        fetchMock.mockImplementation(respond);

        const result = await send();

        expect(result.success).toBe(false);
        const [recorded] = mocks.record.mock.calls[0] as [Record<string, unknown>];
        expect(recorded).toMatchObject({
            status: 'failed',
            errorCode: code,
            providerMessageId: null
        });
        expect(JSON.stringify(recorded)).not.toContain(ONE_TIME_CODE);
        expect(JSON.stringify(recorded)).not.toContain('http');
    });

    it('records a mail the recipient allowlist dropped as skipped', async () => {
        const result = await send({
            client: { ...PROVIDER, recipientAllowlist: 'only@example.org' }
        });

        expect(result).toEqual({ success: true, skipped: true });
        expect(fetchMock).not.toHaveBeenCalled();
        expect(mocks.record).toHaveBeenCalledWith(
            expect.objectContaining({ status: 'skipped', errorCode: null, providerMessageId: null })
        );
    });

    it('drops a URL from the subject and keeps every recipient of a list', async () => {
        await send({ to: ['a@example.com', 'b@example.com'], subject: `Consulta por ${LINK}` });

        expect(mocks.record).toHaveBeenCalledWith(
            expect.objectContaining({
                recipients: ['a@example.com', 'b@example.com'],
                subject: 'Consulta por [link]'
            })
        );
    });

    it('answers the same when the log fails, and logs no address', async () => {
        mocks.record.mockRejectedValue(new Error('insert failed for ana@example.com'));

        const result = await send();

        expect(result).toEqual({ success: true, messageId: '<m@brevo>' });
        expect(mocks.logError).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(mocks.logError.mock.calls)).not.toContain('ana@example.com');
    });
});
