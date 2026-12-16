/**
 * @file SubscriptionReturn.referral-cta.test.tsx
 * @description HOS-3101: the referral invitation appears on the Mercado Pago
 * return screen only once the payment is confirmed. The island itself is
 * covered by `ReferralInviteCard.test.tsx`; here it is a stub so the test
 * pins WHERE it mounts.
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/components/billing/SubscriptionReturn.module.css', () => ({
    default: new Proxy({} as Record<string, string>, { get: (_t, prop) => String(prop) })
}));
vi.mock('../../../src/lib/i18n', () => ({
    createTranslations: () => ({ t: (key: string) => key })
}));
vi.mock('../../../src/lib/api/endpoints-protected', () => ({
    billingSubscriptionApi: { read: vi.fn(), start: vi.fn() }
}));
vi.mock('../../../src/components/account/referrals/ReferralInviteCard.client', () => ({
    ReferralInviteCard: ({ variant }: { variant: string }) => (
        <div
            data-testid="referral-invite"
            data-variant={variant}
        />
    )
}));

import { SubscriptionReturn } from '../../../src/components/billing/SubscriptionReturn.client';

const baseProps = {
    locale: 'es' as const,
    subscriptionId: '123e4567-e89b-42d3-a456-426614174000',
    billingOptionId: null,
    accountEmail: 'account@example.test',
    declaredPayerEmail: null
};

afterEach(cleanup);

describe('SubscriptionReturn referral call to action (HOS-3101)', () => {
    it('shows the invitation, as the after-payment variant, once the payment is confirmed', () => {
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="ACTIVE"
            />
        );

        expect(screen.getByTestId('referral-invite').dataset.variant).toBe('afterPayment');
    });

    it.each([
        'PENDING_AUTHORIZATION',
        'CHARGE_DECLINED'
    ])('does not show it while the status is %s', (initialStatus) => {
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus={initialStatus}
            />
        );

        expect(screen.queryByTestId('referral-invite')).toBeNull();
    });

    it('does not show it while the server-rendered card is still a stale snapshot', () => {
        render(
            <SubscriptionReturn
                {...baseProps}
                initialStatus="ACTIVE"
                controlsSections
                alreadyRefreshed
            />
        );

        expect(screen.queryByTestId('referral-invite')).toBeNull();
    });
});
