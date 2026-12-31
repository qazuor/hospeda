import { VenueMenuReplacePayloadSchema, VenueMenuTranslationRequestSchema } from '@repo/schemas';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VenueMenuManager } from '../../../src/components/venue/VenueMenuManager.client';
import { buildMenuPayload, EMPTY_SECTION } from '../../../src/components/venue/venue-menu-draft';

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
    const name = await screen.findByDisplayValue('Empanadas');
    // Dishes start collapsed (P-052).
    fireEvent.click(screen.getByRole('button', { name: 'Editar Empanadas' }));
    return name;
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
                body: {
                    operationId: expect.any(String),
                    rows: scope === 'plato' ? [dishSource] : [sectionSource, dishSource]
                }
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

    it('caps the click at 60 combined rows and starts a fresh operation for the remainder', async () => {
        const dishes = Array.from({ length: 60 }, (_, index) => ({
            ...menu.sections[0]!.items[0],
            name: `Plato ${index}`
        }));
        mocks.get.mockResolvedValue({
            ok: true,
            data: {
                ...menu,
                sections: [{ ...menu.sections[0], items: dishes }]
            }
        });
        mocks.post.mockImplementation(async ({ body }: { body: { rows: unknown[] } }) => ({
            ok: true,
            data: { rows: body.rows.map(() => ({ nameI18n: null, descriptionI18n: null })) }
        }));
        render(
            <VenueMenuManager
                locale="es"
                listingId={id}
            />
        );
        await screen.findByDisplayValue('Plato 59');

        await act(async () => {
            fireEvent.click(screen.getByText('Traducir toda la carta con IA'));
        });
        const next = screen.getByText('Traducir las filas restantes con IA');

        const batches = mocks.post.mock.calls.map(([request]) =>
            VenueMenuTranslationRequestSchema.parse(request.body)
        );
        expect(screen.getByText(/hasta 60 filas por clic/)).toBeInTheDocument();
        expect(batches).toHaveLength(20);
        expect(new Set(batches.map(({ operationId }) => operationId)).size).toBe(1);
        expect(batches.flatMap(({ rows }) => rows.map(({ name }) => name))).toEqual([
            'Entradas',
            ...dishes.slice(0, 59).map(({ name }) => name)
        ]);

        fireEvent.click(next);
        await waitFor(() => expect(mocks.post).toHaveBeenCalledTimes(21));
        const continuation = VenueMenuTranslationRequestSchema.parse(
            mocks.post.mock.lastCall?.[0].body
        );
        expect(continuation.operationId).not.toBe(batches[0]?.operationId);
        expect(continuation.rows.map(({ name }) => name)).toEqual(['Plato 59']);
    });

    it('stops after the first batch when quota is exhausted', async () => {
        mocks.get.mockResolvedValue({
            ok: true,
            data: {
                ...menu,
                sections: [
                    {
                        ...menu.sections[0],
                        items: Array.from({ length: 4 }, (_, index) => ({
                            ...menu.sections[0]!.items[0],
                            name: index === 0 ? 'Empanadas' : `Plato ${index}`
                        }))
                    }
                ]
            }
        });
        mocks.post.mockResolvedValue({
            ok: false,
            error: { status: 403, code: 'LIMIT_REACHED', message: 'Limit reached' }
        });
        await openEditor();

        const button = screen.getByRole('button', { name: 'Traducir toda la carta con IA' });
        fireEvent.click(button);
        await waitFor(() => expect(button).toBeEnabled());

        expect(mocks.post).toHaveBeenCalledOnce();
        expect(screen.queryByRole('group', { name: 'Propuesta de traducción' })).toBeNull();
        // HOS-1192 AC-3: the same copy the listing translations section shows for
        // the same refusal (ListingTranslationsSection.test.tsx, «on a 403 from AI»).
        expect(
            screen.getByText('Alcanzaste el límite de tu plan. Actualizalo para continuar.')
        ).toBeInTheDocument();
    });

    it('saves and reloads a section description, then sends null when cleared', async () => {
        let stored = {
            ...menu,
            sections: [{ ...menu.sections[0]!, description: null as string | null }]
        };
        mocks.get.mockImplementation(async () => ({ ok: true, data: stored }));
        mocks.put.mockImplementation(async ({ body }) => {
            const payload = VenueMenuReplacePayloadSchema.parse(body);
            stored = {
                ...stored,
                sections: [
                    { ...menu.sections[0]!, description: payload.sections[0]?.description ?? null }
                ]
            };
            return { ok: true, data: stored };
        });
        const view = render(
            <VenueMenuManager
                locale="es"
                listingId={id}
            />
        );
        const description = await screen.findByLabelText(/Descripción de la sección/);
        expect(description).toHaveAttribute('maxlength', '500');
        const descriptionFields = () => screen.getAllByLabelText(/Descripción en inglés/);
        expect(descriptionFields()).toHaveLength(1); // existing dish

        fireEvent.change(description, { target: { value: '  Para compartir  ' } });
        expect(descriptionFields()).toHaveLength(2);
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
        await waitFor(() => expect(mocks.put).toHaveBeenCalledOnce());
        view.unmount();
        await openEditor();
        const reloaded = screen.getByLabelText(/Descripción de la sección/);
        expect(reloaded).toHaveValue('Para compartir');

        fireEvent.change(reloaded, { target: { value: '' } });
        expect(descriptionFields()).toHaveLength(1);
        fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
        await waitFor(() => expect(mocks.put).toHaveBeenCalledTimes(2));
        expect(mocks.put.mock.lastCall?.[0].body.sections[0]).toMatchObject({
            description: null,
            descriptionI18n: null
        });
    });

    it('drops orphan description translations when the Spanish description is empty', () => {
        const [section] = buildMenuPayload([
            {
                ...EMPTY_SECTION,
                name: 'Entradas',
                descriptionEn: 'To share',
                descriptionPt: 'Para partilhar'
            }
        ]).sections;

        expect(section).toMatchObject({ description: null, descriptionI18n: null });
    });
});
