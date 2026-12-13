import { describe, expect, it } from 'vitest';
import { handleLinkedMessage } from '../../../src/whatsapp/agent/conversation-handler';
import { inbound, LINK, makeHarness } from './conversation-handler.fixtures';

/**
 * HOS-2185 H1: a link outlives the account state. A banned or soft-deleted
 * user resolves to no actor, and the message gets silence: no gate, no model,
 * no tool, no reply. The row is finished (the call returns) so no retry runs.
 */

const expectSilence = (h: ReturnType<typeof makeHarness>) => {
    expect(h.calls).toEqual([]);
    expect(h.sent).toEqual([]);
    expect(h.runAgent).not.toHaveBeenCalled();
    expect(h.resolveButton).not.toHaveBeenCalled();
    expect(h.evaluateGate).not.toHaveBeenCalled();
    expect(h.toolHandler).not.toHaveBeenCalled();
    expect(h.usage).toEqual([]);
};

describe('handleLinkedMessage: account no longer allowed', () => {
    it('should stay silent and finish the row for a text from a banned or deleted user', async () => {
        // Arrange
        const h = makeHarness({ actor: null });

        // Act
        const run = handleLinkedMessage({ link: LINK, inbound: inbound(), deps: h.deps });

        // Assert
        await expect(run).resolves.toBeUndefined();
        expect(h.deps.buildActor).toHaveBeenCalledWith({ userId: LINK.userId });
        expectSilence(h);
    });

    it('should stay silent and never resolve the tap of a button from a banned or deleted user', async () => {
        // Arrange
        const h = makeHarness({ actor: null });
        const row = inbound({ type: 'interactive', body: null, buttonPayload: 'confirm:abc' });

        // Act
        const run = handleLinkedMessage({ link: LINK, inbound: row, deps: h.deps });

        // Assert
        await expect(run).resolves.toBeUndefined();
        expectSilence(h);
    });

    it('should answer normally when the account is allowed', async () => {
        // Arrange
        const h = makeHarness();

        // Act
        await handleLinkedMessage({ link: LINK, inbound: inbound(), deps: h.deps });

        // Assert
        expect(h.runAgent).toHaveBeenCalledTimes(1);
        expect(h.sent).toHaveLength(1);
    });
});
