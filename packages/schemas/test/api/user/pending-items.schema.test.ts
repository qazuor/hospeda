import { describe, expect, it } from 'vitest';
import {
    PendingItemKindSchema,
    PendingItemSchema,
    PendingItemsResponseSchema
} from '../../../src/api/user/pending-items.schema';

describe('pending-items schema', () => {
    it('declares every kind, append-only (HOS-3144 added referral_updates)', () => {
        // Arrange / Act
        const kinds = PendingItemKindSchema.options;

        // Assert
        expect(kinds).toEqual([
            'guest_unread_messages',
            'owner_unread_messages',
            'benefit_usages_to_confirm',
            'reviews_to_answer',
            'plan_payment_overdue',
            'draft_missing_publish_data',
            'referral_updates',
            'agreement_installment_due'
        ]);
    });

    it('rejects an item with a zero count', () => {
        const result = PendingItemSchema.safeParse({
            kind: 'reviews_to_answer',
            count: 0,
            href: '/mi-cuenta/resenas-recibidas',
            severity: 'info'
        });

        expect(result.success).toBe(false);
    });

    it('rejects a href that is not a locale-less path', () => {
        const result = PendingItemSchema.safeParse({
            kind: 'reviews_to_answer',
            count: 1,
            href: 'https://example.com',
            severity: 'info'
        });

        expect(result.success).toBe(false);
    });

    it('accepts an empty, complete response', () => {
        const result = PendingItemsResponseSchema.safeParse({
            total: 0,
            items: [],
            partial: false
        });

        expect(result.success).toBe(true);
    });
});
