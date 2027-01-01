import { describe, expect, it, vi } from 'vitest';
import { agreementErrorMessage } from '@/features/billing-agreements/lib/agreement-error-message';
import { ApiError } from '@/lib/errors';
import copy from '../../../../../packages/i18n/src/locales/es/admin-billing.json';

const failure = (reason: string, details: Record<string, unknown> = {}, status = 409) =>
    new ApiError('Never show this internal message', {
        status,
        body: { error: { reason, details } }
    });

describe('agreementErrorMessage', () => {
    it.each(Object.keys(copy.agreements.reasons))('translates %s with its own key', (reason) => {
        const t = vi.fn(() => 'translated');
        expect(agreementErrorMessage({ error: failure(reason), t })).toBe('translated');
        expect(t).toHaveBeenCalledWith(`admin-billing.agreements.reasons.${reason}`, {});
    });
    it('interpolates only scalar details', () => {
        const t = vi.fn((_key: string, params?: Record<string, string | number>) =>
            copy.agreements.reasons.AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED.replace(
                '{{providerAmountMinor}}',
                String(params?.providerAmountMinor)
            )
        );
        expect(
            agreementErrorMessage({
                error: failure('AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED', {
                    providerAmountMinor: 7500,
                    blocking: [{ id: 'private' }]
                }),
                t
            })
        ).toContain('7500 centavos');
        expect(t).toHaveBeenCalledWith(
            'admin-billing.agreements.reasons.AGREEMENT_PROVIDER_AMOUNT_UNEXPECTED',
            { providerAmountMinor: 7500 }
        );
    });
    it.each([
        'UNKNOWN_REASON',
        'AGREEMENT_ACCOUNT_WRITE_FAILED',
        'constructor',
        '__proto__'
    ])('uses intentional generic fallback for %s', (reason) => {
        const t = vi.fn(() => 'generic');
        expect(agreementErrorMessage({ error: failure(reason), t })).toBe('generic');
        expect(t).toHaveBeenCalledWith('admin-billing.agreements.genericError');
    });
    it('prioritizes permission copy over a known reason on 403', () => {
        const t = vi.fn(() => 'forbidden');
        agreementErrorMessage({
            error: failure('AGREEMENT_NOT_LIVE', { permission: 'billing.cancel' }, 403),
            t
        });
        expect(t).toHaveBeenCalledWith('admin-billing.agreements.missingPermission', {
            permission: 'billing.cancel'
        });
    });
    it.each([
        null,
        new Error('network'),
        { body: 'invalid' }
    ])('handles non-API failures', (error) => {
        const t = vi.fn(() => 'generic');
        agreementErrorMessage({ error, t });
        expect(t).toHaveBeenCalledWith('admin-billing.agreements.genericError');
    });
});
