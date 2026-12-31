/**
 * HOS-3461: every surface that reads a server reason words an agreement refusal in its own
 * terms, never as a generic failure.
 */
import { describe, expect, it } from 'vitest';
import type { ApiResult } from '@/lib/api/types';
import { agreementRefusalKey } from '@/lib/billing/agreement-refusal';
import { planChangeErrorMessage } from '@/lib/billing/plan-change-offer';
import { readRedeemRejection, redeemRejectionKey } from '@/lib/billing/promo-redeem';
import { createTranslations } from '@/lib/i18n';

const CASES = [
    ['VERTICAL_IN_AGREEMENT', 'billing.agreements.errors.VERTICAL_IN_AGREEMENT'],
    ['AGREEMENT_MANAGED', 'billing.agreements.errors.AGREEMENT_MANAGED'],
    ['AGREEMENT_ADDONS_NOT_AVAILABLE', 'billing.agreements.errors.AGREEMENT_ADDONS_NOT_AVAILABLE'],
    ['AGREEMENT_CHILD_ACT_ON_PAYER', 'billing.agreements.errors.AGREEMENT_CHILD_ACT_ON_PAYER'],
    ['AGREEMENT_PAUSE_NOT_AVAILABLE', 'billing.agreements.errors.AGREEMENT_PAUSE_NOT_AVAILABLE'],
    [
        'AGREEMENT_TOURIST_VIP_REDUNDANT',
        'billing.agreements.blocked.AGREEMENT_TOURIST_VIP_REDUNDANT'
    ]
] as const;

const failed = (error: Record<string, unknown>) =>
    ({ ok: false, error }) as Extract<ApiResult<unknown>, { readonly ok: false }>;

describe('HOS-3461 agreement refusals', () => {
    it.each(CASES)('words %s in es, en and pt', (reason, key) => {
        expect(agreementRefusalKey({ reason })).toBe(key);
        for (const locale of ['es', 'en', 'pt'] as const) {
            const text = createTranslations(locale).t(key);
            expect(text).not.toContain('MISSING');
            expect(text).not.toBe(key);
            expect(text.toLowerCase()).not.toContain('rechaz');
        }
    });

    it('answers nothing for any other reason', () => {
        for (const reason of ['GRACE_PERIOD', 'toString', undefined, null, 3])
            expect(agreementRefusalKey({ reason })).toBeNull();
    });

    it.each(CASES)('shows %s on a refused plan change', (reason, key) => {
        const t = createTranslations('es').t;
        for (const error of [
            { status: 409, reason },
            { status: 422, details: { reason } }
        ])
            expect(planChangeErrorMessage({ result: failed(error), locale: 'es' })).toBe(t(key));
    });

    it('reads and words the agreement refusal of a redeemed code', () => {
        const reason = readRedeemRejection({
            result: { ok: false, error: { reason: 'AGREEMENT_MANAGED' } }
        });
        expect(reason).toBe('AGREEMENT_MANAGED');
        expect(redeemRejectionKey({ reason: 'AGREEMENT_MANAGED' })).toBe(
            'billing.agreements.errors.AGREEMENT_MANAGED'
        );
        expect(redeemRejectionKey({ reason: 'TRIAL_ENDED' })).toBe('common.apiError.TRIAL_ENDED');
    });
});
