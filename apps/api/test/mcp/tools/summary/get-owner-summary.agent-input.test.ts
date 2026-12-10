import { describe, expect, it } from 'vitest';
import { GetOwnerSummaryInputSchema } from '../../../../src/mcp/tools/summary/get-owner-summary';
import {
    GetOwnerSummaryAgentSchema,
    parseOwnerSummaryRange,
    toGetOwnerSummaryInput
} from '../../../../src/mcp/tools/summary/get-owner-summary-agent-input';
import { OWNER_SUMMARY_MAX_DAYS } from '../../../../src/mcp/tools/summary/owner-summary-range';

describe('parseOwnerSummaryRange', () => {
    it.each([
        ['7d', { period: '7d' }],
        ['30d', { period: '30d' }],
        ['15d', { days: 15 }],
        ['1d', { days: 1 }],
        [`${OWNER_SUMMARY_MAX_DAYS}d`, { days: OWNER_SUMMARY_MAX_DAYS }],
        ['this_month', { preset: 'this_month' }],
        ['previous_month', { preset: 'previous_month' }],
        ['last_month', { preset: 'previous_month' }],
        [' 15D ', { days: 15 }]
    ])('should map %j to exactly one real field', (range, expected) => {
        const out = parseOwnerSummaryRange(range);
        expect(out).toEqual({ ok: true, input: expected });
        if (out.ok) {
            expect(GetOwnerSummaryInputSchema.safeParse(out.input).success).toBe(true);
        }
    });

    it.each([
        '0d',
        `${OWNER_SUMMARY_MAX_DAYS + 1}d`,
        'omit',
        '',
        'week',
        '-3d',
        '1.5d'
    ])('should refuse %j with a message the model can retry on', (range) => {
        const out = parseOwnerSummaryRange(range);
        expect(out.ok).toBe(false);
        if (!out.ok) {
            expect(out.message).toContain('range');
        }
    });
});

describe('GetOwnerSummaryAgentSchema', () => {
    it('should expose only range', () => {
        expect(GetOwnerSummaryAgentSchema.safeParse({ days: 15 }).success).toBe(false);
        expect(GetOwnerSummaryAgentSchema.safeParse({}).success).toBe(true);
        expect(GetOwnerSummaryAgentSchema.safeParse({ range: 'nope' }).success).toBe(false);
    });

    it('should map no range to the default (empty) input', () => {
        expect(toGetOwnerSummaryInput({})).toEqual({});
    });
});
