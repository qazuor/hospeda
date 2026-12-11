/**
 * HOS-2939 (spec 6.1, 6.2, D-5, D-6; AC-1 to AC-4, AC-10, AC-11, AC-19 delivery
 * on next inbound): the linking port's number-conflict button, the review tap
 * branch and the owed outcome notice. Models are fakes; the context store is
 * a fake that records what the conflict step remembered.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/utils/redis', () => ({ getRedisClient: vi.fn(async () => undefined) }));

import {
    buildLinkReviewRejectedNotice,
    LINK_REVIEW_BUTTON_ID,
    WHATSAPP_COPY
} from '../../../src/whatsapp/copy';
import { hashLinkCode } from '../../../src/whatsapp/linking/link-service';
import {
    createLinkingPort,
    LINK_REVIEW_NOTICE_MAX_AGE_MS,
    type LinkingPortDeps
} from '../../../src/whatsapp/linking/linking-port';
import { resetReplyWindowMemory } from '../../../src/whatsapp/linking/reply-window';
import type { InboundRow } from '../../../src/whatsapp/processing/inbound-processor';

const NOW = new Date('2026-12-09T12:00:00Z');
const PHONE = '+5493442123456';
const CODE = 'HOS-K7PM-3QXD';
const CONTACT = 'https://hospeda.test/es/contacto/';
const OLD_ACCOUNT = { id: 'u-old', email: 'old@example.test', name: 'Old Owner' };

const row = (overrides: Partial<InboundRow> = {}): InboundRow =>
    ({
        id: 'in-1',
        wamid: 'wamid.A',
        fromPhone: PHONE,
        userId: null,
        type: 'text',
        body: 'hola',
        buttonPayload: null,
        ...overrides
    }) as InboundRow;

type BindResult = Awaited<ReturnType<LinkingPortDeps['bind']>>;
type Owed = { id: string; status: 'REVOKED' | 'REJECTED'; resolvedAt?: Date } | null;

const setup = (
    input: {
        readonly active?: boolean;
        readonly bind?: BindResult;
        readonly codeOwner?: string | null;
        readonly owed?: Owed;
        readonly buttonsOk?: boolean;
        readonly sendOk?: boolean;
        readonly reviewOutcome?:
            | 'created'
            | 'already_pending'
            | 'capped'
            | 'cooldown'
            | 'number_free';
    } = {}
) => {
    const sendReply = vi.fn<LinkingPortDeps['sendReply']>(async () =>
        input.sendOk === false ? { ok: false, code: 'window_closed' } : { ok: true }
    );
    const sendButtons = vi.fn<LinkingPortDeps['sendButtons']>(async () =>
        input.buttonsOk === false ? { ok: false, code: 'send_failed' as never } : { ok: true }
    );
    const bind = vi.fn(async (): Promise<BindResult> => input.bind ?? { status: 'invalid_code' });
    const remember = vi.fn(async () => {});
    const requestReview = vi.fn(async () => ({
        outcome: input.reviewOutcome ?? ('created' as const),
        requestId: input.reviewOutcome && input.reviewOutcome !== 'created' ? null : 'r-1'
    }));
    const markRequesterNotified = vi.fn(async () => true);
    const findPendingByHash = vi.fn(async () => input.codeOwner ?? null);
    // Same semantics as the real counter: 5 attempts per window.
    let attemptsUsed = 0;
    const reserve = vi.fn(async () => {
        attemptsUsed += 1;
        return { allowed: attemptsUsed <= 5 };
    });
    const port = createLinkingPort({
        attempts: { reserve },
        sendReply,
        buildWelcome: async () => 'welcome',
        sendButtons,
        bind,
        links: {
            findActiveByPhone: vi.fn(async () =>
                input.active
                    ? ({ id: 'link-old', userId: OLD_ACCOUNT.id, phoneE164: PHONE } as never)
                    : null
            )
        },
        codes: { findPendingByHash },
        reviews: {
            findUnnotifiedResolvedByPhone: vi.fn(async () => (input.owed ?? null) as never),
            markRequesterNotified
        },
        reviewContext: { remember, recall: vi.fn(async () => ({ codeHash: null })) },
        requestReview,
        panelUrl: () => 'https://hospeda.test/es/mi-cuenta/asistentes-ia/',
        contactUrl: () => CONTACT,
        now: () => NOW
    });
    return {
        port,
        sendReply,
        sendButtons,
        bind,
        remember,
        requestReview,
        markRequesterNotified,
        findPendingByHash,
        reserve
    };
};

/** Every text the bot sent in a run, buttons bodies included. */
const allSentTexts = (ctx: ReturnType<typeof setup>): string[] => [
    ...ctx.sendReply.mock.calls.map(([args]) => args.text),
    ...ctx.sendButtons.mock.calls.flatMap(([args]) => [
        args.body,
        ...args.buttons.map((b) => b.title)
    ])
];

describe('linking port: number already linked (HOS-2939)', () => {
    afterEach(() => resetReplyWindowMemory());

    it('AC-1: a linked number sending ANOTHER account valid code gets the number-conflict button; the code is not consumed', async () => {
        // Arrange
        const ctx = setup({
            active: true,
            codeOwner: 'u-requester',
            bind: { status: 'conflict', conflictsOn: 'phone' }
        });

        // Act
        const result = await ctx.port.tryHandle({ inbound: row({ body: CODE }) });

        // Assert
        expect(result).toEqual({ handled: true });
        expect(ctx.findPendingByHash).toHaveBeenCalledWith({
            codeHash: hashLinkCode(CODE),
            now: NOW
        });
        // Answered directly: binding a linked number could only say "conflict",
        // and it would reserve a second attempt for the same message.
        expect(ctx.bind).not.toHaveBeenCalled();
        expect(ctx.reserve).toHaveBeenCalledTimes(1);
        expect(ctx.sendButtons).toHaveBeenCalledWith({
            toE164: PHONE,
            inboundId: 'in-1',
            body: WHATSAPP_COPY.linkPhoneConflict,
            buttons: [{ id: LINK_REVIEW_BUTTON_ID, title: WHATSAPP_COPY.linkReviewButtonTitle }]
        });
        expect(ctx.sendReply).not.toHaveBeenCalled();
        expect(ctx.remember).toHaveBeenCalledWith({
            phoneE164: PHONE,
            codeHash: hashLinkCode(CODE)
        });
    });

    it('AC-1: falls back to the text alone when the buttons cannot be sent', async () => {
        const ctx = setup({
            active: true,
            codeOwner: 'u-requester',
            bind: { status: 'conflict', conflictsOn: 'phone' },
            buttonsOk: false
        });
        await ctx.port.tryHandle({ inbound: row({ body: CODE }) });
        expect(ctx.sendReply).toHaveBeenCalledWith(
            expect.objectContaining({ kind: 'reply', text: WHATSAPP_COPY.linkPhoneConflict })
        );
    });

    it('a linked number sending an invalid code, or its own account code, still goes to the conversation', async () => {
        const invalid = setup({ active: true, codeOwner: null });
        const own = setup({ active: true, codeOwner: OLD_ACCOUNT.id });
        expect(await invalid.port.tryHandle({ inbound: row({ body: CODE }) })).toEqual({
            handled: false
        });
        expect(await own.port.tryHandle({ inbound: row({ body: CODE }) })).toEqual({
            handled: false
        });
        expect(invalid.bind).not.toHaveBeenCalled();
        expect(own.bind).not.toHaveBeenCalled();
    });

    it('spec 6.5: a linked number shares the attempt budget; the 6th code is not even looked up', async () => {
        // Arrange
        const ctx = setup({ active: true, codeOwner: null });

        // Act
        const results = [];
        for (let i = 0; i < 6; i += 1) {
            results.push(await ctx.port.tryHandle({ inbound: row({ id: `in-${i}`, body: CODE }) }));
        }

        // Assert
        expect(ctx.reserve).toHaveBeenCalledTimes(6);
        expect(ctx.findPendingByHash).toHaveBeenCalledTimes(5);
        expect(results.every((r) => r.handled === false)).toBe(true);
    });

    it('spec 6.5: past the budget even a VALID foreign code goes to the conversation, unanswered by the link flow', async () => {
        const ctx = setup({ active: true, codeOwner: 'u-requester' });
        for (let i = 0; i < 5; i += 1) await ctx.reserve();
        const result = await ctx.port.tryHandle({ inbound: row({ body: CODE }) });
        expect(result).toEqual({ handled: false });
        expect(ctx.findPendingByHash).not.toHaveBeenCalled();
        expect(ctx.sendButtons).not.toHaveBeenCalled();
    });

    it('AC-2: an account conflict gets the account text and no button', async () => {
        const ctx = setup({ bind: { status: 'conflict', conflictsOn: 'user' } });
        await ctx.port.tryHandle({ inbound: row({ body: CODE }) });
        expect(ctx.sendButtons).not.toHaveBeenCalled();
        expect(ctx.sendReply).toHaveBeenCalledWith(
            expect.objectContaining({ text: WHATSAPP_COPY.linkUserConflict })
        );
    });

    it.each([
        ['phone', 'buttons'],
        ['user', 'text']
    ] as const)('AC-3: a race conflict on %s maps to the %s answer', async (conflictsOn, channel) => {
        const ctx = setup({ bind: { status: 'conflict', conflictsOn } });
        await ctx.port.tryHandle({ inbound: row({ body: CODE }) });
        expect(ctx.sendButtons).toHaveBeenCalledTimes(channel === 'buttons' ? 1 : 0);
        expect(ctx.sendReply).toHaveBeenCalledTimes(channel === 'text' ? 1 : 0);
    });

    it('AC-4: no conflict answer carries any data of the linked account', async () => {
        for (const conflictsOn of ['phone', 'user'] as const) {
            const ctx = setup({
                active: conflictsOn === 'phone',
                codeOwner: 'u-requester',
                bind: { status: 'conflict', conflictsOn }
            });
            await ctx.port.tryHandle({ inbound: row({ body: CODE }) });
            for (const text of allSentTexts(ctx)) {
                for (const secret of Object.values(OLD_ACCOUNT)) expect(text).not.toContain(secret);
                expect(text).not.toContain('link-old');
            }
        }
    });

    describe('the review tap', () => {
        const tap = (overrides: Partial<InboundRow> = {}) =>
            row({
                type: 'interactive',
                body: 'Pedir revisión',
                buttonPayload: LINK_REVIEW_BUTTON_ID,
                ...overrides
            });

        it('AC-5: opens a request for the SENDER and acknowledges it', async () => {
            const ctx = setup({ active: true });
            const result = await ctx.port.tryHandle({ inbound: tap() });
            expect(result).toEqual({ handled: true });
            expect(ctx.requestReview).toHaveBeenCalledWith({
                phoneE164: PHONE,
                inboundId: 'in-1',
                now: NOW
            });
            expect(ctx.sendReply).toHaveBeenCalledWith(
                expect.objectContaining({
                    kind: 'link_review_ack',
                    text: WHATSAPP_COPY.linkReviewAck
                })
            );
        });

        it.each([
            'already_pending',
            'capped',
            'cooldown'
        ] as const)('AC-6/8/9: answers %s exactly like a created request (no oracle)', async (outcome) => {
            const ctx = setup({ active: true, reviewOutcome: outcome });
            await ctx.port.tryHandle({ inbound: tap() });
            expect(ctx.sendReply.mock.calls[0]?.[0].text).toBe(WHATSAPP_COPY.linkReviewAck);
        });

        it('answers N rapid taps exactly once inside the window, yet runs the request rules each time', async () => {
            // Arrange
            const ctx = setup({ active: true, reviewOutcome: 'already_pending' });

            // Act
            for (let i = 0; i < 5; i += 1) {
                await ctx.port.tryHandle({ inbound: tap({ id: `in-${i}` }) });
            }

            // Assert
            expect(ctx.requestReview).toHaveBeenCalledTimes(5);
            expect(ctx.sendReply).toHaveBeenCalledTimes(1);
        });

        it('hands the tap slot back when the answer could not be sent', async () => {
            const ctx = setup({ active: true, sendOk: false });
            await ctx.port.tryHandle({ inbound: tap({ id: 'in-1' }) });
            await ctx.port.tryHandle({ inbound: tap({ id: 'in-2' }) });
            expect(ctx.sendReply).toHaveBeenCalledTimes(2);
        });

        it('a free number is told to send a new code on EVERY tap: that answer is not braked', async () => {
            const ctx = setup({ active: false, reviewOutcome: 'number_free' });
            for (let i = 0; i < 3; i += 1) {
                await ctx.port.tryHandle({ inbound: tap({ id: `in-${i}` }) });
            }
            expect(ctx.sendReply).toHaveBeenCalledTimes(3);
        });

        it('AC-7: a number that is free by now is told to send a new code', async () => {
            const ctx = setup({ active: false, reviewOutcome: 'number_free' });
            await ctx.port.tryHandle({ inbound: tap() });
            expect(ctx.sendReply).toHaveBeenCalledWith(
                expect.objectContaining({ text: WHATSAPP_COPY.linkReviewNumberFree })
            );
        });

        it('AC-10: any OTHER button of a linked sender goes to the conversation, no request', async () => {
            const ctx = setup({ active: true });
            const result = await ctx.port.tryHandle({
                inbound: tap({ buttonPayload: 'wa_action:confirm:abc' })
            });
            expect(result).toEqual({ handled: false });
            expect(ctx.requestReview).not.toHaveBeenCalled();
            expect(ctx.sendReply).not.toHaveBeenCalled();
        });

        it('AC-11: any OTHER button of an unlinked sender still gets the unlinked notice', async () => {
            const ctx = setup({ active: false });
            await ctx.port.tryHandle({ inbound: tap({ buttonPayload: 'wa_action:confirm:abc' }) });
            expect(ctx.requestReview).not.toHaveBeenCalled();
            expect(ctx.sendReply).toHaveBeenCalledWith(
                expect.objectContaining({ kind: 'unlinked_notice' })
            );
        });
    });

    describe('owed outcome notice (D-5)', () => {
        it('delivers a REVOKED outcome once, instead of the unlinked notice, and marks it', async () => {
            const ctx = setup({ active: false, owed: { id: 'r-1', status: 'REVOKED' } });
            const result = await ctx.port.tryHandle({ inbound: row() });
            expect(result).toEqual({ handled: true });
            expect(ctx.sendReply).toHaveBeenCalledTimes(1);
            expect(ctx.sendReply).toHaveBeenCalledWith(
                expect.objectContaining({
                    kind: 'link_review_resolved',
                    text: WHATSAPP_COPY.linkReviewApproved
                })
            );
            expect(ctx.markRequesterNotified).toHaveBeenCalledWith({ id: 'r-1', now: NOW });
        });

        it('delivers a REJECTED outcome to the still-linked number without the reason, as the ONLY reply to that inbound', async () => {
            const ctx = setup({ active: true, owed: { id: 'r-2', status: 'REJECTED' } });
            const result = await ctx.port.tryHandle({ inbound: row() });
            // handled: the conversation does not also answer this inbound.
            expect(result).toEqual({ handled: true });
            expect(ctx.sendReply).toHaveBeenCalledTimes(1);
            expect(ctx.sendReply).toHaveBeenCalledWith(
                expect.objectContaining({
                    kind: 'link_review_rejected',
                    text: buildLinkReviewRejectedNotice({ contactUrl: CONTACT })
                })
            );
            expect(ctx.markRequesterNotified).toHaveBeenCalledWith({ id: 'r-2', now: NOW });
        });

        it('a linked number whose owed notice could not be sent still reaches the conversation', async () => {
            const ctx = setup({
                active: true,
                owed: { id: 'r-2', status: 'REJECTED' },
                sendOk: false
            });
            expect(await ctx.port.tryHandle({ inbound: row() })).toEqual({ handled: false });
            expect(ctx.markRequesterNotified).not.toHaveBeenCalled();
        });

        it.each([
            [false, 'REVOKED'],
            [true, 'REJECTED']
        ] as const)('marks a notice older than 30 days delivered without sending it (linked: %s)', async (active, status) => {
            const resolvedAt = new Date(NOW.getTime() - LINK_REVIEW_NOTICE_MAX_AGE_MS - 1);
            const ctx = setup({ active, owed: { id: 'r-9', status, resolvedAt } });
            await ctx.port.tryHandle({ inbound: row() });
            expect(ctx.markRequesterNotified).toHaveBeenCalledWith({ id: 'r-9', now: NOW });
            expect(ctx.sendReply.mock.calls.map(([a]) => a.kind)).not.toContain(
                status === 'REVOKED' ? 'link_review_resolved' : 'link_review_rejected'
            );
        });

        it('still delivers a notice exactly 30 days old', async () => {
            const resolvedAt = new Date(NOW.getTime() - LINK_REVIEW_NOTICE_MAX_AGE_MS);
            const ctx = setup({
                active: false,
                owed: { id: 'r-8', status: 'REVOKED', resolvedAt }
            });
            await ctx.port.tryHandle({ inbound: row() });
            expect(ctx.sendReply).toHaveBeenCalledWith(
                expect.objectContaining({ kind: 'link_review_resolved' })
            );
        });

        it('keeps the notice owed when it could not be sent', async () => {
            const ctx = setup({
                active: false,
                owed: { id: 'r-1', status: 'REVOKED' },
                sendOk: false
            });
            await ctx.port.tryHandle({ inbound: row() });
            expect(ctx.markRequesterNotified).not.toHaveBeenCalled();
        });

        it('marks a REVOKED outcome delivered without sending it when the number is linked again', async () => {
            const ctx = setup({ active: true, owed: { id: 'r-3', status: 'REVOKED' } });
            await ctx.port.tryHandle({ inbound: row() });
            expect(ctx.sendReply).not.toHaveBeenCalled();
            expect(ctx.markRequesterNotified).toHaveBeenCalledWith({ id: 'r-3', now: NOW });
        });
    });
});
