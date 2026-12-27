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
 *   3. still masking sensitive fields — including a sensitive key that sits
 *      inside a cycle.
 *
 * The logging entry points (`logger.debug`/`logger.error`, pretty and JSON
 * paths) must also never throw on a poisoned payload: a logging failure may
 * not change the response of the route that merely wanted to log.
 */

import { describe, expect, it } from 'vitest';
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
