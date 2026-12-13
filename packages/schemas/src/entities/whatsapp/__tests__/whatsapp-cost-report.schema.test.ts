import { describe, expect, it } from 'vitest';
import {
    WhatsAppCostReportBaseRowSchema,
    WhatsAppCostReportQuerySchema,
    WhatsAppCostReportResponseSchema,
    WhatsAppCostReportRowSchema,
    WhatsAppCostReportSummarySchema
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
        totalCostPerInteractionMicroUsd: null,
        name: 'Ana Pilot',
        email: 'ana@example.test'
    };

    it('parses a row with the Meta columns absent', () => {
        expect(WhatsAppCostReportRowSchema.safeParse(ROW).success).toBe(true);
    });

    it('accepts an anonymised (deleted user) row', () => {
        expect(WhatsAppCostReportRowSchema.safeParse({ ...ROW, userId: null }).success).toBe(true);
    });

    it('carries no personal data for an anonymised row (null name and email)', () => {
        const result = WhatsAppCostReportRowSchema.safeParse({
            ...ROW,
            userId: null,
            name: null,
            email: null
        });
        expect(result.success).toBe(true);
    });

    it('requires the name and email keys (null, never absent)', () => {
        const { name: _name, email: _email, ...withoutIdentity } = ROW;
        expect(WhatsAppCostReportRowSchema.safeParse(withoutIdentity).success).toBe(false);
        expect(WhatsAppCostReportBaseRowSchema.safeParse(withoutIdentity).success).toBe(true);
    });

    it('rejects a float cost (money is integer)', () => {
        expect(
            WhatsAppCostReportRowSchema.safeParse({ ...ROW, llmCostMicroUsd: 1.5 }).success
        ).toBe(false);
    });
});

describe('WhatsAppCostReportSummarySchema', () => {
    const SUMMARY = {
        month: '2026-11',
        totalDeliveredServiceMessages: 120,
        metaCostIsUpperBound: true,
        metaCostNote: 'Upper bound: the free tier is per number and is not applied.'
    };

    it('parses the month total with the upper-bound marker', () => {
        expect(WhatsAppCostReportSummarySchema.safeParse(SUMMARY).success).toBe(true);
    });

    it('rejects a summary that does not flag the upper bound', () => {
        const result = WhatsAppCostReportSummarySchema.safeParse({
            ...SUMMARY,
            metaCostIsUpperBound: false
        });
        expect(result.success).toBe(false);
    });

    it('rejects a negative or fractional total', () => {
        expect(
            WhatsAppCostReportSummarySchema.safeParse({
                ...SUMMARY,
                totalDeliveredServiceMessages: -1
            }).success
        ).toBe(false);
        expect(
            WhatsAppCostReportSummarySchema.safeParse({
                ...SUMMARY,
                totalDeliveredServiceMessages: 1.5
            }).success
        ).toBe(false);
    });
});

describe('WhatsAppCostReportResponseSchema', () => {
    it('parses a page with its pagination and summary', () => {
        const result = WhatsAppCostReportResponseSchema.safeParse({
            items: [],
            pagination: {
                page: 1,
                pageSize: 20,
                total: 0,
                totalPages: 0,
                hasNextPage: false,
                hasPreviousPage: false
            },
            summary: {
                month: '2026-11',
                totalDeliveredServiceMessages: 0,
                metaCostIsUpperBound: true,
                metaCostNote: 'note'
            }
        });
        expect(result.success).toBe(true);
    });
});
