/**
 * HOS-2780 PR 5: admin DTOs of the integrations outbox. The requeue body is one of two
 * strict shapes (never both, never a non-requeueable state); the backfill body defaults
 * `dryRun` to false and refuses anything else; the client list item adds counts and
 * no credential field.
 */
import { describe, expect, it } from 'vitest';
import {
    IntegrationBackfillInputSchema,
    IntegrationBackfillResponseSchema,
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

describe('IntegrationBackfillResponseSchema', () => {
    const report = {
        clientId: ID,
        dryRun: true,
        facts: 3,
        inserted: 2,
        skipped: 1,
        quarantined: 0,
        deferred: 1,
        byType: [{ type: 'user.created', inserted: 2, skipped: 1 }],
        failures: []
    };

    it('accepts a dry-run report and a started background run', () => {
        expect(IntegrationBackfillResponseSchema.safeParse(report).success).toBe(true);
        expect(
            IntegrationBackfillResponseSchema.safeParse({ started: true, runId: ID }).success
        ).toBe(true);
    });

    it('refuses a report without deferred, a started run without a uuid, and a mix', () => {
        const { deferred: _deferred, ...withoutDeferred } = report;
        expect(IntegrationBackfillResponseSchema.safeParse(withoutDeferred).success).toBe(false);
        expect(
            IntegrationBackfillResponseSchema.safeParse({ started: true, runId: 'x' }).success
        ).toBe(false);
        expect(
            IntegrationBackfillResponseSchema.safeParse({ started: true, runId: ID, ...report })
                .success
        ).toBe(false);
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
