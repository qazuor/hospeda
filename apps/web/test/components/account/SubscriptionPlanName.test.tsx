/**
 * @file SubscriptionPlanName.test.tsx
 * @description HOS-2756 section 6.4: the plan name on the «Suscripción» row shows
 * only a paid plan that was actually read, and nothing otherwise.
 */

import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ plan: null as unknown, hook: vi.fn() }));

vi.mock('../../../src/components/shared/navigation/use-tourist-menu-plan', () => ({
    useTouristMenuPlan: (input: unknown) => {
        mocks.hook(input);
        return mocks.plan;
    }
}));

import { SubscriptionPlanName } from '../../../src/components/account/SubscriptionPlanName.client';

describe('SubscriptionPlanName', () => {
    beforeEach(() => {
        mocks.plan = null;
        mocks.hook.mockReset();
    });

    it('renders the plan name of a paid plan, reading it for the account', () => {
        mocks.plan = { name: 'Turista VIP', paid: true, until: null, upgrade: null };

        const { container } = render(
            <SubscriptionPlanName
                account="u1"
                locale="es"
            />
        );

        expect(container).toHaveTextContent('Turista VIP');
        expect(mocks.hook).toHaveBeenCalledWith({ account: 'u1', open: true });
    });

    it('P-106 names the paid business plans and says Turista VIP is included', () => {
        mocks.plan = {
            name: 'Turista VIP',
            paid: true,
            until: null,
            upgrade: null,
            included: true,
            businessPlans: [
                { vertical: 'accommodation', name: 'Premium' },
                { vertical: 'venue', name: 'Premium' }
            ]
        };

        const { container } = render(
            <SubscriptionPlanName
                account="u1"
                locale="es"
            />
        );

        expect(container).toHaveTextContent(
            'Alojamiento Premium, Comer y salir Premium · Incluye Turista VIP'
        );
    });

    it('renders nothing for a free plan', () => {
        mocks.plan = { name: 'Turista', paid: false, until: null, upgrade: 'Turista VIP' };

        const { container } = render(
            <SubscriptionPlanName
                account="u1"
                locale="es"
            />
        );

        expect(container).toBeEmptyDOMElement();
    });

    it('renders nothing while the plan is loading or the read failed', () => {
        mocks.plan = null;

        const { container } = render(
            <SubscriptionPlanName
                account="u1"
                locale="es"
            />
        );

        expect(container).toBeEmptyDOMElement();
    });
});
