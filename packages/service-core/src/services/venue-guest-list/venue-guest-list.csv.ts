/**
 * CSV export of one date of a venue guest list (HOS-2274).
 *
 * Fixed headers, formula-injection escape, UTF-8 BOM. The row type has no
 * email and no phone, so none can reach the file.
 *
 * @module services/venue-guest-list/csv
 */
import { VENUE_GUEST_LIST_CSV_HEADERS, type VenueGuestListCsvRow } from '@repo/schemas';

/** UTF-8 byte order mark, so spreadsheet apps open accents correctly. */
export const CSV_BOM = '﻿';

/** Leading characters a spreadsheet interprets as a formula (tab and CR included). */
const FORMULA_LEADERS = new Set(['=', '+', '-', '@', '\t', '\r']);

/**
 * Escapes one CSV cell: neutralises a leading formula character with a quote
 * prefix, then quotes the cell when it holds a comma, quote or line break.
 */
export function escapeCsvCell(value: string): string {
    const first = value.charAt(0);
    const safe = FORMULA_LEADERS.has(first) ? `'${value}` : value;
    return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/**
 * Builds the CSV text of the rows (BOM, header line, one line per row, `\r\n`).
 */
export function buildGuestListCsv(input: {
    readonly rows: readonly VenueGuestListCsvRow[];
}): string {
    const lines = [
        VENUE_GUEST_LIST_CSV_HEADERS.join(','),
        ...input.rows.map((row) =>
            [row.name, String(row.party_size), row.status, row.registered_at]
                .map(escapeCsvCell)
                .join(',')
        )
    ];
    return `${CSV_BOM}${lines.join('\r\n')}\r\n`;
}
