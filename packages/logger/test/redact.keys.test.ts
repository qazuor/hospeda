/**
 * HOS-4507: sensitive-key matching used to lowercase the incoming key and
 * compare it against a list holding camelCase entries, so every multi-word
 * camelCase key (`accessToken`, `refreshToken`, `idToken`, `sessionToken`,
 * `secretKey`, `privateKey`, `cardNumber`, `phoneNumber`, `emailAddress`,
 * `ipAddress`, …) never matched and left credentials and PII unmasked in the
 * logs.
 *
 * The list and every incoming key are now normalized with the same function
 * (lowercase, no `_`/`-`) once at module load, and the match is always
 * against the WHOLE normalized key — never a fragment. An object's own
 * `toJSON` is followed like JSON.stringify does, so nothing it returns can
 * bypass redaction, and the function itself never survives into the output.
 */

import { describe, expect, it } from 'vitest';
import { redactSensitiveData } from '../src/redact.js';

/** A value that matches no sensitive pattern, so only the key can mask it. */
const PLAIN = 'innocent-plain-value';

describe('sensitive keys are masked under every casing (HOS-4507)', () => {
    // The keys the issue called out, plus one key per remaining normalized
    // group that used to be dead under camelCase.
    const formerlyLeakingKeys = [
        'accessToken',
        'refreshToken',
        'idToken',
        'sessionToken',
        'secretKey',
        'privateKey',
        'cardNumber',
        'phoneNumber',
        'emailAddress',
        'ipAddress',
        'socialSecurityNumber',
        'driverLicense',
        'creditCard',
        'bankAccount',
        'accountNumber',
        'routingNumber',
        'mobileNumber',
        'streetAddress',
        'homeAddress'
    ];

    it.each(formerlyLeakingKeys)('masks %s at the top level', (key) => {
        expect(redactSensitiveData(PLAIN, key)).toBe('[REDACTED]');
        expect(redactSensitiveData({ [key]: PLAIN })).toEqual({ [key]: '[REDACTED]' });
    });

    it.each(
        formerlyLeakingKeys
    )('masks %s in camelCase, snake_case, kebab-case and UPPER', (key) => {
        const camel = key;
        const snake = key.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
        const kebab = key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
        const upperSnake = snake.toUpperCase();

        for (const spelling of [camel, snake, kebab, upperSnake]) {
            expect(redactSensitiveData({ [spelling]: PLAIN })).toEqual({
                [spelling]: '[REDACTED]'
            });
        }
    });

    it('masks a sensitive key at any reachable depth', () => {
        // Arrange — the exact shape that used to leak: an auth payload with
        // camelCase token keys nested inside a request log.
        const payload = {
            request: { path: '/api/v1/auth/session', method: 'POST' },
            body: {
                user: { email: 'ignored-by-key-mask@example.test', name: 'Juana' },
                session: {
                    accessToken: 'raw-access-token-value',
                    refreshToken: 'raw-refresh-token-value',
                    idToken: 'raw-id-token-value'
                }
            }
        };

        // Act
        const result = JSON.stringify(redactSensitiveData(payload));

        // Assert — every token value is masked, the innocuous fields survive.
        expect(result).not.toContain('raw-access-token-value');
        expect(result).not.toContain('raw-refresh-token-value');
        expect(result).not.toContain('raw-id-token-value');
        expect(result).toContain('[REDACTED]');
        expect(result).toContain('/api/v1/auth/session');
    });

    it('masks a sensitive key buried past several nesting levels', () => {
        // Arrange
        let node: Record<string, unknown> = { accessToken: 'deep-token-value' };
        for (let index = 0; index < 10; index++) {
            node = { child: node };
        }

        // Act
        const serialized = JSON.stringify(redactSensitiveData(node));

        // Assert
        expect(serialized).not.toContain('deep-token-value');
        expect(serialized).toContain('[REDACTED]');
    });
});

describe('key matching is whole-key, never a fragment (HOS-4507)', () => {
    it('masks `session` but keeps `sessionCount` and `sessionId` readable', () => {
        // Arrange — operational correlation ids must survive; only the exact
        // sensitive key is masked.
        const payload = {
            session: 'raw-session-value',
            sessionCount: 7,
            sessionId: '0123456789abcdef'
        };

        // Act
        const result = redactSensitiveData(payload) as Record<string, unknown>;

        // Assert
        expect(result.session).toBe('[REDACTED]');
        expect(result.sessionCount).toBe(7);
        expect(result.sessionId).toBe('0123456789abcdef');
    });

    it('keeps `emailFormat` readable while masking `email`', () => {
        const result = redactSensitiveData({
            email: 'juana@example.test',
            emailFormat: 'html'
        }) as Record<string, unknown>;

        expect(result.email).toBe('[REDACTED]');
        expect(result.emailFormat).toBe('html');
    });
});

describe('an own toJSON cannot return unredacted data (HOS-4507)', () => {
    it('walks the toJSON result instead of copying the function', () => {
        // Arrange — the leak shape: an own `toJSON` returning fields the
        // redactor never saw on the object itself. JSON.stringify semantics:
        // the result REPLACES the object entirely.
        const wrapper = {
            name: 'session-wrapper',
            toJSON: () => ({
                accessToken: 'token-from-tojson',
                password: 'hunter2-from-tojson'
            })
        };

        // Act
        const result = redactSensitiveData(wrapper) as Record<string, unknown>;
        const serialized = JSON.stringify(result);

        // Assert — the result is walked (masked) and the function is gone.
        expect(result).toEqual({ accessToken: '[REDACTED]', password: '[REDACTED]' });
        expect(result.toJSON).toBeUndefined();
        expect(serialized).not.toContain('token-from-tojson');
        expect(serialized).not.toContain('hunter2-from-tojson');
    });

    it('redacts patterns inside a string returned by toJSON', () => {
        // Arrange
        const wrapper = {
            toJSON: () => 'contact juana.perez@example.com for access'
        };

        // Act
        const result = redactSensitiveData(wrapper);

        // Assert
        expect(result).toBe('contact [REDACTED] for access');
    });

    it('keeps a sensitive key masked without ever calling toJSON', () => {
        // Arrange — a sensitive key short-circuits the walk: the value is
        // masked whole before any container handling runs.
        let toJSONCalls = 0;
        const wrapper = {
            toJSON: () => {
                toJSONCalls += 1;
                return 'safe';
            }
        };

        // Act
        const result = redactSensitiveData(wrapper, 'accessToken');

        // Assert
        expect(result).toBe('[REDACTED]');
        expect(toJSONCalls).toBe(0);
    });

    it('falls back to the own entries when toJSON throws, without copying it', () => {
        // Arrange
        const wrapper = {
            status: 'ready',
            toJSON: () => {
                throw new Error('toJSON exploded');
            }
        };

        // Act
        const result = redactSensitiveData(wrapper) as Record<string, unknown>;

        // Assert — the object's own entries survive redacted; the function
        // does not, so no later JSON.stringify can call it again.
        expect(result.status).toBe('ready');
        expect(result.toJSON).toBeUndefined();
        expect(JSON.stringify(result)).toBe('{"status":"ready"}');
    });

    it('collapses a toJSON that returns its own object instead of looping', () => {
        // Arrange — the identity case JSON.stringify cannot survive either.
        const wrapper: Record<string, unknown> = { name: 'selfish' };
        wrapper.toJSON = () => wrapper;

        // Act
        let result: unknown;
        expect(() => {
            result = redactSensitiveData(wrapper);
        }).not.toThrow();

        // Assert
        expect(JSON.stringify(result)).not.toContain('selfish');
    });
});
