/**
 * Unit coverage for 0267 that needs no database: the frozen texts chain with 0179 and with the
 * current source, and only the `family` line is new. What it does to real rows (unedited, edited
 * by an operator, second run) is in the integration test next to this one.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// Read from SOURCE, never from the build `@repo/ai-core` resolves to.
import { DEFAULT_PROMPTS } from '../../../ai-core/src/engine/default-prompts.js';

const readData = (stem: string) =>
    JSON.parse(
        readFileSync(
            new URL(`../../src/data-migrations/${stem}.data.json`, import.meta.url),
            'utf-8'
        )
    ) as { before: { content?: string }; after: { content: string } };

const frozen = readData('0267-hos55-search-family-prompt');

describe('0267-hos55-search-family-prompt', () => {
    it('starts from the text 0179 left', () => {
        expect(frozen.before.content).toBe(
            readData('0179-hos-2294-search-prompt-strict').after.content
        );
    });

    it('ends in the current source default', () => {
        expect(frozen.after.content).toBe(DEFAULT_PROMPTS.search);
    });

    it('adds the family line and nothing else', () => {
        const before = (frozen.before.content ?? '').split('\n');
        const after = frozen.after.content.split('\n');

        const added = after.filter((line) => !before.includes(line));
        expect(added).toHaveLength(1);
        expect(added[0]).toMatch(/^ {4}family: "SINGLE" \| "MULTI"/);
        expect(after.filter((line) => line !== added[0])).toEqual(before);
    });
});
