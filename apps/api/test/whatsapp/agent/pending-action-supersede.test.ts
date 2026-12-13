/**
 * HOS-2926 — a newer `reply_review` preview supersedes the earlier live previews
 * of the same review, so an old Enviar cannot publish text A after the owner
 * asked for text B.
 */

import { describe, expect, it } from 'vitest';
import {
    createPendingAction,
    type PendingActionStoreDeps,
    resolvePendingAction,
    SUPERSEDED_BY_SUBJECT
} from '../../../src/whatsapp/agent/pending-action-store';

const NOW = new Date('2026-12-05T12:00:00Z');
const LATER = new Date(NOW.getTime() + 30_000);
const USER = '8d0e1f0c-1111-4222-8333-944455556666';
const REVIEW = 'e1111111-1111-4111-8111-111111111111';
const OTHER_REVIEW = 'e2222222-2222-4222-8222-222222222222';

interface Row {
    id: string;
    userId: string;
    toolName: string;
    input: Record<string, unknown>;
    expiresAt: Date;
    resolvedAt: Date | null;
}

/** In-memory model with the real model's conditions. */
function createFakeDeps(): { deps: PendingActionStoreDeps; rows: Row[] } {
    const rows: Row[] = [];
    const deps: PendingActionStoreDeps = {
        pending: {
            async create(args) {
                const row: Row = {
                    id: `00000000-0000-4000-8000-00000000000${rows.length + 1}`,
                    userId: args.userId,
                    toolName: args.toolName,
                    input: args.input,
                    expiresAt: args.expiresAt,
                    resolvedAt: null
                };
                rows.push(row);
                return row as never;
            },
            async resolveOnce(args) {
                const row = rows.find(
                    (r) =>
                        r.id === args.id &&
                        r.userId === args.userId &&
                        !r.resolvedAt &&
                        r.expiresAt > args.now
                );
                if (!row) return null;
                row.resolvedAt = args.now;
                return row as never;
            },
            async expireLiveBySubject(args) {
                const live = rows.filter(
                    (r) =>
                        r.userId === args.userId &&
                        r.toolName === args.toolName &&
                        !r.resolvedAt &&
                        r.expiresAt > args.now &&
                        r.input[args.subjectKey] === args.subjectValue
                );
                for (const row of live) row.expiresAt = args.now;
                return live.length;
            }
        }
    };
    return { deps, rows };
}

const preview = (
    deps: PendingActionStoreDeps,
    input: { toolName?: string; reviewId?: string; text: string }
) =>
    createPendingAction(
        {
            userId: USER,
            toolName: input.toolName ?? 'reply_review',
            input: {
                vertical: 'accommodation',
                reviewId: input.reviewId ?? REVIEW,
                text: input.text
            },
            previewText: input.text,
            confirmationToken: 'tok',
            now: NOW
        },
        deps
    );

const tapSend = (deps: PendingActionStoreDeps, id: string) =>
    resolvePendingAction({ id, userId: USER, resolution: 'sent', now: LATER }, deps);

describe('superseded pending actions (HOS-2926)', () => {
    it('declares reply_review as superseded by its reviewId', () => {
        // Assert
        expect(SUPERSEDED_BY_SUBJECT).toEqual({ reply_review: 'reviewId' });
    });

    it('preview A, preview B: Enviar on A runs nothing, Enviar on B runs B', async () => {
        // Arrange
        const { deps } = createFakeDeps();
        const a = await preview(deps, { text: 'A' });
        const b = await preview(deps, { text: 'B' });

        // Act
        const tapA = await tapSend(deps, a.id);
        const tapB = await tapSend(deps, b.id);

        // Assert
        expect(tapA).toEqual({ expired: true });
        expect(tapB).toMatchObject({ action: { input: { text: 'B' } } });
    });

    it('leaves a preview of another review live', async () => {
        // Arrange
        const { deps } = createFakeDeps();
        const a = await preview(deps, { text: 'A' });
        await preview(deps, { text: 'B', reviewId: OTHER_REVIEW });

        // Act
        const tapA = await tapSend(deps, a.id);

        // Assert
        expect(tapA).toMatchObject({ action: { input: { text: 'A' } } });
    });

    it('leaves tools that are not superseded by subject untouched', async () => {
        // Arrange
        const { deps } = createFakeDeps();
        const a = await preview(deps, { toolName: 'reply_inquiry', text: 'A' });
        await preview(deps, { toolName: 'reply_inquiry', text: 'B' });

        // Act
        const tapA = await tapSend(deps, a.id);

        // Assert
        expect(tapA).toMatchObject({ action: { input: { text: 'A' } } });
    });
});
