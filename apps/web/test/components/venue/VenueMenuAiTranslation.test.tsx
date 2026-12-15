import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueMenuManager } from '../../../src/components/venue/VenueMenuManager.client';

const mocks = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn(), post: vi.fn(), has: vi.fn() }));
vi.mock('../../../src/hooks/useListingPlanGate', () => ({
    useListingPlanGate: () => ({ gate: 'open' })
}));
vi.mock('../../../src/hooks/useMyEntitlements', () => ({
    useMyEntitlements: () => ({ has: mocks.has })
}));
vi.mock('../../../src/lib/api/client', () => ({
    apiClient: { getProtected: mocks.get, put: mocks.put, postProtected: mocks.post }
}));
vi.mock('../../../src/lib/env', () => ({
    getApiUrl: () => 'https://api.test',
    isLoggingEnabled: () => false
}));

const id = '22222222-2222-4222-8222-222222222222';
const menu = {
    sections: [
        {
            name: 'Entradas',
            description: 'Para compartir',
            items: [
                { name: 'Empanadas', description: 'De carne', isAvailable: true, priceCents: 1000 }
            ]
        }
    ],
    file: null,
    externalUrl: null
};
const dish = {
    nameI18n: { es: 'Empanadas', en: 'Turnovers', pt: 'Pastéis' },
    descriptionI18n: { es: 'De carne', en: 'Beef filling', pt: 'Recheio de carne' }
};
const section = {
    nameI18n: { es: 'Entradas', en: 'Starters', pt: 'Entradas' },
    descriptionI18n: { es: 'Para compartir', en: 'To share', pt: 'Para compartilhar' }
};

beforeEach(() => {
    vi.clearAllMocks();
    mocks.has.mockReturnValue(true);
    mocks.get.mockResolvedValue({ ok: true, data: menu });
    mocks.put.mockResolvedValue({ ok: true, data: menu });
    mocks.post.mockImplementation(async ({ body }) => ({
        ok: true,
        data: {
            rows: body.rows.map(({ kind }: { kind: string }) => (kind === 'dish' ? dish : section))
        }
    }));
});

async function openEditor() {
    render(
        <VenueMenuManager
            locale="es"
            listingId={id}
        />
    );
    return screen.findByDisplayValue('Empanadas');
}

describe('AI menu translation review', () => {
    it.each([
        'plato',
        'sección',
        'toda la carta'
    ])('proposes for %s without dirtying or saving the draft', async (scope) => {
        await openEditor();
        fireEvent.click(screen.getByRole('button', { name: `Traducir ${scope} con IA` }));
        await screen.findByDisplayValue('Turnovers');

        const dishSource = { kind: 'dish', name: 'Empanadas', description: 'De carne' };
        const sectionSource = { kind: 'section', name: 'Entradas', description: 'Para compartir' };
        expect(mocks.post).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                path: `/api/v1/protected/venues/${id}/menu/translations/ai`,
                body: { rows: scope === 'plato' ? [dishSource] : [sectionSource, dishSource] }
            })
        );
        expect(screen.queryByRole('button', { name: 'Guardar cambios' })).toBeNull();
        expect(mocks.put).not.toHaveBeenCalled();
    });

    it.each([
        'accept',
        'correct',
        'discard',
        'pending'
    ])('sends only approved text in PUT (%s)', async (decision) => {
        const source = await openEditor();
        fireEvent.click(screen.getByRole('button', { name: 'Traducir plato con IA' }));
        const proposal = await screen.findByDisplayValue('Turnovers');

        if (decision === 'correct')
            fireEvent.change(proposal, { target: { value: 'Beef empanadas' } });
        if (decision === 'accept' || decision === 'correct')
            fireEvent.click(screen.getByRole('button', { name: 'Aceptar propuesta' }));
        if (decision === 'discard')
            fireEvent.click(screen.getByRole('button', { name: 'Descartar propuesta' }));
        if (decision !== 'pending')
            expect(screen.queryByRole('group', { name: 'Propuesta de traducción' })).toBeNull();
        expect(mocks.put).not.toHaveBeenCalled();

        // An unrelated section edit enables saving even without AI approval.
        expect(source).toHaveValue('Empanadas');
        fireEvent.change(screen.getByDisplayValue('Entradas'), {
            target: { value: 'Entradas de la casa' }
        });
        fireEvent.click(await screen.findByRole('button', { name: 'Guardar cambios' }));
        await waitFor(() => expect(mocks.put).toHaveBeenCalledOnce());
        const payload = mocks.put.mock.calls[0]?.[0];
        expect(payload.path).toBe(`/api/v1/protected/venues/${id}/menu`);
        expect(payload.body.sections[0].items[0]).toMatchObject(
            decision === 'accept' || decision === 'correct'
                ? {
                      ...dish,
                      nameI18n: {
                          ...dish.nameI18n,
                          en: decision === 'correct' ? 'Beef empanadas' : 'Turnovers'
                      }
                  }
                : { nameI18n: null, descriptionI18n: null }
        );
    });

    it('does not render any AI control without multilingual menu access', async () => {
        mocks.has.mockImplementation((key) => key !== 'multilingual_venue_menu');
        await openEditor();
        expect(screen.queryByRole('button', { name: /Traducir .* con IA/ })).toBeNull();
        expect(mocks.post).not.toHaveBeenCalled();
    });

    it('retains the section proposal after accepting a dish in that section', async () => {
        await openEditor();
        fireEvent.click(screen.getByRole('button', { name: 'Traducir sección con IA' }));
        await screen.findByDisplayValue('Turnovers');

        fireEvent.click(screen.getAllByRole('button', { name: 'Aceptar propuesta' })[1]!);

        expect(screen.getByDisplayValue('To share')).toBeVisible();
        expect(mocks.put).not.toHaveBeenCalled();
    });
});
