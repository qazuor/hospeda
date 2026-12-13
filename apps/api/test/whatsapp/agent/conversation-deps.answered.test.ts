import { beforeEach, describe, expect, it, vi } from 'vitest';

const { findAll } = vi.hoisted(() => ({ findAll: vi.fn() }));

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    whatsappOutboundMessageModel: { findAll }
}));

import { createDefaultConversationDeps } from '../../../src/whatsapp/agent/conversation-deps';

/**
 * HOS-2185 H2: what counts as "this inbound message already got its answer".
 * A write tool answers with confirmation buttons, so a turn that left one must
 * not be rerun by the recovery pass.
 */

const rows = (items: ReadonlyArray<{ kind: string; status: string }>) =>
    findAll.mockResolvedValue({ items, total: items.length });

describe('createDefaultConversationDeps: wasAnswered', () => {
    beforeEach(() => {
        findAll.mockReset();
    });

    it.each([
        'reply',
        'confirmation',
        'expired_action',
        'not_in_plan',
        'quota_cut_off',
        'quota_limit_reply'
    ])('should treat a delivered %s as an answer', async (kind) => {
        // Arrange
        rows([{ kind, status: 'sent' }]);
        const deps = createDefaultConversationDeps({ sendReply: vi.fn() });

        // Act + Assert
        expect(await deps.wasAnswered({ inboundId: 'in-1' })).toBe(true);
    });

    it('should not treat a failed confirmation or an unrelated notice as an answer', async () => {
        // Arrange
        rows([
            { kind: 'confirmation', status: 'failed' },
            { kind: 'quota_warning_80', status: 'sent' }
        ]);
        const deps = createDefaultConversationDeps({ sendReply: vi.fn() });

        // Act + Assert
        expect(await deps.wasAnswered({ inboundId: 'in-1' })).toBe(false);
    });
});
