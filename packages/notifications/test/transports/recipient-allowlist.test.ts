/**
 * HOS-2751: the recipient allowlist at the two notifications send paths
 * (single transport and batch) and in the outbox sender.
 */
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@react-email/render', () => ({
    render: vi.fn().mockResolvedValue('<html><body>rendered</body></html>')
}));

import { OUTBOX_LAST_ERROR_MARKERS } from '../../src/services/outbox/email-outbox-delivery.service';
import { sendBatch } from '../../src/transports/email/brevo-batch';
import { BrevoEmailTransport } from '../../src/transports/email/resend-transport';
import { harness, row, run } from '../services/outbox/outbox-batch.harness';

const ATTRIBUTION = {
    medium: 'transactional',
    templateKey: 'notification.payment_success'
} as const;

function okResponse(body: unknown): Response {
    return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' }
    });
}

describe('BrevoEmailTransport recipient allowlist', () => {
    let fetchMock: ReturnType<typeof vi.fn>;
    const transport = (allowlist?: string) =>
        new BrevoEmailTransport(
            {
                apiKey: 'k',
                baseUrl: 'https://api.test/v3',
                ...(allowlist === undefined ? {} : { recipientAllowlist: allowlist })
            },
            { fromEmail: 'noreply@example.com', fromName: 'Hospeda' }
        );
    const input = (to: string) => ({
        to,
        subject: 's',
        react: {} as ReactElement,
        attribution: ATTRIBUTION
    });

    beforeEach(() => {
        fetchMock = vi.fn(async () => okResponse({ messageId: 'abc' }));
        vi.stubGlobal('fetch', fetchMock);
    });
    afterEach(() => vi.unstubAllGlobals());

    it('returns a skipped outcome and never calls the provider for a refused recipient', async () => {
        // Act
        const result = await transport('@hospeda.com.ar').send(input('a@local.test'));

        // Assert
        expect(result).toEqual({ skipped: true, reason: 'recipient_not_allowlisted' });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('sends to an allowed recipient', async () => {
        // Act
        const result = await transport('@hospeda.com.ar').send(input('A@Hospeda.com.ar'));

        // Assert
        expect(result).toEqual({ messageId: 'abc' });
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('passes through with no allowlist', async () => {
        // Act
        const result = await transport().send(input('a@local.test'));

        // Assert
        expect(result).toEqual({ messageId: 'abc' });
    });
});

describe('sendBatch recipient allowlist', () => {
    const version = (email: string) => ({
        to: { email },
        subject: 's',
        htmlContent: '<p>x</p>'
    });
    const payload = (emails: string[]) => ({
        sender: { email: 'noreply@hospeda.com.ar', name: 'Hospeda' },
        subject: 's',
        htmlContent: '<p>x</p>',
        messageVersions: emails.map(version)
    });
    let fetchMock: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        fetchMock = vi.fn(async () => okResponse({ messageIds: ['id-1'] }));
        vi.stubGlobal('fetch', fetchMock);
    });
    afterEach(() => vi.unstubAllGlobals());

    it('makes no provider call when every recipient is refused', async () => {
        // Act
        const result = await sendBatch({
            payload: payload(['a@local.test', 'b@local.test']),
            apiKey: 'k',
            recipientAllowlist: '@hospeda.com.ar'
        });

        // Assert
        expect(fetchMock).not.toHaveBeenCalled();
        expect(result.messageIds).toEqual([
            { email: 'a@local.test', skipped: true },
            { email: 'b@local.test', skipped: true }
        ]);
    });

    it('sends only allowed recipients and keeps one outcome per input, in order', async () => {
        // Act
        const result = await sendBatch({
            payload: payload(['a@local.test', 'b@hospeda.com.ar']),
            apiKey: 'k',
            recipientAllowlist: '@hospeda.com.ar'
        });

        // Assert
        const sent = JSON.parse(fetchMock.mock.calls[0]?.[1].body as string);
        expect(sent.messageVersions).toHaveLength(1);
        expect(result.messageIds).toEqual([
            { email: 'a@local.test', skipped: true },
            { email: 'b@hospeda.com.ar', messageId: 'id-1' }
        ]);
    });
});

describe('outbox sender and a skipped send', () => {
    it('closes the row as suppressed: no markSent, no retry, no escalation, one record', async () => {
        // Arrange
        const h = harness([row()]);
        h.send.mockResolvedValueOnce({
            skipped: true,
            reason: 'recipient_not_allowlisted'
        } as never);

        // Act
        const result = await run(h);

        // Assert
        expect(h.outbox.markSent).not.toHaveBeenCalled();
        expect(h.outbox.markFailed).toHaveBeenCalledWith(
            expect.objectContaining({
                marker: OUTBOX_LAST_ERROR_MARKERS.RECIPIENT_NOT_ALLOWLISTED
            })
        );
        expect(h.outbox.recordFailure).not.toHaveBeenCalled();
        expect(h.retries).toHaveLength(0);
        expect(h.escalations).toHaveLength(0);
        expect(h.records).toHaveLength(1);
        expect(h.records[0]).toMatchObject({ status: 'suppressed' });
        expect(result.suppressed).toBe(1);
        expect(result.sent).toBe(0);
        expect(result.retried).toBe(0);
    });
});
