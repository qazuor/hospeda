/**
 * @file CalendarSection.css-order.test.ts
 * @description Guards the cascade of the day-cell states (HOS-3023): `.dayToday`
 * and the state rules share a specificity, so the later one wins. A blocked,
 * pending or selected today must keep its own tint, so `.dayToday` has to be
 * declared before all three. CSS modules are not evaluated by jsdom, so this
 * reads the stylesheet source.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
    resolve(__dirname, '../../../../src/components/host/editor/CalendarSection.module.css'),
    'utf8'
);
const indexOfRule = (selector: string): number => css.indexOf(`\n${selector} {`);

describe('CalendarSection.module.css day state order', () => {
    it.each([
        '.dayOccupied',
        '.dayPending',
        '.daySelected'
    ])('declares .dayToday before %s so the state tint wins', (selector) => {
        expect(indexOfRule('.dayToday')).toBeGreaterThan(-1);
        expect(indexOfRule(selector)).toBeGreaterThan(indexOfRule('.dayToday'));
    });

    it('keeps the number pill separate from the cell background', () => {
        const pill = css.slice(css.indexOf('.dayToday .dayNumber {'));
        expect(pill.slice(0, pill.indexOf('}'))).toContain(
            'background-color: var(--brand-primary)'
        );
    });
});

describe('checkout day styling (HOS-3038)', () => {
    it('tints the Salida cell with theme tokens only, never a literal colour', () => {
        const start = css.indexOf('\n.dayCheckout {');
        expect(start).toBeGreaterThan(-1);
        const rule = css.slice(start, css.indexOf('}', start));
        expect(rule).toContain('var(--destructive-a10)');
        expect(rule).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
        // `background-image` only: it must not replace today's background-color.
        expect(rule).not.toContain('background-color');
    });
});
