/**
 * HOS-2780 review fixes, without a database: whatever fails inside a delivery run,
 * every claimed row ends recorded or released under the claim's lease, never left
 * leased until it expires.
 */
import type {
    IntegrationClientModel,
    IntegrationDeliveryModel,
    IntegrationEventModel,
    SelectIntegrationClient,
    SelectIntegrationEvent
} from '@repo/db';
import { describe, expect, it, vi } from 'vitest';
import { deliverIntegrationEvents } from '../../../src/services/integration/deliver-integration-events';

const now = new Date('2026-12-01T10:00:00.000Z');

function fakes(input: { readonly eventFound?: boolean } = {}) {
    const deliveryModel = {
        claimDue: vi.fn(async () => [
            { id: 'd1', clientId: 'c1', eventId: 'e1', attempts: 0, firstAttemptAt: null },
            { id: 'd2', clientId: 'c1', eventId: 'e1', attempts: 0, firstAttemptAt: null }
        ]),
        recordAttempt: vi.fn(async () => true),
        releaseLeases: vi.fn(async () => undefined)
    };
    const clientModel = {
        listLive: vi.fn(async () => [
            {
                id: 'c1',
                webhookUrl: 'https://crm.example.com/hook',
                signingSecretEnc: { ciphertext: 's', iv: 'iv', authTag: 't' },
                previousSigningSecretEnc: null,
                previousSigningSecretExpiresAt: null
            } as unknown as SelectIntegrationClient
        ])
    };
    const eventModel = {
        findByIds: vi.fn(async () =>
            input.eventFound === false
                ? []
                : [
                      {
                          id: 'e1',
                          seq: 1,
                          type: 'user.created',
                          occurredAt: now,
                          createdAt: now,
                          subject: { userId: 'u1', vertical: null },
                          data: {}
                      } as unknown as SelectIntegrationEvent
                  ]
        )
    };
    return {
        deliveryModel,
        models: {
            // TYPE-WORKAROUND: partial fakes of the model classes; only the methods used are stubbed.
            deliveryModel: deliveryModel as unknown as IntegrationDeliveryModel,
            // TYPE-WORKAROUND: partial fake, see above.
            clientModel: clientModel as unknown as IntegrationClientModel,
            // TYPE-WORKAROUND: partial fake, see above.
            eventModel: eventModel as unknown as IntegrationEventModel
        }
    };
}

describe('deliverIntegrationEvents never leaves a claimed row leased', () => {
    it('releases the rows of a send that throws, under the claim lease', async () => {
        // Arrange
        const { deliveryModel, models } = fakes();
        const send = vi.fn((): never => {
            throw new Error('socket exploded synchronously');
        });

        // Act
        const result = await deliverIntegrationEvents({
            clock: { now: () => now },
            vault: { decryptSecret: () => 'secret' },
            nodeEnv: 'test',
            send,
            leaseMs: 60_000,
            ...models
        });

        // Assert
        expect(send).toHaveBeenCalledTimes(2);
        expect(deliveryModel.recordAttempt).not.toHaveBeenCalled();
        expect(deliveryModel.releaseLeases).toHaveBeenCalledWith({
            ids: ['d1', 'd2'],
            leaseUntil: new Date(now.getTime() + 60_000)
        });
        expect(result.released).toBe(2);
    });

    it('releases every claimed row when a read after the claim fails', async () => {
        // Arrange
        const { deliveryModel, models } = fakes();
        vi.mocked(models.clientModel.listLive).mockRejectedValueOnce(new Error('db down'));

        // Act + Assert
        await expect(
            deliverIntegrationEvents({
                clock: { now: () => now },
                vault: { decryptSecret: () => 'secret' },
                nodeEnv: 'test',
                send: vi.fn(),
                ...models
            })
        ).rejects.toThrow('db down');
        expect(deliveryModel.releaseLeases).toHaveBeenCalledWith(
            expect.objectContaining({ ids: ['d1', 'd2'] })
        );
    });

    it('records under the claim lease, and does not count a write a later claim won', async () => {
        // Arrange
        const { deliveryModel, models } = fakes();
        deliveryModel.recordAttempt.mockResolvedValueOnce(false);
        const send = vi.fn(async () => ({ kind: 'response' as const, status: 200 }));

        // Act
        const result = await deliverIntegrationEvents({
            clock: { now: () => now },
            vault: { decryptSecret: () => 'secret' },
            nodeEnv: 'test',
            send,
            leaseMs: 60_000,
            ...models
        });

        // Assert
        expect(deliveryModel.recordAttempt).toHaveBeenCalledWith(
            expect.objectContaining({ leaseUntil: new Date(now.getTime() + 60_000) })
        );
        expect(result.delivered).toBe(1);
        expect(deliveryModel.releaseLeases).not.toHaveBeenCalled();
    });
});
