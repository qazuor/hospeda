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
