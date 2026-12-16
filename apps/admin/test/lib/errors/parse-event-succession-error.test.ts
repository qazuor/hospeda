/**
 * HOS-3086 — a refused succession link reaches the operator as a localized
 * message under the `succeededByEventId` field.
 */
import { trans } from '@repo/i18n';
import { EVENT_SUCCESSION_MAX_DEPTH, EventSuccessionErrorReason } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { parseApiValidationErrors } from '../../../src/lib/errors/parse-api-validation-errors';
import { parseEventSuccessionError } from '../../../src/lib/errors/parse-event-succession-error';

const LOCALES = ['es', 'en', 'pt'] as const;
const PREFIX = 'admin-entities.eventSuccession';

/** A `t` over one real locale catalog, interpolating `{name}` params. */
const realT =
    (locale: (typeof LOCALES)[number]) =>
    (key: string, params?: Record<string, unknown>): string => {
        const text = trans[locale][key] ?? `[MISSING: ${key}]`;
        return text.replace(/\{(\w+)\}/g, (_, name: string) => String(params?.[name] ?? ''));
    };

const body = (reason: string) => ({
    success: false,
    error: { code: 'VALIDATION_ERROR', message: 'refused', reason }
});

describe('parseEventSuccessionError (HOS-3086)', () => {
    it.each(
        Object.values(EventSuccessionErrorReason)
    )('maps %s to a localized message in es, en and pt', (reason) => {
        // Act
        const messages = LOCALES.map(
            (locale) =>
                parseEventSuccessionError({ error: body(reason), t: realT(locale) })
                    .succeededByEventId
        );

        // Assert: present, never the English API text, and different per language.
        for (const message of messages) {
            expect(message).toBeDefined();
            expect(message).not.toMatch(/MISSING|refused/);
        }
        expect(new Set(messages).size).toBe(3);
    });

    it('names the depth cap in the too-deep message', () => {
        // Act
        const result = parseEventSuccessionError({
            error: body(EventSuccessionErrorReason.TOO_DEEP),
            t: realT('es')
        });

        // Assert
        expect(result.succeededByEventId).toBe(
            `La cadena de ediciones superaría el máximo de ${EVENT_SUCCESSION_MAX_DEPTH} vínculos.`
        );
    });

    it('ignores any other refusal', () => {
        // Act + Assert
        expect(
            parseEventSuccessionError({ error: body('BUSINESS_LINES_INVALID'), t: realT('es') })
        ).toEqual({});
        expect(parseEventSuccessionError({ error: 'boom', t: realT('es') })).toEqual({});
    });

    it('reaches the edit form through parseApiValidationErrors', () => {
        // Act
        const result = parseApiValidationErrors({
            error: body(EventSuccessionErrorReason.CYCLE),
            t: realT('es')
        });

        // Assert
        expect(result).toEqual({
            succeededByEventId:
                'Esa edición ya continúa, directa o indirectamente, en este evento. Vincularla formaría un ciclo.'
        });
    });
});

describe('event succession field copy (HOS-3086)', () => {
    it('exists in es, en and pt, translated', () => {
        // Assert
        for (const field of ['label', 'description', 'placeholder'] as const) {
            const [es, en, pt] = LOCALES.map((locale) => trans[locale][`${PREFIX}.${field}`]);
            expect(es).toBeTruthy();
            expect(en).toBeTruthy();
            expect(pt).toBeTruthy();
            expect(en).not.toBe(es);
            expect(pt).not.toBe(es);
        }
        expect(trans.es[`${PREFIX}.label`]).toBe('Continúa a la edición');
    });
});
