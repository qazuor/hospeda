/**
 * Shared fixtures of the confirmation-resolver tests (HOS-2185 T-036): an in-memory
 * pending-action model with the real conditional-update semantics, and the
 * stand-in tools. Not a test file.
 */

import { PermissionEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { vi } from 'vitest';
import { z } from 'zod';
import { defineTool, type ToolDefinition } from '../../../src/mcp/tools/tool-definition';
import type { ConfirmationResolverDeps } from '../../../src/whatsapp/agent/confirmation-resolver';
import { toButtonIds } from '../../../src/whatsapp/agent/pending-action-store';

export const NOW = new Date('2026-12-05T12:00:00Z');
export const LATER = new Date(NOW.getTime() + 11 * 60_000);
export const USER_ID = '8d0e1f0c-1111-4222-8333-944455556666';
export const OTHER_USER_ID = '9e1f2a1d-2222-4333-8444-a55566667777';
export const PENDING_ID = '5f0e8a52-4a52-4c63-9d57-5b1f3b8f2a11';
export const INQUIRY_ID = '11111111-2222-4333-8444-555555555555';
export const TOKEN = 'step-1-token';

export const actor = {
    id: USER_ID,
    roles: ['HOST'],
    permissions: Object.values(PermissionEnum),
    emailVerified: true
} as unknown as Actor;

export interface Row {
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

export function row(overrides: Partial<Row> = {}): Row {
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
export function fakePending(rows: Row[], options: { readonly ignoreUser?: boolean } = {}) {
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

export const twoStepHandler = vi.fn();
export const oneStepHandler = vi.fn();

export const replyInquiry = defineTool({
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

export const pauseListing = defineTool({
    name: 'set_listing_publication',
    title: 'Cambiar publicación',
    description: 'pauses',
    inputSchema: z.object({ id: z.uuid(), action: z.enum(['pause', 'resume']) }).strict(),
    isWrite: true,
    hints: { destructiveHint: false },
    handler: oneStepHandler
});

export const restricted = defineTool({
    name: 'restricted_write',
    title: 'Restringida',
    description: 'needs a permission',
    inputSchema: z.object({ id: z.uuid() }).strict(),
    isWrite: true,
    hints: { destructiveHint: false },
    requiredPermissions: [PermissionEnum.ACCOMMODATION_DELETE_ANY],
    handler: oneStepHandler
});

export const definitions: readonly ToolDefinition[] = [replyInquiry, pauseListing, restricted];

export function setup(rows: Row[], extra: Partial<ConfirmationResolverDeps> = {}) {
    const deps: ConfirmationResolverDeps = {
        pending: fakePending(rows),
        definitions,
        ...extra
    };
    return { deps, rows };
}

export const send = (id = PENDING_ID) => toButtonIds({ id }).send;
export const cancel = (id = PENDING_ID) => toButtonIds({ id }).cancel;

export function resetHandlers(): void {
    twoStepHandler.mockReset();
    oneStepHandler.mockReset();
    twoStepHandler.mockResolvedValue({ data: { status: 'sent' } });
    oneStepHandler.mockResolvedValue({ data: { status: 'done' } });
}
