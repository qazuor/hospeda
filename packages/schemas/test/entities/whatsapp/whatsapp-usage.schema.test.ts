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

    it('still accepts the pre-HOS-2783 shape (count and limit only)', () => {
        expect(WhatsAppUsageSchema.safeParse({ count: 3, limit: 'unlimited' }).success).toBe(true);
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
        const badKind = WhatsAppUsageSchema.safeParse({ count: 0, limit: 300, terms: [term] });
        const badDate = WhatsAppUsageSchema.safeParse({
            count: 0,
            limit: 300,
            terms: [{ ...term, sources: [], windowEndsAt: '31/12/2026' }]
        });

        // Assert
        expect(badKind.success).toBe(false);
        expect(badDate.success).toBe(false);
    });
});
