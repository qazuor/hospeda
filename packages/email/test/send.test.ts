import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@react-email/render', () => ({
    render: vi.fn(async (_node: unknown, options?: { plainText?: boolean }) =>
        options?.plainText ? 'rendered plain text' : '<html><body>rendered</body></html>'
    )
}));

import type { EmailClient } from '../src/client.js';
import { configureEmailAssets, resetEmailAssets } from '../src/email-assets.js';
import type { SendEmailInput } from '../src/send.js';
import { sendEmail } from '../src/send.js';

const TEST_ATTRIBUTION = {
    medium: 'transactional',
    templateKey: 'auth.reset-password'
} as const;

const TEST_CLIENT: EmailClient = {
    apiKey: 'xkeysib-test',
    baseUrl: 'https://api.test.example/v3'
};

function jsonResponse(body: unknown, init?: ResponseInit): Response {
    return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
        ...init
    });
}

describe('sendEmail', () => {
    const mockReact = { type: 'div', props: { children: 'Test' } } as never;
    let fetchMock: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.clearAllMocks();
    });

    describe('when email is sent successfully', () => {
        it('should return success result with message ID', async () => {
            // Arrange
            fetchMock.mockResolvedValue(
                jsonResponse({ messageId: '<msg_123456@smtp-relay.brevo.com>' })
            );

            const input: SendEmailInput = {
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Test Subject',
                react: mockReact,
                attribution: TEST_ATTRIBUTION
            };

            // Act
            const result = await sendEmail(input);

            // Assert
            expect(result.success).toBe(true);
            expect(result.messageId).toBe('<msg_123456@smtp-relay.brevo.com>');
            expect(result.error).toBeUndefined();
        });

        it('should POST to the correct Brevo endpoint with auth headers', async () => {
            // Arrange
            fetchMock.mockResolvedValue(jsonResponse({ messageId: '<msg@brevo>' }));

            // Act
            await sendEmail({
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Test',
                react: mockReact,
                attribution: TEST_ATTRIBUTION
            });

            // Assert
            const [url, init] = fetchMock.mock.calls[0] ?? [];
            expect(url).toBe('https://api.test.example/v3/smtp/email');
            expect((init as RequestInit).method).toBe('POST');
            const headers = (init as RequestInit).headers as Record<string, string>;
            expect(headers['api-key']).toBe('xkeysib-test');
            expect(headers['content-type']).toBe('application/json');
        });

        it('should handle multiple recipients', async () => {
            // Arrange
            fetchMock.mockResolvedValue(jsonResponse({ messageId: '<msg@brevo>' }));

            // Act
            await sendEmail({
                client: TEST_CLIENT,
                to: ['test1@example.com', 'test2@example.com'],
                subject: 'Test',
                react: mockReact,
                attribution: TEST_ATTRIBUTION
            });

            // Assert
            const [, init] = fetchMock.mock.calls[0] ?? [];
            const body = JSON.parse((init as RequestInit).body as string);
            expect(body.to).toEqual([
                { email: 'test1@example.com' },
                { email: 'test2@example.com' }
            ]);
        });

        it('should use custom fromEmail/fromName/replyTo when provided', async () => {
            // Arrange
            fetchMock.mockResolvedValue(jsonResponse({ messageId: '<msg@brevo>' }));

            // Act
            await sendEmail({
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Test',
                react: mockReact,
                attribution: TEST_ATTRIBUTION,
                fromEmail: 'custom@example.com',
                fromName: 'Custom Sender',
                replyTo: 'reply@example.com'
            });

            // Assert
            const [, init] = fetchMock.mock.calls[0] ?? [];
            const body = JSON.parse((init as RequestInit).body as string);
            expect(body.sender).toEqual({ email: 'custom@example.com', name: 'Custom Sender' });
            expect(body.replyTo).toEqual({ email: 'reply@example.com' });
        });

        it('should use default sender when fromEmail/fromName are not provided', async () => {
            // Arrange
            fetchMock.mockResolvedValue(jsonResponse({ messageId: '<msg_default@brevo>' }));

            // Act
            await sendEmail({
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Test',
                react: mockReact,
                attribution: TEST_ATTRIBUTION
            });

            // Assert
            const [, init] = fetchMock.mock.calls[0] ?? [];
            const body = JSON.parse((init as RequestInit).body as string);
            expect(body.sender).toEqual({ email: 'noreply@hospeda.com.ar', name: 'Hospeda' });
        });

        it('should not send marketing List-Unsubscribe headers on a transactional send', async () => {
            // Arrange
            fetchMock.mockResolvedValueOnce(jsonResponse({ messageId: '<id>' }));

            // Act
            await sendEmail({
                client: TEST_CLIENT,
                to: 'a@b.com',
                subject: 's',
                react: mockReact,
                attribution: TEST_ATTRIBUTION
            });

            // Assert
            const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string);
            expect(JSON.stringify(body.headers ?? {}).toLowerCase()).not.toContain(
                'list-unsubscribe'
            );
        });

        it('should forward the attribution into the Brevo body (HOS-2359)', async () => {
            // Arrange
            configureEmailAssets({
                siteUrl: 'https://hospeda.com.ar'
            });
            fetchMock.mockResolvedValue(jsonResponse({ messageId: '<msg@brevo>' }));

            // Act
            await sendEmail({
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Hello',
                react: mockReact,
                attribution: TEST_ATTRIBUTION
            });
            resetEmailAssets();

            // Assert
            const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string);
            expect(body.htmlContent).not.toContain('/p/email-');
            expect(body.textContent).toBe('rendered plain text');
        });

        it('tags a transactional send with its template key in the Brevo body (HOS-2583)', async () => {
            fetchMock.mockResolvedValue(jsonResponse({ messageId: '<msg@brevo>' }));

            await sendEmail({
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Hello',
                react: mockReact,
                attribution: TEST_ATTRIBUTION
            });

            const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string);
            expect(body.tags).toEqual([`template:${TEST_ATTRIBUTION.templateKey}`]);
        });

        it('adds no template tag to a campaign send (HOS-2583)', async () => {
            fetchMock.mockResolvedValue(jsonResponse({ messageId: '<msg@brevo>' }));

            await sendEmail({
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Hello',
                react: mockReact,
                attribution: { medium: 'campaign', campaignSlug: 'otono-1' }
            });

            const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string);
            expect(body.tags).toBeUndefined();
        });

        it('should pass the rendered HTML and subject to the provider', async () => {
            // Arrange
            fetchMock.mockResolvedValue(jsonResponse({ messageId: '<msg@brevo>' }));

            // Act
            await sendEmail({
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Hello',
                react: mockReact,
                attribution: TEST_ATTRIBUTION
            });

            // Assert
            const [, init] = fetchMock.mock.calls[0] ?? [];
            const body = JSON.parse((init as RequestInit).body as string);
            expect(body.htmlContent).toBe('<html><body>rendered</body></html>');
            expect(body.subject).toBe('Hello');
        });

        it('should encode attachments for Brevo without forwarding their content type', async () => {
            // Arrange
            fetchMock.mockResolvedValue(jsonResponse({ messageId: '<msg@brevo>' }));

            // Act
            await sendEmail({
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Proposal',
                react: mockReact,
                attribution: TEST_ATTRIBUTION,
                attachments: [
                    {
                        filename: 'proposal.pdf',
                        content: new Uint8Array([0, 1, 2, 253, 254, 255]),
                        contentType: 'application/pdf'
                    }
                ]
            });

            // Assert
            const [, init] = fetchMock.mock.calls[0] ?? [];
            const body = JSON.parse((init as RequestInit).body as string);
            expect(body.attachment).toEqual([{ name: 'proposal.pdf', content: 'AAEC/f7/' }]);
            expect(body.attachment[0].contentType).toBeUndefined();
        });

        it('should keep the provider body identical when attachments are omitted or empty', async () => {
            // Arrange
            fetchMock.mockResolvedValue(jsonResponse({ messageId: '<msg@brevo>' }));
            const input = {
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Test',
                react: mockReact,
                attribution: TEST_ATTRIBUTION
            } satisfies SendEmailInput;

            // Act
            await sendEmail(input);
            await sendEmail({ ...input, attachments: [] });

            // Assert
            const bodyWithoutAttachments = (fetchMock.mock.calls[0]?.[1] as RequestInit).body;
            const bodyWithEmptyAttachments = (fetchMock.mock.calls[1]?.[1] as RequestInit).body;
            expect(bodyWithEmptyAttachments).toBe(bodyWithoutAttachments);
            expect(JSON.parse(bodyWithoutAttachments as string).attachment).toBeUndefined();
        });

        it('should send a non-empty plain-text part rendered from the same component (HOS-2107)', async () => {
            // Arrange
            fetchMock.mockResolvedValue(jsonResponse({ messageId: '<msg@brevo>' }));

            // Act
            await sendEmail({
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Reset your password',
                react: mockReact,
                attribution: TEST_ATTRIBUTION
            });

            // Assert
            const { render } = await import('@react-email/render');
            expect(render).toHaveBeenCalledWith(mockReact, { plainText: true });
            const [, init] = fetchMock.mock.calls[0] ?? [];
            const body = JSON.parse((init as RequestInit).body as string);
            expect(body.textContent).toBe('rendered plain text');
            expect(body.htmlContent).toBe('<html><body>rendered</body></html>');
        });
    });

    describe('when email send fails', () => {
        it('should return failure result when Brevo returns 4xx with JSON error body', async () => {
            // Arrange
            fetchMock.mockResolvedValue(
                jsonResponse(
                    { code: 'invalid_parameter', message: 'API key revoked' },
                    { status: 400, statusText: 'Bad Request' }
                )
            );

            // Act
            const result = await sendEmail({
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Test',
                react: mockReact,
                attribution: TEST_ATTRIBUTION
            });

            // Assert
            expect(result.success).toBe(false);
            expect(result.error).toBe('API key revoked');
            expect(result.errorCode).toBe('provider_rejected');
            expect(result.messageId).toBeUndefined();
        });

        it('should report a refused API key (401) as not_configured', async () => {
            fetchMock.mockResolvedValue(
                new Response(JSON.stringify({ message: 'Key not found' }), { status: 401 })
            );

            const result = await sendEmail({
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Test',
                react: mockReact,
                attribution: TEST_ATTRIBUTION
            });

            expect(result.success).toBe(false);
            expect(result.errorCode).toBe('not_configured');
        });

        it('should fall back to status text when error body has no message', async () => {
            // Arrange
            fetchMock.mockResolvedValue(
                new Response('not json', {
                    status: 503,
                    statusText: 'Service Unavailable'
                })
            );

            // Act
            const result = await sendEmail({
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Test',
                react: mockReact,
                attribution: TEST_ATTRIBUTION
            });

            // Assert
            expect(result.success).toBe(false);
            expect(result.error).toBe('503 Service Unavailable');
            expect(result.errorCode).toBe('provider_rejected');
        });

        it('should handle thrown network errors', async () => {
            // Arrange
            fetchMock.mockRejectedValue(new Error('Network timeout'));

            // Act
            const result = await sendEmail({
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Test',
                react: mockReact,
                attribution: TEST_ATTRIBUTION
            });

            // Assert
            expect(result.success).toBe(false);
            expect(result.error).toBe('Network timeout');
            expect(result.errorCode).toBe('unknown');
        });

        it('should handle non-Error exceptions', async () => {
            // Arrange
            fetchMock.mockRejectedValue('String error');

            // Act
            const result = await sendEmail({
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Test',
                react: mockReact,
                attribution: TEST_ATTRIBUTION
            });

            // Assert
            expect(result.success).toBe(false);
            expect(result.error).toBe('Unknown error');
        });

        it('should return a clear timeout error instead of hanging when the provider never responds', async () => {
            // Arrange — simulate AbortSignal.timeout() firing: fetch rejects with a
            // DOMException named 'TimeoutError', which is what Node's fetch/undici
            // implementation throws when the passed `signal` aborts.
            fetchMock.mockRejectedValue(
                new DOMException('The operation was aborted', 'TimeoutError')
            );

            // Act
            const result = await sendEmail({
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Test',
                react: mockReact,
                attribution: TEST_ATTRIBUTION
            });

            // Assert
            expect(result.success).toBe(false);
            expect(result.error).toBe('Email send timed out after 10000ms');
            expect(result.errorCode).toBe('provider_timeout');
            expect(result.timedOut).toBe(true);
        });

        it('should use a 30 second timeout and report it for sends with attachments', async () => {
            // Arrange
            const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
            fetchMock.mockRejectedValue(
                new DOMException('The operation was aborted', 'AbortError')
            );

            // Act
            const result = await sendEmail({
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Test',
                react: mockReact,
                attribution: TEST_ATTRIBUTION,
                attachments: [
                    {
                        filename: 'proposal.pdf',
                        content: new Uint8Array([1]),
                        contentType: 'application/pdf'
                    }
                ]
            });

            // Assert
            expect(timeoutSpy).toHaveBeenCalledWith(30_000);
            expect(result).toEqual({
                success: false,
                error: 'Email send timed out after 30000ms',
                failure: 'uncertain',
                errorCode: 'provider_timeout',
                timedOut: true
            });
        });

        it('should pass an AbortSignal to fetch so the call is bounded by a timeout', async () => {
            // Arrange
            fetchMock.mockResolvedValue(jsonResponse({ messageId: '<msg@brevo>' }));

            // Act
            await sendEmail({
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Test',
                react: mockReact,
                attribution: TEST_ATTRIBUTION
            });

            // Assert
            const [, init] = fetchMock.mock.calls[0] ?? [];
            expect((init as RequestInit).signal).toBeInstanceOf(AbortSignal);
        });

        it('should keep the normal send timeout at 10 seconds', async () => {
            // Arrange
            const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');
            fetchMock.mockResolvedValue(jsonResponse({ messageId: '<msg@brevo>' }));

            // Act
            await sendEmail({
                client: TEST_CLIENT,
                to: 'test@example.com',
                subject: 'Test',
                react: mockReact,
                attribution: TEST_ATTRIBUTION
            });

            // Assert
            expect(timeoutSpy).toHaveBeenCalledWith(10_000);
        });
    });
});
