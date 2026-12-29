/**
 * Parity guard between the two copies of `OUTBOX_LAST_ERROR_MARKERS`
 * (HOS-3771 review round 2, B2).
 *
 * `@repo/db` owns the copy the `email_outbox` schema readers use, and the
 * outbox sender in this package owns its own literal copy: importing the db
 * one here breaks every API test suite that replaces `@repo/db` with an
 * inventory mock (the module fails to load with
 * `No "OUTBOX_LAST_ERROR_MARKERS" export`). So the copies are two literals
 * that must never drift, and this test is what fails when they do.
 *
 * It fails in both failure modes: a changed or added marker on one side only
 * (value comparison), and a regression back to re-exporting the db constant
 * (static check that this module does not import it from `@repo/db` — a
 * re-export makes the value comparison pass while the load break returns).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { OUTBOX_LAST_ERROR_MARKERS as DB_MARKERS } from '@repo/db';
import { describe, expect, it } from 'vitest';
import { OUTBOX_LAST_ERROR_MARKERS } from '../../../src/services/outbox/email-outbox-delivery.service.js';

describe('OUTBOX_LAST_ERROR_MARKERS: the db copy and the sender copy stay in parity', () => {
    it('keeps every marker identical in both packages', () => {
        // Arrange
        const expected = { ...DB_MARKERS };
        // Act
        const actual = { ...OUTBOX_LAST_ERROR_MARKERS };
        // Assert
        expect(actual).toEqual(expected);
    });

    it('keeps the same marker keys in both packages', () => {
        // Arrange
        const expected = Object.keys(DB_MARKERS).sort();
        // Act
        const actual = Object.keys(OUTBOX_LAST_ERROR_MARKERS).sort();
        // Assert
        expect(actual).toEqual(expected);
    });

    it('still owns the markers: the sender module does not import them from @repo/db', () => {
        // Arrange
        const source = readFileSync(
            resolve(__dirname, '../../../src/services/outbox/email-outbox-delivery.service.ts'),
            'utf8'
        );
        // Act
        const importsFromDb = source
            .split('\n')
            .filter((line) => line.includes("'@repo/db'"))
            .some((line) => line.includes('OUTBOX_LAST_ERROR_MARKERS'));
        // Assert
        expect(importsFromDb).toBe(false);
    });
});
