/**
 * HOS-4507 (review round 1): the node budget is shared by the whole record, so one long
 * list used to spend it and every field logged after the list — the `error` and the
 * `requestId` included — came out as `[Truncated: max nodes reached]`. A list is now
 * shortened on its own, before it can hide the rest.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { capLogData } from '../src/cap-data.js';
import { logger } from '../src/logger.js';
import { redactSensitiveData } from '../src/redact.js';

function idList(length: number): readonly string[] {
    return Array.from({ length }, (_, index) => `row-${index}`);
}

describe('a long list does not hide the fields logged after it (HOS-4507)', () => {
    it('keeps the error and the request id that follow the list', () => {
        const redacted = redactSensitiveData({
            ids: idList(1500),
            error: new Error('insert failed'),
            requestId: 'req-1'
        }) as { ids: unknown[]; error: { message: string }; requestId: string };

        expect(redacted.error.message).toBe('insert failed');
        expect(redacted.requestId).toBe('req-1');
        expect(JSON.stringify(redacted)).not.toContain('max nodes reached');
    });

    it('says how many items it dropped, and the size cap does not change that count', () => {
        const redacted = redactSensitiveData({ ids: idList(1500) }) as { ids: unknown[] };

        expect(redacted.ids).toHaveLength(100);
        expect(redacted.ids[98]).toBe('row-98');
        expect(redacted.ids[99]).toBe('[+1401 more]');
        expect(capLogData(redacted)).toEqual(redacted);
    });

    it('leaves a list of exactly the limit whole', () => {
        const ids = idList(100);

        expect(redactSensitiveData({ ids })).toEqual({ ids });
    });
});

describe('a thrown value with no text form (HOS-4507)', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('does not reach the caller of the logger', () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
        const payload = Object.defineProperty({}, 'boom', {
            enumerable: true,
            get() {
                throw Object.create(null);
            }
        });

        expect(() => logger.debug(payload, 'poisoned')).not.toThrow();
        expect(String(consoleError.mock.calls[0]?.[0])).toContain('[unprintable error]');
    });
});
