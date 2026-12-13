/** Database contract for the T9 audit event `trial.reopened` (HOS-2966 AC-4). */
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { DOMAIN_EVENT_TYPES, DomainEventModel, type DomainEventType } from '../../src/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

function sqlStatesOf(error: unknown): readonly string[] {
    const codes: string[] = [];
    let current: unknown = error;
    for (let depth = 0; current !== null && typeof current === 'object' && depth < 10; depth += 1) {
        const wrapped = current as { code?: unknown; cause?: unknown };
        if (typeof wrapped.code === 'string') codes.push(wrapped.code);
        current = wrapped.cause;
    }
    return codes;
}

function event(tx: DrizzleClient, eventType: string) {
    return {
        tx,
        eventType: eventType as DomainEventType,
        entityType: 'trial',
        entityId: randomUUID(),
        actorId: randomUUID(),
        actorType: 'admin' as const,
        correlationId: randomUUID(),
        reason: 'launch presentation bonus',
        changes: [
            { field: 'status', old: 'TRIAL_EXPIRED', new: 'TRIAL_ACTIVE' },
            { field: 'endsAt', old: '2026-11-10T12:00:00.000Z', new: '2027-01-09T12:00:00.000Z' },
            { field: 'days', new: 60 },
            { field: 'origin', new: 'SUPER_ADMIN' }
        ]
    };
}

describe('HOS-2966 trial.reopened audit event schema', () => {
    it('accepts trial.reopened and still rejects a misspelling with SQLSTATE 23514', async () => {
        const model = new DomainEventModel();
        await withTestTransaction(async (tx) => {
            // Arrange + Act
            expect(DOMAIN_EVENT_TYPES).toContain('trial.reopened');
            const accepted = await model.insert(event(tx, 'trial.reopened'));
            // Assert
            expect(accepted.eventType).toBe('trial.reopened');
            expect(accepted.actorType).toBe('admin');

            let caught: unknown = null;
            try {
                await tx.transaction(async (sp) => {
                    await model.insert(event(sp, 'trial.reopene'));
                });
            } catch (error) {
                caught = error;
            }
            expect(caught).not.toBeNull();
            expect(sqlStatesOf(caught)).toContain('23514');
        });
    });
});
