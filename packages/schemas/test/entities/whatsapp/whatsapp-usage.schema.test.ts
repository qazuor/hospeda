import { describe, expect, it } from 'vitest';
import { WhatsAppUsageSchema } from '../../../src/entities/whatsapp/whatsapp-link.schema';

describe('WhatsAppUsageSchema (HOS-2783 spec 6.8)', () => {
    it('accepts the per-term breakdown with sources', () => {
        // Arrange
        const usage = {
            count: 70,
            limit: 350,
            remaining: 280,
            period: { kind: 'mixed', endsAt: '2027-01-01T03:00:00.000Z' },
            terms: [
                {
                    id: 'trial:accommodation',
                    kind: 'trial',
                    limit: 50,
                    used: 20,
                    remaining: 30,
                    windowEndsAt: '2026-12-20T03:00:00.000Z',
                    sources: [
                        {
                            sourceKind: 'TRIAL',
                            vertical: 'accommodation',
                            name: 'Prueba',
                            limit: 50
                        }
                    ]
                },
                {
                    id: 'monthly',
                    kind: 'monthly',
                    limit: 300,
                    used: 50,
                    remaining: 250,
                    windowEndsAt: '2027-01-01T03:00:00.000Z',
                    sources: [{ sourceKind: 'PLAN', vertical: 'venue', name: null, limit: 300 }]
                }
            ]
        };

        // Act
        const result = WhatsAppUsageSchema.safeParse(usage);

        // Assert
        expect(result.success).toBe(true);
    });

    it('rejects a shape without remaining, period or terms (required since HOS-2783 Q2)', () => {
        // Arrange
        const complete = { count: 0, limit: 0, remaining: 0, period: null, terms: [] };

        // Act
        const results = (['remaining', 'period', 'terms'] as const).map((field) => {
            const { [field]: _omitted, ...rest } = complete;
            return WhatsAppUsageSchema.safeParse(rest).success;
        });

        // Assert
        expect(WhatsAppUsageSchema.safeParse(complete).success).toBe(true);
        expect(results).toEqual([false, false, false]);
    });

    it('rejects an unknown source kind and a non-ISO window end', () => {
        // Arrange
        const term = {
            id: 'monthly',
            kind: 'monthly',
            limit: 300,
            used: 0,
            remaining: 300,
            windowEndsAt: '2027-01-01T03:00:00.000Z',
            sources: [{ sourceKind: 'BASE', vertical: 'venue', name: null, limit: 300 }]
        };

        // Act
        const base = {
            count: 0,
            limit: 300,
            remaining: 300,
            period: { kind: 'calendar_month', endsAt: '2027-01-01T03:00:00.000Z' }
        };
        const good = WhatsAppUsageSchema.safeParse({
            ...base,
            terms: [{ ...term, sources: [] }]
        });
        const badKind = WhatsAppUsageSchema.safeParse({ ...base, terms: [term] });
        const badDate = WhatsAppUsageSchema.safeParse({
            ...base,
            terms: [{ ...term, sources: [], windowEndsAt: '31/12/2026' }]
        });

        // Assert
        expect(good.success).toBe(true);
        expect(badKind.success).toBe(false);
        expect(badDate.success).toBe(false);
    });
});
