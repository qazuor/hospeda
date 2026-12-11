/**
 * AC-13 (HOS-2921) end to end: the brake is ONE window shared by the linking
 * port (unlinked notice) and the gate (not-in-plan / limit replies). Real brake
 * on its in-process fallback; only the models are faked.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFixedReplyBrake } from '../../../src/whatsapp/gate/fixed-reply-brake';
import {
    evaluateWhatsAppGate,
    type WhatsAppGateDeps
} from '../../../src/whatsapp/gate/whatsapp-assistant-gate';
import {
    createLinkingPort,
    type LinkingPortDeps
} from '../../../src/whatsapp/linking/linking-port';
import { resetReplyWindowMemory } from '../../../src/whatsapp/linking/reply-window';
import type { InboundRow } from '../../../src/whatsapp/processing/inbound-processor';

const PHONE = '+5493442123456';
const NOW = new Date('2026-12-05T12:00:00Z');

const unlinkedRow = { id: 'in-1', fromPhone: PHONE, type: 'text', body: 'hola' } as InboundRow;

/** A user whose plan has no assistant: `hasAccess` false. */
const noAccessDeps = (brake: WhatsAppGateDeps['fixedReplyBrake']): WhatsAppGateDeps =>
    ({
        effectiveSet: vi.fn(async () => ({
            entitlements: { get: () => undefined },
            limits: { get: () => undefined }
        })) as never,
        trials: { findTrial: vi.fn(async () => null) },
        consumption: { countMonthlyAttributed: vi.fn(), countTrialAttributed: vi.fn() },
        outbound: { countByKindInRange: vi.fn(async () => 0) } as never,
        fixedReplyBrake: brake,
        pilotUserIds: () => undefined,
        plansUrl: () => 'https://hospeda.test/es/planes/anfitriones/',
        panelUrl: () => 'https://hospeda.test/es/mi-cuenta/asistentes-ia/',
        addonsUrl: () => 'https://hospeda.test/es/mi-cuenta/complementos/'
    }) as WhatsAppGateDeps;

const makePort = (sendReply: LinkingPortDeps['sendReply'], now: () => Date) =>
    createLinkingPort({
        sendReply,
        bind: vi.fn(),
        buildWelcome: async () => 'welcome',
        links: { findActiveByPhone: vi.fn(async () => null) },
        // HOS-2939 deps, stubbed so the port does not resolve the real models from
        // the global @repo/db mock. No resolved link review is owed to this number.
        codes: {} as never,
        attempts: {} as never,
        reviews: {
            findUnnotifiedResolvedByPhone: vi.fn(async () => null),
            markRequesterNotified: vi.fn()
        } as never,
        reviewContext: {} as never,
        panelUrl: () => 'https://hospeda.test/es/mi-cuenta/asistentes-ia/',
        now
    });

describe('fixed-reply brake shared by linking and gate (AC-13)', () => {
    afterEach(() => resetReplyWindowMemory());

    it('silences a just-linked number without a plan until the 10 minutes pass', async () => {
        // Arrange: the unlinked notice goes out and takes the number's slot.
        let now = NOW;
        const sendReply = vi.fn<LinkingPortDeps['sendReply']>(async () => ({ ok: true }));
        await makePort(sendReply, () => now).tryHandle({ inbound: unlinkedRow });
        const deps = noAccessDeps(createFixedReplyBrake());

        // Act: 2 minutes later the number is linked and has no plan.
        now = new Date(NOW.getTime() + 2 * 60_000);
        const early = await evaluateWhatsAppGate({ userId: 'u-1', phone: PHONE, now, deps });
        now = new Date(NOW.getTime() + 11 * 60_000);
        const late = await evaluateWhatsAppGate({ userId: 'u-1', phone: PHONE, now, deps });

        // Assert
        expect(sendReply).toHaveBeenCalledTimes(1);
        expect(early).toEqual({ decision: 'silent', reason: 'rate_brake' });
        expect(late.decision).toBe('deny_not_in_plan');
    });
});
