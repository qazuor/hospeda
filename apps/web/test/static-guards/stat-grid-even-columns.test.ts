/**
 * @file stat-grid-even-columns.test.ts
 * @description Static guard (HOS-2674) for the `StatGrid` layout: four owner
 * dashboard cards must sit as an even 2x2 below a very wide container, never as
 * one cramped row, and an odd last card must span the row instead of leaving a
 * hole.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
    resolve(__dirname, '../../src/components/account/ui/StatCard.module.css'),
    'utf8'
);

/** Body of the first `@container (<query>) { ... }` block, rules included. */
function containerBlock(query: string): string {
    const start = css.indexOf(`@container ${query}`);
    expect(start, `missing @container ${query}`).toBeGreaterThan(-1);
    const open = css.indexOf('{', start);
    let depth = 0;
    for (let i = open; i < css.length; i++) {
        if (css[i] === '{') depth++;
        if (css[i] === '}' && --depth === 0) return css.slice(open + 1, i);
    }
    throw new Error('unbalanced block');
}

describe('StatGrid even columns', () => {
    it('uses two equal columns from 30rem', () => {
        expect(containerBlock('(width >= 30rem)')).toContain(
            'grid-template-columns: repeat(2, minmax(0, 1fr))'
        );
    });

    it('does not switch to auto-fit columns before 72rem (no single row of four)', () => {
        expect(css).not.toMatch(/@container \(width >= 48rem\)/);
        expect(containerBlock('(width >= 72rem)')).toContain(
            'repeat(auto-fit, minmax(16rem, 1fr))'
        );
        expect(css.match(/auto-fit/g)).toHaveLength(1);
    });

    it('spans an odd last card across the two-column row', () => {
        const block = containerBlock('(width >= 30rem) and (width < 72rem)');
        expect(block).toContain('.grid > :last-child:nth-child(odd)');
        expect(block).toContain('grid-column: 1 / -1');
    });
});
