import { ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it } from 'vitest';
import { WHATSAPP_TOOL_CLIENT_ID } from '../../../src/whatsapp/agent/channel-context';
import { resolveButtonReply } from '../../../src/whatsapp/agent/confirmation-resolver';
import { WHATSAPP_COPY } from '../../../src/whatsapp/copy';
import {
    actor,
    INQUIRY_ID,
    LATER,
    NOW,
    oneStepHandler,
    resetHandlers,
    row,
    send,
    setup,
    TOKEN,
    twoStepHandler
} from './confirmation-resolver.fixtures';

describe('resolveButtonReply', () => {
    describe('Enviar', () => {
        it('should run the stored input once with the stored token on the WhatsApp channel', async () => {
            // Arrange
            resetHandlers();
            const { deps, rows } = setup([row()]);

            // Act
            const result = await resolveButtonReply({
                actor,
                buttonId: send(),
                now: NOW,
                deps
            });

            // Assert
            expect(twoStepHandler).toHaveBeenCalledTimes(1);
            const call = twoStepHandler.mock.calls[0]?.[0];
            expect(call.input).toEqual({
                inquiryId: INQUIRY_ID,
                text: 'Hola, sí hay lugar',
                confirmationToken: TOKEN
            });
            expect(call.context).toMatchObject({
                channel: 'whatsapp',
                clientId: WHATSAPP_TOOL_CLIENT_ID
            });
            expect(result).toEqual({
                outcome: 'sent',
                toolName: 'reply_inquiry',
                kind: 'reply',
                text: WHATSAPP_COPY.actionSent
            });
            expect(rows[0]?.resolution).toBe('sent');
        });

        it('should run a one-step tool with exactly the stored input and no token', async () => {
            // Arrange
            resetHandlers();
            const stored = { id: INQUIRY_ID, action: 'pause' };
            const { deps } = setup([
                row({ toolName: 'set_listing_publication', input: stored, confirmationToken: null })
            ]);

            // Act
            const result = await resolveButtonReply({ actor, buttonId: send(), now: NOW, deps });

            // Assert
            expect(oneStepHandler).toHaveBeenCalledTimes(1);
            expect(oneStepHandler.mock.calls[0]?.[0].input).toEqual(stored);
            expect(result.outcome).toBe('sent');
        });

        it('should answer venció and execute nothing on a second Enviar', async () => {
            // Arrange
            resetHandlers();
            const { deps } = setup([row()]);
            await resolveButtonReply({ actor, buttonId: send(), now: NOW, deps });

            // Act
            const second = await resolveButtonReply({ actor, buttonId: send(), now: NOW, deps });

            // Assert
            expect(twoStepHandler).toHaveBeenCalledTimes(1);
            expect(second).toEqual({
                outcome: 'expired',
                kind: 'expired_action',
                text: WHATSAPP_COPY.expiredAction
            });
        });

        it('should execute at most once when Enviar is tapped twice at the same time', async () => {
            // Arrange
            resetHandlers();
            const { deps } = setup([row()]);

            // Act
            const results = await Promise.all([
                resolveButtonReply({ actor, buttonId: send(), now: NOW, deps }),
                resolveButtonReply({ actor, buttonId: send(), now: NOW, deps })
            ]);

            // Assert
            expect(twoStepHandler).toHaveBeenCalledTimes(1);
            expect(results.map((r) => r.outcome).sort()).toEqual(['expired', 'sent']);
        });

        it('should execute nothing once the pending action expired', async () => {
            // Arrange
            resetHandlers();
            const { deps } = setup([row()]);

            // Act
            const result = await resolveButtonReply({ actor, buttonId: send(), now: LATER, deps });

            // Assert
            expect(twoStepHandler).not.toHaveBeenCalled();
            expect(result.outcome).toBe('expired');
            expect(result.kind).toBe('expired_action');
        });

        it('should treat a rejected step-1 token as venció, not as a generic failure', async () => {
            // Arrange
            resetHandlers();
            twoStepHandler.mockResolvedValue({
                error: {
                    code: ServiceErrorCode.VALIDATION_ERROR,
                    message: 'Confirmation token missing, expired, used or mismatched',
                    reason: 'CONFIRMATION_INVALID'
                }
            });
            const { deps, rows } = setup([row()]);

            // Act
            const result = await resolveButtonReply({ actor, buttonId: send(), now: NOW, deps });

            // Assert
            expect(result).toEqual({
                outcome: 'expired',
                toolName: 'reply_inquiry',
                kind: 'expired_action',
                text: WHATSAPP_COPY.expiredAction
            });
            expect(rows[0]?.resolution).toBe('failed');
        });

        it('should report a moderation rejection on send and mark the action failed (AC-9)', async () => {
            // Arrange
            resetHandlers();
            twoStepHandler.mockResolvedValue({
                error: {
                    code: ServiceErrorCode.VALIDATION_ERROR,
                    message: 'blocked',
                    reason: 'MESSAGE_CONTENT_BLOCKED'
                }
            });
            const { deps, rows } = setup([row()]);

            // Act
            const result = await resolveButtonReply({ actor, buttonId: send(), now: NOW, deps });

            // Assert
            expect(result).toEqual({
                outcome: 'failed',
                toolName: 'reply_inquiry',
                kind: 'reply',
                text: WHATSAPP_COPY.contentBlocked
            });
            expect(result.text).not.toContain('model-facing');
            expect(rows[0]?.resolution).toBe('failed');
        });

        it('should never show the model-facing message of a named reason', async () => {
            // Arrange
            resetHandlers();
            twoStepHandler.mockResolvedValue({
                error: {
                    code: ServiceErrorCode.VALIDATION_ERROR,
                    message: 'x',
                    reason: 'CONVERSATION_BLOCKED'
                }
            });
            const { deps } = setup([row()]);

            // Act
            const result = await resolveButtonReply({ actor, buttonId: send(), now: NOW, deps });

            // Assert
            expect(result).toEqual({
                outcome: 'failed',
                toolName: 'reply_inquiry',
                kind: 'reply',
                text: WHATSAPP_COPY.actionNotDone
            });
            expect(result.text).not.toContain('model-facing');
        });

        it('should show the user-facing message of a plain refusal and say nothing was done', async () => {
            // Arrange
            resetHandlers();
            oneStepHandler.mockResolvedValue({
                error: { code: ServiceErrorCode.NOT_FOUND, message: 'internal id 123' }
            });
            const { deps } = setup([
                row({
                    toolName: 'set_listing_publication',
                    input: { id: INQUIRY_ID, action: 'pause' },
                    confirmationToken: null
                })
            ]);

            // Act
            const result = await resolveButtonReply({ actor, buttonId: send(), now: NOW, deps });

            // Assert
            expect(result.outcome).toBe('failed');
            expect(result.text).toContain('No encontrado');
            expect(result.text).not.toContain('internal id');
            expect(result.text).toContain('No se hizo nada');
        });

        it('should not run a two-step tool that has no stored token', async () => {
            // Arrange
            resetHandlers();
            const { deps } = setup([row({ confirmationToken: null })]);

            // Act
            const result = await resolveButtonReply({ actor, buttonId: send(), now: NOW, deps });

            // Assert
            expect(twoStepHandler).not.toHaveBeenCalled();
            expect(result.kind).toBe('expired_action');
        });

        it('should not run a tool the actor can no longer see', async () => {
            // Arrange
            resetHandlers();
            const limited = { ...actor, permissions: [] } as unknown as Actor;
            const { deps } = setup([
                row({
                    toolName: 'restricted_write',
                    input: { id: INQUIRY_ID },
                    confirmationToken: null
                })
            ]);

            // Act
            const result = await resolveButtonReply({
                actor: limited,
                buttonId: send(),
                now: NOW,
                deps
            });

            // Assert
            expect(oneStepHandler).not.toHaveBeenCalled();
            expect(result.outcome).toBe('failed');
        });

        it('should not run a stored tool that is unknown or not a write tool', async () => {
            // Arrange
            resetHandlers();
            const { deps } = setup([row({ toolName: 'drop_everything', confirmationToken: null })]);

            // Act
            const result = await resolveButtonReply({ actor, buttonId: send(), now: NOW, deps });

            // Assert
            expect(twoStepHandler).not.toHaveBeenCalled();
            expect(oneStepHandler).not.toHaveBeenCalled();
            expect(result.outcome).toBe('failed');
        });
    });
});
