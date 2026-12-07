import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Actor } from '@repo/service-core';
import { describe, expect, it } from 'vitest';
import {
    type ConfirmationResolverDeps,
    resolveButtonReply
} from '../../../src/whatsapp/agent/confirmation-resolver';
import { WHATSAPP_COPY } from '../../../src/whatsapp/copy';
import {
    actor,
    cancel,
    definitions,
    fakePending,
    NOW,
    OTHER_USER_ID,
    oneStepHandler,
    PENDING_ID,
    resetHandlers,
    row,
    send,
    setup,
    twoStepHandler
} from './confirmation-resolver.fixtures';

describe('resolveButtonReply', () => {
    describe('Cancelar', () => {
        it('should execute nothing and acknowledge the cancellation', async () => {
            // Arrange
            resetHandlers();
            const { deps, rows } = setup([row()]);

            // Act
            const result = await resolveButtonReply({ actor, buttonId: cancel(), now: NOW, deps });

            // Assert
            expect(twoStepHandler).not.toHaveBeenCalled();
            expect(oneStepHandler).not.toHaveBeenCalled();
            expect(result).toEqual({
                outcome: 'cancelled',
                toolName: 'reply_inquiry',
                kind: 'reply',
                text: WHATSAPP_COPY.actionCancelled
            });
            expect(rows[0]?.resolution).toBe('cancelled');
        });

        it('should leave nothing to confirm afterwards', async () => {
            // Arrange
            resetHandlers();
            const { deps } = setup([row()]);
            await resolveButtonReply({ actor, buttonId: cancel(), now: NOW, deps });

            // Act
            const late = await resolveButtonReply({ actor, buttonId: send(), now: NOW, deps });

            // Assert
            expect(twoStepHandler).not.toHaveBeenCalled();
            expect(late.outcome).toBe('expired');
        });
    });

    describe('ownership and unknown ids', () => {
        it('should not let another user resolve the action, and leave it pending', async () => {
            // Arrange
            resetHandlers();
            const stranger = { ...actor, id: OTHER_USER_ID } as unknown as Actor;
            const { deps, rows } = setup([row()]);

            // Act
            const result = await resolveButtonReply({
                actor: stranger,
                buttonId: send(),
                now: NOW,
                deps
            });

            // Assert
            expect(twoStepHandler).not.toHaveBeenCalled();
            expect(result.outcome).toBe('expired');
            expect(rows[0]?.resolvedAt).toBeNull();
        });

        it('should still refuse a foreign action when the store ignores the owner', async () => {
            // Arrange
            resetHandlers();
            const stranger = { ...actor, id: OTHER_USER_ID } as unknown as Actor;
            const rows = [row()];
            const deps: ConfirmationResolverDeps = {
                pending: fakePending(rows, { ignoreUser: true }),
                definitions
            };

            // Act
            const result = await resolveButtonReply({
                actor: stranger,
                buttonId: send(),
                now: NOW,
                deps
            });

            // Assert
            expect(twoStepHandler).not.toHaveBeenCalled();
            expect(result.outcome).toBe('expired');
        });

        it('should answer venció for an unknown action id', async () => {
            // Arrange
            resetHandlers();
            const { deps } = setup([row()]);

            // Act
            const result = await resolveButtonReply({
                actor,
                buttonId: send('aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'),
                now: NOW,
                deps
            });

            // Assert
            expect(twoStepHandler).not.toHaveBeenCalled();
            expect(result.kind).toBe('expired_action');
        });

        it.each([
            ['not a button id', 'hola'],
            ['an id with trailing payload', `wa_send:${PENDING_ID}:{"text":"otra cosa"}`],
            ['a bare prefix', 'wa_send:'],
            ['an unknown prefix', `wa_run:${PENDING_ID}`]
        ])('should execute nothing for %s', async (_label, buttonId) => {
            // Arrange
            resetHandlers();
            const { deps, rows } = setup([row()]);

            // Act
            const result = await resolveButtonReply({ actor, buttonId, now: NOW, deps });

            // Assert
            expect(twoStepHandler).not.toHaveBeenCalled();
            expect(result.kind).toBe('expired_action');
            expect(rows[0]?.resolvedAt).toBeNull();
        });
    });

    describe('no model', () => {
        it('should not depend on the model runtime', () => {
            // Arrange
            const source = readFileSync(
                resolve(__dirname, '../../../src/whatsapp/agent/confirmation-resolver.ts'),
                'utf8'
            ).replace(/\/\*[\s\S]*?\*\//g, '');

            // Act / Assert
            expect(source).not.toMatch(/ai-core|runAgent|generateText|streamText/);
        });
    });
});
