import { describe, expect, it } from 'vitest';
import {
    buildButtonOutcomeNote,
    buildPendingContext,
    SYSTEM_NOTE_PREFIX
} from '../../../src/whatsapp/agent/conversation-context';
import { handleLinkedMessage } from '../../../src/whatsapp/agent/conversation-handler';
import { appendNote, type HistoryStoreDeps } from '../../../src/whatsapp/agent/history-store';
import { inbound, LINK, makeHarness } from './conversation-handler.fixtures';

/**
 * HOS-2901 / HOS-2902: the model must know about previews waiting for a tap
 * and about the outcome of button taps it never sees.
 */

const PREVIEW = 'Cambiar la descripción de «Cabaña Sol» a: «Vista al río».';
const button = () => inbound({ type: 'interactive', body: 'Enviar', buttonPayload: 'wa_send:abc' });

describe('buildPendingContext', () => {
    it('should be empty when nothing is pending', () => {
        expect(buildPendingContext({ pending: [] })).toBe('');
    });

    it('should quote each preview and forbid claiming nothing was prepared', () => {
        // Act
        const text = buildPendingContext({
            pending: [{ toolName: 'update_listing_basic', previewText: PREVIEW }]
        });

        // Assert
        expect(text).toContain(PREVIEW);
        expect(text).toContain('nunca digas que no se preparó nada');
        expect(text).toContain('NO confirma nada');
    });

    it('should clip a very long preview', () => {
        const text = buildPendingContext({
            pending: [{ toolName: 't', previewText: 'x'.repeat(5000) }]
        });
        expect(text.length).toBeLessThan(2000);
    });
});

describe('buildButtonOutcomeNote', () => {
    it.each([
        ['sent', 'se ejecutó'],
        ['cancelled', 'Cancelar'],
        ['failed', 'no se pudo completar'],
        ['expired', 'vencida']
    ] as const)('should describe the %s outcome', (outcome, fragment) => {
        const note = buildButtonOutcomeNote({ outcome, previewText: PREVIEW });
        expect(note.startsWith(SYSTEM_NOTE_PREFIX)).toBe(true);
        expect(note).toContain(fragment);
    });
});

describe('appendNote', () => {
    it('should store exactly one assistant row', async () => {
        // Arrange
        const rows: Array<{ role: string; content: string; toolCalls: unknown }> = [];
        const deps = {
            now: () => new Date('2026-12-05T12:00:00Z'),
            port: {
                insertMessages: async (i: { messages: typeof rows }) => {
                    rows.push(...i.messages);
                }
            }
        } as unknown as HistoryStoreDeps;

        // Act
        await appendNote({ conversationId: 'c1', text: 'nota' }, deps);

        // Assert
        expect(rows).toEqual([expect.objectContaining({ role: 'assistant', content: 'nota' })]);
        expect(rows[0]?.toolCalls).toBeNull();
    });
});

describe('handleLinkedMessage: pending previews (HOS-2901)', () => {
    it('should tell the model a preview is pending when the user types "si"', async () => {
        // Arrange
        const h = makeHarness({
            pending: [{ toolName: 'update_listing_basic', previewText: PREVIEW }]
        });

        // Act
        await handleLinkedMessage({ link: LINK, inbound: inbound({ body: 'si' }), deps: h.deps });

        // Assert
        const system = h.requests[0]?.system ?? '';
        expect(system).toContain(PREVIEW);
        expect(system).toContain('Solo los botones');
    });

    it('should leave the prompt untouched when nothing is pending', async () => {
        const h = makeHarness();
        await handleLinkedMessage({ link: LINK, inbound: inbound(), deps: h.deps });
        expect(h.requests[0]?.system).not.toContain('ESTADO ACTUAL');
    });

    it('should still answer when the pending read fails', async () => {
        // Arrange
        const h = makeHarness({ pendingError: new Error('db down') });

        // Act
        await handleLinkedMessage({ link: LINK, inbound: inbound(), deps: h.deps });

        // Assert
        expect(h.requests[0]?.system).not.toContain('ESTADO ACTUAL');
        expect(h.sent.at(-1)?.kind).toBe('reply');
    });

    it('should never resolve a pending action itself for a typed text', async () => {
        const h = makeHarness({
            pending: [{ toolName: 'update_listing_basic', previewText: PREVIEW }]
        });
        await handleLinkedMessage({ link: LINK, inbound: inbound({ body: 'dale' }), deps: h.deps });
        expect(h.resolveButton).not.toHaveBeenCalled();
    });
});

describe('handleLinkedMessage: button outcomes in the history (HOS-2902)', () => {
    it('should store a note saying the confirmation ran', async () => {
        // Arrange
        const h = makeHarness({
            button: {
                outcome: 'sent',
                kind: 'reply',
                text: 'Listo, ya está hecho.',
                previewText: PREVIEW
            }
        });

        // Act
        await handleLinkedMessage({ link: LINK, inbound: button(), deps: h.deps });

        // Assert
        expect(h.notes).toHaveLength(1);
        expect(h.notes[0]?.conversationId).toBe('conv-1');
        expect(h.notes[0]?.text).toContain('tocó Enviar');
        expect(h.notes[0]?.text).toContain(PREVIEW);
        expect(h.runAgent).not.toHaveBeenCalled();
    });

    it('should store a note saying the cancellation happened', async () => {
        const h = makeHarness({
            button: { outcome: 'cancelled', kind: 'reply', text: 'x', previewText: PREVIEW }
        });
        await handleLinkedMessage({ link: LINK, inbound: button(), deps: h.deps });
        expect(h.notes[0]?.text).toContain('tocó Cancelar');
    });

    it('should not throw nor resend when the note cannot be stored', async () => {
        // Arrange
        const h = makeHarness({ noteError: new Error('db down') });

        // Act
        await handleLinkedMessage({ link: LINK, inbound: button(), deps: h.deps });

        // Assert
        expect(h.sent).toHaveLength(1);
    });
});
