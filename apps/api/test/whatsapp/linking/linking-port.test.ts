/**
 * HOS-2185 T-029 (spec 6.4 steps 3 and 5, AC-5, AC-6): the processor's linking
 * port. Models and Redis are faked; the reply window is the real one on its
 * in-process fallback so the "one reply per window" guard is really exercised.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/utils/redis', () => ({ getRedisClient: vi.fn(async () => undefined) }));

import { WHATSAPP_COPY } from '../../../src/whatsapp/copy';
import {
    createLinkingPort,
    type LinkingPortDeps
} from '../../../src/whatsapp/linking/linking-port';
import { resetReplyWindowMemory } from '../../../src/whatsapp/linking/reply-window';
import type { InboundRow } from '../../../src/whatsapp/processing/inbound-processor';

const NOW = new Date('2026-12-05T12:00:00Z');
const PHONE = '+5493442123456';
const PANEL = 'https://hospeda.test/es/mi-cuenta/asistentes-ia/';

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

/** HOS-2939 ports, inert: no pending code, no owed notice, no review taps. */
const inertReviewDeps = () => ({
    codes: { findPendingByHash: vi.fn(async () => null) },
    attempts: { reserve: vi.fn(async () => ({ allowed: true })) },
    reviews: {
        findUnnotifiedResolvedByPhone: vi.fn(async () => null),
        markRequesterNotified: vi.fn(async () => true)
    },
    reviewContext: {
        remember: vi.fn(async () => {}),
        recall: vi.fn(async () => ({ codeHash: null }))
    },
    requestReview: vi.fn(async () => ({ outcome: 'created' as const, requestId: 'r-1' })),
    sendButtons: vi.fn(async () => ({ ok: true as const })),
    contactUrl: () => 'https://hospeda.test/es/contacto/'
});

const setup = (input?: {
    readonly active?: boolean;
    readonly bind?: BindResult;
    readonly bindError?: Error;
    readonly sendResult?: Awaited<ReturnType<LinkingPortDeps['sendReply']>>;
    readonly now?: () => Date;
    readonly welcomeError?: Error;
}) => {
    const sendReply = vi.fn<LinkingPortDeps['sendReply']>(
        async () => input?.sendResult ?? { ok: true as const }
    );
    const bind = vi.fn(async (): Promise<BindResult> => {
        if (input?.bindError) throw input.bindError;
        return input?.bind ?? { status: 'invalid_code' };
    });
    const findActiveByPhone = vi.fn(async () =>
        input?.active ? ({ userId: 'u-1', phoneE164: PHONE } as never) : null
    );
    const buildWelcome = vi.fn<LinkingPortDeps['buildWelcome']>(async ({ userId }) => {
        if (input?.welcomeError) throw input.welcomeError;
        return `welcome for ${userId}`;
    });
    const port = createLinkingPort({
        ...inertReviewDeps(),
        sendReply,
        bind,
        links: { findActiveByPhone },
        panelUrl: () => PANEL,
        now: input?.now ?? (() => NOW),
        buildWelcome
    });
    return { port, sendReply, bind, findActiveByPhone, buildWelcome };
};

describe('createLinkingPort', () => {
    afterEach(() => resetReplyWindowMemory());

    describe('link codes (AC-5)', () => {
        it('should bind a code message and answer with the welcome of the linked account (HOS-2971)', async () => {
            // Arrange
            const { port, sendReply, bind, buildWelcome } = setup({
                bind: { status: 'linked', userId: 'u-1', phoneE164: PHONE }
            });

            // Act
            const result = await port.tryHandle({ inbound: row({ body: 'HOS-K7PM-3QXD' }) });

            // Assert
            expect(result).toEqual({ handled: true });
            expect(bind).toHaveBeenCalledWith({
                text: 'HOS-K7PM-3QXD',
                fromE164: PHONE,
                now: NOW
            });
            expect(sendReply).toHaveBeenCalledTimes(1);
            expect(sendReply).toHaveBeenCalledWith({
                userId: 'u-1',
                toE164: PHONE,
                inboundId: 'in-1',
                kind: 'link_confirmed',
                text: 'welcome for u-1'
            });
            expect(buildWelcome).toHaveBeenCalledWith({
                userId: 'u-1',
                toE164: PHONE,
                inboundId: 'in-1'
            });
        });

        it('should fall back to the plain confirmation when the welcome cannot be built (HOS-2971)', async () => {
            // Arrange
            const { port, sendReply } = setup({
                bind: { status: 'linked', userId: 'u-1', phoneE164: PHONE },
                welcomeError: new Error('db down')
            });

            // Act
            const result = await port.tryHandle({ inbound: row({ body: 'HOS-K7PM-3QXD' }) });

            // Assert
            expect(result).toEqual({ handled: true });
            expect(sendReply).toHaveBeenCalledTimes(1);
            expect(sendReply).toHaveBeenCalledWith(
                expect.objectContaining({
                    kind: 'link_confirmed',
                    text: WHATSAPP_COPY.linkConfirmed
                })
            );
        });

        it('should send the welcome again after an unlink and a new link (HOS-2971)', async () => {
            // Arrange
            const { port, sendReply, buildWelcome } = setup({
                bind: { status: 'linked', userId: 'u-1', phoneE164: PHONE }
            });

            // Act
            await port.tryHandle({ inbound: row({ id: 'in-1', body: 'HOS-K7PM-3QXD' }) });
            await port.tryHandle({ inbound: row({ id: 'in-2', body: 'HOS-AB23-CD45' }) });

            // Assert
            expect(buildWelcome).toHaveBeenCalledTimes(2);
            expect(sendReply.mock.calls.map(([call]) => call.kind)).toEqual([
                'link_confirmed',
                'link_confirmed'
            ]);
        });

        it('should never send the welcome to a number that is already linked', async () => {
            // Arrange
            const { port, sendReply, buildWelcome } = setup({ active: true });

            // Act
            const result = await port.tryHandle({ inbound: row({ body: 'hola' }) });

            // Assert
            expect(result).toEqual({ handled: false });
            expect(buildWelcome).not.toHaveBeenCalled();
            expect(sendReply).not.toHaveBeenCalled();
        });

        it('should treat a code inside a sentence as a link attempt, even after the unlinked notice', async () => {
            // Arrange
            const { port, sendReply, bind } = setup();
            await port.tryHandle({ inbound: row({ body: 'hola' }) });
            sendReply.mockClear();

            // Act
            await port.tryHandle({
                inbound: row({
                    id: 'in-2',
                    body: 'perdon me equivoque, el codigo es hos-suky-2h5s'
                })
            });

            // Assert
            expect(bind).toHaveBeenCalledTimes(1);
            expect(sendReply).toHaveBeenCalledWith(
                expect.objectContaining({ text: WHATSAPP_COPY.linkInvalidCode })
            );
        });

        it('should answer a wrong code with the invalid-code copy', async () => {
            // Arrange
            const { port, sendReply } = setup({ bind: { status: 'invalid_code' } });

            // Act
            const result = await port.tryHandle({ inbound: row({ body: 'HOS-K7PM-3QXD' }) });

            // Assert
            expect(result).toEqual({ handled: true });
            expect(sendReply).toHaveBeenCalledWith(
                expect.objectContaining({
                    userId: null,
                    kind: 'reply',
                    text: WHATSAPP_COPY.linkInvalidCode
                })
            );
        });

        it('should answer an account conflict with the account copy (HOS-2939 AC-2)', async () => {
            // Arrange
            const { port, sendReply } = setup({
                bind: { status: 'conflict', conflictsOn: 'user' }
            });

            // Act
            await port.tryHandle({ inbound: row({ body: 'HOS-K7PM-3QXD' }) });

            // Assert
            expect(sendReply).toHaveBeenCalledWith(
                expect.objectContaining({ kind: 'reply', text: WHATSAPP_COPY.linkUserConflict })
            );
        });

        it('should reply once per window when the sender is over the attempt cap', async () => {
            // Arrange
            const { port, sendReply, bind } = setup({ bind: { status: 'too_many_attempts' } });

            // Act
            const results = [];
            for (let i = 0; i < 4; i += 1) {
                results.push(
                    await port.tryHandle({ inbound: row({ id: `in-${i}`, body: 'HOS-K7PM-3QXD' }) })
                );
            }

            // Assert
            expect(results).toEqual(Array(4).fill({ handled: true }));
            expect(bind).toHaveBeenCalledTimes(4);
            expect(sendReply).toHaveBeenCalledTimes(1);
            expect(sendReply).toHaveBeenCalledWith(
                expect.objectContaining({
                    kind: 'reply',
                    text: WHATSAPP_COPY.linkTooManyAttempts
                })
            );
        });

        it('should reply again after the attempts window passed', async () => {
            // Arrange
            let now = NOW;
            const { port, sendReply } = setup({
                bind: { status: 'too_many_attempts' },
                now: () => now
            });
            await port.tryHandle({ inbound: row({ body: 'HOS-K7PM-3QXD' }) });

            // Act
            now = new Date(NOW.getTime() + 61 * 60_000);
            await port.tryHandle({ inbound: row({ id: 'in-2', body: 'HOS-K7PM-3QXD' }) });

            // Assert
            expect(sendReply).toHaveBeenCalledTimes(2);
        });

        it('should not retry a failed linking reply: the code was already spent', async () => {
            // Arrange
            const { port } = setup({
                bind: { status: 'linked', userId: 'u-1', phoneE164: PHONE },
                sendResult: { ok: false, code: 'send_failed' as never }
            });

            // Act
            const result = await port.tryHandle({ inbound: row({ body: 'HOS-K7PM-3QXD' }) });

            // Assert
            expect(result).toEqual({ handled: true });
        });

        it('should let an infrastructure error from bindFromInbound reach the processor', async () => {
            // Arrange
            const { port } = setup({ bindError: new Error('db down') });

            // Act
            const run = port.tryHandle({ inbound: row({ body: 'HOS-K7PM-3QXD' }) });

            // Assert
            await expect(run).rejects.toThrow('db down');
        });
    });

    describe('unlinked and revoked numbers (AC-6)', () => {
        it('should send an unlinked_notice with the panel URL and stay silent inside the brake window', async () => {
            // Arrange
            const { port, sendReply, bind } = setup();

            // Act
            const first = await port.tryHandle({ inbound: row({ id: 'in-1', body: 'hola' }) });
            const second = await port.tryHandle({ inbound: row({ id: 'in-2', body: 'hola?' }) });

            // Assert
            expect(first).toEqual({ handled: true });
            expect(second).toEqual({ handled: true });
            expect(bind).not.toHaveBeenCalled();
            expect(sendReply).toHaveBeenCalledTimes(1);
            const sent = sendReply.mock.calls[0]?.[0];
            expect(sent).toMatchObject({ userId: null, toE164: PHONE, kind: 'unlinked_notice' });
            expect(sent?.text).toContain(PANEL);
        });

        it('should notify a revoked number like any unlinked one', async () => {
            // Arrange: a revoked link is not active, so the lookup finds nothing.
            const { port, sendReply, findActiveByPhone } = setup({ active: false });

            // Act
            const result = await port.tryHandle({ inbound: row() });

            // Assert
            expect(findActiveByPhone).toHaveBeenCalledWith({ phoneE164: PHONE });
            expect(result).toEqual({ handled: true });
            expect(sendReply).toHaveBeenCalledWith(
                expect.objectContaining({ kind: 'unlinked_notice' })
            );
        });

        it('AC-12: should notify again 11 minutes later, but not after 2', async () => {
            // Arrange
            let now = NOW;
            const { port, sendReply } = setup({ now: () => now });
            await port.tryHandle({ inbound: row() });

            // Act
            now = new Date(NOW.getTime() + 2 * 60_000);
            await port.tryHandle({ inbound: row({ id: 'in-2' }) });
            const afterTwo = sendReply.mock.calls.length;
            now = new Date(NOW.getTime() + 11 * 60_000);
            await port.tryHandle({ inbound: row({ id: 'in-3' }) });

            // Assert
            expect(afterTwo).toBe(1);
            expect(sendReply).toHaveBeenCalledTimes(2);
        });

        it('should hand the brake slot back when the send throws, and still propagate', async () => {
            // Arrange
            let fail = true;
            const sendReply = vi.fn<LinkingPortDeps['sendReply']>(async () => {
                if (fail) throw new Error('socket hang up');
                return { ok: true };
            });
            const port = createLinkingPort({
                ...inertReviewDeps(),
                sendReply,
                bind: vi.fn(),
                links: { findActiveByPhone: vi.fn(async () => null) },
                panelUrl: () => PANEL,
                now: () => NOW
            });
            await expect(port.tryHandle({ inbound: row() })).rejects.toThrow('socket hang up');
            fail = false;

            // Act
            await port.tryHandle({ inbound: row({ id: 'in-2' }) });

            // Assert
            expect(sendReply).toHaveBeenCalledTimes(2);
        });

        it('should hand the brake slot back when the notice failed, so the next message gets one', async () => {
            // Arrange
            let sendResult: Awaited<ReturnType<LinkingPortDeps['sendReply']>> = {
                ok: false,
                code: 'window_closed'
            };
            const sendReply = vi.fn<LinkingPortDeps['sendReply']>(async () => sendResult);
            const port = createLinkingPort({
                ...inertReviewDeps(),
                sendReply,
                bind: vi.fn(),
                links: { findActiveByPhone: vi.fn(async () => null) },
                panelUrl: () => PANEL,
                now: () => NOW
            });
            await port.tryHandle({ inbound: row() });
            sendResult = { ok: true };

            // Act
            await port.tryHandle({ inbound: row({ id: 'in-2' }) });

            // Assert
            expect(sendReply).toHaveBeenCalledTimes(2);
        });

        it('should notify each number once', async () => {
            // Arrange
            const { port, sendReply } = setup();

            // Act
            await port.tryHandle({ inbound: row() });
            await port.tryHandle({ inbound: row({ id: 'in-2', fromPhone: '+5493442999999' }) });

            // Assert
            expect(sendReply).toHaveBeenCalledTimes(2);
        });

        it('should send the notice for a button reply and never treat it as a code', async () => {
            // Arrange
            const { port, sendReply, bind } = setup();

            // Act
            const result = await port.tryHandle({
                inbound: row({ type: 'interactive', body: 'HOS-K7PM-3QXD', buttonPayload: 'x' })
            });

            // Assert
            expect(result).toEqual({ handled: true });
            expect(bind).not.toHaveBeenCalled();
            expect(sendReply).toHaveBeenCalledWith(
                expect.objectContaining({ kind: 'unlinked_notice' })
            );
        });

        it('should send the notice for a voice note from an unlinked number (HOS-2923 AC-2)', async () => {
            // Arrange
            const { port, sendReply, bind } = setup();

            // Act
            const result = await port.tryHandle({
                inbound: row({
                    type: 'audio',
                    body: null,
                    mediaId: 'media-1'
                } as Partial<InboundRow>)
            });

            // Assert
            expect(result).toEqual({ handled: true });
            expect(bind).not.toHaveBeenCalled();
            expect(sendReply).toHaveBeenCalledWith(
                expect.objectContaining({ kind: 'unlinked_notice' })
            );
        });

        it('should not retry a failed notice', async () => {
            // Arrange
            const { port } = setup({ sendResult: { ok: false, code: 'window_closed' } });

            // Act
            const result = await port.tryHandle({ inbound: row() });

            // Assert
            expect(result).toEqual({ handled: true });
        });
    });

    describe('linked numbers', () => {
        it('should not handle a message from a linked number', async () => {
            // Arrange
            const { port, sendReply, bind } = setup({ active: true });

            // Act
            const result = await port.tryHandle({ inbound: row({ body: 'HOS-K7PM-3QXD' }) });

            // Assert
            expect(result).toEqual({ handled: false });
            expect(bind).not.toHaveBeenCalled();
            expect(sendReply).not.toHaveBeenCalled();
        });
    });

    describe('malformed sender', () => {
        it('should swallow an unreadable wa_id: no throw, no reply, no bind', async () => {
            // Arrange
            const { port, sendReply, bind, findActiveByPhone } = setup();

            // Act
            const result = await port.tryHandle({
                inbound: row({ fromPhone: 'not-a-number', body: 'HOS-K7PM-3QXD' })
            });

            // Assert
            expect(result).toEqual({ handled: true });
            expect(findActiveByPhone).not.toHaveBeenCalled();
            expect(bind).not.toHaveBeenCalled();
            expect(sendReply).not.toHaveBeenCalled();
        });

        it('should rethrow errors that are not a phone problem', async () => {
            // Arrange
            const { port, findActiveByPhone } = setup();
            findActiveByPhone.mockRejectedValueOnce(new Error('db down'));

            // Act
            const run = port.tryHandle({ inbound: row() });

            // Assert
            await expect(run).rejects.toThrow('db down');
        });
    });
});
