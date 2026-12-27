/**
 * Tests for parseApiValidationErrors utility.
 *
 * Verifies that the function correctly parses the standardized API validation
 * error envelope and maps field-level details to translated messages.
 */

import { describe, expect, it } from 'vitest';
import {
    ApiValidationErrorSchema,
    parseApiValidationErrors
} from '../../../src/lib/errors/parse-api-validation-errors';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Identity translation function: returns the key as-is.
 *
 * NOTE (H-27): `parseApiValidationErrors` routes the reported key through
 * `resolveValidationMessage` before calling `t`, so these stubs receive the
 * REWRITTEN key (`validation.*`), never the `zodError.*` one the API sent.
 * The real-dictionary assertions live in
 * `parse-api-validation-errors.messages.test.ts`.
 *
 * NOTE (HOS-775): what `t` RECEIVES is unchanged, but what the caller gets back
 * is not. An identity stub returns exactly the key it was handed, and
 * `resolveValidationMessage` now recognises that echo as "no translation" — so
 * it returns the ORIGINAL `zodError.*` key, which is what its JSDoc always
 * promised ("the original `key` is returned unchanged"). These expectations
 * used to read `validation.*`, i.e. they froze the stripped key the function
 * returned only because the echo went undetected. Production behaviour does not
 * change: admin's real `t` emits the `[MISSING:` marker, never a bare echo.
 */
const identityT = (key: string) => key;

/** Translate function that adds a [t] prefix to distinguish translations */
const prefixT = (key: string) => `[t] ${key}`;

/** Build a minimal valid validation error response */
function buildValidationError(
    details: Array<{
        field: string;
        messageKey: string;
        code: string;
        params?: Record<string, unknown>;
    }>
) {
    return {
        success: false,
        error: {
            code: 'VALIDATION_ERROR',
            messageKey: 'validationError.validation.failed',
            details,
            summary: { totalErrors: details.length, fieldCount: details.length },
            userFriendlyMessage: 'Please fix the validation errors'
        }
    };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('ApiValidationErrorSchema', () => {
    it('should accept a valid validation error envelope', () => {
        // Arrange
        const input = buildValidationError([
            { field: 'name', messageKey: 'zodError.accommodation.name.min', code: 'TOO_SMALL' }
        ]);

        // Act
        const result = ApiValidationErrorSchema.safeParse(input);

        // Assert
        expect(result.success).toBe(true);
    });

    it('should accept an envelope without the `success` flag', () => {
        // Arrange – bare error object (no top-level success)
        const input = {
            error: {
                code: 'VALIDATION_ERROR',
                messageKey: 'validationError.validation.failed',
                details: [],
                summary: null
            }
        };

        // Act
        const result = ApiValidationErrorSchema.safeParse(input);

        // Assert
        expect(result.success).toBe(true);
    });

    it('should default `details` to an empty array when absent', () => {
        // Arrange
        const input = {
            error: {
                code: 'VALIDATION_ERROR',
                messageKey: 'validationError.validation.failed',
                summary: null
            }
        };

        // Act
        const result = ApiValidationErrorSchema.safeParse(input);

        // Assert
        expect(result.success).toBe(true);
        if (result.success) {
            expect(result.data.error.details).toEqual([]);
        }
    });

    it('should reject an input missing the `error` key', () => {
        // Arrange
        const input = { success: false, message: 'Something went wrong' };

        // Act
        const result = ApiValidationErrorSchema.safeParse(input);

        // Assert
        expect(result.success).toBe(false);
    });

    it('should reject a detail entry missing the `field` key', () => {
        // Arrange
        const input = {
            error: {
                code: 'VALIDATION_ERROR',
                messageKey: 'validationError.validation.failed',
                details: [{ messageKey: 'zodError.x.y', code: 'TOO_SMALL' }],
                summary: null
            }
        };

        // Act
        const result = ApiValidationErrorSchema.safeParse(input);

        // Assert
        expect(result.success).toBe(false);
    });
});

describe('parseApiValidationErrors', () => {
    describe('valid error response', () => {
        it('should return translated messages keyed by field name', () => {
            // Arrange
            const error = buildValidationError([
                { field: 'name', messageKey: 'zodError.accommodation.name.min', code: 'TOO_SMALL' }
            ]);

            // Act
            const result = parseApiValidationErrors({ error, t: prefixT });

            // Assert
            expect(result).toEqual({
                name: '[t] validation.accommodation.name.min'
            });
        });

        it('should handle multiple field errors', () => {
            // Arrange
            const error = buildValidationError([
                { field: 'name', messageKey: 'zodError.accommodation.name.min', code: 'TOO_SMALL' },
                {
                    field: 'slug',
                    messageKey: 'zodError.accommodation.slug.required',
                    code: 'INVALID_TYPE'
                },
                {
                    field: 'address.city',
                    messageKey: 'zodError.accommodation.address.city.required',
                    code: 'INVALID_TYPE'
                }
            ]);

            // Act
            const result = parseApiValidationErrors({ error, t: identityT });

            // Assert — the identity stub echoes each key back, so every lookup
            // reads as untranslated and each field keeps its ORIGINAL
            // `zodError.*` key (HOS-775).
            expect(result).toEqual({
                name: 'zodError.accommodation.name.min',
                slug: 'zodError.accommodation.slug.required',
                'address.city': 'zodError.accommodation.address.city.required'
            });
        });

        it('should use the raw messageKey as fallback when t returns an empty string', () => {
            // Arrange
            const error = buildValidationError([
                {
                    field: 'email',
                    messageKey: 'zodError.user.email.invalid',
                    code: 'INVALID_STRING'
                }
            ]);
            const emptyT = (_key: string) => '';

            // Act
            const result = parseApiValidationErrors({ error, t: emptyT });

            // Assert
            expect(result.email).toBe('zodError.user.email.invalid');
        });

        it('keeps both details in API order on the same line', () => {
            // Arrange – two errors for the same field
            const error = buildValidationError([
                { field: 'name', messageKey: 'zodError.accommodation.name.min', code: 'TOO_SMALL' },
                { field: 'name', messageKey: 'zodError.accommodation.name.max', code: 'TOO_BIG' }
            ]);

            // Act
            const result = parseApiValidationErrors({ error, t: identityT });

            expect(result.name).toBe(
                'zodError.accommodation.name.min. zodError.accommodation.name.max'
            );
        });

        it('routes root details to the form and lists unrecognized keys', () => {
            const error = buildValidationError([
                {
                    field: '',
                    messageKey: 'validationError.field.unrecognizedKeys',
                    code: 'UNRECOGNIZED_KEYS',
                    params: { keys: ['old', 'extra'] }
                },
                { field: '', messageKey: 'zodError.custom', code: 'CUSTOM' }
            ]);
            const t = (key: string, params?: Record<string, unknown>) =>
                key === 'admin-entities.formErrors.unrecognizedKeys'
                    ? `Unexpected: ${params?.keys}`
                    : key;
            expect(parseApiValidationErrors({ error, t })).toEqual({
                _form: 'Unexpected: old, extra. zodError.custom'
            });
        });
    });

    describe('empty details', () => {
        it('should return an empty object when details is an empty array', () => {
            // Arrange
            const error = buildValidationError([]);

            // Act
            const result = parseApiValidationErrors({ error, t: identityT });

            // Assert
            expect(result).toEqual({});
        });
    });

    describe('malformed or non-validation responses', () => {
        it('should return an empty object for null input', () => {
            // Act
            const result = parseApiValidationErrors({ error: null, t: identityT });

            // Assert
            expect(result).toEqual({});
        });

        it('should return an empty object for undefined input', () => {
            // Act
            const result = parseApiValidationErrors({ error: undefined, t: identityT });

            // Assert
            expect(result).toEqual({});
        });

        it('should return an empty object for a plain string', () => {
            // Act
            const result = parseApiValidationErrors({ error: 'Unexpected error', t: identityT });

            // Assert
            expect(result).toEqual({});
        });

        it('should return an empty object for a non-validation API error (e.g. 404)', () => {
            // Arrange – typical non-validation error shape
            const error = {
                success: false,
                error: {
                    code: 'NOT_FOUND',
                    message: 'Resource not found'
                }
            };

            // Act
            const result = parseApiValidationErrors({ error, t: identityT });

            // Assert
            expect(result).toEqual({});
        });

        it('should return an empty object when the response is a network error (no body)', () => {
            // Arrange
            const error = new TypeError('Failed to fetch');

            // Act
            const result = parseApiValidationErrors({ error, t: identityT });

            // Assert
            expect(result).toEqual({});
        });

        it('should return an empty object when details entries are missing required fields', () => {
            // Arrange – details present but each entry lacks `field`
            const error = {
                error: {
                    code: 'VALIDATION_ERROR',
                    messageKey: 'validationError.validation.failed',
                    details: [{ messageKey: 'zodError.x.y.min', code: 'TOO_SMALL' }],
                    summary: null
                }
            };

            // Act
            const result = parseApiValidationErrors({ error, t: identityT });

            // Assert
            expect(result).toEqual({});
        });
    });
});

// ---------------------------------------------------------------------------
// Business-line 400 (HOS-1873, TEST:7.1:7)
// ---------------------------------------------------------------------------

/**
 * Minimal translator for the one key the business-line error resolves to.
 * The real dictionary path is covered by `parse-api-validation-errors.messages.test.ts`;
 * here the important assertion is that the raw `zodError.*` key never leaks.
 */
const businessLinesT = (key: string): string =>
    key === 'validation.venue.businessLines.NOT_ALLOWED_FOR_TYPE'
        ? 'Este tipo de comercio no admite ese rubro'
        : key;

describe('parseApiValidationErrors — business-line 400', () => {
    it('maps the object `details` to the businessLines field', () => {
        const body = {
            success: false,
            error: {
                code: 'VALIDATION_ERROR',
                reason: 'BUSINESS_LINES_INVALID',
                details: {
                    field: 'businessLines',
                    reason: 'NOT_ALLOWED_FOR_TYPE'
                }
            }
        };

        const result = parseApiValidationErrors({ error: body, t: businessLinesT });

        expect(result).toEqual({
            businessLines: 'Este tipo de comercio no admite ese rubro'
        });
        expect(result.businessLines).not.toContain('[MISSING:');
        expect(result.businessLines).not.toContain('zodError.');
    });

    it('returns an empty map for an object `details` without the business-line reason', () => {
        const body = {
            success: false,
            error: {
                code: 'VALIDATION_ERROR',
                reason: 'SOMETHING_ELSE',
                details: { field: 'businessLines', reason: 'NOT_ALLOWED_FOR_TYPE' }
            }
        };

        expect(parseApiValidationErrors({ error: body, t: businessLinesT })).toEqual({});
    });
});
