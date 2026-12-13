/**
 * HOS-2185 T-050: staff pilot cost report core (spec 6.7, G-6). The ports are
 * fakes: the aggregation of interactions, LLM steps and delivered messages per
 * person is what is under test, not the SQL behind them.
 *
 * @module test/whatsapp/reporting/cost-report
 */
import { describe, expect, it, vi } from 'vitest';
import {
    buildWhatsAppCostReport,
    loadWhatsAppCostReport
} from '../../../src/whatsapp/reporting/cost-report';

const ANA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BETO = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const usage = (userId: string | null, calls: number, costMicroUsd: number) => ({
    userId,
    calls,
    tokensIn: 0,
    tokensOut: 0,
    costMicroUsd
});

describe('buildWhatsAppCostReport', () => {
    it('aggregates two people from the three sources', () => {
        // Arrange
        const input = {
            interactions: [usage(ANA, 4, 0), usage(BETO, 2, 0)],
            steps: [usage(ANA, 10, 1000), usage(BETO, 3, 500)],
            delivered: [
                { userId: ANA, delivered: 5 },
                { userId: BETO, delivered: 2 }
            ]
        };

        // Act
        const rows = buildWhatsAppCostReport(input);

        // Assert
        expect(rows).toEqual([
            {
                userId: ANA,
                interactions: 4,
                llmCalls: 10,
                llmCostMicroUsd: 1000,
                deliveredServiceMessages: 5,
                metaCostMicroUsd: null,
                llmCostPerInteractionMicroUsd: 250,
                totalCostPerInteractionMicroUsd: null
            },
            {
                userId: BETO,
                interactions: 2,
                llmCalls: 3,
                llmCostMicroUsd: 500,
                deliveredServiceMessages: 2,
                metaCostMicroUsd: null,
                llmCostPerInteractionMicroUsd: 250,
                totalCostPerInteractionMicroUsd: null
            }
        ]);
    });

    it('counts step rows as cost and never as interactions', () => {
        // Arrange: a person with steps but no answered interaction
        const rows = buildWhatsAppCostReport({
            interactions: [],
            steps: [usage(ANA, 7, 900)],
            delivered: []
        });

        // Assert
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
            userId: ANA,
            interactions: 0,
            llmCalls: 7,
            llmCostMicroUsd: 900,
            llmCostPerInteractionMicroUsd: null
        });
    });

    it('does not take the interaction rows cost as LLM cost', () => {
        // Arrange: the interaction row carries a cost that is not the steps cost
        const rows = buildWhatsAppCostReport({
            interactions: [usage(ANA, 2, 9999)],
            steps: [usage(ANA, 4, 400)],
            delivered: []
        });

        // Assert
        expect(rows[0]?.llmCostMicroUsd).toBe(400);
    });

    it('prices the delivered messages only when a price is given', () => {
        // Arrange
        const input = {
            interactions: [usage(ANA, 2, 0)],
            steps: [usage(ANA, 4, 1000)],
            delivered: [{ userId: ANA, delivered: 3 }]
        };

        // Act
        const [withPrice] = buildWhatsAppCostReport({ ...input, metaMessagePriceMicroUsd: 500 });
        const [withZero] = buildWhatsAppCostReport({ ...input, metaMessagePriceMicroUsd: 0 });

        // Assert
        expect(withPrice).toMatchObject({
            deliveredServiceMessages: 3,
            metaCostMicroUsd: 1500,
            llmCostPerInteractionMicroUsd: 500,
            totalCostPerInteractionMicroUsd: 1250
        });
        expect(withZero).toMatchObject({
            metaCostMicroUsd: 0,
            totalCostPerInteractionMicroUsd: 500
        });
    });

    it('rounds the per-interaction cost to an integer', () => {
        const [row] = buildWhatsAppCostReport({
            interactions: [usage(ANA, 3, 0)],
            steps: [usage(ANA, 3, 1000)],
            delivered: []
        });
        expect(row?.llmCostPerInteractionMicroUsd).toBe(333);
    });

    it('keeps a person with delivered messages and nothing else', () => {
        const [row] = buildWhatsAppCostReport({
            interactions: [],
            steps: [],
            delivered: [{ userId: BETO, delivered: 1 }],
            metaMessagePriceMicroUsd: 100
        });
        expect(row).toMatchObject({
            userId: BETO,
            interactions: 0,
            deliveredServiceMessages: 1,
            metaCostMicroUsd: 100,
            totalCostPerInteractionMicroUsd: null
        });
    });

    it('reports the anonymised rows of deleted users under a null userId', () => {
        const rows = buildWhatsAppCostReport({
            interactions: [usage(null, 9, 0), usage(ANA, 1, 0)],
            steps: [usage(null, 9, 100)],
            delivered: []
        });
        expect(rows.map((r) => r.userId)).toEqual([null, ANA]);
    });

    it('orders by interactions, then LLM cost, then userId', () => {
        const rows = buildWhatsAppCostReport({
            interactions: [usage(BETO, 5, 0), usage(ANA, 5, 0)],
            steps: [usage(BETO, 1, 10), usage(ANA, 1, 10)],
            delivered: []
        });
        expect(rows.map((r) => r.userId)).toEqual([ANA, BETO]);
    });

    it('returns no rows when nothing happened', () => {
        expect(buildWhatsAppCostReport({ interactions: [], steps: [], delivered: [] })).toEqual([]);
    });
});

describe('loadWhatsAppCostReport', () => {
    it('reads the three ai_usage features and the delivered messages of the Argentina month', async () => {
        // Arrange
        const byFeature: Record<string, ReturnType<typeof usage>[]> = {
            whatsapp_assistant: [usage(ANA, 2, 0)],
            whatsapp_assistant_step: [usage(ANA, 5, 800)],
            whatsapp_transcription: [usage(ANA, 1, 90)]
        };
        const getUsageByUser = vi.fn(
            async ({ feature }: { feature: string }) => byFeature[feature] ?? []
        );
        const countDeliveredByUser = vi.fn(async () => [{ userId: ANA, delivered: 4 }]);
        const countDeliveredTotal = vi.fn(async () => 4);

        // Act
        const { rows } = await loadWhatsAppCostReport({
            year: 2026,
            month: 11,
            deps: { getUsageByUser, countDeliveredByUser, countDeliveredTotal }
        });

        // Assert
        expect(getUsageByUser).toHaveBeenCalledWith({
            year: 2026,
            month: 11,
            feature: 'whatsapp_assistant'
        });
        expect(getUsageByUser).toHaveBeenCalledWith({
            year: 2026,
            month: 11,
            feature: 'whatsapp_assistant_step'
        });
        expect(getUsageByUser).toHaveBeenCalledWith({
            year: 2026,
            month: 11,
            feature: 'whatsapp_transcription'
        });
        expect(countDeliveredByUser).toHaveBeenCalledWith({
            from: new Date('2026-11-01T03:00:00.000Z'),
            to: new Date('2026-12-01T03:00:00.000Z')
        });
        expect(rows).toEqual([
            expect.objectContaining({
                userId: ANA,
                interactions: 2,
                // Model steps plus the voice-note transcription (HOS-2923).
                llmCalls: 6,
                llmCostMicroUsd: 890,
                deliveredServiceMessages: 4
            })
        ]);
    });

    it('reports the month total from the whole-number count, not from the per-person rows', async () => {
        // Arrange: 7 delivered in the month, only 4 attributable to a person
        const getUsageByUser = vi.fn(async () => [usage(ANA, 1, 10)]);
        const countDeliveredByUser = vi.fn(async () => [{ userId: ANA, delivered: 4 }]);
        const countDeliveredTotal = vi.fn(async () => 7);

        // Act
        const report = await loadWhatsAppCostReport({
            year: 2026,
            month: 11,
            deps: { getUsageByUser, countDeliveredByUser, countDeliveredTotal }
        });

        // Assert
        expect(report.totalDeliveredServiceMessages).toBe(7);
        expect(countDeliveredTotal).toHaveBeenCalledWith({
            from: new Date('2026-11-01T03:00:00.000Z'),
            to: new Date('2026-12-01T03:00:00.000Z')
        });
    });
});
