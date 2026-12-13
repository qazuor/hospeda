/**
 * Tests for the auth email outcome log (HOS-2936): a recipient dropped by the
 * allowlist must never be logged as "dispatched to provider".
 */

import { describe, expect, it, vi } from 'vitest';
import { logAuthEmailOutcome } from '../../src/lib/auth-email-log';

function makeLogger() {
    return { info: vi.fn(), warn: vi.fn() };
}

const base = { userId: 'user-1', email: 'Someone@Blocked.example', label: 'Password reset' };

describe('logAuthEmailOutcome', () => {
    it('says the email was dropped by the allowlist, never "dispatched"', () => {
        // Arrange
        const logger = makeLogger();

        // Act
        logAuthEmailOutcome({
            ...base,
            logger,
            result: { success: true, skipped: true }
        });

        // Assert
        expect(logger.info).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalledTimes(1);
        const [fields, message] = logger.warn.mock.calls[0] as [Record<string, unknown>, string];
        expect(message).toBe('Password reset email NOT sent: dropped by recipient allowlist');
        expect(message).not.toContain('dispatched');
        expect(fields).toEqual({ userId: 'user-1', recipientDomain: 'blocked.example' });
        expect(JSON.stringify(fields)).not.toContain('Someone');
    });

    it('says the email was sent when the provider accepted it', () => {
        // Arrange
        const logger = makeLogger();

        // Act
        logAuthEmailOutcome({
            ...base,
            logger,
            result: { success: true, messageId: '<id@brevo>' }
        });

        // Assert
        expect(logger.warn).not.toHaveBeenCalled();
        expect(logger.info).toHaveBeenCalledWith(
            { userId: 'user-1' },
            'Password reset email dispatched to provider'
        );
    });

    it('warns with the error when the send failed', () => {
        // Arrange
        const logger = makeLogger();

        // Act
        logAuthEmailOutcome({
            ...base,
            label: 'Verification',
            logger,
            result: { success: false, error: 'boom' }
        });

        // Assert
        expect(logger.info).not.toHaveBeenCalled();
        expect(logger.warn).toHaveBeenCalledWith(
            { userId: 'user-1', error: 'boom' },
            'Failed to send verification email'
        );
    });
});
