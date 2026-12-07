/**
 * HOS-2780 PR 5: admin DTOs of the integrations outbox. The requeue body is one of two
 * strict shapes (never both, never a non-requeueable state); the backfill body defaults
 * `dryRun` to false and refuses anything else; the client list item adds counts and
 * no credential field.
 */
import { describe, expect, it } from 'vitest';
import {
    IntegrationBackfillInputSchema,
    IntegrationClientListItemSchema,
    RequeueIntegrationDeliveriesInputSchema
} from '../../src/integration/index.js';

const ID = '7f1c1b8e-4c4f-4b55-9a3a-1d2b3c4d5e6f';

describe('RequeueIntegrationDeliveriesInputSchema', () => {
    it.each([
        [{ ids: [ID] }],
        [{ clientId: ID, status: 'failed' }],
        [{ clientId: ID, status: 'dead' }]
    ])('accepts %j', (body) => {
        expect(RequeueIntegrationDeliveriesInputSchema.safeParse(body).success).toBe(true);
    });

    it.each([
        [{}],
        [{ ids: [] }],
        [{ ids: ['not-a-uuid'] }],
        [{ ids: Array.from({ length: 501 }, () => ID) }],
        [{ clientId: ID, status: 'pending' }],
        [{ clientId: ID, status: 'delivered' }],
        [{ clientId: ID }],
        [{ ids: [ID], clientId: ID, status: 'dead' }]
    ])('refuses %j', (body) => {
        expect(RequeueIntegrationDeliveriesInputSchema.safeParse(body).success).toBe(false);
    });
});

describe('IntegrationBackfillInputSchema', () => {
    it('defaults dryRun to false and refuses unknown keys', () => {
        expect(IntegrationBackfillInputSchema.parse({})).toEqual({ dryRun: false });
        expect(IntegrationBackfillInputSchema.parse({ dryRun: true })).toEqual({ dryRun: true });
        expect(IntegrationBackfillInputSchema.safeParse({ dryRun: 'yes' }).success).toBe(false);
        expect(IntegrationBackfillInputSchema.safeParse({ since: '2026-01-01' }).success).toBe(
            false
        );
    });
});

describe('IntegrationClientListItemSchema', () => {
    it('requires the delivery counts and exposes no credential field', () => {
        const keys = Object.keys(IntegrationClientListItemSchema.shape);
        expect(keys).toContain('deliveryCounts');
        for (const field of ['apiKeyHash', 'previousApiKeyHash', 'signingSecretEnc']) {
            expect(keys).not.toContain(field);
        }
    });
});
