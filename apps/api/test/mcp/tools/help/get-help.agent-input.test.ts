import { HELP_ARTICLES } from '@repo/help';
import { describe, expect, it } from 'vitest';
import { GetHelpInputSchema } from '../../../../src/mcp/tools/help/get-help';
import { normalizeGetHelpAgentInput } from '../../../../src/mcp/tools/help/get-help-agent-input';

const REAL_ID = HELP_ARTICLES[0]!.id;

describe('normalizeGetHelpAgentInput', () => {
    it.each([
        'omit',
        'x',
        'foo'
    ])('should drop a junk topicId %s when a question is given', (junk) => {
        const out = normalizeGetHelpAgentInput({ question: 'cómo publico', topicId: junk });
        expect(out).toEqual({ question: 'cómo publico' });
    });

    it('should keep a real topicId over a question', () => {
        const out = normalizeGetHelpAgentInput({ question: 'algo', topicId: REAL_ID });
        expect(out).toEqual({ topicId: REAL_ID });
    });

    it('should keep a lone topicId, even an unknown one', () => {
        expect(normalizeGetHelpAgentInput({ topicId: 'unknown-topic' })).toEqual({
            topicId: 'unknown-topic'
        });
    });

    it('should treat empty strings as absent and drop an invalid audience', () => {
        const out = normalizeGetHelpAgentInput({
            question: '  ',
            topicId: REAL_ID,
            audience: 'omit'
        });
        expect(out).toEqual({ topicId: REAL_ID });
    });

    it('should keep a valid audience', () => {
        const out = normalizeGetHelpAgentInput({ question: 'q', audience: 'host' });
        expect(out).toEqual({ question: 'q', audience: 'host' });
    });

    it('should produce an input the strict schema accepts', () => {
        const out = normalizeGetHelpAgentInput({ question: 'q', topicId: 'omit' });
        expect(GetHelpInputSchema.safeParse(out).success).toBe(true);
    });

    it('should leave a non-object and neither-field input for the schema to refuse', () => {
        expect(normalizeGetHelpAgentInput('x')).toBe('x');
        expect(GetHelpInputSchema.safeParse(normalizeGetHelpAgentInput({})).success).toBe(false);
    });
});
