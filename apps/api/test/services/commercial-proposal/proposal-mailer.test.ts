/**
 * HOS-3319: the proposal mailer hands the version to the direct email service and
 * keeps the reason of its refusals. The whole path runs in
 * `test/integration/commercial-proposals/send.integration.test.ts`.
 */
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core/types';
import { describe, expect, it, vi } from 'vitest';
import { createProposalMailer } from '../../../src/services/commercial-proposal/proposal-mailer';

// The shared mock has no direct email models; building them opens no connection.
vi.mock('@repo/db', () => vi.importActual('@repo/db'));

const actor = { id: 'staff', roles: [], permissions: [] } as never;
const email = {
    to: 'ana@example.com',
    subject: 'Tu propuesta',
    bodyJson: { type: 'doc' as const, content: [] },
    locale: 'es' as const,
    attachment: { filename: 'a.pdf', content: new Uint8Array(1), contentType: 'application/pdf' },
    idempotencyKey: 'key'
};

describe('createProposalMailer', () => {
    it('sends as the session admin, linked to the version', async () => {
        const sent = { status: 'sent' as const, error: null };
        const sendWithAttachment = vi.fn(async () => ({ data: sent }));
        const mailer = createProposalMailer({ getMessageService: () => ({ sendWithAttachment }) });

        const result = await mailer.send({ actor, versionId: 'version', ...email });

        expect(result).toBe(sent);
        expect(sendWithAttachment).toHaveBeenCalledWith(actor, {
            ...email,
            commercialProposalVersionId: 'version'
        });
    });

    it('throws the refusal of the direct email service as it came', async () => {
        const error = new ServiceError(
            ServiceErrorCode.SERVICE_UNAVAILABLE,
            'not configured',
            undefined,
            'DIRECT_EMAIL_NOT_CONFIGURED'
        );
        const mailer = createProposalMailer({
            getMessageService: () => ({ sendWithAttachment: async () => ({ error }) })
        });

        await expect(mailer.send({ actor, versionId: 'version', ...email })).rejects.toBe(error);
    });
});
