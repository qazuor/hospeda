import { describe, expect, it } from 'vitest';
import { AdminSubscriptionListItemSchema } from '../../../src/api/billing/subscription-admin.schema.js';

describe('administrative agreement subscription contract (HOS-3522)', () => {
    const item = {
        id: '00000000-0000-4000-8000-000000000001',
        agreementId: null,
        status: 'ACTIVE',
        class: 'ACUERDO',
        vertical: null,
        owner: null,
        plan: null,
        cycle: null,
        paymentMethod: 'MANUAL',
        nextChargeAt: null,
        createdAt: new Date()
    };
    it('AC-10.1: accepts a payer and its agreement child', () => {
        expect(AdminSubscriptionListItemSchema.safeParse(item).success).toBe(true);
        expect(
            AdminSubscriptionListItemSchema.safeParse({
                ...item,
                class: 'PRINCIPAL',
                paymentMethod: 'AGREEMENT',
                agreementId: item.id
            }).success
        ).toBe(true);
    });
    it('requires a nullable UUID agreement identity', () => {
        expect(
            AdminSubscriptionListItemSchema.safeParse({ ...item, agreementId: 'invalid' }).success
        ).toBe(false);
        const { agreementId: _agreementId, ...missing } = item;
        expect(AdminSubscriptionListItemSchema.safeParse(missing).success).toBe(false);
    });
});
