/**
 * HOS-4578: the sponsorship list says who sponsors what and at which level, and approving or
 * cancelling asks first, repeating it.
 */

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SponsorshipsTab } from '@/features/sponsorships/components/SponsorshipsTab';
import { ApiError } from '@/lib/errors/api-error';
import { entityRefFixture } from '../../helpers/entity-ref-fixture';
import { renderWithProviders } from '../../helpers/render-with-providers';

const { fetchApi } = vi.hoisted(() => ({ fetchApi: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ fetchApi }));
vi.unmock('@/hooks/use-translations');
vi.mock('@tanstack/react-router', () => ({
    Link: ({ children }: { readonly children: React.ReactNode }) => <a href="/">{children}</a>
}));

const row = {
    id: '4d1f4c2e-3b5d-4e6f-8a9b-0c1d2e3f4a5b',
    sponsorUserId: '7a1f4c2e-3b5d-4e6f-8a9b-0c1d2e3f4a5b',
    targetType: 'event',
    targetId: '5e1f4c2e-3b5d-4e6f-8a9b-0c1d2e3f4a5b',
    levelId: '6f1f4c2e-3b5d-4e6f-8a9b-0c1d2e3f4a5b',
    sponsorshipStatus: 'pending',
    lifecycleState: 'ACTIVE',
    startsAt: '2026-12-01T00:00:00.000Z',
    endsAt: '2027-02-01T00:00:00.000Z',
    sponsor: entityRefFixture({ context: [{ kind: 'text', value: 'ana@example.test' }] }),
    target: entityRefFixture({
        type: 'event',
        id: '5e1f4c2e-3b5d-4e6f-8a9b-0c1d2e3f4a5b',
        name: 'Fiesta de la Playa'
    }),
    level: { name: 'Sponsor principal', tier: 'gold' }
};

/** Answers the list, and the status change with `save`. */
function serve(save: () => Promise<unknown> = async () => ({ data: { data: {} } })) {
    fetchApi.mockReset().mockImplementation(async ({ method }: { method?: string }) =>
        method === 'PUT'
            ? save()
            : {
                  data: {
                      data: {
                          items: [row],
                          pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 }
                      }
                  }
              }
    );
}
const saves = () =>
    fetchApi.mock.calls.map(([request]) => request).filter(({ method }) => method === 'PUT');
/** A mutation calls the API on a later tick: without this wait, "not called" proves nothing. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

async function openDialog(action: 'Aprobar' | 'Cancelar') {
    renderWithProviders(<SponsorshipsTab />);
    fireEvent.click(await screen.findByRole('button', { name: action }));
    return within(await screen.findByRole('alertdialog'));
}

beforeEach(() => serve());

describe('sponsorships by name (HOS-4578)', () => {
    it('names the sponsor, the event and the level, with no id on screen', async () => {
        renderWithProviders(<SponsorshipsTab />);

        for (const text of ['Ana Pérez', 'Fiesta de la Playa', 'Sponsor principal', 'Oro'])
            expect(await screen.findByText(text)).toBeInTheDocument();
        for (const id of [row.sponsorUserId, row.targetId, row.levelId])
            expect(document.body).not.toHaveTextContent(id);
    });

    it('labels the type and filters by the values the API knows', async () => {
        renderWithProviders(<SponsorshipsTab />);
        const table = within(await screen.findByRole('table'));
        expect(await table.findByText('Evento')).toBeInTheDocument();

        const select = screen.getByRole('option', { name: 'Evento' }).closest('select');
        fireEvent.change(select as HTMLSelectElement, { target: { value: 'event' } });

        await waitFor(() =>
            expect(fetchApi.mock.calls.at(-1)?.[0].path).toContain('targetType=event')
        );
    });

    it.each([
        ['Aprobar', '¿Aprobar este patrocinio?', 'Aprobar patrocinio', 'active'],
        ['Cancelar', '¿Cancelar este patrocinio?', 'Cancelar patrocinio', 'cancelled']
    ] as const)('%s asks first, naming everything, and then saves', async (action, title, confirm, status) => {
        const dialog = await openDialog(action);
        await settle();
        expect(saves()).toEqual([]);

        expect(dialog.getByText(title)).toBeInTheDocument();
        const text = screen.getByRole('alertdialog').textContent;
        for (const part of [
            'Ana Pérez',
            'ana@example.test',
            'Evento',
            'Fiesta de la Playa',
            'Sponsor principal',
            'Oro',
            '01/12/2026',
            '01/02/2027'
        ])
            expect(text).toContain(part);

        fireEvent.click(dialog.getByRole('button', { name: confirm }));
        await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
        expect(saves()).toEqual([
            {
                path: `/api/v1/admin/sponsorships/${row.id}`,
                method: 'PUT',
                body: { sponsorshipStatus: status }
            }
        ]);
    });

    it('changes nothing when the person goes back', async () => {
        const dialog = await openDialog('Cancelar');

        fireEvent.click(dialog.getByRole('button', { name: 'Volver' }));

        await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
        await settle();
        expect(saves()).toEqual([]);
    });

    it('sends one change for two clicks and stays open with the error if it fails', async () => {
        let fail: (error: Error) => void = () => undefined;
        serve(
            () =>
                new Promise((_resolve, reject) => {
                    fail = reject;
                })
        );
        const dialog = await openDialog('Aprobar');
        const confirm = dialog.getByRole('button', { name: 'Aprobar patrocinio' });
        fireEvent.click(confirm);
        fireEvent.click(confirm);
        await waitFor(() => expect(confirm).toBeDisabled());
        expect(saves()).toHaveLength(1);

        fail(new ApiError('boom', { status: 500 }));

        expect(await dialog.findByRole('alert')).not.toBeEmptyDOMElement();
        expect(confirm).toBeEnabled();
    });
});
