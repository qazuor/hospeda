import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { defineTool, type ToolDefinition } from '../../../src/mcp/tools/tool-definition';
import { WHATSAPP_TOOL_CLIENT_ID } from '../../../src/whatsapp/agent/channel-context';
import {
    type ConfirmationResolverDeps,
    resolveButtonReply
} from '../../../src/whatsapp/agent/confirmation-resolver';
import { toButtonIds } from '../../../src/whatsapp/agent/pending-action-store';
import { WHATSAPP_COPY } from '../../../src/whatsapp/copy';

const NOW = new Date('2026-12-05T12:00:00Z');
const LATER = new Date(NOW.getTime() + 11 * 60_000);
const USER_ID = '8d0e1f0c-1111-4222-8333-944455556666';
const OTHER_USER_ID = '9e1f2a1d-2222-4333-8444-a55566667777';
const PENDING_ID = '5f0e8a52-4a52-4c63-9d57-5b1f3b8f2a11';
const INQUIRY_ID = '11111111-2222-4333-8444-555555555555';
const TOKEN = 'step-1-token';

const actor = {
    id: USER_ID,
    roles: ['HOST'],
    permissions: Object.values(PermissionEnum),
    emailVerified: true
} as unknown as Actor;

interface Row {
    id: string;
    userId: string;
    toolName: string;
    input: Record<string, unknown>;
    previewText: string;
    confirmationToken: string | null;
    expiresAt: Date;
    resolvedAt: Date | null;
    resolution: string | null;
}

function row(overrides: Partial<Row> = {}): Row {
    return {
        id: PENDING_ID,
        userId: USER_ID,
        toolName: 'reply_inquiry',
        input: { inquiryId: INQUIRY_ID, text: 'Hola, sí hay lugar' },
        previewText: 'preview',
        confirmationToken: TOKEN,
        expiresAt: new Date(NOW.getTime() + 10 * 60_000),
        resolvedAt: null,
        resolution: null,
        ...overrides
    };
}

/** In-memory model with the same conditional-update semantics as the real one. */
function fakePending(rows: Row[], options: { readonly ignoreUser?: boolean } = {}) {
    const pending = {
        async resolveOnce(args: {
            id: string;
            userId: string;
            resolution: string;
            now: Date;
        }): Promise<Row | null> {
            const found = rows.find(
                (r) =>
                    r.id === args.id &&
                    (options.ignoreUser === true || r.userId === args.userId) &&
                    r.resolvedAt === null &&
                    r.expiresAt > args.now
            );
            if (!found) return null;
            found.resolvedAt = args.now;
            found.resolution = args.resolution;
            return { ...found };
        },
        async updateById(id: string, data: Partial<Row>): Promise<void> {
            const found = rows.find((r) => r.id === id);
            if (found) Object.assign(found, data);
        },
        async create(): Promise<never> {
            throw new Error('not used');
        }
    };
    return pending as unknown as ConfirmationResolverDeps['pending'];
}

const twoStepHandler = vi.fn();
const oneStepHandler = vi.fn();

const replyInquiry = defineTool({
    name: 'reply_inquiry',
    title: 'Responder consulta',
    description: 'replies',
    inputSchema: z
        .object({
            inquiryId: z.uuid(),
            text: z.string().min(1),
            confirmationToken: z.string().optional()
        })
        .strict(),
    isWrite: true,
    hints: { destructiveHint: false },
    reasonMessages: {
        CONFIRMATION_INVALID: 'La confirmación no es válida: venció (model-facing text).',
        MESSAGE_CONTENT_BLOCKED: 'Mostrale esto al usuario (model-facing text).',
        CONVERSATION_BLOCKED: 'Esta consulta está bloqueada (model-facing text).'
    },
    handler: twoStepHandler
});

const pauseListing = defineTool({
    name: 'set_listing_publication',
    title: 'Cambiar publicación',
    description: 'pauses',
    inputSchema: z.object({ id: z.uuid(), action: z.enum(['pause', 'resume']) }).strict(),
    isWrite: true,
    hints: { destructiveHint: false },
    handler: oneStepHandler
});

const restricted = defineTool({
    name: 'restricted_write',
    title: 'Restringida',
    description: 'needs a permission',
    inputSchema: z.object({ id: z.uuid() }).strict(),
    isWrite: true,
    hints: { destructiveHint: false },
    requiredPermissions: [PermissionEnum.ACCOMMODATION_DELETE_ANY],
    handler: oneStepHandler
});

const definitions: readonly ToolDefinition[] = [replyInquiry, pauseListing, restricted];

function setup(rows: Row[], extra: Partial<ConfirmationResolverDeps> = {}) {
    const deps: ConfirmationResolverDeps = {
        pending: fakePending(rows),
        definitions,
        ...extra
    };
    return { deps, rows };
}

const send = (id = PENDING_ID) => toButtonIds({ id }).send;
const cancel = (id = PENDING_ID) => toButtonIds({ id }).cancel;

function resetHandlers(): void {
    twoStepHandler.mockReset();
    oneStepHandler.mockReset();
    twoStepHandler.mockResolvedValue({ data: { status: 'sent' } });
    oneStepHandler.mockResolvedValue({ data: { status: 'done' } });
}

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
