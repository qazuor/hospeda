/**
 * HOS-2971: the linking port answers a fresh link with the Hospedín welcome.
 * Split out of `linking-port.test.ts` (size limit); same fakes, with the
 * welcome builder injected so its fallback can be exercised.
 */

import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/utils/redis', () => ({ getRedisClient: vi.fn(async () => undefined) }));

import { WHATSAPP_COPY } from '../../../src/whatsapp/copy';
import {
    createLinkingPort,
    type LinkingPortDeps
} from '../../../src/whatsapp/linking/linking-port';
import type { InboundRow } from '../../../src/whatsapp/processing/inbound-processor';

const NOW = new Date('2026-12-05T12:00:00Z');
const PHONE = '+5493442123456';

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

const setup = (input?: {
    readonly active?: boolean;
    readonly bind?: BindResult;
    readonly welcomeError?: Error;
}) => {
    const sendReply = vi.fn<LinkingPortDeps['sendReply']>(async () => ({ ok: true as const }));
    const buildWelcome = vi.fn<LinkingPortDeps['buildWelcome']>(async ({ userId }) => {
        if (input?.welcomeError) throw input.welcomeError;
        return `welcome for ${userId}`;
    });
    const port = createLinkingPort({
        sendReply,
        bind: vi.fn(async () => input?.bind ?? ({ status: 'invalid_code' } as BindResult)),
        links: {
            findActiveByPhone: vi.fn(async () =>
                input?.active ? ({ userId: 'u-1', phoneE164: PHONE } as never) : null
            )
        },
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
        panelUrl: () => 'https://hospeda.test/es/mi-cuenta/asistentes-ia/',
        contactUrl: () => 'https://hospeda.test/es/contacto/',
        now: () => NOW,
        buildWelcome
    });
    return { port, sendReply, buildWelcome };
};

describe('createLinkingPort: the link welcome (HOS-2971)', () => {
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
});
