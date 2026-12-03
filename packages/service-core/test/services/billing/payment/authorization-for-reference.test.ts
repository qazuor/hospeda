/**
 * HOS-2748: our lookup from a charge's reference to the authorization we hold for it. It answers
 * only for a subscription id with a provider link of the given provider; the adapter still
 * confirms the answer against the authorization's charge records.
 */
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
    rows: [] as { providerId: string }[],
    where: vi.fn(),
    calls: 0
}));

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    getDb: () => {
        db.calls += 1;
        return {
            select: () => ({
                from: () => ({
                    innerJoin: () => ({
                        where: (condition: unknown) => {
                            db.where(condition);
                            return { limit: async () => db.rows };
                        }
                    })
                })
            })
        };
    }
}));

import { createAuthorizationForReference } from '../../../../src/services/billing/payment/authorization-for-reference';

const SUBSCRIPTION = 'a79cbb4c-4ba6-413b-92d5-e28f25b2be25';
const dialect = new PgDialect();

describe('createAuthorizationForReference (HOS-2748)', () => {
    beforeEach(() => {
        db.rows = [];
        db.calls = 0;
        db.where.mockClear();
    });

    it('answers the provider id of the subscription named by the reference', async () => {
        // Arrange
        db.rows = [{ providerId: '9e4a7d5b1a78425db6477698a90c86ae' }];
        const lookup = createAuthorizationForReference({ provider: 'MERCADO_PAGO' });

        // Act
        const answer = await lookup({ reference: SUBSCRIPTION });

        // Assert
        expect(answer).toBe('9e4a7d5b1a78425db6477698a90c86ae');
        expect(db.where).toHaveBeenCalledTimes(1);
        const query = dialect.sqlToQuery(db.where.mock.calls[0]?.[0] as SQL);
        expect(query.sql).toContain('"provider_link"."subscription_id" = $1');
        expect(query.sql).toContain('"provider_link"."provider" = $2');
        expect(query.params).toEqual([SUBSCRIPTION, 'MERCADO_PAGO']);
    });

    it('answers null for a subscription with no provider link of this provider', async () => {
        // Arrange
        db.rows = [];
        const lookup = createAuthorizationForReference({ provider: 'MERCADO_PAGO' });

        // Act
        const answer = await lookup({ reference: SUBSCRIPTION });

        // Assert
        expect(answer).toBeNull();
    });

    it.each([
        'purchase-123',
        '',
        'not-a-uuid-a79cbb4c'
    ])('answers null for a reference that is not a subscription id (%s), without a query', async (reference) => {
        // Arrange
        db.rows = [{ providerId: 'should-not-be-read' }];
        const lookup = createAuthorizationForReference({ provider: 'MERCADO_PAGO' });

        // Act
        const answer = await lookup({ reference });

        // Assert
        expect(answer).toBeNull();
        expect(db.calls).toBe(0);
    });
});
