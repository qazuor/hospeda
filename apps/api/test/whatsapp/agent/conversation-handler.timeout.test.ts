import { describe, expect, it } from 'vitest';
import {
    handleLinkedMessage,
    WHATSAPP_AGENT_TURN_TIMEOUT_MS
} from '../../../src/whatsapp/agent/conversation-handler';
import { WHATSAPP_COPY } from '../../../src/whatsapp/copy';
import { INBOUND_LEASE_MS } from '../../../src/whatsapp/processing/inbound-processor';
import { inbound, interactionRows, LINK, makeHarness, NOW } from './conversation-handler.fixtures';

/**
 * HOS-2185 M1: one turn is bounded. The inbound row's lease cannot be renewed,
 * so the turn must always end (and the row be finished) well inside it,
 * otherwise the recovery cron would start a parallel turn on a live row.
 */

describe('handleLinkedMessage: global turn timeout', () => {
    it('should keep the lease comfortably above the turn timeout', () => {
        // Assert: the agent run is the long part; sends and storage ride on the margin
        expect(INBOUND_LEASE_MS).toBeGreaterThanOrEqual(WHATSAPP_AGENT_TURN_TIMEOUT_MS * 3);
    });

    it('should answer with the failure copy when a model call never returns', async () => {
        // Arrange
        const h = makeHarness();
        h.runAgent.mockImplementationOnce(() => new Promise(() => undefined));

        // Act
        const run = handleLinkedMessage({
            link: LINK,
            inbound: inbound(),
            deps: { ...h.deps, turnTimeoutMs: 20 }
        });

        // Assert
        await expect(run).resolves.toBeUndefined();
        expect(h.sent).toEqual([
            expect.objectContaining({ kind: 'reply', text: WHATSAPP_COPY.internalFailure })
        ]);
        expect(interactionRows(h.usage)).toHaveLength(0);
        expect(h.appended).toEqual([]);
    });

    it('should stop the loop at the next step boundary once the deadline passed', async () => {
        // Arrange: the first tool call takes "ten minutes" on the clock
        const h = makeHarness();
        let late = false;
        h.toolHandler.mockImplementation(() => {
            late = true;
        });
        const deps = {
            ...h.deps,
            now: () => (late ? new Date(NOW.getTime() + 10 * 60_000) : NOW),
            turnTimeoutMs: 60_000
        };

        // Act
        await handleLinkedMessage({ link: LINK, inbound: inbound(), deps });

        // Assert: the tool ran, the second model step did not, the user got the failure copy
        expect(h.toolHandler).toHaveBeenCalledTimes(1);
        expect(h.sent).toEqual([
            expect.objectContaining({ kind: 'reply', text: WHATSAPP_COPY.internalFailure })
        ]);
        expect(interactionRows(h.usage)).toHaveLength(0);
    });

    it('should not interfere with a turn that finishes in time', async () => {
        // Arrange
        const h = makeHarness();

        // Act
        await handleLinkedMessage({ link: LINK, inbound: inbound(), deps: h.deps });

        // Assert
        expect(h.sent).toEqual([
            expect.objectContaining({ kind: 'reply', text: 'Tu cabaña tuvo 120 vistas este mes.' })
        ]);
        expect(interactionRows(h.usage)).toHaveLength(1);
    });
});
