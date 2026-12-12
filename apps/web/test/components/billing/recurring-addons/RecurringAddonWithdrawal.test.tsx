import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RecurringAddonWithdrawal } from '../../../../src/components/billing/recurring-addons/RecurringAddonWithdrawal.client';

const listRecurringAddons = vi.fn();
const withdrawAddon = vi.fn();
vi.mock('../../../../src/lib/api/endpoints-protected-addons', () => ({
    billingAddonApi: {
        listRecurringAddons: (...args: unknown[]) => listRecurringAddons(...args),
        withdrawAddon: (...args: unknown[]) => withdrawAddon(...args)
    }
}));

const listingId = '2f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11';
const instanceId = '3f0f3f6e-7d0b-4a55-9d0e-3d8f2a4b9c11';
const item = {
    addonInstanceId: instanceId,
    slug: 'destaque-alfa',
    name: 'Destaque Alfa',
    chargeKind: 'PERIODICO',
    cycle: 'monthly',
    price: 120000,
    currency: 'ARS',
    status: 'ACTIVE',
    targetId: listingId,
    targetName: 'Ficha Alfa',
    scopeType: 'LISTING',
    verticals: ['accommodation'],
    nextRenewalAt: null
};

describe('TEST:B13b:1 AC:B13b:1 — la baja ofrecida cancela el destaque recurrente del dueño', () => {
    afterEach(() => vi.clearAllMocks());

    it('loads the listing, confirms withdrawal, calls the instance endpoint and removes the row', async () => {
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [item] } });
        withdrawAddon.mockResolvedValue({
            ok: true,
            data: { instanceId, status: 'CANCELLED', providerCall: 'SENT' }
        });
        render(
            <RecurringAddonWithdrawal
                locale="es"
                listingId={listingId}
            />
        );
        expect(screen.getByRole('status')).toHaveTextContent('Cargando');
        expect(await screen.findByTestId(`recurring-addon-${instanceId}`)).toHaveTextContent(
            'Destaque Alfa'
        );
        expect(listRecurringAddons).toHaveBeenCalledWith({ listingId });
        fireEvent.click(screen.getByTestId(`recurring-addon-withdraw-${instanceId}`));
        expect(screen.getByTestId('recurring-addon-withdraw-confirm-text')).toHaveTextContent(
            'se corta el cobro'
        );
        expect(screen.getByTestId('recurring-addon-withdraw-confirm-text')).toHaveTextContent(
            'No hay reembolso'
        );
        const confirmButton = screen.getByRole('button', { name: 'Confirmar baja' });
        // HOS-3000: focus starts on the safe button, never on the destructive one.
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancelar' }));
        fireEvent.click(confirmButton);
        await waitFor(() => expect(withdrawAddon).toHaveBeenCalledWith({ instanceId }));
        await waitFor(() =>
            expect(screen.queryAllByTestId(`recurring-addon-${instanceId}`)).toHaveLength(0)
        );
        expect(screen.getByTestId('recurring-addon-withdrawn')).toHaveTextContent('dado de baja');
        expect(document.activeElement).toBe(screen.getByTestId('recurring-addon-withdrawn'));
    });

    it('HOS-2668 renders the confirmation text in the title column, not in the auto-width actions column', async () => {
        // Arrange
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [item] } });
        render(
            <RecurringAddonWithdrawal
                locale="es"
                listingId={listingId}
            />
        );
        const title = await screen.findByTestId(`recurring-addon-${instanceId}`);

        // Act
        fireEvent.click(screen.getByTestId(`recurring-addon-withdraw-${instanceId}`));

        // Assert: the long paragraph inside the `auto` actions column widened it
        // until the `minmax(0, 1fr)` title column collapsed to one letter per line.
        const text = screen.getByTestId('recurring-addon-withdraw-confirm-text');
        expect(text).toHaveTextContent('se corta el cobro');
        const titleBody = title.closest('p')?.parentElement;
        expect(titleBody?.contains(text)).toBe(true);
        const actions = screen.getByTestId('recurring-addon-withdraw-confirm');
        expect(actions).not.toHaveTextContent('se corta el cobro');
        expect(within(actions).getAllByRole('button')).toHaveLength(2);
    });

    it('restores focus to the withdrawal button when cancelling', async () => {
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [item] } });
        render(
            <RecurringAddonWithdrawal
                locale="es"
                listingId={listingId}
            />
        );
        const trigger = await screen.findByTestId(`recurring-addon-withdraw-${instanceId}`);
        trigger.focus();
        fireEvent.click(trigger);
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancelar' }));

        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        expect(document.activeElement).toBe(
            screen.getByTestId(`recurring-addon-withdraw-${instanceId}`)
        );
    });

    it('HOS-3000 puts «Cancelar» in the slot «Dar de baja» had and «Confirmar baja» after it', async () => {
        // Arrange
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [item] } });
        render(
            <RecurringAddonWithdrawal
                locale="es"
                listingId={listingId}
            />
        );
        // Act
        fireEvent.click(await screen.findByTestId(`recurring-addon-withdraw-${instanceId}`));
        // Assert
        const names = within(screen.getByTestId('recurring-addon-withdraw-confirm'))
            .getAllByRole('button')
            .map((button) => button.textContent);
        expect(names).toEqual(['Cancelar', 'Confirmar baja']);
    });

    it('HOS-3000 ignores the second click of a double click and never withdraws', async () => {
        // Arrange
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [item] } });
        render(
            <RecurringAddonWithdrawal
                locale="es"
                listingId={listingId}
            />
        );
        fireEvent.click(await screen.findByTestId(`recurring-addon-withdraw-${instanceId}`));
        // Act: the browser reports the second click of a double click with detail 2
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar baja' }), { detail: 2 });
        // Assert
        expect(withdrawAddon).not.toHaveBeenCalled();
        expect(screen.getByTestId('recurring-addon-withdraw-confirm')).toBeInTheDocument();
    });

    it('HOS-3000 still confirms with a deliberate single click', async () => {
        // Arrange
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [item] } });
        withdrawAddon.mockResolvedValue({
            ok: true,
            data: { instanceId, status: 'CANCELLED', providerCall: 'SENT' }
        });
        render(
            <RecurringAddonWithdrawal
                locale="es"
                listingId={listingId}
            />
        );
        fireEvent.click(await screen.findByTestId(`recurring-addon-withdraw-${instanceId}`));
        // Act
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar baja' }), { detail: 1 });
        // Assert
        await waitFor(() => expect(withdrawAddon).toHaveBeenCalledWith({ instanceId }));
    });

    it.each([
        ['es', 'la ficha asociada fue eliminada'],
        ['en', 'its listing was deleted'],
        ['pt', 'o anúncio associado foi excluído']
    ] as const)('HOS-2128 translates ADDON_LISTING_SOFT_DELETED in %s, not the raw API text', async (locale, expected) => {
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [item] } });
        withdrawAddon.mockResolvedValue({
            ok: false,
            error: {
                status: 409,
                code: 'ALREADY_EXISTS',
                reason: 'ADDON_LISTING_SOFT_DELETED',
                message: 'An addon targets a deleted listing; nothing was cancelled'
            }
        });
        render(
            <RecurringAddonWithdrawal
                locale={locale}
                listingId={listingId}
            />
        );
        fireEvent.click(await screen.findByTestId(`recurring-addon-withdraw-${instanceId}`));
        // The destructive button is the second one: «Cancelar» takes the first slot (HOS-3000).
        fireEvent.click(
            within(screen.getByTestId('recurring-addon-withdraw-confirm')).getAllByRole(
                'button'
            )[1] as HTMLElement
        );
        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(expected);
        expect(alert).not.toHaveTextContent('An addon targets');
        expect(screen.getByTestId(`recurring-addon-${instanceId}`)).toBeInTheDocument();
    });

    it('shows a 409 response text without removing the row', async () => {
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [item] } });
        withdrawAddon.mockResolvedValue({
            ok: false,
            error: { status: 409, message: 'Este destaque ya no admite baja.' }
        });
        render(
            <RecurringAddonWithdrawal
                locale="es"
                listingId={listingId}
            />
        );
        fireEvent.click(await screen.findByTestId(`recurring-addon-withdraw-${instanceId}`));
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar baja' }));
        expect(await screen.findByRole('alert')).toHaveTextContent(
            'Este destaque ya no admite baja.'
        );
        expect(screen.getAllByTestId(`recurring-addon-${instanceId}`)).toHaveLength(1);
    });

    it('shows a 404 response text without removing the row', async () => {
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [item] } });
        withdrawAddon.mockResolvedValue({
            ok: false,
            error: { status: 404, message: 'No encontramos este destaque.' }
        });
        render(
            <RecurringAddonWithdrawal
                locale="es"
                listingId={listingId}
            />
        );
        fireEvent.click(await screen.findByTestId(`recurring-addon-withdraw-${instanceId}`));
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar baja' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('No encontramos este destaque.');
        expect(screen.getAllByTestId(`recurring-addon-${instanceId}`)).toHaveLength(1);
    });

    it('shows the empty response and never invents a row', async () => {
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [] } });
        render(
            <RecurringAddonWithdrawal
                locale="es"
                listingId={null}
            />
        );
        expect(await screen.findByText('No tenés complementos activos.')).toBeInTheDocument();
        expect(screen.queryAllByTestId(/^recurring-addon-/)).toHaveLength(0);
        expect(
            screen.getByRole('link', { name: 'Ver suscripciones y complementos' })
        ).toHaveAttribute('href', '/es/mi-cuenta/suscripcion/');
    });

    it('HOS-2698 points the empty state at the purchase below instead of «Suscripción»', async () => {
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [] } });
        render(
            <RecurringAddonWithdrawal
                locale="es"
                listingId={null}
                purchaseBelow
            />
        );
        expect(await screen.findByText('No tenés complementos activos.')).toBeInTheDocument();
        expect(screen.getByText('Podés agregar complementos acá abajo.')).toBeInTheDocument();
        expect(screen.queryByRole('link')).toBeNull();
    });

    it('HOS-2698 says the subscription must be active, with a CTA that matches, when nothing is eligible', async () => {
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [] } });
        render(
            <RecurringAddonWithdrawal
                locale="es"
                listingId={null}
                needsActiveSubscription
            />
        );
        expect(
            await screen.findByText(
                'Para agregar complementos, tu suscripción tiene que estar activa.'
            )
        ).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Ver mi suscripción' })).toHaveAttribute(
            'href',
            '/es/mi-cuenta/suscripcion/'
        );
        expect(screen.queryByText('Ver suscripciones y complementos')).toBeNull();
    });

    it('summarizes only active rows using the kit list and secondary withdrawal action', async () => {
        listRecurringAddons.mockResolvedValue({
            ok: true,
            data: {
                items: [
                    item,
                    {
                        ...item,
                        addonInstanceId: '123e4567-e89b-42d3-a456-426614174009',
                        status: 'PENDING_AUTHORIZATION'
                    }
                ]
            }
        });
        render(
            <RecurringAddonWithdrawal
                locale="es"
                listingId={null}
            />
        );
        const list = await screen.findByRole('list', { name: 'Tus complementos activos' });
        expect(within(list).getAllByRole('listitem')).toHaveLength(1);
        expect(within(list).getByTestId(`recurring-addon-withdraw-${instanceId}`)).toHaveClass(
            'secondary'
        );
    });
});

it('shows the Spanish localized addon name rather than its catalog name', async () => {
    listRecurringAddons.mockResolvedValue({
        ok: true,
        data: {
            items: [
                {
                    ...item,
                    slug: 'extra-experiences-1',
                    name: 'Extra Experience Listing (+1)'
                }
            ]
        }
    });
    render(
        <RecurringAddonWithdrawal
            locale="es"
            listingId={listingId}
        />
    );

    expect(await screen.findByText('Ficha extra de experiencia (+1)')).toBeInTheDocument();
    expect(screen.queryByText('Extra Experience Listing (+1)')).toBeNull();
});
