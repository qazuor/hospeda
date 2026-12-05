import { describe, expect, it } from 'vitest';
import {
    WhatsAppCostReportQuerySchema,
    WhatsAppCostReportRowSchema
} from '../whatsapp-cost-report.schema.js';

/** Tests for the staff pilot cost report schemas (HOS-2185 T-050). */

describe('WhatsAppCostReportQuerySchema', () => {
    it('parses a month and leaves the Meta price absent', () => {
        // Act
        const result = WhatsAppCostReportQuerySchema.safeParse({ month: '2026-11' });

        // Assert
        expect(result.success).toBe(true);
        if (result.success) expect(result.data.metaMessagePriceMicroUsd).toBeUndefined();
    });

    it('coerces the Meta price from the query string into an integer', () => {
        const result = WhatsAppCostReportQuerySchema.safeParse({
            month: '2026-11',
            metaMessagePriceMicroUsd: '35000'
        });
        expect(result.success && result.data.metaMessagePriceMicroUsd).toBe(35000);
    });

    it.each([
        '2026-13',
        '2026-00',
        '2026-1',
        '26-11',
        'november',
        ''
    ])('rejects the malformed month %j', (month) => {
        expect(WhatsAppCostReportQuerySchema.safeParse({ month }).success).toBe(false);
    });

    it('requires the month', () => {
        expect(WhatsAppCostReportQuerySchema.safeParse({}).success).toBe(false);
    });

    it.each(['-1', '1.5', 'abc'])('rejects the Meta price %j', (price) => {
        const result = WhatsAppCostReportQuerySchema.safeParse({
            month: '2026-11',
            metaMessagePriceMicroUsd: price
        });
        expect(result.success).toBe(false);
    });
});

describe('WhatsAppCostReportRowSchema', () => {
    const ROW = {
        userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        interactions: 4,
        llmCalls: 9,
        llmCostMicroUsd: 1200,
        deliveredServiceMessages: 6,
        metaCostMicroUsd: null,
        llmCostPerInteractionMicroUsd: 300,
        totalCostPerInteractionMicroUsd: null
    };

    it('parses a row with the Meta columns absent', () => {
        expect(WhatsAppCostReportRowSchema.safeParse(ROW).success).toBe(true);
    });

    it('accepts an anonymised (deleted user) row', () => {
        expect(WhatsAppCostReportRowSchema.safeParse({ ...ROW, userId: null }).success).toBe(true);
    });

    it('rejects a float cost (money is integer)', () => {
        expect(
            WhatsAppCostReportRowSchema.safeParse({ ...ROW, llmCostMicroUsd: 1.5 }).success
        ).toBe(false);
    });
});
