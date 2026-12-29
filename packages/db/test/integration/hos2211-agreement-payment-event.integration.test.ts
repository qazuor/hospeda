/** Database contract of the event `agreement_payment.gave_service` (HOS-2211 AC-5.8). */
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { DomainEventModel } from '../../src/index.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

describe('agreement_payment.gave_service', () => {
    it('is admitted by the migrated CHECK and found by its payment', async () => {
        const model = new DomainEventModel();
        await withTestTransaction(async (tx) => {
            // Arrange
            const entityId = randomUUID();
            const key = {
                eventType: 'agreement_payment.gave_service',
                entityType: 'payment',
                tx
            } as const;

            // Act
            const written = await model.insert({
                ...key,
                entityId,
                actorType: 'provider',
                reason: 'S5',
                correlationId: entityId
            });

            // Assert
            expect(written).toMatchObject({ eventType: key.eventType, entityId, reason: 'S5' });
            expect(await model.existsByEntity({ ...key, entityId })).toBe(true);
            expect(await model.existsByEntity({ ...key, entityId: randomUUID() })).toBe(false);
        });
    });
});
