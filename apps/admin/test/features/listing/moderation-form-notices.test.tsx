import entities from '@repo/i18n/locales/es/admin-entities.json';
import pages from '@repo/i18n/locales/es/admin-pages.json';
import { LOCATION_EXCEPTION_REASONS } from '@repo/schemas';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { expect, it, vi } from 'vitest';
import { ListingModerationActions } from '@/features/listing/components/ListingModerationActions';
import { ListingLocationExceptionCard } from '@/features/location-exception-requests/components/ListingLocationExceptionCard';
import { LocationExceptionRequestsPage } from '@/features/location-exception-requests/LocationExceptionRequestsPage';
import { fetchApi } from '@/lib/api/client';
import { ApiError } from '@/lib/errors';
import { renderWithProviders } from '../../helpers/render-with-providers';

const { addToast } = vi.hoisted(() => ({ addToast: vi.fn() }));
vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/components/ui/ToastProvider', () => ({
    useToast: () => ({ addToast }),
    ToastProvider: ({ children }: { children: ReactNode }) => children
}));
vi.mock('@/components/auth/PermissionGate', () => ({
    PermissionGate: ({ children }: { children: ReactNode }) => children
}));
vi.mock('@/components/auth/RoutePermissionGuard', () => ({
    RoutePermissionGuard: ({ children }: { children: ReactNode }) => children
}));
vi.mock('@/components/layout/SidebarPageLayout', () => ({
    SidebarPageLayout: ({ children }: { children: ReactNode }) => children
}));

const id = '39d39cd5-fa54-4c9e-b4f2-b6943b770ed1';
const note = '  Motivo suficiente para la acción  ';

const scenarios = [
    {
        name: 'moderation',
        role: 'alertdialog',
        component: (
            <ListingModerationActions
                vertical="accommodation"
                entityId={id}
                entityName="Listing"
            />
        ),
        read: { publicationStatus: 'PUBLISHED', recurringListingAddons: [], fixRequest: null },
        open: () => screen.findByTestId('listing-moderation-action-TAKE_DOWN'),
        generic: entities.listingModeration.errors.generic,
        conflict: new ApiError('Conflict', {
            status: 409,
            body: { success: false, error: { code: 'ALREADY_EXISTS' } }
        }),
        expectConflict: () =>
            expect(addToast).toHaveBeenCalledWith(
                expect.objectContaining({
                    message: entities.listingModeration.errors.conflict.takeDown,
                    variant: 'warning'
                })
            )
    },
    {
        name: 'location card',
        role: 'dialog',
        component: (
            <ListingLocationExceptionCard
                listingName="Cabaña Pepe"
                vertical="accommodations"
                listingId={id}
            />
        ),
        read: { id, hasException: true, by: null, reason: null, at: null, events: [] },
        open: () => screen.findByRole('button', { name: entities.locationException.revoke }),
        generic: entities.locationException.genericError,
        conflict: new ApiError('Conflict', {
            status: 409,
            body: { error: { reason: LOCATION_EXCEPTION_REASONS.REVOKE_CONFLICT } }
        }),
        expectConflict: () =>
            expect(screen.getByRole('alert')).toHaveTextContent(
                entities.locationException.revokeConflict
            )
    },
    {
        name: 'location queue',
        role: 'dialog',
        component: (
            <LocationExceptionRequestsPage
                vertical="accommodations"
                onVerticalChange={vi.fn()}
            />
        ),
        read: {
            items: [
                {
                    requestId: id,
                    status: 'PENDING',
                    listing: { id, name: 'Listing' },
                    owner: { id, name: 'Owner', email: 'owner@example.com' },
                    address: {
                        street: 'Street',
                        number: '10',
                        floor: null,
                        apartment: null,
                        destinationId: null
                    },
                    collidingListings: [],
                    targetsNewAddress: false,
                    reason: note,
                    decisionReason: null,
                    requestedAt: '2026-01-01T00:00:00Z'
                }
            ],
            total: 1,
            page: 1,
            pageSize: 20
        },
        open: () => screen.findByRole('button', { name: pages.locationExceptionRequests.reject }),
        generic: pages.locationExceptionRequests.genericError,
        conflict: new ApiError('Conflict', {
            status: 409,
            body: { error: { reason: LOCATION_EXCEPTION_REASONS.REQUEST_NOT_PENDING } }
        }),
        expectConflict: () => expect(screen.getByRole('alert')).toBeInTheDocument()
    }
];

it.each(
    scenarios
)('$name keeps the reason on 500 and closes on conflict without success', async (scenario) => {
    addToast.mockClear();
    const write = vi
        .fn()
        .mockRejectedValueOnce(new ApiError('Server error', { status: 500 }))
        .mockRejectedValueOnce(scenario.conflict);
    vi.mocked(fetchApi)
        .mockReset()
        .mockImplementation(async (request) => {
            if (request.method && request.method !== 'GET') return write(request);
            return { data: { data: scenario.read }, status: 200 } as Awaited<
                ReturnType<typeof fetchApi>
            >;
        });
    renderWithProviders(scenario.component);
    fireEvent.click(await scenario.open());
    const dialog = await screen.findByRole(scenario.role);
    const reason = within(dialog).getByRole('textbox');
    const save = dialog.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (!save) throw new Error('Expected a submit button');
    fireEvent.change(reason, { target: { value: note } });
    fireEvent.click(save);
    expect(await within(dialog).findByText(scenario.generic)).toBeVisible();
    expect(reason).toHaveValue(note);
    expect(save).toBeEnabled();
    expect(addToast).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ body: expect.objectContaining({ reason: note.trim() }) })
    );
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole(scenario.role)).not.toBeInTheDocument());
    scenario.expectConflict();
    expect(write).toHaveBeenCalledTimes(2);
    expect(addToast).not.toHaveBeenCalledWith(expect.objectContaining({ variant: 'success' }));
});

it('reopens moderation with a blank reason after confirmed discard', async () => {
    vi.mocked(fetchApi)
        .mockReset()
        .mockResolvedValue({ data: { data: scenarios[0]?.read }, status: 200 });
    renderWithProviders(
        <ListingModerationActions
            vertical="accommodation"
            entityId={id}
            entityName="Listing"
        />
    );
    const open = await screen.findByTestId('listing-moderation-action-TAKE_DOWN');
    fireEvent.click(open);
    fireEvent.change(screen.getByTestId('listing-moderation-reason'), { target: { value: note } });
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(await screen.findByRole('button', { name: 'Descartar y salir' }));
    expect(screen.queryByTestId('listing-moderation-reason')).not.toBeInTheDocument();
    fireEvent.click(open);
    expect(screen.getByTestId('listing-moderation-reason')).toHaveValue('');
});

it.each(['', '   '])('moderation reports and focuses an invalid reason %j', async (value) => {
    vi.mocked(fetchApi)
        .mockReset()
        .mockResolvedValue({ data: { data: scenarios[0]?.read }, status: 200 });
    renderWithProviders(
        <ListingModerationActions
            vertical="accommodation"
            entityId={id}
            entityName="Listing"
        />
    );
    fireEvent.click(await screen.findByTestId('listing-moderation-action-TAKE_DOWN'));
    const input = screen.getByTestId('listing-moderation-reason');
    const save = screen.getByTestId('listing-moderation-confirm');
    fireEvent.change(input, { target: { value } });
    save.focus();
    fireEvent.click(save);
    expect(await screen.findByText('Revisá el campo marcado.')).toBeVisible();
    expect(input).toHaveFocus();
    expect(fetchApi).toHaveBeenCalledOnce();
});

it('includes hidden API validation fields without clearing the moderation reason', async () => {
    vi.mocked(fetchApi)
        .mockReset()
        .mockResolvedValueOnce({ data: { data: scenarios[0]?.read }, status: 200 })
        .mockRejectedValueOnce(
            new ApiError('Invalid', {
                status: 400,
                body: {
                    error: {
                        code: 'VALIDATION_ERROR',
                        messageKey: 'validationError.validation.failed',
                        details: [
                            {
                                field: 'hiddenField',
                                messageKey: 'admin-entities.listingModeration.errors.invalid',
                                code: 'TOO_SMALL'
                            }
                        ]
                    }
                }
            })
        );
    renderWithProviders(
        <ListingModerationActions
            vertical="accommodation"
            entityId={id}
            entityName="Listing"
        />
    );
    fireEvent.click(await screen.findByTestId('listing-moderation-action-TAKE_DOWN'));
    const input = screen.getByTestId('listing-moderation-reason');
    fireEvent.change(input, { target: { value: note } });
    fireEvent.click(screen.getByTestId('listing-moderation-confirm'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
        'El dato "hiddenField" (no está en esta pantalla)'
    );
    expect(input).toHaveValue(note);
});

it('does not let a moderation in flight be dismissed, so its failure is read', async () => {
    let fail: (error: Error) => void = () => {
        throw new Error('The write did not start');
    };
    vi.mocked(fetchApi)
        .mockReset()
        .mockImplementation((request) => {
            if (request.method && request.method !== 'GET') {
                return new Promise((_, reject) => {
                    fail = reject;
                });
            }
            return Promise.resolve({ data: { data: scenarios[0]?.read }, status: 200 });
        });
    renderWithProviders(
        <ListingModerationActions
            vertical="accommodation"
            entityId={id}
            entityName="Listing"
        />
    );
    fireEvent.click(await screen.findByTestId('listing-moderation-action-TAKE_DOWN'));
    fireEvent.change(screen.getByTestId('listing-moderation-reason'), { target: { value: note } });
    fireEvent.click(screen.getByTestId('listing-moderation-confirm'));
    await waitFor(() => expect(fetchApi).toHaveBeenCalledTimes(2));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.queryByText('Cambios sin guardar')).not.toBeInTheDocument();
    fail(new ApiError('Server error', { status: 500 }));
    expect(await screen.findByText(entities.listingModeration.errors.generic)).toBeVisible();
});
