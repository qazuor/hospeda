import { FeatureFlagAdminSchema } from '@repo/schemas';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { DeleteFeatureFlagDialog } from '@/features/feature-flags/components/DeleteFeatureFlagDialog';
import { FeatureFlagHistory } from '@/features/feature-flags/components/FeatureFlagHistory';
import { adminFetch } from '@/lib/api/admin-fetch';

vi.unmock('@/hooks/use-translations');
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));
vi.mock('@/lib/api/admin-fetch', () => ({ adminFetch: vi.fn() }));

const id = '10000000-0000-4000-8000-000000000001';
const actor = '10000000-0000-4000-8000-000000000002';
const oldActor = '10000000-0000-4000-8000-000000000003';
const createdAt = '2026-09-01T02:23:00Z';
const show = (element: ReactNode) =>
    render(
        <QueryClientProvider
            client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
            {element}
        </QueryClientProvider>
    );

beforeEach(() => vi.mocked(adminFetch).mockReset());

it('shows Spanish actions, Argentina time, actor name or why there is none, reason and no stored values', async () => {
    vi.mocked(adminFetch).mockResolvedValueOnce(
        Response.json({
            success: true,
            data: [
                {
                    id,
                    action: 'updated',
                    changedFields: ['description', 'enabledForRoles'],
                    reason: 'Prueba',
                    performedById: actor,
                    createdAt,
                    newValue: 'HIDDEN'
                },
                {
                    id: actor,
                    action: 'updated',
                    changedFields: [],
                    reason: null,
                    performedById: oldActor,
                    createdAt
                },
                {
                    id: oldActor,
                    action: 'deactivated',
                    changedFields: [],
                    reason: null,
                    performedById: actor,
                    createdAt
                }
            ]
        })
    );
    vi.mocked(adminFetch).mockResolvedValueOnce(
        Response.json({
            success: true,
            data: {
                refs: [
                    { type: 'user', id: actor, status: 'ok', name: 'Ana', context: [] },
                    { type: 'user', id: oldActor, status: 'missing', name: null, context: [] }
                ]
            }
        })
    );
    show(<FeatureFlagHistory id={id} />);
    expect(await screen.findByText('Cambió: descripción, roles')).toBeInTheDocument();
    expect(screen.getByText('Cambió la función')).toBeInTheDocument();
    expect(screen.getByText('La cortó')).toBeInTheDocument();
    expect(screen.getByText('Prueba')).toBeInTheDocument();
    expect(await screen.findAllByText(/Ana/)).toHaveLength(2);
    expect(screen.getByText('Persona que ya no existe')).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(oldActor))).not.toBeInTheDocument();
    expect(screen.queryByText(new RegExp(actor))).not.toBeInTheDocument();
    expect(screen.getAllByText(/31\/0?8\/26.*23:23/)).toHaveLength(3);
    expect(screen.queryByText('HIDDEN')).not.toBeInTheDocument();
});

it('shows the empty history', async () => {
    vi.mocked(adminFetch).mockResolvedValueOnce(Response.json({ success: true, data: [] }));
    show(<FeatureFlagHistory id={id} />);
    expect(await screen.findByText('Todavía no hubo cambios.')).toBeInTheDocument();
});

it('shows its own error without hiding the rest of the page', async () => {
    vi.mocked(adminFetch).mockResolvedValueOnce(Response.json({ success: false }, { status: 500 }));
    show(
        <>
            <h1>Función</h1>
            <FeatureFlagHistory id={id} />
        </>
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent('No pudimos cargar el historial.');
    expect(screen.getByRole('heading', { name: 'Función' })).toBeInTheDocument();
});

it('confirms the registered default and keeps the dialog open if deletion fails', async () => {
    const onDeleted = vi.fn();
    const flag = FeatureFlagAdminSchema.parse({
        id,
        key: 'feedback-widget',
        description: 'Feedback',
        createdAt,
        updatedAt: createdAt,
        createdById: null,
        updatedById: null
    });
    vi.mocked(adminFetch).mockResolvedValueOnce(Response.json({ success: false }, { status: 500 }));
    show(
        <DeleteFeatureFlagDialog
            flag={flag}
            onClose={vi.fn()}
            onDeleted={onDeleted}
        />
    );
    const dialog = screen.getByRole('dialog', { name: '¿Borrar «feedback-widget»?' });
    expect(within(dialog).getByText(/Por defecto queda prendida/)).toBeInTheDocument();
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Borrar' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
        'No pudimos borrar la función.'
    );
    expect(onDeleted).not.toHaveBeenCalled();
});
