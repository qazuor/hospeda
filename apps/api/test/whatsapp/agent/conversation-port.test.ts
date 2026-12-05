import { describe, expect, it, vi } from 'vitest';
import { createConversationPort } from '../../../src/whatsapp/agent/conversation-handler';
import { inbound, LINK, makeHarness, PHONE, USER_ID } from './conversation-handler.fixtures';

/**
 * HOS-2185 T-047: the port the processor calls after linking did not handle a
 * message. It finds the link of the sender and hands over to the handler.
 */

describe('createConversationPort', () => {
    it('should look up the active link of the sender and answer through the handler', async () => {
        // Arrange
        const h = makeHarness();
        const findActiveByPhone = vi.fn(async () => ({ ...LINK, id: 'link-1' }));
        const port = createConversationPort({
            links: { findActiveByPhone } as never,
            deps: h.deps
        });

        // Act
        await port.handle({ inbound: inbound() });

        // Assert
        expect(findActiveByPhone).toHaveBeenCalledWith({ phoneE164: PHONE });
        expect(h.sent[0]).toMatchObject({ kind: 'reply', userId: USER_ID });
    });

    it('should do nothing when the link was revoked meanwhile', async () => {
        // Arrange
        const h = makeHarness();
        const port = createConversationPort({
            links: { findActiveByPhone: vi.fn(async () => null) } as never,
            deps: h.deps
        });

        // Act
        await port.handle({ inbound: inbound() });

        // Assert
        expect(h.calls).toEqual([]);
    });
});
