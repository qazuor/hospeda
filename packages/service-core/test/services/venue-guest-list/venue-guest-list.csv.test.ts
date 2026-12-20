import { describe, expect, it } from 'vitest';
import {
    buildGuestListCsv,
    CSV_BOM,
    escapeCsvCell
} from '../../../src/services/venue-guest-list/venue-guest-list.csv';

describe('escapeCsvCell', () => {
    it.each([
        '=1+1',
        '+SUM(A1)',
        '-2+3',
        '@cmd',
        '\tTAB',
        '\rCR'
    ])('neutralises a leading formula character in %j', (value) => {
        // Act
        const cell = escapeCsvCell(value);
        // Assert: the cell no longer starts with the dangerous character
        expect(cell.replace(/^"/, '').startsWith("'")).toBe(true);
    });

    it('leaves a plain name alone', () => {
        expect(escapeCsvCell('Ana Pérez')).toBe('Ana Pérez');
    });

    it('quotes commas, quotes and line breaks', () => {
        expect(escapeCsvCell('Perez, Ana')).toBe('"Perez, Ana"');
        expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    });
});

describe('buildGuestListCsv', () => {
    it('starts with the BOM and the fixed headers, and carries no email or phone column', () => {
        // Arrange
        const csv = buildGuestListCsv({
            rows: [
                {
                    name: '=HYPERLINK("x")',
                    party_size: 2,
                    status: 'CONFIRMED',
                    registered_at: '2099-03-01T10:00:00.000Z'
                }
            ]
        } as never);
        // Assert
        expect(csv.startsWith(CSV_BOM)).toBe(true);
        const [header, line] = csv.slice(1).split('\r\n');
        expect(header).toBe('name,party_size,status,registered_at');
        expect(header).not.toMatch(/mail|phone/i);
        expect(line?.startsWith(`"'=HYPERLINK`)).toBe(true);
    });
});
