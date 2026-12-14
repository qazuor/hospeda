/**
 * HOS-3021: every place a payer email for Mercado Pago is typed warns about `+` (never blocking
 * it), through a polite live region whose id the input lists in `aria-describedby`.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AddonPurchaseReturnActions } from '@/components/billing/addon-purchase/AddonPurchaseReturnActions';
import { AddonPurchaseSummary } from '@/components/billing/addon-purchase/AddonPurchaseSummary';
import { PayerEmailPlusWarning } from '@/components/billing/PayerEmailPlusWarning';
import { SubscriptionReturn } from '@/components/billing/SubscriptionReturn.client';
import { createTranslations } from '@/lib/i18n';

const { start, purchase } = vi.hoisted(() => ({ start: vi.fn(), purchase: vi.fn() }));
vi.mock('@/lib/api/endpoints-protected', () => ({
    billingSubscriptionApi: { read: vi.fn(), start }
}));
vi.mock('@/lib/api/endpoints-protected-addons', () => ({
    billingAddonApi: { purchase }
}));

const WARNING = 'Mercado Pago no acepta emails con «+»';

/** The input must list the live region's id, and the region must exist even when it is empty. */
function expectWired(input: HTMLElement, regionTestId: string) {
    const region = document.getElementById(
        (input.getAttribute('aria-describedby') ?? '')
            .split(/\s+/)
            .find((id) => document.getElementById(id)?.getAttribute('aria-live') === 'polite') ?? ''
    );
    expect(region).not.toBeNull();
    expect(region?.getAttribute('aria-live')).toBe('polite');
    return { region: region as HTMLElement, regionTestId };
}

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('TEST:3021:9 PayerEmailPlusWarning is an always-rendered polite live region', () => {
    it('renders the container without a note while the email has no `+`', () => {
        // Act
        render(
            <PayerEmailPlusWarning
                id="warn"
                locale="es"
                value="plain@gmail.com"
            />
        );

        // Assert
        const region = document.getElementById('warn');
        expect(region?.getAttribute('aria-live')).toBe('polite');
        expect(region?.textContent).toBe('');
    });

    it('puts the note inside the same container when a `+` appears', () => {
        // Arrange
        const { rerender } = render(
            <PayerEmailPlusWarning
                id="warn"
                locale="es"
                value="plain@gmail.com"
            />
        );
        const region = document.getElementById('warn');

        // Act
        rerender(
            <PayerEmailPlusWarning
                id="warn"
                locale="es"
                value="a+b@gmail.com"
            />
        );

        // Assert: the very same node is announced
        expect(document.getElementById('warn')).toBe(region);
        expect(region?.textContent).toContain(WARNING);
    });
});

describe('TEST:3021:10 the subscription return retry field', () => {
    const props = {
        locale: 'es' as const,
        subscriptionId: '123e4567-e89b-42d3-a456-426614174000',
        billingOptionId: '223e4567-e89b-42d3-a456-426614174000',
        accountEmail: 'account@example.test',
        declaredPayerEmail: null,
        initialStatus: 'CHARGE_DECLINED' as const
    };

    it('warns about `+`, is wired to the input and still lets the retry go', async () => {
        // Arrange
        start.mockReturnValue(new Promise(() => undefined));
        render(<SubscriptionReturn {...props} />);
        const input = screen.getByTestId('subscription-return-payer-email');
        expectWired(input, 'subscription-return-plus-warning');
        expect(screen.queryByTestId('subscription-return-plus-warning')).toBeNull();

        // Act
        fireEvent.change(input, { target: { value: 'a+b@gmail.com' } });

        // Assert
        expect(screen.getByTestId('subscription-return-plus-warning').textContent).toContain(
            WARNING
        );
        await act(async () => {
            fireEvent.click(screen.getByTestId('subscription-return-retry'));
        });
        expect(start).toHaveBeenCalledWith({
            billingOptionId: props.billingOptionId,
            payerEmail: 'a+b@gmail.com'
        });
    });
});

describe('TEST:3021:11 the add-on purchase summary field', () => {
    function summary(payerEmail: string) {
        return (
            <AddonPurchaseSummary
                offer={
                    {
                        chargeKind: 'PERIODICO',
                        scopeType: 'LISTING',
                        price: 1000,
                        currency: 'ARS',
                        cycle: 'monthly'
                    } as never
                }
                target={null}
                free={false}
                payerEmail={payerEmail}
                onPayerEmailChange={() => undefined}
                usingRememberedEmail={false}
                onUseAnotherEmail={() => undefined}
                busy={false}
                locale="es"
                onConfirm={() => undefined}
                t={createTranslations('es').t}
            />
        );
    }

    it('warns about `+`, is wired to the input and keeps the confirm button enabled', () => {
        // Arrange
        const { rerender } = render(summary('plain@gmail.com'));
        const input = screen.getByTestId('addon-purchase-payer-email');
        expectWired(input, 'addon-purchase-plus-warning');
        expect(screen.queryByTestId('addon-purchase-plus-warning')).toBeNull();

        // Act
        rerender(summary('a+b@gmail.com'));

        // Assert
        expect(screen.getByTestId('addon-purchase-plus-warning').textContent).toContain(WARNING);
        expect(screen.getByTestId('addon-purchase-confirm')).not.toBeDisabled();
    });
});

describe('TEST:3021:12 the add-on return actions field', () => {
    it('warns about `+`, is wired to the input and still sends the purchase', async () => {
        // Arrange
        purchase.mockResolvedValue({ ok: false, error: { code: 'X', status: 400 } });
        render(
            <AddonPurchaseReturnActions
                view="PROCESSING"
                read={
                    {
                        instanceId: '123e4567-e89b-42d3-a456-426614174006',
                        status: 'EXPIRED',
                        chargeKind: 'PERIODICO',
                        processing: false,
                        productId: '123e4567-e89b-42d3-a456-426614174001',
                        targetId: '123e4567-e89b-42d3-a456-426614174003',
                        addonVersionId: '123e4567-e89b-42d3-a456-426614174002'
                    } as never
                }
                defaultEmail="plain@gmail.com"
                locale="es"
                t={createTranslations('es').t}
            />
        );
        const input = screen.getByTestId('addon-return-email');
        expectWired(input, 'addon-return-plus-warning');
        expect(screen.queryByTestId('addon-return-plus-warning')).toBeNull();

        // Act
        fireEvent.change(input, { target: { value: 'a+b@gmail.com' } });

        // Assert
        expect(screen.getByTestId('addon-return-plus-warning').textContent).toContain(WARNING);
        fireEvent.click(screen.getByTestId('addon-return-start-new'));
        await waitFor(() => expect(purchase).toHaveBeenCalledTimes(1));
        expect(purchase.mock.calls[0]?.[0].body.payerEmail).toBe('a+b@gmail.com');
    });
});
