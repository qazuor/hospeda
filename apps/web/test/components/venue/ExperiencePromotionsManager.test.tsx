/**
 * @file ExperiencePromotionsManager.test.tsx
 * @description HOS-2705: the venue promotions manager, driven with
 * `vertical="experience"`, talks to the experience endpoints, offers no weekly
 * window, and keeps the venue's locked / quota / upsell states.
 */

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VenuePromotionsManager } from '../../../src/components/venue/VenuePromotionsManager.client';

const experience = vi.hoisted(() => ({
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    patch: vi.fn(),
    remove: vi.fn()
}));
const venue = vi.hoisted(() => ({
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    patch: vi.fn(),
    remove: vi.fn()
}));
const entitlements = vi.hoisted(() => ({ read: vi.fn() }));

vi.mock('../../../src/lib/api/endpoints-protected', () => ({
    venuePromotionsApi: venue,
    experiencePromotionsApi: experience
}));
vi.mock('../../../src/lib/entitlements-cache', () => ({
    getEntitlementsCached: (input: unknown) => entitlements.read(input)
}));
vi.mock('../../../src/lib/i18n', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/lib/i18n')>()),
    createTranslations: () => ({
        t: (key: string, fallback?: string, params?: Record<string, string | number>) => {
            const messages: Record<string, string> = {
                'venue.owner.editor.promotionsManager.actions.save': 'Guardar',
                'venue.owner.editor.promotionsManager.actions.edit': 'Editar',
                'venue.owner.editor.promotionsManager.actions.pause': 'Pausar',
                'venue.owner.editor.promotionsManager.actions.delete': 'Borrar',
                'venue.owner.editor.promotionsManager.actions.renew': 'Renovar fechas',
                'venue.owner.editor.promotionsManager.count':
                    'Activas en todos tus locales: {{count}} de {{max}}',
                'venue.owner.editor.promotionsManager.unlimitedCount':
                    'Activas en todos tus locales: {{count}} (sin tope)',
                'venue.owner.editor.promotionsManager.countExperience':
                    'Activas en todas tus experiencias: {{count}} de {{max}}',
                'venue.owner.editor.promotionsManager.unlimitedCountExperience':
                    'Activas en todas tus experiencias: {{count}} (sin tope)',
                'venue.owner.editor.menuManager.seePlans': 'Ver planes'
            };
            return (fallback ?? messages[key] ?? key).replace(
                /\{\{(\w+)\}\}/g,
                (_match: string, name: string) => String(params?.[name] ?? `{{${name}}}`)
            );
        }
    })
}));

beforeEach(() => {
    vi.clearAllMocks();
    entitlements.read.mockResolvedValue({ entitlements: {}, limits: {}, failed: false });
});

const promotion = {
    id: 'promo-id',
    title: 'Oferta',
    description: null,
    discountType: 'percentage',
    discountValue: 20,
    lifecycleState: 'ACTIVE',
    validFrom: '2026-11-01T00:00:00.000Z',
    validUntil: null
};

const baseProps = {
    vertical: 'experience',
    listingId: 'exp-id',
    locale: 'es',
    upsellPlanName: null,
    limitPlanOptions: []
} as const;

describe('VenuePromotionsManager with vertical="experience"', () => {
    it('reads the experience endpoint and never the venue one, with the experience entitlements', async () => {
        // Arrange
        experience.list.mockResolvedValue({
            ok: true,
            data: { items: [promotion], meta: { activeCount: 1, maxActive: 2 } }
        });

        // Act
        render(
            <VenuePromotionsManager
                {...baseProps}
                sectionState="available"
            />
        );

        // Assert
        expect(await screen.findByText('Oferta')).toBeInTheDocument();
        expect(experience.list).toHaveBeenCalledWith({ id: 'exp-id' });
        expect(venue.list).not.toHaveBeenCalled();
        expect(entitlements.read).toHaveBeenCalledWith({ vertical: 'experience' });
        expect(screen.getByText('Activas en todas tus experiencias: 1 de 2')).toBeInTheDocument();
    });

    it('offers no weekly window fields in the form', async () => {
        // Arrange
        experience.list.mockResolvedValue({
            ok: true,
            data: { items: [], meta: { activeCount: 0, maxActive: 2 } }
        });
        render(
            <VenuePromotionsManager
                {...baseProps}
                sectionState="available"
            />
        );
        const create = await screen.findByRole('button', { name: 'Agregar promoción' });
        await waitFor(() => expect(create).toBeEnabled());

        // Act
        fireEvent.click(create);

        // Assert
        expect(await screen.findByLabelText(/promotionsManager\.name/)).toBeInTheDocument();
        expect(screen.queryByText('Solo en ciertos días y horas')).not.toBeInTheDocument();
        expect(
            screen.queryByLabelText('venue.owner.editor.promotionsManager.window.enable')
        ).not.toBeInTheDocument();
    });

    it('creates through the experience endpoint with a body that has no window', async () => {
        // Arrange
        experience.list.mockResolvedValue({
            ok: true,
            data: { items: [], meta: { activeCount: 0, maxActive: 2 } }
        });
        experience.create.mockResolvedValue({ ok: true, data: promotion });
        render(
            <VenuePromotionsManager
                {...baseProps}
                sectionState="available"
            />
        );
        const create = await screen.findByRole('button', { name: 'Agregar promoción' });
        await waitFor(() => expect(create).toBeEnabled());
        fireEvent.click(create);

        // Act
        fireEvent.change(await screen.findByLabelText(/promotionsManager\.name/), {
            target: { value: 'Kayak 2x1' }
        });
        fireEvent.change(screen.getByLabelText(/promotionsManager\.value/), {
            target: { value: '15' }
        });
        fireEvent.change(screen.getByLabelText(/promotionsManager\.validFrom/), {
            target: { value: '2030-01-10' }
        });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

        // Assert
        await waitFor(() => expect(experience.create).toHaveBeenCalledOnce());
        const [{ id, body }] = experience.create.mock.calls[0] as [
            { id: string; body: Record<string, unknown> }
        ];
        expect(id).toBe('exp-id');
        expect(body).toMatchObject({
            title: 'Kayak 2x1',
            discountType: 'percentage',
            discountValue: 15,
            touristAudience: 'plus'
        });
        expect('window' in body).toBe(false);
        expect(venue.create).not.toHaveBeenCalled();
    });

    it('pauses through the experience endpoint', async () => {
        // Arrange
        experience.list.mockResolvedValue({
            ok: true,
            data: { items: [promotion], meta: { activeCount: 1, maxActive: 2 } }
        });
        experience.patch.mockResolvedValue({ ok: true, data: promotion });
        render(
            <VenuePromotionsManager
                {...baseProps}
                sectionState="available"
            />
        );

        // Act
        fireEvent.click(await screen.findByRole('button', { name: 'Pausar' }));

        // Assert
        await waitFor(() =>
            expect(experience.patch).toHaveBeenCalledWith({
                id: 'exp-id',
                promotionId: 'promo-id',
                body: { lifecycleState: 'INACTIVE' }
            })
        );
        expect(venue.patch).not.toHaveBeenCalled();
    });

    it('renders the unlimited count without the catalog sentinel', async () => {
        // Arrange
        experience.list.mockResolvedValue({
            ok: true,
            data: { items: [], meta: { activeCount: 3, maxActive: 2147483647 } }
        });

        // Act
        render(
            <VenuePromotionsManager
                {...baseProps}
                sectionState="available"
            />
        );

        // Assert
        expect(
            await screen.findByText('Activas en todas tus experiencias: 3 (sin tope)')
        ).toBeInTheDocument();
        expect(screen.queryByText('2147483647')).not.toBeInTheDocument();
    });

    it('locks creation and links the experience plans page when the plan lacks the key', async () => {
        // Arrange
        experience.list.mockResolvedValue({
            ok: true,
            data: { items: [], meta: { activeCount: 0, maxActive: 0 } }
        });

        // Act
        render(
            <VenuePromotionsManager
                {...baseProps}
                sectionState="locked"
                upsellPlanName="Plan Profesional"
            />
        );

        // Assert
        expect(
            await screen.findByText('Disponible desde el plan Plan Profesional.')
        ).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Agregar promoción' })).not.toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Ver planes' })).toHaveAttribute(
            'href',
            '/es/planes/experiencias/precios/'
        );
    });
});
