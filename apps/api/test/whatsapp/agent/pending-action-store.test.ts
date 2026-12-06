import { describe, expect, it } from 'vitest';
import {
    createPendingAction,
    type PendingActionStoreDeps,
    parseButtonId,
    resolvePendingAction,
    toButtonIds
} from '../../../src/whatsapp/agent/pending-action-store';

const NOW = new Date('2026-12-05T12:00:00Z');
const ID = '5f0e8a52-4a52-4c63-9d57-5b1f3b8f2a11';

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

function createFakeDeps(): { deps: PendingActionStoreDeps; rows: Row[] } {
    const rows: Row[] = [];
    const deps: PendingActionStoreDeps = {
        pending: {
            async create(args) {
                const row: Row = {
                    id: ID,
                    userId: args.userId,
                    toolName: args.toolName,
                    input: args.input,
                    previewText: args.previewText,
                    confirmationToken: args.confirmationToken ?? null,
                    expiresAt: args.expiresAt,
                    resolvedAt: null,
                    resolution: null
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
                row.resolution = args.resolution;
                return row as never;
            }
        }
    };
    return { deps, rows };
}

describe('pending action store', () => {
    const base = {
        userId: 'u1',
        toolName: 'reply_to_review',
        input: { reviewId: 'r1' },
        previewText: 'Responder: gracias',
        now: NOW
    };

    it('should create with a 10 minute TTL and resolve once', async () => {
        const { deps, rows } = createFakeDeps();
        const created = await createPendingAction(base, deps);
        expect(created).toEqual({ id: ID });
        expect(rows[0]?.expiresAt).toEqual(new Date(NOW.getTime() + 10 * 60_000));

        const resolved = await resolvePendingAction(
            { id: ID, userId: 'u1', resolution: 'sent', now: NOW },
            deps
        );
        expect(resolved).toMatchObject({
            action: { toolName: 'reply_to_review', input: { reviewId: 'r1' } }
        });
    });

    it('should keep the optional confirmation token', async () => {
        const { deps, rows } = createFakeDeps();
        await createPendingAction({ ...base, confirmationToken: 'tok' }, deps);
        expect(rows[0]?.confirmationToken).toBe('tok');
    });

    it('should return expired on a second resolve', async () => {
        const { deps } = createFakeDeps();
        await createPendingAction(base, deps);
        await resolvePendingAction({ id: ID, userId: 'u1', resolution: 'sent', now: NOW }, deps);
        const again = await resolvePendingAction(
            { id: ID, userId: 'u1', resolution: 'cancelled', now: NOW },
            deps
        );
        expect(again).toEqual({ expired: true });
    });

    it('should return expired after 10 minutes', async () => {
        const { deps } = createFakeDeps();
        await createPendingAction(base, deps);
        const later = new Date(NOW.getTime() + 10 * 60_000);
        const result = await resolvePendingAction(
            { id: ID, userId: 'u1', resolution: 'sent', now: later },
            deps
        );
        expect(result).toEqual({ expired: true });
    });

    it('should return expired for another user (no id leak)', async () => {
        const { deps } = createFakeDeps();
        await createPendingAction(base, deps);
        const result = await resolvePendingAction(
            { id: ID, userId: 'u2', resolution: 'sent', now: NOW },
            deps
        );
        expect(result).toEqual({ expired: true });
    });
});

describe('button ids', () => {
    it('should round-trip', () => {
        const ids = toButtonIds({ id: ID });
        expect(ids).toEqual({ send: `wa_send:${ID}`, cancel: `wa_cancel:${ID}` });
        expect(parseButtonId({ raw: ids.send })).toEqual({ kind: 'send', id: ID });
        expect(parseButtonId({ raw: ids.cancel })).toEqual({ kind: 'cancel', id: ID });
    });

    it.each([
        '',
        'wa_send:',
        'wa_send:not-a-uuid',
        `foo:${ID}`,
        `wa_send:${ID}x`,
        `wa_send${ID}`
    ])('should return null for malformed id %j', (raw) => {
        expect(parseButtonId({ raw })).toBeNull();
    });
});
