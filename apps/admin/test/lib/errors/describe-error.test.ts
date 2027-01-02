import type { TranslationKey } from '@repo/i18n';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiContractError } from '@/lib/errors/api-contract-error';
import { ApiError } from '@/lib/errors/api-error';
import { describeError } from '@/lib/errors/describe-error';
import { reportError } from '@/lib/errors/error-reporter';

vi.mock('@/lib/errors/error-reporter', () => ({ reportError: vi.fn() }));

const CATALOG: Record<string, string> = {
    'common.apiError.ADDON_PRODUCT_NOT_FOUND': 'Este complemento ya no está disponible.'
};
const t = (key: TranslationKey) => CATALOG[key] ?? `[MISSING: ${key}]`;
const FALLBACK = 'No pudimos guardar.';
const show = (error: unknown) => describeError({ error, t, fallback: FALLBACK });
const refusal = ({ message, reason }: { message: string; reason?: string }) =>
    new ApiError(message, {
        status: 409,
        body: { success: false, error: { code: 'CONFLICT', message, reason } }
    });

describe('describeError (HOS-4596)', () => {
    beforeEach(() => {
        vi.mocked(reportError).mockClear();
    });

    it('translates the reason of the API instead of its message', () => {
        expect(
            show(refusal({ message: 'Addon not found', reason: 'ADDON_PRODUCT_NOT_FOUND' }))
        ).toBe('Este complemento ya no está disponible.');
    });

    it('keeps a reason the API wrote in Spanish, framed when asked', () => {
        const error = refusal({ message: 'rank repetido entre las versiones vigentes' });

        expect(show(error)).toBe('rank repetido entre las versiones vigentes');
        expect(
            describeError({
                error,
                t,
                fallback: FALLBACK,
                wrapReason: (reason) => `Rechazado: ${reason}`
            })
        ).toBe('Rechazado: rank repetido entre las versiones vigentes');
        expect(reportError).not.toHaveBeenCalled();
    });

    it.each([
        [403, 'No tenés permiso para hacer esto.'],
        [404, 'No encontramos lo que buscabas. Puede que lo hayan borrado.'],
        [409, 'Otra persona cambió esto o ya existe. Recargá y probá de nuevo.'],
        [413, 'Lo que mandaste es demasiado grande. Probá con algo más chico.'],
        [429, 'Hiciste muchas acciones seguidas. Esperá un momento.']
    ])('says what a %s means when the API gives no reason', (status, text) => {
        expect(show(new ApiError('Cannot do that', { status }))).toBe(text);
    });

    it.each([
        ['a slug in an English message', 'Slug maria-del-carmen is taken'],
        ['a quoted name in an English message', 'Partner "Casa de la Costa" is taken']
    ])('does not take %s for Spanish', (_name, message) => {
        expect(show(new Error(message))).toBe(FALLBACK);
    });

    it('does not report a refusal the caller says is not a failure', () => {
        describeError({ error: new Error('Quota'), t, fallback: FALLBACK, report: false });

        expect(reportError).not.toHaveBeenCalled();
    });

    it.each([
        ['a server error', new ApiError('Algo de la base', { status: 500 })],
        ['a browser failure', new TypeError('Failed to fetch')],
        ['a value that is not an error', 'la base no responde']
    ])('shows the general text for %s', (_name, error) => {
        expect(show(error)).toBe(FALLBACK);
    });

    it('reports an untranslated error once, however often its text is asked for', () => {
        const error = refusal({ message: 'Cannot do that' });

        show(error);
        show(error);

        expect(reportError).toHaveBeenCalledTimes(1);
        expect(reportError).toHaveBeenCalledWith({ error, source: 'describeError' });
    });

    it('says a write is uncertain when the answer could not be read', () => {
        const error = new ApiContractError({
            path: '/api/v1/admin/things',
            method: 'POST',
            status: 200,
            reason: 'INVALID',
            issues: []
        });

        expect(show(error)).toBe('[MISSING: admin-common.toastErrors.api.contractWrite]');
    });
});
