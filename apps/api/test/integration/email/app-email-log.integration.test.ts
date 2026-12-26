/**
 * HOS-3773 (AC-F7b-1.6): the `notification_log` rows `sendAppEmail` leaves, read back
 * whole from a real PostgreSQL. Only the provider's HTTP answer is faked.
 */
import { getDb, notificationLog } from '@repo/db';
import { createElement } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendAppEmail } from '../../../src/utils/email-sender';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';

const ONE_TIME_CODE = 'one-time-code-in-the-link';
const LINK = `https://hospeda.test/es/auth/reset?code=${ONE_TIME_CODE}`;

const fetchMock = vi.fn();

function send(to: string | readonly string[]) {
    return sendAppEmail({
        client: { apiKey: 'k', baseUrl: 'https://brevo.test/v3', recipientAllowlist: '' },
        to,
        subject: 'Restablecé tu contraseña',
        react: createElement('a', { href: LINK }, LINK),
        attribution: { medium: 'transactional', templateKey: 'auth.reset-password' }
    });
}

describe('sendAppEmail rows (HOS-3773)', () => {
    beforeAll(async () => {
        await testDb.setup();
        validateApiEnv();
    });
    beforeEach(async () => {
        await testDb.clean();
        fetchMock.mockReset();
        vi.stubGlobal('fetch', fetchMock);
    });
    afterEach(() => {
        vi.unstubAllGlobals();
    });
    afterAll(async () => testDb.teardown());

    it('leaves one row per recipient of an accepted mail', async () => {
        fetchMock.mockResolvedValue(
            new Response(JSON.stringify({ messageId: '<m@brevo>' }), { status: 201 })
        );

        await send(['ana@example.com', 'beto@example.com']);

        const rows = await getDb().select().from(notificationLog);
        expect(rows.map((row) => row.recipient).sort()).toEqual([
            'ana@example.com',
            'beto@example.com'
        ]);
        for (const row of rows) {
            expect(row).toMatchObject({
                type: 'auth.reset-password',
                templateId: 'auth.reset-password',
                channel: 'email',
                status: 'sent',
                errorMessage: null,
                metadata: { source: 'app_email', messageId: '<m@brevo>' }
            });
            expect(row.sentAt).toBeInstanceOf(Date);
        }
        expect(JSON.stringify(rows)).not.toContain(ONE_TIME_CODE);
        expect(JSON.stringify(rows)).not.toContain('http');
    });

    it('leaves a failed row without the link the provider echoed', async () => {
        fetchMock.mockResolvedValue(
            new Response(JSON.stringify({ message: `invalid link ${LINK}` }), { status: 400 })
        );

        await send('ana@example.com');

        const rows = await getDb().select().from(notificationLog);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            status: 'failed',
            errorMessage: 'provider_rejected',
            sentAt: null,
            metadata: { source: 'app_email', messageId: null }
        });
        expect(JSON.stringify(rows)).not.toContain(ONE_TIME_CODE);
        expect(JSON.stringify(rows)).not.toContain('http');
    });
});
