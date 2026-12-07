/**
 * @file stat-grid-even-columns.test.ts
 * @description Static guard (HOS-2674) for the `StatGrid` layout: four owner
 * dashboard cards must sit as an even 2x2 at every container width, never as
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

    it('never switches to auto-fit columns nor to a 72rem breakpoint', () => {
        expect(css).not.toMatch(/auto-fit/);
        expect(css).not.toMatch(/72rem/);
        expect(css).not.toMatch(/@container \(width >= 48rem\)/);
    });

    it('spans an odd last card across the two-column row with no upper bound', () => {
        expect(css).not.toMatch(/width <\s*\d/);
        expect(css).toMatch(
            /@container \(width >= 30rem\) \{\s*\.grid > :last-child:nth-child\(odd\) \{\s*grid-column: 1 \/ -1;/
        );
    });
});
