import { describe, expect, it, vi } from 'vitest';
import { WHATSAPP_COPY } from '../../../src/whatsapp/copy';
import {
    createProcessInboundDispatch,
    INBOUND_LEASE_MS,
    type InboundProcessorDeps,
    type InboundRow,
    processInbound
} from '../../../src/whatsapp/processing/inbound-processor';

/**
 * HOS-2185 T-024: claim, dispatch, finish. Models and ports are in-memory
 * fakes: the global @repo/db mock has no WhatsApp models.
 */

const row = (overrides: Partial<InboundRow> = {}): InboundRow =>
    ({
        id: 'in-1',
        wamid: 'wamid.A',
        fromPhone: '+5493442123456',
        userId: null,
        type: 'text',
        body: 'hola',
        buttonPayload: null,
        ...overrides
    }) as InboundRow;

const setup = (input?: {
    readonly claimed?: InboundRow | null;
    readonly linkingHandled?: boolean;
    readonly linkingError?: Error;
    readonly conversationError?: Error;
    readonly sendResult?: Awaited<ReturnType<InboundProcessorDeps['sendReply']>>;
    readonly markReadError?: Error;
    readonly claimError?: Error;
}) => {
    const claimed = input?.claimed === undefined ? row() : input.claimed;
    const calls: string[] = [];
    const deps: InboundProcessorDeps = {
        inbound: {
            claimForProcessing: vi.fn(async () => {
                if (input?.claimError) throw input.claimError;
                return claimed;
            }),
            markDone: vi.fn(async () => true),
            markIgnored: vi.fn(async () => true)
        } as unknown as InboundProcessorDeps['inbound'],
        isEnabled: () => true,
        markAsRead: vi.fn(async () => {
            calls.push('markAsRead');
            if (input?.markReadError) throw input.markReadError;
        }),
        sendReply: vi.fn(async () => {
            calls.push('sendReply');
            return input?.sendResult ?? { ok: true as const };
        }),
        linking: {
            tryHandle: vi.fn(async () => {
                calls.push('linking');
                if (input?.linkingError) throw input.linkingError;
                return { handled: input?.linkingHandled ?? false };
            })
        },
        conversation: {
            handle: vi.fn(async () => {
                calls.push('conversation');
                if (input?.conversationError) throw input.conversationError;
            })
        }
    };
    return { deps, calls };
};

describe('processInbound', () => {
    it('answers an image with the non_text copy and marks the row done', async () => {
        const { deps } = setup({ claimed: row({ type: 'other', body: null }) });

        const result = await processInbound({ inboundId: 'in-1', deps });

        expect(result.outcome).toBe('done');
        expect(deps.sendReply).toHaveBeenCalledWith({
            userId: null,
            toE164: '+5493442123456',
            inboundId: 'in-1',
            kind: 'non_text',
            text: WHATSAPP_COPY.nonText
        });
        expect(deps.linking.tryHandle).not.toHaveBeenCalled();
        expect(deps.conversation.handle).not.toHaveBeenCalled();
        expect(deps.inbound.markDone).toHaveBeenCalledWith({ id: 'in-1' });
    });

    it('claims with the 5 minute lease', async () => {
        const { deps } = setup();

        await processInbound({ inboundId: 'in-1', deps });

        expect(INBOUND_LEASE_MS).toBe(300_000);
        expect(deps.inbound.claimForProcessing).toHaveBeenCalledWith({
            id: 'in-1',
            leaseMs: INBOUND_LEASE_MS
        });
    });

    it('does nothing when the claim is lost', async () => {
        const { deps } = setup({ claimed: null });

        const result = await processInbound({ inboundId: 'in-1', deps });

        expect(result.outcome).toBe('lost_claim');
        expect(deps.markAsRead).not.toHaveBeenCalled();
        expect(deps.sendReply).not.toHaveBeenCalled();
        expect(deps.linking.tryHandle).not.toHaveBeenCalled();
        expect(deps.conversation.handle).not.toHaveBeenCalled();
        expect(deps.inbound.markDone).not.toHaveBeenCalled();
    });

    it('does not mark the row done and does not throw when a port throws', async () => {
        const { deps } = setup({ conversationError: new Error('boom') });

        const result = await processInbound({ inboundId: 'in-1', deps });

        expect(result.outcome).toBe('error');
        expect(deps.inbound.markDone).not.toHaveBeenCalled();
    });

    it('does not throw when the claim itself fails', async () => {
        const { deps } = setup({ claimError: new Error('db down') });

        const result = await processInbound({ inboundId: 'in-1', deps });

        expect(result.outcome).toBe('error');
        expect(deps.inbound.markDone).not.toHaveBeenCalled();
    });

    it('skips the conversation port when linking handled the message', async () => {
        const { deps, calls } = setup({ linkingHandled: true });

        const result = await processInbound({ inboundId: 'in-1', deps });

        expect(result.outcome).toBe('done');
        expect(calls).toEqual(['markAsRead', 'linking']);
        expect(deps.inbound.markDone).toHaveBeenCalledWith({ id: 'in-1' });
    });

    it('runs linking before conversation, after marking as read', async () => {
        const { deps, calls } = setup();

        await processInbound({ inboundId: 'in-1', deps });

        expect(calls).toEqual(['markAsRead', 'linking', 'conversation']);
        expect(deps.inbound.markDone).toHaveBeenCalledTimes(1);
    });

    it('routes a button reply to the ports, not to the non_text copy', async () => {
        const { deps } = setup({
            claimed: row({ type: 'interactive', buttonPayload: 'wa_send:1', body: 'Enviar' })
        });

        await processInbound({ inboundId: 'in-1', deps });

        expect(deps.sendReply).not.toHaveBeenCalled();
        expect(deps.conversation.handle).toHaveBeenCalledTimes(1);
    });

    it('routes a voice note to linking and the conversation, not to the non_text copy (HOS-2923 AC-2)', async () => {
        const { deps, calls } = setup({
            claimed: row({ type: 'audio', body: null, mediaId: 'media-1' } as Partial<InboundRow>)
        });

        await processInbound({ inboundId: 'in-1', deps });

        expect(deps.sendReply).not.toHaveBeenCalled();
        expect(calls).toEqual(['markAsRead', 'linking', 'conversation']);
    });

    it('keeps going when marking as read fails', async () => {
        const { deps } = setup({ markReadError: new Error('graph 500') });

        const result = await processInbound({ inboundId: 'in-1', deps });

        expect(result.outcome).toBe('done');
        expect(deps.conversation.handle).toHaveBeenCalledTimes(1);
    });

    it('marks done when the non_text reply cannot be sent because the window is closed', async () => {
        const { deps } = setup({
            claimed: row({ type: 'other', body: null }),
            sendResult: { ok: false, code: 'window_closed' }
        });

        const result = await processInbound({ inboundId: 'in-1', deps });

        expect(result.outcome).toBe('done');
        expect(deps.inbound.markDone).toHaveBeenCalled();
    });

    it.each([
        'not_configured',
        'invalid_request'
    ] as const)('marks done when the non_text reply fails with %s, which a retry cannot fix', async (code) => {
        const { deps } = setup({
            claimed: row({ type: 'other', body: null }),
            sendResult: { ok: false, code }
        });

        const result = await processInbound({ inboundId: 'in-1', deps });

        expect(result.outcome).toBe('done');
        expect(deps.inbound.markDone).toHaveBeenCalled();
    });

    it('leaves the row for retry when the non_text reply fails transiently', async () => {
        const { deps } = setup({
            claimed: row({ type: 'other', body: null }),
            sendResult: { ok: false, code: 'rate_limited' }
        });

        const result = await processInbound({ inboundId: 'in-1', deps });

        expect(result.outcome).toBe('error');
        expect(deps.inbound.markDone).not.toHaveBeenCalled();
    });
});

describe('createProcessInboundDispatch', () => {
    it('processes each id in order', async () => {
        const seen: string[] = [];
        const dispatch = createProcessInboundDispatch({
            process: async ({ inboundId }) => {
                seen.push(inboundId);
                return { outcome: 'done' };
            }
        });

        await dispatch({ inboundIds: ['a', 'b', 'c'] });

        expect(seen).toEqual(['a', 'b', 'c']);
    });

    it('never throws and keeps processing after a failure', async () => {
        const seen: string[] = [];
        const dispatch = createProcessInboundDispatch({
            process: async ({ inboundId }) => {
                seen.push(inboundId);
                if (inboundId === 'a') throw new Error('unexpected');
                return { outcome: 'done' };
            }
        });

        await expect(dispatch({ inboundIds: ['a', 'b'] })).resolves.toBeUndefined();
        expect(seen).toEqual(['a', 'b']);
    });
});
