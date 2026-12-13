import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createConversationPort } from '../../../src/whatsapp/agent/conversation-handler';
import { createLinkingPort } from '../../../src/whatsapp/linking/linking-port';
import {
    type InboundProcessorDeps,
    processInbound
} from '../../../src/whatsapp/processing/inbound-processor';
import { inbound, LINK, makeHarness } from '../agent/conversation-handler.fixtures';

/**
 * HOS-2185 T-048: the processor composed with the REAL linking port and the
 * REAL conversation port (only the stores, the sender and the model are fakes).
 * Covers spec 6.5 step 1 and AC-1.
 */

const counters = vi.hoisted(() => ({ linking: 0, conversation: 0 }));

vi.mock('../../../src/whatsapp/linking/linking-port', async (importOriginal) => {
    const original =
        await importOriginal<typeof import('../../../src/whatsapp/linking/linking-port')>();
    return {
        ...original,
        createLinkingPort: (...args: Parameters<typeof original.createLinkingPort>) => {
            counters.linking += 1;
            return original.createLinkingPort(...args);
        }
    };
});

// The global @repo/db mock has no WhatsApp models and throws on reading one.
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    whatsappInboundMessageModel: {}
}));

vi.mock('../../../src/whatsapp/agent/conversation-deps', () => ({
    createDefaultConversationPort: () => {
        counters.conversation += 1;
        return { handle: async () => undefined };
    }
}));

const compose = (input: { readonly linked: boolean; readonly enabled: boolean }) => {
    const h = makeHarness();
    const findActiveByPhone = vi.fn(async () => (input.linked ? { ...LINK, id: 'link-1' } : null));
    const claimed = inbound();
    const deps: InboundProcessorDeps = {
        inbound: {
            claimForProcessing: vi.fn(async () => claimed),
            markDone: vi.fn(async () => true),
            markIgnored: vi.fn(async () => true)
        } as unknown as InboundProcessorDeps['inbound'],
        isEnabled: () => input.enabled,
        markAsRead: vi.fn(async () => undefined),
        sendReply: h.send as unknown as InboundProcessorDeps['sendReply'],
        linking: createLinkingPort({
            sendReply: h.send as unknown as InboundProcessorDeps['sendReply'],
            buildWelcome: async () => 'welcome',
            links: { findActiveByPhone } as never,
            // HOS-2939 stores: no resolved link review is owed to this number.
            reviews: {
                findUnnotifiedResolvedByPhone: vi.fn(async () => null),
                markRequesterNotified: vi.fn()
            } as never,
            panelUrl: () => 'https://hospeda.test/es/mi-cuenta/asistentes-ia/',
            now: () => new Date('2026-12-05T12:00:00Z'),
            fixedReplyBrake: {
                claim: async () => ({ first: true }),
                release: async () => undefined
            },
            capWindow: { claim: async () => ({ first: true }) }
        }),
        conversation: createConversationPort({
            deps: h.deps,
            links: { findActiveByPhone } as never
        })
    };
    return { deps, h, findActiveByPhone };
};

describe('inbound processor composition', () => {
    beforeEach(() => {
        counters.linking = 0;
        counters.conversation = 0;
    });

    it('should hand a linked sender to the conversation handler, not to linking replies', async () => {
        // Arrange
        const { deps, h } = compose({ linked: true, enabled: true });

        // Act
        const result = await processInbound({ inboundId: 'in-1', deps });

        // Assert
        expect(result.outcome).toBe('done');
        expect(h.runAgent).toHaveBeenCalledTimes(1);
        expect(h.sent.map((s) => s.kind)).toEqual(['reply']);
        expect(deps.inbound.markDone).toHaveBeenCalledWith({ id: 'in-1' });
    });

    it('should answer an unlinked sender in the linking port only', async () => {
        // Arrange
        const { deps, h } = compose({ linked: false, enabled: true });

        // Act
        const result = await processInbound({ inboundId: 'in-1', deps });

        // Assert
        expect(result.outcome).toBe('done');
        expect(h.sent.map((s) => s.kind)).toEqual(['unlinked_notice']);
        expect(h.runAgent).not.toHaveBeenCalled();
        expect(h.evaluateGate).not.toHaveBeenCalled();
    });

    it('should ignore the row and send nothing with the flag off (AC-1)', async () => {
        // Arrange
        const { deps, h, findActiveByPhone } = compose({ linked: true, enabled: false });

        // Act
        const result = await processInbound({ inboundId: 'in-1', deps });

        // Assert
        expect(result.outcome).toBe('ignored');
        expect(deps.inbound.markIgnored).toHaveBeenCalledWith({ id: 'in-1' });
        expect(deps.inbound.markDone).not.toHaveBeenCalled();
        expect(h.send).not.toHaveBeenCalled();
        expect(deps.markAsRead).not.toHaveBeenCalled();
        expect(findActiveByPhone).not.toHaveBeenCalled();
        expect(h.runAgent).not.toHaveBeenCalled();
    });

    it('should leave the row for retry when marking it ignored fails', async () => {
        // Arrange
        const { deps, h } = compose({ linked: true, enabled: false });
        (deps.inbound.markIgnored as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
            new Error('db down')
        );

        // Act
        const result = await processInbound({ inboundId: 'in-1', deps });

        // Assert
        expect(result.outcome).toBe('error');
        expect(h.send).not.toHaveBeenCalled();
    });

    it('should build the real ports once, not once per message', async () => {
        // Arrange: no injected deps, so the processor resolves its own.
        // Act
        await processInbound({ inboundId: 'in-1' });
        await processInbound({ inboundId: 'in-2' });
        await processInbound({ inboundId: 'in-3' });

        // Assert
        expect(counters.linking).toBeLessThanOrEqual(1);
        expect(counters.conversation).toBeLessThanOrEqual(1);
        expect(counters.linking + counters.conversation).toBeGreaterThan(0);
    });
});
