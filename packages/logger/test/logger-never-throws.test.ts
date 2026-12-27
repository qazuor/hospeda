/**
 * HOS-4500 (review round 3, B1): logging must never break the caller.
 *
 * A route that only wanted to log cannot answer 400 (or any other different
 * response) because the log line exploded. Before this round, a circular
 * payload overflowed the stack inside the redactor and the RangeError
 * propagated out of `logger.debug` into the route handler — the host inbox
 * answered 400 on every call whenever the logger ran at DEBUG
 * (`conversationOwnerScope` SQL is circular).
 *
 * Two layers are pinned here:
 *   1. the redactor itself tolerates the payload (covered in
 *      `redact.circular.test.ts`), and
 *   2. `logWithLevel` swallows ANY failure of the formatting / console /
 *      hooks path, so even a payload that defeats the redactor (a throwing
 *      getter) cannot escape the logging call.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildLogEntry } from '../src/log-entry.js';
import { logger } from '../src/logger.js';
import { LogLevel } from '../src/types.js';

/** A plain object whose own enumerable getter throws when enumerated. */
function poisonedPayload(): Record<string, unknown> {
    const payload: Record<string, unknown> = { ok: 'fine' };
    Object.defineProperty(payload, 'boom', {
        enumerable: true,
        get() {
            throw new Error('getter exploded');
        }
    });
    return payload;
}

describe('logging never breaks the caller (HOS-4500)', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('logger.debug swallows a payload that throws while being enumerated', () => {
        // Arrange — silence the console: the swallowed failure reports there.
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

        // Act + Assert — the poisoned payload must not escape the call; the
        // formatting fails before any console output, so the error report is
        // the observable trace (asserted separately below).
        expect(() => logger.debug(poisonedPayload(), 'poisoned debug')).not.toThrow();
        expect(() => logger.info(poisonedPayload(), 'poisoned info')).not.toThrow();
        expect(() => logger.warn(poisonedPayload(), 'poisoned warn')).not.toThrow();
        expect(() => logger.error(poisonedPayload(), 'poisoned error')).not.toThrow();
        expect(consoleError).toHaveBeenCalled();
    });

    it('reports the swallowed failure on stderr instead of dying silently', () => {
        // Arrange
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

        // Act
        logger.debug(poisonedPayload(), 'poisoned again');

        // Assert
        expect(consoleError).toHaveBeenCalledTimes(1);
        const message = String(consoleError.mock.calls[0]?.[0]);
        expect(message).toContain('getter exploded');
    });

    it('the JSON entry path tolerates a circular payload without throwing', () => {
        // Arrange — the shape the DB layer logged: a self-referencing object.
        const circular: Record<string, unknown> = { name: 'conversationOwnerScope' };
        circular.self = circular;

        // Act + Assert — the structured entry stays JSON-serializable.
        let entry: ReturnType<typeof buildLogEntry> | undefined;
        expect(() => {
            entry = buildLogEntry(LogLevel.DEBUG, { params: circular });
        }).not.toThrow();
        const serialized = JSON.stringify(entry);
        expect(serialized).toContain('[Circular]');
        expect(serialized).toContain('conversationOwnerScope');
    });
});
