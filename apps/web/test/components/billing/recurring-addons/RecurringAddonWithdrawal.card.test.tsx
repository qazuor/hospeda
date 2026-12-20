/** HOS-2988 R-2: the active add-ons are cards with the store's scope badge, price and renewal. */
import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecurringAddonWithdrawal } from '../../../../src/components/billing/recurring-addons/RecurringAddonWithdrawal.client';

const listRecurringAddons = vi.fn();
vi.mock('../../../../src/lib/api/endpoints-protected-addons', () => ({
    billingAddonApi: {
        listRecurringAddons: (...args: unknown[]) => listRecurringAddons(...args),
        withdrawAddon: vi.fn()
    }
}));

const idOf = (n: number) => `3f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c0${n}`;
const base = {
    slug: 'some-pack',
    name: 'Some pack',
    chargeKind: 'PERIODICO',
    cycle: 'monthly',
    price: 120000,
    currency: 'ARS',
    status: 'ACTIVE',
    targetId: null,
    targetName: null,
    scopeType: 'VERTICAL_SUBSCRIPTION',
    verticals: ['accommodation'],
    nextRenewalAt: null
};
const mount = async (items: readonly Record<string, unknown>[]) => {
    listRecurringAddons.mockResolvedValue({ ok: true, data: { items } });
    render(
        <RecurringAddonWithdrawal
            locale="es"
            listingId={null}
        />
    );
    return screen.findByRole('list', { name: 'Tus complementos activos' });
};

afterEach(() => vi.clearAllMocks());

describe('active add-ons as cards (HOS-2988)', () => {
    it('shows the scope badge, the price with its cycle and the next renewal formatted by locale', async () => {
        // Arrange / Act
        const list = await mount([
            { ...base, addonInstanceId: idOf(1), nextRenewalAt: '2026-12-31T15:00:00.000Z' }
        ]);
        const card = within(list).getByTestId(`recurring-addon-card-${idOf(1)}`);
        // Assert
        expect(within(card).getByTestId('addon-scope-applies')).toHaveTextContent('Alojamiento');
        expect(within(card).getByTestId('addon-scope-how')).toHaveTextContent('Por suscripción');
        expect(within(card).getByTestId('recurring-addon-price')).toHaveTextContent(
            /1\.200.*Cada mes/u
        );
        expect(within(card).getByTestId('recurring-addon-renewal')).toHaveTextContent(
            'Próxima renovación: 31 de diciembre de 2026'
        );
    });

    it('says the add-on renews with the subscription when no date is written, never an invented one', async () => {
        const list = await mount([{ ...base, addonInstanceId: idOf(1), nextRenewalAt: null }]);
        expect(within(list).getByTestId('recurring-addon-renewal')).toHaveTextContent(
            'Se renueva con tu suscripción'
        );
        expect(list.textContent).not.toContain('Próxima renovación');
    });

    it('shows the scope, never «Sin ficha asociada», for a subscription or account add-on (AC-2.2)', async () => {
        const list = await mount([
            { ...base, addonInstanceId: idOf(1) },
            {
                ...base,
                addonInstanceId: idOf(2),
                scopeType: 'USER',
                verticals: ['accommodation', 'venue', 'experience']
            }
        ]);
        const [subscriptionCard, accountCard] = within(list).getAllByRole('listitem');
        expect(subscriptionCard).toHaveTextContent('Para todas tus fichas de Alojamiento');
        expect(accountCard).toHaveTextContent('Para tu cuenta');
        expect(
            within(accountCard as HTMLElement).getByTestId('addon-scope-applies')
        ).toHaveTextContent('Todas las verticales');
        expect(within(accountCard as HTMLElement).getByTestId('addon-scope-how')).toHaveTextContent(
            'Por cuenta'
        );
        expect(list.textContent).not.toContain('Sin ficha asociada');
    });

    it('renders an item from an API that predates the new fields, without badge or invented date', async () => {
        // Arrange: the old shape carries no scopeType, verticals or nextRenewalAt.
        const { scopeType, verticals, nextRenewalAt, ...oldShape } = base;
        expect([scopeType, verticals, nextRenewalAt]).toHaveLength(3);
        // Act
        const list = await mount([{ ...oldShape, addonInstanceId: idOf(1) }]);
        const card = within(list).getByTestId(`recurring-addon-card-${idOf(1)}`);
        // Assert
        expect(within(card).queryByTestId('addon-scope-badge')).toBeNull();
        expect(within(card).getByTestId('recurring-addon-renewal')).toHaveTextContent(
            'Se renueva con tu suscripción'
        );
        expect(within(card).getByTestId('recurring-addon-price')).toBeTruthy();
        expect(within(card).getByTestId(`recurring-addon-withdraw-${idOf(1)}`)).toBeTruthy();
    });

    it('shows the listing name for a listing add-on and a specific line for an orphaned one', async () => {
        const list = await mount([
            {
                ...base,
                addonInstanceId: idOf(1),
                scopeType: 'LISTING',
                targetId: idOf(7),
                targetName: 'Ficha Alfa',
                verticals: ['venue']
            },
            {
                ...base,
                addonInstanceId: idOf(2),
                scopeType: 'LISTING',
                targetId: idOf(8),
                targetName: null,
                verticals: []
            }
        ]);
        const [alive, orphan] = within(list).getAllByRole('listitem');
        expect(
            within(alive as HTMLElement).getByTestId('recurring-addon-destination')
        ).toHaveTextContent('Ficha Alfa');
        expect(within(alive as HTMLElement).getByTestId('addon-scope-applies')).toHaveTextContent(
            'Comer y salir'
        );
        expect(orphan).toHaveTextContent('La ficha de este complemento ya no existe');
        expect(within(orphan as HTMLElement).queryByTestId('addon-scope-applies')).toBeNull();
        expect(list.textContent).not.toContain('Sin ficha asociada');
    });
});
