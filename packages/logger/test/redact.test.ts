/**
 * Unit tests for `redactSensitiveData`, focused on the sensitive-pattern
 * redaction (emails, tokens, PII) and its ReDoS safety.
 *
 * The email pattern previously used `[A-Za-z0-9.-]+\.[...]`, which backtracked
 * polynomially on inputs like `a@a.a.a...` (CodeQL js/polynomial-redos). Since
 * `redactSensitiveData` runs on every logged value — including attacker-
 * influenced strings — a slow regex there is a real DoS vector.
 */

import { describe, expect, it } from 'vitest';
import { redactSensitiveData } from '../src/redact.js';

describe('redactSensitiveData', () => {
    describe('identifier preservation (HOS-1670)', () => {
        const knownUuids = [
            '70434065-4663-4f93-aeb5-6ce5ed4236b5',
            '10ba6736-1738-4872-881c-90c6aa612c5d',
            '44113313-0200-4508-b072-f9cc70895fa5'
        ];

        function mulberry32(seed: number): () => number {
            return () => {
                seed += 0x6d2b79f5;
                let value = seed;
                value = Math.imul(value ^ (value >>> 15), value | 1);
                value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
                return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
            };
        }

        function deterministicUuid(random: () => number): string {
            const bytes = Array.from({ length: 16 }, () => Math.floor(random() * 256));
            bytes[6] = (bytes[6]! & 0x0f) | 0x40;
            bytes[8] = (bytes[8]! & 0x3f) | 0x80;
            const hex = bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('');
            return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
        }

        it('preserves known UUIDs alone, in objects, and inside strings', () => {
            for (const uuid of knownUuids) {
                expect(redactSensitiveData(uuid)).toBe(uuid);
                expect(redactSensitiveData({ subscriptionId: uuid })).toEqual({
                    subscriptionId: uuid
                });
                expect(redactSensitiveData(`transient cancel failure ${uuid}`)).toBe(
                    `transient cancel failure ${uuid}`
                );
            }
        });

        it('preserves 100,000 deterministic UUID v4 values', () => {
            const random = mulberry32(0x1670);
            for (let index = 0; index < 100_000; index++) {
                const uuid = deterministicUuid(random);
                expect(redactSensitiveData(uuid)).toBe(uuid);
            }
        });

        it('still redacts PII next to UUIDs and preserves uppercase UUIDs', () => {
            const uuid = knownUuids[0]!;
            expect(redactSensitiveData(`call 11-4567-8901 about ${uuid}`)).toBe(
                `call [REDACTED] about ${uuid}`
            );
            expect(redactSensitiveData(`call a@example.com about ${uuid}`)).toBe(
                `call [REDACTED] about ${uuid}`
            );
            expect(redactSensitiveData(`call 4111 1111 1111 1111 about ${uuid}`)).toBe(
                `call [REDACTED] about ${uuid}`
            );
            expect(redactSensitiveData(uuid.toUpperCase())).toBe(uuid.toUpperCase());
        });

        it('does not exempt UUID-shaped fragments glued to hex or a dash', () => {
            const uuid = knownUuids[0]!;
            expect(redactSensitiveData(`${uuid}f`)).toBe(`[REDACTED]-4f93-aeb5-6ce5ed4236b5f`);
            expect(redactSensitiveData(`-${uuid}`)).toBe(`-[REDACTED]-4f93-aeb5-6ce5ed4236b5`);
        });
    });

    describe('email redaction', () => {
        it('redacts a simple email', () => {
            expect(redactSensitiveData('contact me at user@example.com please')).toBe(
                'contact me at [REDACTED] please'
            );
        });

        it("HOS-2728: redacts every valid local part whole, with ' and a leading + - _", () => {
            for (const local of [
                "anne'marie",
                'anne+marie',
                '+anne',
                '-anne',
                '_anne',
                "o'brien.x"
            ]) {
                const email = `${local}@example.test`;
                expect(redactSensitiveData(JSON.stringify({ payerEmail: email }))).toBe(
                    '{"payerEmail":"[REDACTED]"}'
                );
                expect(redactSensitiveData(`params: ${email} end`)).toBe('params: [REDACTED] end');
            }
        });

        it('HOS-2728: keeps the single-quote delimiters around an address', () => {
            expect(redactSensitiveData("payer='anne@example.test'")).toBe("payer='[REDACTED]'");
            expect(redactSensitiveData("payer='anne'marie@example.test'")).toBe(
                "payer='[REDACTED]'"
            );
            expect(redactSensitiveData("where email = '+anne@example.test' and")).toBe(
                "where email = '[REDACTED]' and"
            );
            expect(redactSensitiveData("x ''anne@example.test'' y")).toBe("x ''[REDACTED]'' y");
        });

        it('HOS-2728: redacts an apostrophe-only local part whole', () => {
            expect(redactSensitiveData("payer=''@example.test'")).toBe("payer=[REDACTED]'");
            expect(redactSensitiveData("payer='@example.test")).toBe('payer=[REDACTED]');
            expect(redactSensitiveData("x '''@example.test y")).toBe('x [REDACTED] y');
        });

        it('stays linear on apostrophe runs with no @', () => {
            // Arrange
            const input = `${"'a".repeat(30000)} ${"''''a".repeat(10000)} done`;

            // Act
            const startedAt = performance.now();
            const output = redactSensitiveData(input);

            // Assert
            expect(output).toBe(input);
            expect(performance.now() - startedAt).toBeLessThan(500);
        });

        it('stays linear on a long run of local-part characters with no @', () => {
            // Arrange
            const input = `${"a'+".repeat(30000)} done`;

            // Act
            const startedAt = performance.now();
            const output = redactSensitiveData(input);

            // Assert
            expect(output).toBe(input);
            expect(performance.now() - startedAt).toBeLessThan(500);
        });

        it('redacts an email with a multi-label domain', () => {
            expect(redactSensitiveData('a.b+tag@sub.example.co.uk')).toBe('[REDACTED]');
        });

        it('leaves a string without PII untouched', () => {
            expect(redactSensitiveData('just a normal log line')).toBe('just a normal log line');
        });
    });

    describe('ReDoS safety', () => {
        it('returns quickly on adversarial email-like input (no polynomial backtracking)', () => {
            // Arrange — the input that drove the old email regex to seconds.
            const input = `a@${'a.'.repeat(20000)}`;
            // Act
            const start = process.hrtime.bigint();
            redactSensitiveData(input);
            const elapsedMs = Number(process.hrtime.bigint() - start) / 1e6;
            // Assert — the guard only needs to tell linear-time apart from the
            // multi-second polynomial blowup, so the budget is deliberately
            // generous (2 s): a loaded CI shard can add ~1 s of GC/scheduling
            // overhead to a ~30 ms regex without indicating a real regression.
            expect(elapsedMs).toBeLessThan(2000);
        });
    });

    describe('other sensitive patterns still redact', () => {
        it('redacts a Bearer token', () => {
            expect(redactSensitiveData('Authorization: Bearer abc123def456')).toContain(
                '[REDACTED]'
            );
        });

        it('redacts a value under a sensitive key', () => {
            expect(redactSensitiveData('hunter2', 'password')).toBe('[REDACTED]');
        });

        it('redacts an opt-out token under either casing (HOS-3315)', () => {
            expect(redactSensitiveData('abc.def', 'optOutToken')).toBe('[REDACTED]');
            expect(redactSensitiveData('abc.def', 'opt_out_token')).toBe('[REDACTED]');
        });
    });

    describe('JWT redaction', () => {
        it('redacts a realistic JWT token', () => {
            // Arrange — a well-formed header.payload.signature JWT.
            const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dQw4w9WgXcQ';
            // Act
            const result = redactSensitiveData(`token: ${jwt}`);
            // Assert
            expect(result).toBe('token: [REDACTED]');
        });

        it('redacts a JWT embedded in a longer log line', () => {
            // Arrange
            const jwt =
                'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyMTIzIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk';
            // Act
            const result = redactSensitiveData(`Incoming Authorization header: Bearer ${jwt}`);
            // Assert — the JWT segment inside the Bearer value is redacted.
            expect(result).toContain('[REDACTED]');
            expect(result).not.toContain('eyJ');
        });

        // ReDoS regression — `eyJ` repeated with no `.` separators is the
        // adversarial input. With an unbounded run the global-flag regex re-scans
        // the full tail at every `eyJ` offset (O(n^2)): 20 000 repetitions took
        // ~12 s with the unbounded form. The bounded {1,2048} run caps each
        // attempt to a constant, so the same input finishes in tens of ms; the
        // 2 s budget only has to separate that from the ~12 s blowup, with
        // headroom so a loaded CI shard doesn't flake on wall-clock noise.
        it('stays linear on adversarial input of 20 000 "eyJ" repetitions (ReDoS guard)', () => {
            // Arrange
            const input = 'eyJ'.repeat(20_000);
            // Act
            const start = performance.now();
            redactSensitiveData(input);
            const elapsedMs = performance.now() - start;
            // Assert — bounded quantifier keeps total work well under threshold.
            expect(elapsedMs).toBeLessThan(2000);
        });
    });
    describe('Date values (HOS-2895)', () => {
        it('serializes a Date as an ISO string instead of an empty object', () => {
            // Arrange
            const at = new Date('2026-12-07T10:00:00.000Z');
            // Act
            const result = redactSensitiveData({ from: at, nested: { to: [at] } });
            // Assert
            expect(result).toEqual({
                from: '2026-12-07T10:00:00.000Z',
                nested: { to: ['2026-12-07T10:00:00.000Z'] }
            });
        });

        it('serializes an invalid Date as null without throwing', () => {
            // Arrange
            const invalid = new Date('not-a-date');
            // Act
            const result = redactSensitiveData({ at: invalid });
            // Assert
            expect(result).toEqual({ at: null });
        });
    });
});

describe('redactSensitiveData public stats access tokens (HOS-3217 F2)', () => {
    const token = `hst_${'AbC_-123'.repeat(5).slice(0, 43)}`;

    it('redacts an access token inside free text and nested values', () => {
        expect(redactSensitiveData(`opened ${token} just now`)).toBe('opened [REDACTED] just now');
        expect(
            JSON.stringify(redactSensitiveData({ result: { link: `?acceso=${token}` } }))
        ).not.toContain(token);
    });

    it('leaves a short hst_ lookalike alone', () => {
        expect(redactSensitiveData('hst_short')).toBe('hst_short');
    });
});
