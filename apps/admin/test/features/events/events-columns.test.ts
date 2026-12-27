/**
 * HOS-3939 / AC-F1-8.7 — the price column must not offer sorting.
 *
 * The price lives in a JSONB blob (`pricing`) without a clear sort rule, so
 * sorting by it cannot be honoured by the API; the column therefore disables
 * sorting while the start-date column keeps it (the model orders by
 * `(date->>'start')::timestamptz`).
 */

import { describe, expect, it } from 'vitest';
import { createEventsColumns } from '@/features/events/config/events.columns';

const t = (key: string) => key;

describe('events columns config', () => {
    const columns = createEventsColumns(t);

    it('the price column does not offer sorting', () => {
        const priceColumn = columns.find((c) => c.id === 'ticketPrice');
        expect(priceColumn).toBeDefined();
        expect(priceColumn?.enableSorting).toBe(false);
    });

    it('the start date column still offers sorting', () => {
        const dateColumn = columns.find((c) => c.id === 'startDate');
        expect(dateColumn).toBeDefined();
        expect(dateColumn?.enableSorting).toBe(true);
    });
});
