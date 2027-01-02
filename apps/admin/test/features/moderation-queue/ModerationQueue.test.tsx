/**
 * The moderation queue (HOS-4154) with its hook, over a fake API that keeps its own list:
 * AC-F2-1.3, AC-F2-1.4, AC-F2-1.7 and AC-F2-1.10.
 */

import { MODERATION_ALREADY_RESOLVED_REASON } from '@repo/schemas';
import { useQuery } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    keepPreviousPage,
    type ModerationDecisionInput,
    ModerationQueue,
    useModerationDecision
} from '@/features/moderation-queue';
import { ApiContractError, ApiError } from '@/lib/errors';
import { renderWithProviders } from '../../helpers/render-with-providers';

// The texts are part of the criteria: read them from the catalog.
vi.unmock('@/hooks/use-translations');

interface Photo {
    readonly id: string;
}

const PAGE_SIZE = 2;
const CONFLICT = 'Esto ya lo resolvió otra persona. Actualizamos la cola.';
const FAILED = 'No pudimos guardar la decisión. Probá de nuevo.';

const api = { pending: [] as string[], list: vi.fn(), decide: vi.fn() };

const readPage = async (_type: string, page: number) => ({
    items: api.pending.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE).map((id) => ({ id })),
    total: api.pending.length
});

/** A promise the test settles by hand. */
function deferred() {
    let release = () => {};
    const promise = new Promise<void>((resolve) => {
        release = resolve;
    });
    return { promise, release };
}

/** A mutation calls the API on a later tick: without this wait, "not called" proves nothing. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

const refuse = (error: Record<string, unknown>, status: number) =>
    new ApiError('Refused', { status, body: { success: false, error } });

function Queue({
    initialPage,
    getRejectSubject
}: {
    readonly initialPage: number;
    readonly getRejectSubject?: (photo: Photo) => string;
}) {
    const [page, setPage] = useState(initialPage);
    const [type, setType] = useState('hoteles');
    const queryKey = ['photos', type];
    const query = useQuery({
        queryKey: [...queryKey, page],
        queryFn: () => api.list(type, page),
        placeholderData: keepPreviousPage({ queryKey })
    });
    const decision = useModerationDecision<Photo>({ mutationFn: api.decide, queryKey });
    const items: readonly Photo[] = query.data?.items ?? [];

    return (
        <>
            <button
                onClick={() => setType('locales')}
                type="button"
            >
                Cambiar tipo
            </button>
            <ModerationQueue
                {...decision}
                getItemLabel={(photo) => photo.id}
                getRejectSubject={getRejectSubject}
                isPageLoading={query.isPlaceholderData}
                items={items}
                onPageChange={setPage}
                onRetry={() => query.refetch()}
                page={page}
                pageSize={PAGE_SIZE}
                renderItem={(photo) => <p>{`Foto ${photo.id}`}</p>}
                status={
                    query.isError
                        ? 'error'
                        : query.isPending
                          ? 'loading'
                          : items.length === 0
                            ? 'empty'
                            : 'ready'
                }
                texts={{
                    heading: `${query.data?.total} fotos por revisar`,
                    empty: 'No hay fotos por revisar',
                    approved: 'Foto aprobada',
                    rejected: 'Foto rechazada',
                    rejectTitle: (label) => `Rechazar foto de ${label}`
                }}
                total={query.data?.total ?? 0}
            />
        </>
    );
}

const card = (id: string) => screen.getByRole('listitem', { name: id });
const button = (name: string) => screen.getByRole('button', { name });

async function openQueue({ pending, page = 1 }: { pending: string[]; page?: number }) {
    api.pending = pending;
    renderWithProviders(<Queue initialPage={page} />);
    await screen.findByText(`Foto ${pending[(page - 1) * PAGE_SIZE]}`);
}

/** Opens the reject dialog of an item, writes the reason and confirms. */
function reject(id: string, reason: string) {
    fireEvent.click(button(`Rechazar: ${id}`));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('Motivo'), { target: { value: reason } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Rechazar' }));
    return dialog;
}

describe('ModerationQueue', () => {
    beforeEach(() => {
        api.list.mockReset().mockImplementation(readPage);
        api.decide
            .mockReset()
            .mockImplementation(async ({ item }: ModerationDecisionInput<Photo>) => {
                api.pending = api.pending.filter((id) => id !== item.id);
            });
    });

    it('names the fuller subject in the rejection dialog title', async () => {
        api.pending = ['a'];
        renderWithProviders(
            <Queue
                getRejectSubject={(photo) => `${photo.id} · Colón`}
                initialPage={1}
            />
        );
        await screen.findByText('Foto a');

        fireEvent.click(button('Rechazar: a'));

        expect(screen.getByRole('dialog')).toHaveAccessibleName('Rechazar foto de a · Colón');
    });

    describe('an answer nobody could read', () => {
        const UNCERTAIN =
            'La operación se envió, pero no pudimos leer el resultado. Revisá el estado antes de repetirla.';
        const unreadable = () =>
            new ApiContractError({
                path: '/api/v1/admin/photos/a',
                method: 'POST',
                status: 200,
                reason: 'INVALID'
            });

        it('says the result is uncertain and reads the queue again', async () => {
            await openQueue({ pending: ['a', 'b'] });
            api.decide.mockRejectedValue(unreadable());
            const reads = api.list.mock.calls.length;

            fireEvent.click(button('Aprobar: a'));

            expect(await screen.findByText(UNCERTAIN)).toBeInTheDocument();
            expect(screen.queryByText(FAILED)).not.toBeInTheDocument();
            await waitFor(() => expect(api.list.mock.calls.length).toBeGreaterThan(reads));
            expect(api.decide).toHaveBeenCalledTimes(1);
        });

        it('says it next to the reason when rejecting', async () => {
            await openQueue({ pending: ['a', 'b'] });
            api.decide.mockRejectedValue(unreadable());

            const dialog = reject('a', 'Foto borrosa');

            expect(await within(dialog).findByRole('alert')).toHaveTextContent(UNCERTAIN);
            expect(within(dialog).getByLabelText('Motivo')).toHaveValue('Foto borrosa');
        });
    });

    describe('reading the queue', () => {
        it('should show the first load and then the cards with the real total', async () => {
            const read = deferred();
            api.pending = ['a', 'b', 'c'];
            api.list.mockImplementation(async (type, page) => {
                await read.promise;
                return readPage(type, page);
            });
            renderWithProviders(<Queue initialPage={1} />);

            expect(screen.getByRole('heading')).toHaveTextContent('Cargando la cola…');
            expect(screen.queryByText('No hay fotos por revisar')).not.toBeInTheDocument();

            read.release();
            expect(await screen.findByText('3 fotos por revisar')).toBeVisible();
            expect(screen.getAllByRole('listitem')).toHaveLength(PAGE_SIZE);
        });

        it('should offer to retry a failed read and never say that nothing is pending', async () => {
            api.pending = ['a'];
            api.list.mockRejectedValueOnce(new Error('Unavailable'));
            renderWithProviders(<Queue initialPage={1} />);

            const alert = await screen.findByRole('alert');
            expect(alert).toHaveTextContent('No pudimos cargar la cola');
            expect(screen.queryByText('No hay fotos por revisar')).not.toBeInTheDocument();

            fireEvent.click(button('Reintentar'));
            expect(await screen.findByText('Foto a')).toBeVisible();
        });

        it('should keep the page on screen, disabled, while the next one loads', async () => {
            await openQueue({ pending: ['a', 'b', 'c'] });
            const read = deferred();
            api.list.mockImplementation(async (type, page) => {
                await read.promise;
                return readPage(type, page);
            });

            fireEvent.click(button('Siguiente'));

            expect(screen.getByText('Foto a')).toBeVisible();
            expect(screen.getByText('Cargando la página…')).toBeVisible();
            for (const name of ['Aprobar: a', 'Rechazar: a', 'Aprobar: b', 'Rechazar: b'])
                expect(button(name)).toBeDisabled();

            read.release();
            expect(await screen.findByText('Foto c')).toBeVisible();
            expect(button('Aprobar: c')).toBeEnabled();
            expect(screen.queryByText('Cargando la página…')).not.toBeInTheDocument();
        });

        it('should show the first load, not the old cards, when the type changes', async () => {
            await openQueue({ pending: ['a'] });
            api.list.mockImplementation(() => new Promise(() => {}));

            fireEvent.click(button('Cambiar tipo'));

            expect(screen.getByRole('heading')).toHaveTextContent('Cargando la cola…');
            expect(screen.queryByText('Foto a')).not.toBeInTheDocument();
        });
    });

    describe('deciding', () => {
        it('should announce the approval and focus the card that takes the place', async () => {
            await openQueue({ pending: ['a', 'b', 'c'] });

            fireEvent.click(button('Aprobar: a'));

            await waitFor(() => expect(card('b')).toHaveFocus());
            expect(api.decide.mock.calls[0]?.[0]).toEqual({
                item: { id: 'a' },
                decision: 'APPROVED',
                reason: undefined
            });
            expect(screen.getByRole('status')).toHaveTextContent('Foto aprobada');
            expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');
            expect(screen.getByRole('heading')).toHaveTextContent('2 fotos por revisar');
        });

        it('should disable only the card whose decision is in flight', async () => {
            await openQueue({ pending: ['a', 'b'] });
            const decision = deferred();
            api.decide.mockReturnValue(decision.promise);

            fireEvent.click(button('Aprobar: a'));

            expect(button('Aprobar: a')).toBeDisabled();
            expect(button('Rechazar: a')).toBeDisabled();
            expect(button('Aprobar: b')).toBeEnabled();
            expect(button('Rechazar: b')).toBeEnabled();
            await act(async () => decision.release());
        });

        it('should go back a page when the last card of the page is resolved', async () => {
            await openQueue({ pending: ['a', 'b', 'c'], page: 2 });

            fireEvent.click(button('Aprobar: c'));

            await waitFor(() => expect(card('b')).toHaveFocus());
            expect(screen.queryByText('No hay fotos por revisar')).not.toBeInTheDocument();
        });

        it('should focus the title when nothing is left', async () => {
            await openQueue({ pending: ['a'] });

            fireEvent.click(button('Aprobar: a'));

            const title = await screen.findByRole('heading', { name: 'No hay fotos por revisar' });
            await waitFor(() => expect(title).toHaveFocus());
        });

        it('should not take the focus from another card the person moved to', async () => {
            await openQueue({ pending: ['a', 'b', 'c'] });

            fireEvent.click(button('Aprobar: a'));
            button('Rechazar: b').focus();

            await screen.findByText('Foto c');
            expect(button('Rechazar: b')).toHaveFocus();
        });
    });

    describe('rejecting', () => {
        it.each([
            ['empty', ''],
            ['only spaces', '   ']
        ])('should ask for the reason when it is %s', async (_case, reason) => {
            await openQueue({ pending: ['a'] });

            const dialog = reject('a', reason);

            const field = within(dialog).getByLabelText('Motivo');
            expect(dialog).toHaveAccessibleName('Rechazar foto de a');
            expect(field).toHaveAccessibleDescription('Escribí por qué la rechazás');
            expect(field).toHaveFocus();
            await settle();
            expect(api.decide).not.toHaveBeenCalled();
        });

        it('should send the trimmed reason, close and focus the next card', async () => {
            await openQueue({ pending: ['a', 'b'] });

            reject('a', '  Está borrosa ');

            await waitFor(() => expect(card('b')).toHaveFocus());
            expect(api.decide.mock.calls[0]?.[0]).toEqual({
                item: { id: 'a' },
                decision: 'REJECTED',
                reason: 'Está borrosa'
            });
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
            expect(screen.getByRole('status')).toHaveTextContent('Foto rechazada');
        });

        it('should keep the reason when the decision could not be saved', async () => {
            await openQueue({ pending: ['a'] });
            api.decide.mockRejectedValueOnce(refuse({ code: 'INTERNAL_ERROR' }, 500));

            const dialog = reject('a', 'Está borrosa');

            expect(await within(dialog).findByRole('alert')).toHaveTextContent(FAILED);
            expect(within(dialog).getByLabelText('Motivo')).toHaveValue('Está borrosa');

            fireEvent.click(within(dialog).getByRole('button', { name: 'Rechazar' }));
            await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
            expect(api.decide).toHaveBeenCalledTimes(2);
        });

        it('should give the focus back to the button when it is cancelled', async () => {
            await openQueue({ pending: ['a'] });
            fireEvent.click(button('Rechazar: a'));

            fireEvent.click(button('Cancelar'));

            await waitFor(() => expect(button('Rechazar: a')).toHaveFocus());
            await settle();
            expect(api.decide).not.toHaveBeenCalled();
        });
    });

    describe('conflict with another person (AC-F2-1.4)', () => {
        const conflict = refuse(
            {
                code: 'ALREADY_EXISTS',
                reason: MODERATION_ALREADY_RESOLVED_REASON,
                details: { currentState: 'APPROVED' }
            },
            409
        );

        it.each([
            ['approving', () => fireEvent.click(button('Aprobar: a'))],
            ['rejecting', () => reject('a', 'Está borrosa')]
        ])('should say it and refresh the queue when %s', async (_case, decide) => {
            await openQueue({ pending: ['a', 'b'] });
            api.decide.mockImplementationOnce(async () => {
                api.pending = ['b'];
                throw conflict;
            });

            decide();

            await waitFor(() => expect(screen.queryByText('Foto a')).not.toBeInTheDocument());
            expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
            expect(screen.getByRole('status')).toHaveTextContent(CONFLICT);
        });

        it('should not take another 409 for the conflict', async () => {
            await openQueue({ pending: ['a'] });
            api.decide.mockRejectedValueOnce(refuse({ code: 'ALREADY_EXISTS' }, 409));
            const reads = api.list.mock.calls.length;

            fireEvent.click(button('Aprobar: a'));

            await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(FAILED));
            expect(button('Aprobar: a')).toBeEnabled();
            expect(api.list).toHaveBeenCalledTimes(reads);
        });
    });
});
