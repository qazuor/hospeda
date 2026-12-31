/**
 * HOS-3822 (AC-F7b-16.3, 16.4, 16.6) and HOS-3835 (AC-F7b-16.8): confirming a group send and
 * reading its progress, over a fake audience and a fake store. The frozen rows and the races are proved against PostgreSQL in
 * `test/integration/services/direct-email-group-concurrency.test.ts`.
 */
import type { CreateDirectEmailGroupSendInput, DirectEmailSendIdentity } from '@repo/db';
import {
    DIRECT_EMAIL_GROUP_MAX_RECIPIENTS,
    DirectEmailAudienceChangedDetailsSchema,
    PermissionEnum,
    RoleEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import {
    type DirectEmailAudience,
    DirectEmailAudienceService
} from '../../../src/services/direct-email/direct-email-audience.service.js';
import { DirectEmailGroupService } from '../../../src/services/direct-email/direct-email-group.service.js';
import type { Actor } from '../../../src/types/index.js';
import { setLogger } from '../../../src/utils/logging.js';
import { serviceLogger } from '../../../src/utils/service-logger.js';

const NOW = new Date('2026-12-20T12:00:00.000Z');
const SEGMENT = 'accommodation_published' as const;
const KEY = '33333333-3333-4333-8333-333333333333';
const BODY = {
    type: 'doc' as const,
    content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Texto privado' }] }]
};
const SENDER: Actor = {
    id: '11111111-1111-4111-8111-111111111111',
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.DIRECT_EMAIL_SEND],
    name: 'Laura Vega',
    email: ' Laura@Hospeda.com.ar '
};

/** The audience the real rules give for people `ids`. */
function audienceOf(ids: readonly number[]): Promise<DirectEmailAudience> {
    const people = ids.map((n) => ({
        userId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
        email: `p${n}@example.com`,
        deleted: false,
        banned: false,
        internal: false,
        verified: true,
        optedOut: false,
        bounced: false,
        recentlyMailed: false
    }));
    return new DirectEmailAudienceService(
        {},
        {
            fingerprintAddress: ({ address }) => address,
            segmentModel: { findUserIds: async () => people.map(({ userId }) => userId) } as never,
            audienceModel: {
                findCandidates: async () => people,
                findBouncedFingerprints: async () => new Set()
            } as never
        }
    ).resolveAudience({ segment: SEGMENT, now: NOW });
}

const range = (length: number) => Array.from({ length }, (_, i) => i + 1);

const uniqueViolation = (constraint: string) =>
    new Error('failed', { cause: { code: '23505', constraint } });

async function build(input: {
    readonly people: readonly number[];
    /** What each look at the key finds; the last one repeats. */
    readonly stored?: readonly (DirectEmailSendIdentity | null)[];
    readonly createError?: Error;
}) {
    const audience = await audienceOf(input.people);
    const looks = [...(input.stored ?? [null])];
    const resolveAudience = vi.fn(async () => audience);
    const messageModel = {
        findSendIdentity: vi.fn(async () => (looks.length > 1 ? looks.shift() : looks[0]) ?? null),
        createGroupSend: vi.fn(async (_input: CreateDirectEmailGroupSendInput) => {
            if (input.createError) throw input.createError;
            return { id: 'new-message' };
        })
    };
    const service = new DirectEmailGroupService(
        {},
        {
            audienceService: { resolveAudience },
            resolveFromEmail: () => 'contacto@example.com',
            now: () => NOW,
            messageModel: messageModel as never
        }
    );
    return { service, messageModel, resolveAudience, audience };
}

/** The confirmation of somebody whose preview showed people `ids`. */
async function confirm(ids: readonly number[]) {
    return {
        segment: SEGMENT,
        subject: 'Asunto',
        bodyJson: BODY,
        expectedCount: ids.length,
        audienceRevision: (await audienceOf(ids)).revision,
        idempotencyKey: KEY
    };
}

const storedSend = (overrides: Partial<DirectEmailSendIdentity> = {}): DirectEmailSendIdentity => ({
    id: 'stored-message',
    sentBy: SENDER.id,
    subject: 'Asunto',
    bodyJson: BODY,
    segmentKey: SEGMENT,
    audienceTotal: 7,
    ...overrides
});

describe('DirectEmailGroupService.enqueue', () => {
    it('freezes everybody of the preview, each with their own token, and who sends it', async () => {
        const { service, messageModel, resolveAudience } = await build({ people: [1, 2, 3] });

        const { data } = await service.enqueue(SENDER, await confirm([1, 2, 3]));

        expect(data).toEqual({ messageId: 'new-message', total: 3, isReplay: false });
        expect(resolveAudience).toHaveBeenCalledWith({ segment: SEGMENT, now: NOW, tx: undefined });
        const created = messageModel.createGroupSend.mock.calls[0]?.[0];
        expect(created?.message).toEqual({
            subject: 'Asunto',
            bodyJson: BODY,
            templateId: null,
            sentBy: SENDER.id,
            fromEmail: 'contacto@example.com',
            fromName: 'Laura de Hospeda',
            replyToEmail: 'laura@hospeda.com.ar',
            idempotencyKey: KEY,
            segmentKey: SEGMENT
        });
        expect(created?.recipients.map(({ email }) => email)).toEqual([
            'p1@example.com',
            'p2@example.com',
            'p3@example.com'
        ]);
        const tokens = created?.recipients.map(({ optOutToken }) => optOutToken) ?? [];
        expect(new Set(tokens).size).toBe(3);
        for (const token of tokens) expect(token).toMatch(/^[\w-]{43}$/);
    });

    it.each([
        ['one person replaced by another', [1, 3], [1, 2]],
        ['one person more', [1, 2, 3], [1, 2]]
    ])('answers 409 with the new numbers and writes nothing: %s', async (_case, now, seen) => {
        const { service, messageModel, audience } = await build({ people: now });

        const { error } = await service.enqueue(SENDER, await confirm(seen));

        expect(error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(error?.reason).toBe('DIRECT_EMAIL_AUDIENCE_CHANGED');
        expect(DirectEmailAudienceChangedDetailsSchema.strict().parse(error?.details)).toEqual({
            recipientCount: now.length,
            excluded: audience.excluded,
            audienceRevision: audience.revision
        });
        expect(JSON.stringify(error?.details)).not.toContain('@');
        expect(messageModel.createGroupSend).not.toHaveBeenCalled();
    });

    it('refuses a wrong typed count even when the list is the same', async () => {
        const { service, messageModel } = await build({ people: [1, 2] });

        const { error } = await service.enqueue(SENDER, {
            ...(await confirm([1, 2])),
            expectedCount: 3
        });

        expect(error?.reason).toBe('DIRECT_EMAIL_AUDIENCE_CHANGED');
        expect(messageModel.createGroupSend).not.toHaveBeenCalled();
    });

    it('refuses an empty group and one over the limit, whatever the preview said', async () => {
        const empty = await build({ people: [] });
        const large = await build({ people: range(DIRECT_EMAIL_GROUP_MAX_RECIPIENTS + 1) });
        const seen = await confirm([1]);

        const emptyError = (await empty.service.enqueue(SENDER, seen)).error;
        const largeError = (await large.service.enqueue(SENDER, seen)).error;

        expect(emptyError?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(emptyError?.reason).toBe('DIRECT_EMAIL_GROUP_EMPTY');
        expect(largeError?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(largeError?.reason).toBe('DIRECT_EMAIL_GROUP_TOO_LARGE');
        expect(empty.messageModel.createGroupSend).not.toHaveBeenCalled();
        expect(large.messageModel.createGroupSend).not.toHaveBeenCalled();
    });

    it('accepts a group of exactly the limit', async () => {
        const people = range(DIRECT_EMAIL_GROUP_MAX_RECIPIENTS);
        const { service } = await build({ people });

        const { data } = await service.enqueue(SENDER, await confirm(people));

        expect(data?.total).toBe(DIRECT_EMAIL_GROUP_MAX_RECIPIENTS);
    });

    it('answers the stored send to a repeated key, without looking at the group again', async () => {
        const { service, messageModel, resolveAudience } = await build({
            people: [],
            // jsonb gives the keys back in another order.
            stored: [storedSend({ bodyJson: { content: BODY.content, type: 'doc' } })]
        });

        const { data } = await service.enqueue(SENDER, await confirm([1]));

        expect(data).toEqual({ messageId: 'stored-message', total: 7, isReplay: true });
        expect(resolveAudience).not.toHaveBeenCalled();
        expect(messageModel.createGroupSend).not.toHaveBeenCalled();
    });

    it.each([
        ['another person', { sentBy: '22222222-2222-4222-8222-222222222222' }],
        ['an email typed by hand', { segmentKey: null, audienceTotal: null }],
        ['another group', { segmentKey: 'venue_published' }],
        ['another subject', { subject: 'Otro' }],
        ['another body', { bodyJson: { type: 'doc', content: [] } }]
    ])('refuses a key already used by %s', async (_case, overrides) => {
        const { service, messageModel } = await build({
            people: [1],
            stored: [storedSend(overrides)]
        });

        const { error, data } = await service.enqueue(SENDER, await confirm([1]));

        expect(data).toBeUndefined();
        expect(error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
        expect(error?.reason).toBe('DIRECT_EMAIL_IDEMPOTENCY_KEY_CONFLICT');
        expect(messageModel.createGroupSend).not.toHaveBeenCalled();
    });

    it.each([
        ['nobody is left', []],
        ['the people changed', [2]]
    ])('answers the send a twin request stored meanwhile when %s', async (_case, people) => {
        const { service } = await build({ people, stored: [null, storedSend()] });

        const { data } = await service.enqueue(SENDER, await confirm([1]));

        expect(data).toEqual({ messageId: 'stored-message', total: 7, isReplay: true });
    });

    describe.each([
        'direct_email_message_idempotency_key_uidx',
        'direct_email_message_active_group_uidx'
    ])('when the insert collides with %s', (constraint) => {
        const collide = (second: DirectEmailSendIdentity | null) =>
            build({
                people: [1],
                stored: [null, second],
                createError: uniqueViolation(constraint)
            });

        it('answers the stored send when the key exists by now', async () => {
            const { service } = await collide(storedSend());
            const { data } = await service.enqueue(SENDER, await confirm([1]));
            expect(data).toEqual({ messageId: 'stored-message', total: 7, isReplay: true });
        });

        it('checks that send like any repeated key', async () => {
            const { service } = await collide(storedSend({ subject: 'Otro' }));
            const { error } = await service.enqueue(SENDER, await confirm([1]));
            expect(error?.reason).toBe('DIRECT_EMAIL_IDEMPOTENCY_KEY_CONFLICT');
        });

        it('says another send is in progress when the key does not exist', async () => {
            const { service } = await collide(null);
            const { error } = await service.enqueue(SENDER, await confirm([1]));
            expect(error?.code).toBe(ServiceErrorCode.ALREADY_EXISTS);
            expect(error?.reason).toBe('DIRECT_EMAIL_GROUP_IN_PROGRESS');
        });
    });

    it('does not disguise a collision with any other index', async () => {
        const { service } = await build({
            people: [1],
            createError: uniqueViolation('direct_email_recipient_opt_out_token_uidx')
        });
        const { error } = await service.enqueue(SENDER, await confirm([1]));
        expect(error?.code).toBe(ServiceErrorCode.INTERNAL_ERROR);
    });

    it('checks the permission before the shape, and both before reading anything', async () => {
        const { service, messageModel } = await build({ people: [1] });
        const viewer = { ...SENDER, permissions: [PermissionEnum.DIRECT_EMAIL_VIEW] };
        const invalid = { ...(await confirm([1])), subject: ' ' };

        expect((await service.enqueue(viewer, invalid)).error?.code).toBe(
            ServiceErrorCode.FORBIDDEN
        );
        expect((await service.enqueue(SENDER, invalid)).error?.code).toBe(
            ServiceErrorCode.VALIDATION_ERROR
        );
        expect(messageModel.findSendIdentity).not.toHaveBeenCalled();
    });

    it('needs the address of the sender', async () => {
        const { service, messageModel } = await build({ people: [1] });
        const { error } = await service.enqueue(
            { ...SENDER, email: undefined },
            await confirm([1])
        );
        expect(error?.reason).toBe('DIRECT_EMAIL_SENDER_EMAIL_MISSING');
        expect(messageModel.createGroupSend).not.toHaveBeenCalled();
    });

    it('logs no address, name, token or content, whether it works or not', async () => {
        const logger = { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
        const ok = await build({ people: [1] });
        const changed = await build({ people: [2] });
        const seen = await confirm([1]);
        setLogger(logger as never);
        try {
            await ok.service.enqueue(SENDER, seen);
            await changed.service.enqueue(SENDER, seen);
        } finally {
            setLogger(serviceLogger);
        }

        const logged = JSON.stringify(Object.values(logger).map((fn) => fn.mock.calls));
        const token = ok.messageModel.createGroupSend.mock.calls[0]?.[0].recipients[0]?.optOutToken;
        expect(token).toBeTruthy();
        expect(logged).toContain('new-message');
        for (const secret of ['@', 'Laura', 'Texto privado', 'Asunto', token as string]) {
            expect(logged).not.toContain(secret);
        }
    });
});

describe('DirectEmailGroupService: progress and recipients', () => {
    const ID = '44444444-4444-4444-8444-444444444444';
    const VIEWER: Actor = { ...SENDER, permissions: [PermissionEnum.DIRECT_EMAIL_VIEW] };
    const ROW = { id: ID, email: 'ana@example.com', status: 'sent' };

    function reader(found: { readonly progress?: unknown; readonly page?: unknown } = {}) {
        const recipientModel = {
            findGroupProgress: vi.fn(async () => found.progress ?? null),
            findGroupPage: vi.fn(async () => found.page ?? null)
        };
        const service = new DirectEmailGroupService(
            {},
            {
                audienceService: { resolveAudience: vi.fn() },
                resolveFromEmail: () => 'contacto@example.com',
                recipientModel: recipientModel as never
            }
        );
        return { service, recipientModel };
    }

    it('answers NOT_FOUND to both for a message that is not a group send', async () => {
        const { service } = reader();
        for (const { error } of [
            await service.getProgress(VIEWER, { id: ID }),
            await service.listRecipients(VIEWER, { id: ID })
        ]) {
            expect(error?.code).toBe(ServiceErrorCode.NOT_FOUND);
            expect(error?.reason).toBe('DIRECT_EMAIL_NOT_FOUND');
        }
    });

    it('needs DIRECT_EMAIL_VIEW, checked before reading anything', async () => {
        const { service, recipientModel } = reader({ progress: {}, page: { items: [], total: 0 } });
        for (const { error } of [
            await service.getProgress(SENDER, { id: ID }),
            await service.listRecipients(SENDER, { id: ID })
        ]) {
            expect(error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        }
        expect(recipientModel.findGroupProgress).not.toHaveBeenCalled();
        expect(recipientModel.findGroupPage).not.toHaveBeenCalled();
    });

    it('passes the page and the filter, with the defaults of the panel', async () => {
        const { service, recipientModel } = reader({ page: { items: [ROW], total: 1 } });
        await service.listRecipients(VIEWER, { id: ID });
        await service.listRecipients(VIEWER, {
            id: ID,
            page: 3,
            pageSize: 50,
            status: 'uncertain'
        });
        expect(recipientModel.findGroupPage.mock.calls).toEqual([
            [{ messageId: ID, page: 1, pageSize: 20, tx: undefined }],
            [{ messageId: ID, page: 3, pageSize: 50, status: 'uncertain', tx: undefined }]
        ]);
    });

    it('logs how many people it read, never their addresses', async () => {
        const logger = { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
        const { service } = reader({ page: { items: [ROW], total: 37 } });
        setLogger(logger as never);
        try {
            const { data } = await service.listRecipients(VIEWER, { id: ID });
            expect(data?.items).toEqual([ROW]);
        } finally {
            setLogger(serviceLogger);
        }
        const logged = JSON.stringify(Object.values(logger).map((fn) => fn.mock.calls));
        expect(logged).toContain('37');
        expect(logged).not.toContain('ana@');
    });
});

describe('DirectEmailGroupService.stop', () => {
    const ID = '55555555-5555-4555-8555-555555555555';

    function stopper(stopped: boolean) {
        const groupSendModel = { stop: vi.fn(async () => stopped) };
        const recipientModel = { findGroupProgress: vi.fn(async () => null) };
        const service = new DirectEmailGroupService(
            {},
            {
                audienceService: { resolveAudience: vi.fn() },
                resolveFromEmail: () => 'contacto@example.com',
                now: () => NOW,
                groupSendModel: groupSendModel as never,
                recipientModel: recipientModel as never
            }
        );
        return { service, groupSendModel, recipientModel };
    }

    it('stops it as the operator, at the time of the clock, without reading it first', async () => {
        const { service, groupSendModel, recipientModel } = stopper(true);

        const { data } = await service.stop(SENDER, { id: ID });

        expect(data).toEqual({ groupStatus: 'stopped' });
        expect(groupSendModel.stop).toHaveBeenCalledWith({
            messageId: ID,
            reason: 'operator',
            now: NOW,
            tx: undefined
        });
        expect(recipientModel.findGroupProgress).not.toHaveBeenCalled();
    });

    it('needs DIRECT_EMAIL_SEND: seeing it is not enough', async () => {
        const { service, groupSendModel } = stopper(true);

        const { error } = await service.stop(
            { ...SENDER, permissions: [PermissionEnum.DIRECT_EMAIL_VIEW] },
            { id: ID }
        );

        expect(error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(groupSendModel.stop).not.toHaveBeenCalled();
    });
});
