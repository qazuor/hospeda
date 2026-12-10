import { describe, expect, it } from 'vitest';
import { GetOwnerSummaryInputSchema } from '../../../../src/mcp/tools/summary/get-owner-summary';
import { normalizeGetOwnerSummaryAgentInput } from '../../../../src/mcp/tools/summary/get-owner-summary-agent-input';

describe('normalizeGetOwnerSummaryAgentInput', () => {
    it('should prefer preset over days over period', () => {
        expect(
            normalizeGetOwnerSummaryAgentInput({ days: 15, period: '7d', preset: 'this_month' })
        ).toEqual({ preset: 'this_month' });
        expect(normalizeGetOwnerSummaryAgentInput({ days: 15, period: '7d' })).toEqual({
            days: 15
        });
        expect(normalizeGetOwnerSummaryAgentInput({ period: '30d' })).toEqual({ period: '30d' });
    });

    it('should drop invalid values so junk never wins', () => {
        expect(
            normalizeGetOwnerSummaryAgentInput({ preset: 'omit', days: 0, period: '7d' })
        ).toEqual({ period: '7d' });
        expect(normalizeGetOwnerSummaryAgentInput({ days: 500, period: '30d' })).toEqual({
            period: '30d'
        });
        expect(normalizeGetOwnerSummaryAgentInput({ days: 1.5, period: 'x' })).toEqual({});
    });

    it('should produce an input the strict schema accepts', () => {
        const out = normalizeGetOwnerSummaryAgentInput({ days: 3, period: '7d', preset: 'x' });
        expect(GetOwnerSummaryInputSchema.safeParse(out).success).toBe(true);
    });

    it('should leave a non-object untouched', () => {
        expect(normalizeGetOwnerSummaryAgentInput(null)).toBeNull();
    });
});
