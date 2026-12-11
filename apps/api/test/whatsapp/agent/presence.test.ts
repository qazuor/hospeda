/**
 * The real presence port over the Cloud API client: phone form, code-only
 * errors and a channel that is not configured.
 */
import { describe, expect, it, vi } from 'vitest';
import { createWhatsAppPresencePort } from '../../../src/whatsapp/agent/presence';

function fakeClient(ok: boolean) {
    const failure = { ok: false as const, error: { code: 'unknown' as const, message: 'x' } };
    return {
        showTypingIndicator: vi.fn(async () => (ok ? { ok: true as const } : failure)),
        sendReaction: vi.fn(async () => (ok ? { ok: true as const, wamid: 'wamid.R' } : failure)),
        removeReaction: vi.fn(async () => (ok ? { ok: true as const, wamid: 'wamid.R' } : failure))
    };
}

describe('createWhatsAppPresencePort', () => {
    it('shows the typing indicator on the wamid', async () => {
        // Arrange
        const client = fakeClient(true);
        const port = createWhatsAppPresencePort({ getClient: () => client });

        // Act
        await port.showTyping({ wamid: 'wamid.A' });

        // Assert
        expect(client.showTypingIndicator).toHaveBeenCalledWith({ wamid: 'wamid.A' });
    });

    it('reacts to the Graph form of the recipient (no leading +)', async () => {
        // Arrange
        const client = fakeClient(true);
        const port = createWhatsAppPresencePort({ getClient: () => client });

        // Act
        await port.react({ toE164: '+5493442123456', wamid: 'wamid.A', emoji: '👀' });

        // Assert
        expect(client.sendReaction).toHaveBeenCalledWith({
            to: '5493442123456',
            wamid: 'wamid.A',
            emoji: '👀'
        });
    });

    it('takes a reaction back on the Graph form of the recipient', async () => {
        // Arrange
        const client = fakeClient(true);
        const port = createWhatsAppPresencePort({ getClient: () => client });

        // Act
        await port.unreact({ toE164: '+5493442123456', wamid: 'wamid.A' });

        // Assert
        expect(client.removeReaction).toHaveBeenCalledWith({
            to: '5493442123456',
            wamid: 'wamid.A'
        });
    });

    it('rejects a refused removal with the error code only', async () => {
        // Arrange
        const port = createWhatsAppPresencePort({ getClient: () => fakeClient(false) });

        // Act + Assert
        await expect(port.unreact({ toE164: '+5493442123456', wamid: 'wamid.A' })).rejects.toThrow(
            /^reaction removal refused: unknown$/
        );
    });

    it('rejects with the error code only, never the phone or Meta message', async () => {
        // Arrange
        const port = createWhatsAppPresencePort({ getClient: () => fakeClient(false) });

        // Act + Assert
        await expect(port.showTyping({ wamid: 'wamid.A' })).rejects.toThrow(
            'typing indicator refused: unknown'
        );
        await expect(
            port.react({ toE164: '+5493442123456', wamid: 'wamid.A', emoji: '👀' })
        ).rejects.toThrow(/^reaction refused: unknown$/);
    });

    it('does nothing when the channel is not configured', async () => {
        // Arrange
        const port = createWhatsAppPresencePort({ getClient: () => null });

        // Act + Assert
        await expect(port.showTyping({ wamid: 'wamid.A' })).resolves.toBeUndefined();
        await expect(
            port.react({ toE164: '+5493442123456', wamid: 'wamid.A', emoji: '👀' })
        ).resolves.toBeUndefined();
        await expect(
            port.unreact({ toE164: '+5493442123456', wamid: 'wamid.A' })
        ).resolves.toBeUndefined();
    });
});
