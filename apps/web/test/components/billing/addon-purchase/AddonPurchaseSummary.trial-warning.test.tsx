/**
 * HOS-3206 AC-1: the summary warns about the immediate charge and the cancellation without
 * refund only while the owner is inside a running trial, and only for a paid pack. The warning
 * is localized (es/en/pt) through the real catalog.
 */
import { render, renderHook, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AddonPurchaseSummary } from '@/components/billing/addon-purchase/AddonPurchaseSummary';
import { useTrialPackWarning } from '@/components/billing/addon-purchase/use-trial-pack-warning';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';

const { trialSummary } = vi.hoisted(() => ({ trialSummary: vi.fn() }));
vi.mock('@/lib/api/endpoints-protected', () => ({ publishApi: { trialSummary } }));

const offer = {
    productId: 'p',
    slug: 'pack',
    name: 'Pack',
    description: null,
    scopeType: 'USER',
    chargeKind: 'UNA_VEZ',
    cycle: null,
    price: 1000,
    currency: 'ARS',
    validity: 'FIXED_DAYS',
    validityDays: 30,
    compatibleVerticals: ['venue'],
    freeUnderGrantVerticals: [],
    grantedKeys: []
} as never;

function renderSummary(input: {
    readonly locale: SupportedLocale;
    readonly trialPackWarning?: boolean;
    readonly free?: boolean;
}) {
    const { t } = createTranslations(input.locale);
    return render(
        <AddonPurchaseSummary
            offer={offer}
            target={null}
            free={input.free ?? false}
            trialPackWarning={input.trialPackWarning}
            payerEmail="a@b.com"
            onPayerEmailChange={() => undefined}
            usingRememberedEmail={false}
            onUseAnotherEmail={() => undefined}
            busy={false}
            locale={input.locale}
            onConfirm={() => undefined}
            t={t}
        />
    );
}

describe('AddonPurchaseSummary trial warning (HOS-3206 AC-1)', () => {
    it.each([
        [
            'es',
            'Se cobra ahora. Si tu prueba termina sin activar un plan, el pack se cancela y no se reintegra.'
        ],
        [
            'en',
            'Charged now. If your trial ends without activating a plan, the pack is cancelled and not refunded.'
        ],
        [
            'pt',
            'Cobrado agora. Se seu teste terminar sem ativar um plano, o pack é cancelado e não é reembolsado.'
        ]
    ] as const)('shows the %s warning during the trial', (locale, text) => {
        renderSummary({ locale, trialPackWarning: true });
        expect(screen.getByTestId('addon-trial-pack-warning').textContent).toContain(text);
    });

    it('shows nothing outside the trial', () => {
        renderSummary({ locale: 'es', trialPackWarning: false });
        expect(screen.queryByTestId('addon-trial-pack-warning')).toBeNull();
    });

    it('shows nothing for a free pack even inside the trial', () => {
        renderSummary({ locale: 'es', trialPackWarning: true, free: true });
        expect(screen.queryByTestId('addon-trial-pack-warning')).toBeNull();
    });
});

describe('useTrialPackWarning (HOS-3206 AC-1)', () => {
    beforeEach(() => trialSummary.mockReset());

    it('is true while a trial runs in a vertical the pack covers', async () => {
        trialSummary.mockResolvedValue({ ok: true, data: { status: 'TRIAL_ACTIVE' } });
        const { result } = renderHook(() =>
            useTrialPackWarning({ enabled: true, verticals: ['venue'] })
        );
        await waitFor(() => expect(result.current).toBe(true));
        expect(trialSummary).toHaveBeenCalledWith({ vertical: 'venue' });
    });

    it.each([
        'TRIAL_EXPIRED',
        'TRIAL_CONVERTED',
        'NONE'
    ])('is false for a %s trial', async (status) => {
        trialSummary.mockResolvedValue({ ok: true, data: { status } });
        const { result } = renderHook(() =>
            useTrialPackWarning({ enabled: true, verticals: ['venue'] })
        );
        await waitFor(() => expect(trialSummary).toHaveBeenCalled());
        expect(result.current).toBe(false);
    });

    it('does not read anything when disabled, and an unsuccessful read means no warning', async () => {
        const off = renderHook(() => useTrialPackWarning({ enabled: false, verticals: ['venue'] }));
        expect(trialSummary).not.toHaveBeenCalled();
        expect(off.result.current).toBe(false);
        trialSummary.mockResolvedValue({ ok: false, error: { code: 'INTERNAL_ERROR' } });
        const failed = renderHook(() =>
            useTrialPackWarning({ enabled: true, verticals: ['venue'] })
        );
        await waitFor(() => expect(trialSummary).toHaveBeenCalled());
        expect(failed.result.current).toBe(false);
    });
});
