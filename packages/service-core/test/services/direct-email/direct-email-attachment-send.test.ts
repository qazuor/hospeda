import { PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DirectEmailMailerPort } from '../../../src/services/direct-email/direct-email.ports.js';
import {
    DirectEmailMessageService,
    findProposalSendReplay
} from '../../../src/services/direct-email/index.js';
import type { Actor } from '../../../src/types/index.js';
import { setLogger } from '../../../src/utils/logging.js';
import { serviceLogger } from '../../../src/utils/service-logger.js';

const VERSION_ID = '22222222-2222-4222-8222-222222222222';
const KEY = '33333333-3333-4333-8333-333333333333';
const BODY = {
    type: 'doc' as const,
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hola' }] }]
};

const buildActor = (permissions: PermissionEnum[]): Actor => ({
    id: '11111111-1111-4111-8111-111111111111',
    roles: [RoleEnum.ADMIN],
    permissions,
    name: 'Laura Vega',
    email: 'Laura@Hospeda.com.ar'
});

const PROPOSER = buildActor([PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]);

const ATTACHMENT = {
    filename: 'hospeda-propuesta-0042-v2.pdf',
    content: new Uint8Array([1, 2, 3]),
    contentType: 'application/pdf'
};

const request = {
    to: 'a@example.com',
    subject: 'Propuesta',
    bodyJson: BODY,
    locale: 'es' as const,
    attachment: ATTACHMENT,
    idempotencyKey: KEY,
    commercialProposalVersionId: VERSION_ID
};

const buildMailer = (send: DirectEmailMailerPort['send']) => {
    const sendFn = vi.fn(send);
    const mailer: DirectEmailMailerPort = {
        send: sendFn,
        renderHtml: vi.fn(async () => '<html>preview</html>')
    };
    return { mailer, sendFn };
};

const buildModels = (suppressed: string[] = []) => {
    const messageModel = {
        findByIdempotencyKey: vi.fn(async (): Promise<Record<string, unknown> | null> => null)
    };
    const recipientModel = {
        create: vi.fn(async (data: Record<string, unknown>) => data),
        update: vi.fn(async () => null),
        findByMessageId: vi.fn(async (): Promise<Record<string, unknown>[]> => [])
    };
    const suppressionModel = {
        findSuppressedEmails: vi.fn(async (emails: string[]) =>
            emails.filter((email) => suppressed.includes(email))
        )
    };
    const sendsModel = {
        insertProposalMessage: vi.fn(async () => 'msg-1')
    };
    return { messageModel, recipientModel, suppressionModel, sendsModel };
};

const buildService = (input: {
    mailer?: DirectEmailMailerPort;
    suppressed?: string[];
    resolveFromEmail?: () => string;
}) => {
    const models = buildModels(input.suppressed);
    const service = new DirectEmailMessageService(
        {},
        {
            ...(input.mailer ? { mailer: input.mailer } : {}),
            resolveFromEmail: input.resolveFromEmail ?? (() => 'contacto@comercial.hospeda.com.ar'),
            siteUrl: 'https://hospeda.com.ar',
            messageModel: models.messageModel as never,
            recipientModel: models.recipientModel as never,
            suppressionModel: models.suppressionModel as never,
            sendsModel: models.sendsModel as never
        }
    );
    return { service, ...models };
};

const storedMessage = (overrides: Record<string, unknown> = {}) => ({
    id: 'msg-old',
    sentBy: PROPOSER.id,
    commercialProposalVersionId: VERSION_ID,
    subject: request.subject,
    bodyJson: BODY,
    ...overrides
});

afterEach(() => {
    setLogger(serviceLogger);
});

describe('DirectEmailMessageService.sendWithAttachment', () => {
    it('sends one email with the attachment, From, Reply-To and locale', async () => {
        const { mailer, sendFn } = buildMailer(async () => ({ success: true, messageId: '<id>' }));
        const { service, sendsModel, recipientModel } = buildService({ mailer });

        const result = await service.sendWithAttachment(PROPOSER, request);

        expect(result.error).toBeUndefined();
        expect(result.data).toEqual({ status: 'sent', error: null });
        expect(sendFn).toHaveBeenCalledTimes(1);
        const input = sendFn.mock.calls[0]?.[0];
        expect(input).toMatchObject({
            to: 'a@example.com',
            subject: 'Propuesta',
            fromEmail: 'contacto@comercial.hospeda.com.ar',
            fromName: 'Laura de Hospeda',
            replyTo: 'laura@hospeda.com.ar',
            isTest: false,
            locale: 'es',
            attachments: [ATTACHMENT]
        });
        expect(sendsModel.insertProposalMessage).toHaveBeenCalledWith({
            values: expect.objectContaining({
                subject: 'Propuesta',
                sentBy: PROPOSER.id,
                commercialProposalVersionId: VERSION_ID,
                idempotencyKey: KEY
            }),
            tx: undefined
        });
        expect(recipientModel.update).toHaveBeenCalledWith(
            expect.any(Object),
            expect.objectContaining({ status: 'sent', providerMessageId: '<id>' }),
            undefined
        );
    });

    it('replays the stored result and sends nothing when the key was already used', async () => {
        const { mailer, sendFn } = buildMailer(async () => ({ success: true }));
        const { service, messageModel, recipientModel, sendsModel } = buildService({ mailer });
        messageModel.findByIdempotencyKey.mockResolvedValue(storedMessage());
        recipientModel.findByMessageId.mockResolvedValue([
            {
                email: 'a@example.com',
                status: 'sent',
                errorMessage: null,
                providerMessageId: '<id>'
            }
        ]);

        const result = await service.sendWithAttachment(PROPOSER, request);

        expect(result.data).toEqual({ status: 'sent', error: null });
        expect(sendFn).not.toHaveBeenCalled();
        expect(sendsModel.insertProposalMessage).not.toHaveBeenCalled();
    });

    it('replays a key used with the same message whose recipient row is still pending as unknown', async () => {
        const { mailer, sendFn } = buildMailer(async () => ({ success: true }));
        const { service, messageModel, recipientModel } = buildService({ mailer });
        messageModel.findByIdempotencyKey.mockResolvedValue(storedMessage());
        recipientModel.findByMessageId.mockResolvedValue([
            { email: 'a@example.com', status: 'failed', errorMessage: 'pending' }
        ]);

        const result = await service.sendWithAttachment(PROPOSER, request);

        expect(result.data).toEqual({ status: 'unknown', error: null });
        expect(sendFn).not.toHaveBeenCalled();
    });

    it.each([
        ['another admin', storedMessage({ sentBy: 'someone-else' })],
        [
            'another version',
            storedMessage({ commercialProposalVersionId: '44444444-4444-4444-8444-444444444444' })
        ],
        ['another subject', storedMessage({ subject: 'Otra' })],
        ['another message', storedMessage({ bodyJson: { type: 'doc', content: [] } })],
        ['another recipient', storedMessage()],
        ['a direct email message', storedMessage({ commercialProposalVersionId: null })]
    ])('refuses the same key with %s as PROPOSAL_SEND_KEY_CONFLICT', async (_label, existing) => {
        const { mailer, sendFn } = buildMailer(async () => ({ success: true }));
        const { service, messageModel, recipientModel } = buildService({ mailer });
        messageModel.findByIdempotencyKey.mockResolvedValue(existing);
        if (_label === 'another recipient') {
            recipientModel.findByMessageId.mockResolvedValue([
                { email: 'other@example.com', status: 'sent', errorMessage: null }
            ]);
        }

        const result = await service.sendWithAttachment(PROPOSER, request);

        expect(result.error?.reason).toBe('PROPOSAL_SEND_KEY_CONFLICT');
        expect(sendFn).not.toHaveBeenCalled();
    });

    it('reports a provider rejection as failed with its text', async () => {
        const { mailer, sendFn } = buildMailer(async () => ({
            success: false,
            error: 'mailbox rejected',
            failure: 'rejected'
        }));
        const { service, recipientModel } = buildService({ mailer });

        const result = await service.sendWithAttachment(PROPOSER, request);

        expect(result.data).toEqual({ status: 'failed', error: 'mailbox rejected' });
        expect(sendFn).toHaveBeenCalledTimes(1);
        expect(recipientModel.update).toHaveBeenCalledWith(
            expect.any(Object),
            expect.objectContaining({ status: 'failed', errorMessage: 'mailbox rejected' }),
            undefined
        );
    });

    it('reports an error thrown while building the email as failed (nothing left)', async () => {
        const { mailer } = buildMailer(async () => {
            throw new Error('render broke');
        });
        const { service, recipientModel } = buildService({ mailer });

        const result = await service.sendWithAttachment(PROPOSER, request);

        expect(result.data).toEqual({ status: 'failed', error: 'render broke' });
        expect(recipientModel.update).toHaveBeenCalledWith(
            expect.any(Object),
            expect.objectContaining({ status: 'failed', errorMessage: 'render broke' }),
            undefined
        );
    });

    it('reports a rate limit as failed: the provider did not take the email', async () => {
        const { mailer } = buildMailer(async () => ({
            success: false,
            error: 'slow down',
            failure: 'rate_limited'
        }));
        const { service } = buildService({ mailer });

        const result = await service.sendWithAttachment(PROPOSER, request);

        expect(result.data).toEqual({ status: 'failed', error: 'slow down' });
    });

    it.each([
        ['a 5xx or connection failure', { failure: 'uncertain' as const }],
        ['a failure the mailer does not classify', {}]
    ])('reports %s as unknown, leaving the pending row', async (_label, known) => {
        const { mailer, sendFn } = buildMailer(async () => ({
            success: false,
            error: '504 Gateway Timeout',
            ...known
        }));
        const { service, recipientModel } = buildService({ mailer });

        const result = await service.sendWithAttachment(PROPOSER, request);

        expect(result.data).toEqual({ status: 'unknown', error: null });
        expect(sendFn).toHaveBeenCalledTimes(1);
        // The reserved pending row stays: never recorded as failed (AC-3.9).
        expect(recipientModel.update).not.toHaveBeenCalled();
    });

    it('does not call the mailer for a suppressed address and reports suppressed', async () => {
        const { mailer, sendFn } = buildMailer(async () => ({ success: true }));
        const { service, recipientModel } = buildService({ mailer, suppressed: ['a@example.com'] });

        const result = await service.sendWithAttachment(PROPOSER, request);

        expect(result.data).toEqual({ status: 'suppressed', error: null });
        expect(sendFn).not.toHaveBeenCalled();
        expect(recipientModel.create).toHaveBeenCalledWith(
            expect.objectContaining({ email: 'a@example.com', status: 'suppressed' }),
            undefined
        );
    });

    it('reports a non-production allowlist skip as skipped, stored as recipient_not_allowlisted', async () => {
        const { mailer, sendFn } = buildMailer(async () => ({ success: true, skipped: true }));
        const { service, recipientModel } = buildService({ mailer });

        const result = await service.sendWithAttachment(PROPOSER, request);

        expect(result.data).toEqual({ status: 'skipped', error: null });
        expect(sendFn).toHaveBeenCalledTimes(1);
        expect(recipientModel.update).toHaveBeenCalledWith(
            expect.any(Object),
            expect.objectContaining({
                status: 'failed',
                errorMessage: 'recipient_not_allowlisted'
            }),
            undefined
        );
    });

    it('leaves the pending row and reports unknown when the provider call times out', async () => {
        const { mailer, sendFn } = buildMailer(async () => ({ success: true, timedOut: true }));
        const { service, recipientModel } = buildService({ mailer });

        const result = await service.sendWithAttachment(PROPOSER, request);

        expect(result.data).toEqual({ status: 'unknown', error: null });
        expect(sendFn).toHaveBeenCalledTimes(1);
        // The reserved pending row stays: never recorded as failed.
        expect(recipientModel.update).not.toHaveBeenCalled();
    });

    it('replays a key whose message has no recipient row yet as unknown', async () => {
        const { mailer, sendFn } = buildMailer(async () => ({ success: true }));
        const { service, messageModel, recipientModel } = buildService({ mailer });
        messageModel.findByIdempotencyKey.mockResolvedValue(storedMessage());
        recipientModel.findByMessageId.mockResolvedValue([]);

        const result = await service.sendWithAttachment(PROPOSER, request);

        expect(result.data).toEqual({ status: 'unknown', error: null });
        expect(sendFn).not.toHaveBeenCalled();
    });

    it('records sentAt when the provider accepted', async () => {
        const { mailer } = buildMailer(async () => ({ success: true, messageId: '<id>' }));
        const { service, recipientModel } = buildService({ mailer });

        await service.sendWithAttachment(PROPOSER, request);

        expect(recipientModel.update).toHaveBeenCalledWith(
            expect.any(Object),
            expect.objectContaining({ status: 'sent', sentAt: expect.any(Date) }),
            undefined
        );
    });

    it('still reports sent when recording the recipient fails (the mail left)', async () => {
        const { mailer, sendFn } = buildMailer(async () => ({ success: true, messageId: '<id>' }));
        const { service, recipientModel } = buildService({ mailer });
        recipientModel.update.mockRejectedValue(new Error('db gone'));

        const result = await service.sendWithAttachment(PROPOSER, request);

        expect(result.data).toEqual({ status: 'sent', error: null });
        expect(sendFn).toHaveBeenCalledTimes(1);
    });

    it('never calls the mailer when the recipient row could not be reserved', async () => {
        const { mailer, sendFn } = buildMailer(async () => ({ success: true }));
        const { service, recipientModel } = buildService({ mailer });
        recipientModel.create.mockRejectedValue(new Error('reserve failed'));

        const result = await service.sendWithAttachment(PROPOSER, request);

        expect(result.data).toEqual({ status: 'failed', error: 'record_failed' });
        expect(sendFn).not.toHaveBeenCalled();
    });

    it('replays a delivered, opened or bounced recipient as sent', async () => {
        const { mailer, sendFn } = buildMailer(async () => ({ success: true }));
        const { service, messageModel, recipientModel } = buildService({ mailer });
        messageModel.findByIdempotencyKey.mockResolvedValue(storedMessage());
        for (const status of ['delivered', 'opened', 'bounced']) {
            recipientModel.findByMessageId.mockResolvedValue([
                { email: 'a@example.com', status, errorMessage: null }
            ]);

            const result = await service.sendWithAttachment(PROPOSER, request);

            expect(result.data).toEqual({ status: 'sent', error: null });
        }
        expect(sendFn).not.toHaveBeenCalled();
    });

    it('replays a failed recipient keeping its provider text', async () => {
        const { mailer, sendFn } = buildMailer(async () => ({ success: true }));
        const { service, messageModel, recipientModel } = buildService({ mailer });
        messageModel.findByIdempotencyKey.mockResolvedValue(storedMessage());
        recipientModel.findByMessageId.mockResolvedValue([
            { email: 'a@example.com', status: 'failed', errorMessage: 'mailbox rejected' }
        ]);

        const result = await service.sendWithAttachment(PROPOSER, request);

        expect(result.data).toEqual({ status: 'failed', error: 'mailbox rejected' });
        expect(sendFn).not.toHaveBeenCalled();
    });

    it('replays a suppressed recipient as suppressed', async () => {
        const { mailer, sendFn } = buildMailer(async () => ({ success: true }));
        const { service, messageModel, recipientModel } = buildService({ mailer });
        messageModel.findByIdempotencyKey.mockResolvedValue(storedMessage());
        recipientModel.findByMessageId.mockResolvedValue([
            { email: 'a@example.com', status: 'suppressed', errorMessage: null }
        ]);

        const result = await service.sendWithAttachment(PROPOSER, request);

        expect(result.data).toEqual({ status: 'suppressed', error: null });
        expect(sendFn).not.toHaveBeenCalled();
    });

    it('replays a skipped recipient (allowlist marker) as skipped', async () => {
        const { mailer, sendFn } = buildMailer(async () => ({ success: true }));
        const { service, messageModel, recipientModel } = buildService({ mailer });
        messageModel.findByIdempotencyKey.mockResolvedValue(storedMessage());
        recipientModel.findByMessageId.mockResolvedValue([
            {
                email: 'a@example.com',
                status: 'failed',
                errorMessage: 'recipient_not_allowlisted'
            }
        ]);

        const result = await service.sendWithAttachment(PROPOSER, request);

        expect(result.data).toEqual({ status: 'skipped', error: null });
        expect(sendFn).not.toHaveBeenCalled();
    });

    it('logs only ids, never the subject, body or recipient (A28)', async () => {
        const logged: unknown[] = [];
        setLogger(
            new Proxy(serviceLogger, {
                get:
                    () =>
                    (...args: unknown[]) =>
                        logged.push(args)
            })
        );
        const { mailer } = buildMailer(async () => ({
            success: false,
            failure: 'rejected',
            error: 'mailbox of Zulema is full'
        }));
        const { service } = buildService({ mailer });

        const result = await service.sendWithAttachment(PROPOSER, request);

        // The caller gets the provider's text; the log does not.
        expect(result.data).toEqual({ status: 'failed', error: 'mailbox of Zulema is full' });
        const text = JSON.stringify(logged);
        expect(text).toContain(VERSION_ID);
        expect(text).toContain(KEY);
        expect(text).not.toContain('Propuesta');
        expect(text).not.toContain('a@example.com');
        expect(text).not.toMatch(/Hola/);
        expect(text).not.toContain('Zulema');
    });

    it('links the opt-out page in the language of the proposal, as the preview does', async () => {
        const { mailer, sendFn } = buildMailer(async () => ({ success: true }));
        const { service } = buildService({ mailer });

        await service.sendWithAttachment(PROPOSER, { ...request, locale: 'pt' });

        expect(sendFn.mock.calls[0]?.[0].optOutUrl).toContain('/pt/correos/baja/');
    });

    it('is forbidden without COMMERCIAL_PROPOSAL_MANAGE', async () => {
        const { mailer, sendFn } = buildMailer(async () => ({ success: true }));
        const { service, sendsModel } = buildService({ mailer });
        const directEmailSender = buildActor([PermissionEnum.DIRECT_EMAIL_SEND]);

        const result = await service.sendWithAttachment(directEmailSender, request);

        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(sendFn).not.toHaveBeenCalled();
        expect(sendsModel.insertProposalMessage).not.toHaveBeenCalled();
    });

    it('answers SERVICE_UNAVAILABLE when no mailer is configured', async () => {
        const { service } = buildService({});

        const result = await service.sendWithAttachment(PROPOSER, request);

        expect(result.error?.code).toBe(ServiceErrorCode.SERVICE_UNAVAILABLE);
    });
});

describe('findProposalSendReplay', () => {
    const messageModel = {
        findByIdempotencyKey: vi.fn(async (): Promise<Record<string, unknown> | null> => null)
    };
    const recipientModel = {
        findByMessageId: vi.fn(async (): Promise<Record<string, unknown>[]> => [])
    };

    it('replays a message whose body was stored with a different jsonb key order', async () => {
        messageModel.findByIdempotencyKey.mockResolvedValue({
            id: 'msg-old',
            sentBy: PROPOSER.id,
            commercialProposalVersionId: VERSION_ID,
            subject: request.subject,
            bodyJson: {
                type: 'doc',
                content: [{ type: 'paragraph', content: [{ text: 'Hola', type: 'text' }] }]
            }
        });
        recipientModel.findByMessageId.mockResolvedValue([
            { email: 'a@example.com', status: 'sent', errorMessage: null }
        ]);

        const result = await findProposalSendReplay({
            messageModel: messageModel as never,
            recipientModel: recipientModel as never,
            idempotencyKey: KEY,
            actorId: PROPOSER.id,
            versionId: VERSION_ID,
            to: 'a@example.com',
            subject: request.subject,
            bodyJson: BODY,
            tx: undefined
        });

        expect(result).toEqual({ status: 'sent', error: null });
    });
});
