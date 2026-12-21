/**
 * HOS-3176 regression: `owner_promotions.window_start` / `window_end` are Postgres
 * `time(0)` columns, which the driver returns as `HH:MM:SS` (e.g. `22:00:00`).
 * The response schemas only accept `HH:MM`, so one row with a happy-hour window
 * made every list that included it answer 500. The columns normalise on read.
 *
 * In-process: no PostgreSQL instance required.
 */
import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { ownerPromotions } from '../../src/schemas/owner-promotion/owner_promotion.dbschema.ts';

const getColumn = (name: string) => {
    const column = getTableConfig(ownerPromotions).columns.find((c) => c.name === name);
    if (!column) throw new Error(`column ${name} not found`);
    return column;
};

describe('owner_promotions window time columns (HOS-3176)', () => {
    it.each(['window_start', 'window_end'])('%s keeps the time(0) SQL type', (name) => {
        expect(getColumn(name).getSQLType()).toBe('time(0)');
    });

    it.each([
        'window_start',
        'window_end'
    ])('%s maps the driver HH:MM:SS value to HH:MM', (name) => {
        // Arrange
        const column = getColumn(name);

        // Act
        const mapped = column.mapFromDriverValue('22:00:00');

        // Assert
        expect(mapped).toBe('22:00');
    });

    it('passes HH:MM through', () => {
        const column = getColumn('window_start');
        expect(column.mapFromDriverValue('18:30')).toBe('18:30');
    });

    it('writes the value unchanged', () => {
        expect(getColumn('window_end').mapToDriverValue('01:00')).toBe('01:00');
    });

    it('the mapped value satisfies the HH:MM contract of the response schemas', () => {
        // Same pattern as VenueEventTimeSchema (@repo/schemas), which rejected the raw value.
        const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
        const column = getColumn('window_start');

        expect(hhmm.test('22:00:00')).toBe(false);
        expect(hhmm.test(String(column.mapFromDriverValue('22:00:00')))).toBe(true);
    });
});
