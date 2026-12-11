import { describe, expect, it } from 'vitest';
import { handleLinkedMessage } from '../../../src/whatsapp/agent/conversation-handler';
import { buildAgentTools } from '../../../src/whatsapp/agent/tool-adapter';
import { WHATSAPP_COPY } from '../../../src/whatsapp/copy';
import {
    inbound,
    interactionRows,
    LINK,
    makeHarness,
    PHONE,
    USER_ID
} from './conversation-handler.fixtures';

/**
 * HOS-2971: the «menu» inside the conversation handler. The keyword and the
 * category taps are answered in code (no model, no gate, nothing counted); an
 * action tap runs the normal agent pipeline with the action's prompt. The
 * harness gives the agent two tools (`get_listing_stats`, `get_whatsapp_usage`),
 * so the menu holds «Estadísticas» and «Mi plan» only.
 */

const tap = (payload: string, title = 'x') =>
    inbound({ type: 'interactive', body: title, buttonPayload: payload });

describe('handleLinkedMessage: the «menu» keyword', () => {
    it.each([
        'menu',
        'Menu',
        'MENÚ',
        ' menú '
    ])('answers %j with the level-1 list without calling the model or the gate', async (body) => {
        // Arrange
        const h = makeHarness();

        // Act
        await handleLinkedMessage({ link: LINK, inbound: inbound({ body }), deps: h.deps });

        // Assert
        expect(h.runAgent).not.toHaveBeenCalled();
        expect(h.getAiService).not.toHaveBeenCalled();
        expect(h.evaluateGate).not.toHaveBeenCalled();
        expect(h.recordUsage).not.toHaveBeenCalled();
        expect(h.lists).toHaveLength(1);
        expect(h.lists[0]).toMatchObject({
            userId: USER_ID,
            toE164: PHONE,
            inboundId: 'in-1',
            kind: 'reply'
        });
        expect(h.lists[0]?.list.rows.map((row) => row.id)).toEqual([
            'wa_menu:cat:stats',
            'wa_menu:cat:plan'
        ]);
        expect(h.sent).toEqual([]);
    });

    it('falls back to the same content as plain text when the list is refused', async () => {
        // Arrange
        const h = makeHarness({ listResult: { ok: false, code: 'invalid_request' } });

        // Act
        await handleLinkedMessage({ link: LINK, inbound: inbound({ body: 'menu' }), deps: h.deps });

        // Assert
        expect(h.lists).toHaveLength(1);
        expect(h.sent).toHaveLength(1);
        expect(h.sent[0]?.kind).toBe('reply');
        expect(h.sent[0]?.text).toContain('• Estadísticas\n• Mi plan');
        expect(h.sent[0]?.text).toContain(WHATSAPP_COPY.menuTextFallbackClosing);
        expect(h.runAgent).not.toHaveBeenCalled();
    });

    it('falls back to text when sending the list throws', async () => {
        // Arrange
        const h = makeHarness({ listError: new Error('boom') });

        // Act
        await handleLinkedMessage({ link: LINK, inbound: inbound({ body: 'menu' }), deps: h.deps });

        // Assert
        expect(h.sent[0]?.text).toContain('• Estadísticas');
    });

    it('says there is nothing to show when the account has no menu tool', async () => {
        // Arrange
        const h = makeHarness();
        const deps = {
            ...h.deps,
            buildTools: (input: Parameters<typeof h.deps.buildTools>[0]) =>
                buildAgentTools({ ...input, definitions: [] }).filter(
                    (tool) => tool.name !== 'get_whatsapp_usage'
                )
        };

        // Act
        await handleLinkedMessage({ link: LINK, inbound: inbound({ body: 'menu' }), deps });

        // Assert
        expect(h.lists).toEqual([]);
        expect(h.sent.map((m) => m.text)).toEqual([WHATSAPP_COPY.menuEmpty]);
    });

    it('lets a sentence that only contains the word reach the agent', async () => {
        // Arrange
        const h = makeHarness();

        // Act
        await handleLinkedMessage({
            link: LINK,
            inbound: inbound({ body: 'mostrame el menu de opciones' }),
            deps: h.deps
        });

        // Assert
        expect(h.runAgent).toHaveBeenCalledTimes(1);
        expect(h.lists).toEqual([]);
    });
});

describe('handleLinkedMessage: menu taps', () => {
    it('answers a category tap with its level-2 list, without the model or the gate', async () => {
        // Arrange
        const h = makeHarness();

        // Act
        await handleLinkedMessage({ link: LINK, inbound: tap('wa_menu:cat:plan'), deps: h.deps });

        // Assert
        expect(h.runAgent).not.toHaveBeenCalled();
        expect(h.evaluateGate).not.toHaveBeenCalled();
        expect(h.resolveButton).not.toHaveBeenCalled();
        expect(h.lists[0]?.list.rows.map((row) => row.id)).toEqual(['wa_menu:act:whatsapp_usage']);
        expect(h.lists[0]?.list.body).toContain('Mi plan');
    });

    it('falls back to text for a level-2 list that cannot be sent', async () => {
        // Arrange
        const h = makeHarness({ listResult: { ok: false, code: 'unknown' } });

        // Act
        await handleLinkedMessage({ link: LINK, inbound: tap('wa_menu:cat:stats'), deps: h.deps });

        // Assert
        expect(h.sent[0]?.text).toContain('• Visitas de una ficha');
        expect(h.runAgent).not.toHaveBeenCalled();
    });

    it('runs an action tap through the agent with its prompt as the owner message', async () => {
        // Arrange
        const h = makeHarness();

        // Act
        await handleLinkedMessage({
            link: LINK,
            inbound: tap('wa_menu:act:listing_stats', 'Visitas de una ficha'),
            deps: h.deps
        });

        // Assert
        expect(h.evaluateGate).toHaveBeenCalledTimes(1);
        expect(h.runAgent).toHaveBeenCalledTimes(1);
        const messages = h.requests[0]?.messages ?? [];
        expect(messages[messages.length - 1]).toEqual({
            role: 'user',
            content: 'Quiero ver las estadísticas de una de mis fichas.'
        });
        expect(h.resolveButton).not.toHaveBeenCalled();
        expect(h.sent.map((m) => m.text)).toEqual(['Tu cabaña tuvo 120 vistas este mes.']);
        expect(interactionRows(h.usage)).toHaveLength(1);
        expect(h.appended[0]?.userText).toBe('Quiero ver las estadísticas de una de mis fichas.');
    });

    it('answers a tap on an action the account cannot use with the level-1 list, never the agent', async () => {
        // Arrange
        const h = makeHarness();

        // Act
        await handleLinkedMessage({
            link: LINK,
            inbound: tap('wa_menu:act:review_reply'),
            deps: h.deps
        });

        // Assert
        expect(h.runAgent).not.toHaveBeenCalled();
        expect(h.lists[0]?.list.rows.map((row) => row.id)).toEqual([
            'wa_menu:cat:stats',
            'wa_menu:cat:plan'
        ]);
    });

    it.each([
        'wa_menu:cat:reviews',
        'wa_menu:nope',
        'wa_menu:act:'
    ])('answers the unusable row %j with the level-1 list', async (payload) => {
        // Arrange
        const h = makeHarness();

        // Act
        await handleLinkedMessage({ link: LINK, inbound: tap(payload), deps: h.deps });

        // Assert
        expect(h.runAgent).not.toHaveBeenCalled();
        expect(h.lists[0]?.list.rows[0]?.id).toBe('wa_menu:cat:stats');
    });

    it('still resolves a confirmation button through resolveButton', async () => {
        // Arrange
        const h = makeHarness();

        // Act
        await handleLinkedMessage({ link: LINK, inbound: tap('wa_send:abc'), deps: h.deps });

        // Assert
        expect(h.resolveButton).toHaveBeenCalledTimes(1);
        expect(h.lists).toEqual([]);
    });
});

describe('handleLinkedMessage: menu pilot rule, brake and closed window (HOS-2971)', () => {
    it.each([
        ['the keyword', inbound({ body: 'menu' })],
        ['a category tap', tap('wa_menu:cat:plan')],
        ['an action tap', tap('wa_menu:act:listing_stats')]
    ])('keeps %s silent for an account outside the pilot, consuming nothing', async (_label, row) => {
        // Arrange
        const h = makeHarness({ pilotUserIds: ['00000000-0000-4000-8000-000000000000'] });

        // Act
        await handleLinkedMessage({ link: LINK, inbound: row, deps: h.deps });

        // Assert
        expect(h.lists).toEqual([]);
        expect(h.sent).toEqual([]);
        expect(h.runAgent).not.toHaveBeenCalled();
        expect(h.evaluateGate).not.toHaveBeenCalled();
        expect(h.recordUsage).not.toHaveBeenCalled();
        expect(h.menuBrake.claim).not.toHaveBeenCalled();
    });

    it('answers an account listed in the pilot (case-insensitive)', async () => {
        // Arrange
        const h = makeHarness({ pilotUserIds: [USER_ID.toUpperCase()] });

        // Act
        await handleLinkedMessage({ link: LINK, inbound: inbound({ body: 'menu' }), deps: h.deps });

        // Assert
        expect(h.lists).toHaveLength(1);
    });

    it('brakes a «menu» loop: the repeated keyword gets no second reply', async () => {
        // Arrange
        const h = makeHarness();

        // Act
        await handleLinkedMessage({ link: LINK, inbound: inbound({ body: 'menu' }), deps: h.deps });
        await handleLinkedMessage({
            link: LINK,
            inbound: inbound({ id: 'in-2', body: 'MENÚ' }),
            deps: h.deps
        });

        // Assert
        expect(h.lists).toHaveLength(1);
        expect(h.sent).toEqual([]);
        expect(h.runAgent).not.toHaveBeenCalled();
    });

    it('brakes a repeated category tap but never the keyword-then-category flow', async () => {
        // Arrange
        const h = makeHarness();

        // Act
        await handleLinkedMessage({ link: LINK, inbound: inbound({ body: 'menu' }), deps: h.deps });
        await handleLinkedMessage({ link: LINK, inbound: tap('wa_menu:cat:plan'), deps: h.deps });
        await handleLinkedMessage({ link: LINK, inbound: tap('wa_menu:cat:plan'), deps: h.deps });
        await handleLinkedMessage({ link: LINK, inbound: tap('wa_menu:cat:stats'), deps: h.deps });

        // Assert
        expect(h.lists.map((sent) => sent.list.rows[0]?.id)).toEqual([
            'wa_menu:cat:stats',
            'wa_menu:act:whatsapp_usage',
            'wa_menu:act:listing_stats'
        ]);
    });

    it('hands the slot back when nothing left, so the next «menu» is answered', async () => {
        // Arrange
        const h = makeHarness({
            listResult: { ok: false, code: 'unknown' },
            sendResults: [{ ok: false, code: 'unknown' }, { ok: true }]
        });

        // Act
        await handleLinkedMessage({ link: LINK, inbound: inbound({ body: 'menu' }), deps: h.deps });
        await handleLinkedMessage({
            link: LINK,
            inbound: inbound({ id: 'in-2', body: 'menu' }),
            deps: h.deps
        });

        // Assert
        expect(h.menuBrake.release).toHaveBeenCalledTimes(1);
        expect(h.sent).toHaveLength(2);
    });

    it('does not try the text fallback when the list was refused for a closed window', async () => {
        // Arrange
        const h = makeHarness({ listResult: { ok: false, code: 'window_closed' } });

        // Act
        await handleLinkedMessage({ link: LINK, inbound: inbound({ body: 'menu' }), deps: h.deps });
        await handleLinkedMessage({ link: LINK, inbound: tap('wa_menu:cat:plan'), deps: h.deps });

        // Assert
        expect(h.lists).toHaveLength(2);
        expect(h.send).not.toHaveBeenCalled();
        expect(h.menuBrake.release).toHaveBeenCalledTimes(2);
    });
});
