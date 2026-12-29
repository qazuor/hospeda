/**
 * HOS-4500 (review round 3, B1): `redactSensitiveData` used to recurse through
 * objects without any cycle or depth guard, so a circular payload — e.g. the
 * Drizzle `SQL` object the DB layer logs as `conversationOwnerScope` —
 * overflowed the stack ("Maximum call stack size exceeded") and the thrown
 * error propagated out of `logger.debug` into the route handler, which
 * answered 400 to a perfectly healthy request.
 *
 * The redactor must therefore be:
 *   1. cycle-tolerant (repeat visits become a `[Circular]` marker),
 *   2. depth-capped (a very deep but acyclic payload cannot overflow either),
 *   3. node-capped (HOS-4507: a DENSELY cyclic graph — every object linked to
 *      every other — enumerates exponentially many distinct paths, so a node
 *      budget with an explicit marker bounds the whole walk),
 *   4. still masking sensitive fields — including a sensitive key that sits
 *      inside a cycle.
 *
 * The logging entry points (`logger.debug`/`logger.error`, pretty and JSON
 * paths) must also never throw on a poisoned payload: a logging failure may
 * not change the response of the route that merely wanted to log. HOS-4507
 * additionally pins that the stderr failure report itself is REDACTED, and
 * that a `{ capture: true }` error still reaches the capture hook even when
 * the formatting stage failed.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerCaptureHook, unregisterCaptureHook } from '../src/capture.js';
import { logger } from '../src/logger.js';
import { redactSensitiveData } from '../src/redact.js';

describe('redactSensitiveData survives circular and deep payloads (HOS-4500)', () => {
    it('does not recurse into a circular object', () => {
        // Arrange — the shape the DB layer produced: an object whose own
        // property points back at the root (Drizzle SQL query chunks do this).
        const circular: Record<string, unknown> = { name: 'conversationOwnerScope' };
        circular.self = circular;

        // Act
        const redacted = redactSensitiveData(circular) as Record<string, unknown>;

        // Assert
        expect(redacted.name).toBe('conversationOwnerScope');
        expect(redacted.self).toBe('[Circular]');
    });

    it('does not recurse into a mutual cycle between two objects', () => {
        // Arrange
        const a: Record<string, unknown> = { label: 'a' };
        const b: Record<string, unknown> = { label: 'b', back: a };
        a.forward = b;

        // Act
        const redacted = redactSensitiveData(a) as Record<string, unknown>;

        // Assert — the root stays readable and the second visit to `a` stops.
        expect(redacted.label).toBe('a');
        const forward = redacted.forward as Record<string, unknown>;
        expect(forward.label).toBe('b');
        expect(forward.back).toBe('[Circular]');
    });

    it('does not overflow on a deeply nested acyclic object', () => {
        // Arrange — 200 000 levels: the plain recursion overflows the stack
        // long before this depth (measured: 50 000 still fits, 200 000 does
        // not), so the depth cap is what keeps this call alive.
        let node: Record<string, unknown> = { leaf: 'end' };
        for (let index = 0; index < 200_000; index++) {
            node = { child: node };
        }
        const root: Record<string, unknown> = { label: 'deep-payload', child: node };

        // Act
        let redacted: unknown;
        expect(() => {
            redacted = redactSensitiveData(root);
        }).not.toThrow();

        // Assert — the deepest levels collapse into an explicit marker and the
        // shallow structure survives.
        const serialized = JSON.stringify(redacted);
        expect(serialized).toContain('[Truncated: max depth reached]');
        expect(serialized).toContain('deep-payload');
        expect(serialized).not.toContain('"leaf"');
    });

    it('still masks a sensitive field inside a cycle', () => {
        // Arrange — the guest email sits on the cyclic object itself: masking
        // must not be lost just because the walk learned to stop.
        const scope: Record<string, unknown> = { email: 'juana-inbox-search@example.test' };
        scope.self = scope;

        // Act
        const redacted = redactSensitiveData(scope) as Record<string, unknown>;

        // Assert
        expect(redacted.email).toBe('[REDACTED]');
        expect(redacted.self).toBe('[Circular]');
        expect(JSON.stringify(redacted)).not.toContain('juana-inbox-search');
    });

    it('still masks a sensitive field in a cycle through a nested object', () => {
        // Arrange — cycle across two levels with the sensitive key on the
        // inner object.
        const owner: Record<string, unknown> = {};
        const payload: Record<string, unknown> = {
            password: 'hunter2-secret',
            parent: owner
        };
        owner.child = payload;

        // Act
        const redacted = redactSensitiveData(payload) as Record<string, unknown>;

        // Assert
        expect(redacted.password).toBe('[REDACTED]');
        expect((redacted.parent as Record<string, unknown>).child).toBe('[Circular]');
        expect(JSON.stringify(redacted)).not.toContain('hunter2-secret');
    });

    it('stops redacting below the depth cap without leaking the dropped subtree', () => {
        // Arrange — a sensitive string buried deeper than the cap: it must not
        // reach the output at all (the subtree is replaced by the marker).
        let node: Record<string, unknown> = { email: 'deep-buried@example.test' };
        for (let index = 0; index < 500; index++) {
            node = { child: node };
        }

        // Act
        const redacted = redactSensitiveData(node);

        // Assert
        const serialized = JSON.stringify(redacted);
        expect(serialized).toContain('[Truncated: max depth reached]');
        expect(serialized).not.toContain('deep-buried@example.test');
    });

    it('keeps redacting sensitive keys within reachable depth', () => {
        // Arrange — 10 levels deep, well inside the cap.
        let node: Record<string, unknown> = { token: 'raw-secret-value' };
        for (let index = 0; index < 10; index++) {
            node = { child: node };
        }

        // Act
        const redacted = redactSensitiveData(node);

        // Assert
        expect(JSON.stringify(redacted)).toContain('[REDACTED]');
    });
});

describe('the node cap bounds a densely cyclic walk (HOS-4507)', () => {
    /**
     * A cyclic graph where every object is linked to every other one (plus
     * itself). The `seen` guard only prunes cycles along the CURRENT descent,
     * so without a node budget the walk enumerates exponentially many
     * distinct paths — measured before the cap: 3.4 s for a 10-object
     * clique, 39 s for 11.
     */
    function denseClique(size: number): Record<string, unknown> {
        const nodes: Array<Record<string, unknown>> = [];
        for (let index = 0; index < size; index++) {
            nodes.push({ id: `n${index}`, email: `n${index}@example.test` });
        }
        for (const node of nodes) {
            for (const other of nodes) {
                node[`link_${other.id}`] = other;
            }
        }
        return { root: nodes[0] };
    }

    it('finishes a dense cycle in under 100 ms, with an explicit marker', () => {
        // Arrange — 40 objects, 40 links each: astronomically many paths.
        const payload = denseClique(40);

        // Act
        const startedAt = performance.now();
        const redacted = redactSensitiveData(payload);
        const elapsedMs = performance.now() - startedAt;

        // Assert — bounded, explicit about the truncation, and nothing leaks:
        // emails inside the budget are masked by key, the rest is dropped.
        expect(elapsedMs).toBeLessThan(100);
        const serialized = JSON.stringify(redacted);
        expect(serialized).toContain('[Truncated: max nodes reached]');
        expect(serialized).toContain('[REDACTED]');
        expect(serialized).not.toContain('@example.test');
    });

    it('leaves a normal record intact under the node cap', () => {
        // Arrange — a plausible batch log well under the budget (~120 nodes):
        // every non-sensitive value must survive, no truncation marker.
        const payload = {
            batch: Array.from({ length: 15 }, (_, index) => ({
                id: `row-${index}`,
                name: `Row ${index}`,
                status: index % 2 === 0 ? 'OPEN' : 'CLOSED',
                location: { street: `Street ${index}`, city: 'Luque' },
                totals: { count: index, amount: index * 10 }
            }))
        };
        const expected = JSON.stringify(redactSensitiveData(structuredClone(payload)));

        // Act + Assert — deterministic payload: the walk is complete.
        expect(JSON.stringify(redactSensitiveData(payload))).toBe(expected);
        expect(expected).not.toContain('[Truncated: max nodes reached]');
        expect(expected).toContain('Street 14');
        expect(expected).not.toContain('[REDACTED]');
    });
});

describe('the same object referenced twice is data, not a cycle (HOS-4507)', () => {
    it('renders a shared object completely at every reference', () => {
        // Arrange — one object referenced from two properties and twice
        // inside an array. This is NOT a cycle: the `seen` guard tracks the
        // current descent only, so each reference is serialized in full.
        const shared = { id: 'shared-1', guestEmail: 'juana-inbox-search@example.test' };
        const payload = {
            first: shared,
            second: shared,
            references: [shared, shared]
        };

        // Act
        const redacted = redactSensitiveData(payload) as Record<string, unknown>;

        // Assert — all four positions are complete (emails masked by key).
        expect(redacted.first).toEqual({ id: 'shared-1', guestEmail: '[REDACTED]' });
        expect(redacted.second).toEqual({ id: 'shared-1', guestEmail: '[REDACTED]' });
        expect(redacted.references).toEqual([
            { id: 'shared-1', guestEmail: '[REDACTED]' },
            { id: 'shared-1', guestEmail: '[REDACTED]' }
        ]);
    });
});

describe('a dispatch failure reports redacted stderr and still captures (HOS-4507)', () => {
    /**
     * A plain object whose own enumerable getter throws, with the failure
     * message carrying a real-looking credential: the swallowed-failure
     * report on stderr must go through the same redaction as any log line.
     */
    function poisonedPayloadWithSecret(): Record<string, unknown> {
        const payload: Record<string, unknown> = { ok: 'fine' };
        Object.defineProperty(payload, 'boom', {
            enumerable: true,
            get() {
                throw new Error(
                    'getter exploded eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dQw4w9WgXcQ'
                );
            }
        });
        return payload;
    }

    afterEach(() => {
        unregisterCaptureHook();
        vi.restoreAllMocks();
    });

    it('redacts the credential inside the stderr failure report', () => {
        // Arrange — silence the console; capture what would reach stderr.
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

        // Act
        logger.debug(poisonedPayloadWithSecret(), 'poisoned with a token');

        // Assert — the detail is redacted; the raw JWT never reaches stderr.
        expect(consoleError).toHaveBeenCalledTimes(1);
        const message = String(consoleError.mock.calls[0]?.[0]);
        expect(message).toContain('[logger] log dispatch failed: getter exploded [REDACTED]');
        expect(message).not.toContain('eyJ');
    });

    it('still delivers the error to the capture hook when formatting fails', () => {
        // Arrange — the same poisoned payload defeats the formatting stage;
        // the capture hook must not be skipped because of it.
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
        const capture = vi.fn();
        registerCaptureHook(capture);
        const payload = poisonedPayloadWithSecret();

        // Act
        logger.error(payload, 'poisoned error', { capture: true });

        // Assert — formatting failed (stderr report) AND the capture ran
        // with the raw error value.
        expect(consoleError).toHaveBeenCalled();
        expect(capture).toHaveBeenCalledTimes(1);
        expect(capture.mock.calls[0]?.[0]).toBe(payload);
    });
});
