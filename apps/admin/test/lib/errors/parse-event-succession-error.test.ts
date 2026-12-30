/**
 * HOS-3086 — a refused succession link reaches the operator as a localized
 * message under the `succeededByEventId` field.
 */
import { trans } from '@repo/i18n';
import { EVENT_SUCCESSION_MAX_DEPTH, EventSuccessionErrorReason } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { parseApiValidationErrors } from '../../../src/lib/errors/parse-api-validation-errors';
import { parseEventSuccessionError } from '../../../src/lib/errors/parse-event-succession-error';

const PREFIX = 'admin-entities.eventSuccession';

/** A `t` over the real Spanish catalog, interpolating `{name}` params. */
const realT = (key: string, params?: Record<string, unknown>): string => {
    const text = trans.es[key] ?? `[MISSING: ${key}]`;
    return text.replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''));
};

const body = (reason: string) => ({
    success: false,
    error: { code: 'VALIDATION_ERROR', message: 'refused', reason }
});

describe('parseEventSuccessionError (HOS-3086)', () => {
    it.each(
        Object.values(EventSuccessionErrorReason)
    )('maps %s to a localized message', (reason) => {
        // Act
        const message = parseEventSuccessionError({
            error: body(reason),
            t: realT
        }).succeededByEventId;

        // Assert: present, never the English API text.
        expect(message).toBeDefined();
        expect(message).not.toMatch(/MISSING|refused/);
    });

    it('names the depth cap in the too-deep message', () => {
        // Act
        const result = parseEventSuccessionError({
            error: body(EventSuccessionErrorReason.TOO_DEEP),
            t: realT
        });

        // Assert
        expect(result.succeededByEventId).toBe(
            `La cadena de ediciones superaría el máximo de ${EVENT_SUCCESSION_MAX_DEPTH} vínculos.`
        );
    });

    it('ignores any other refusal', () => {
        // Act + Assert
        expect(
            parseEventSuccessionError({ error: body('BUSINESS_LINES_INVALID'), t: realT })
        ).toEqual({});
        expect(parseEventSuccessionError({ error: 'boom', t: realT })).toEqual({});
    });

    it('reaches the edit form through parseApiValidationErrors', () => {
        // Act
        const result = parseApiValidationErrors({
            error: body(EventSuccessionErrorReason.CYCLE),
            t: realT
        });

        // Assert
        expect(result).toEqual({
            succeededByEventId:
                'Esa edición ya continúa, directa o indirectamente, en este evento. Vincularla formaría un ciclo.'
        });
    });
});

describe('event succession field copy (HOS-3086)', () => {
    it('exists', () => {
        for (const field of ['label', 'description', 'placeholder'] as const) {
            expect(trans.es[`${PREFIX}.${field}`]).toBeTruthy();
        }
        expect(trans.es[`${PREFIX}.label`]).toBe('Continúa a la edición');
    });
});
