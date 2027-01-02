import { VerticalEnum } from '@repo/schemas';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GrantTrialDaysDialog } from '@/features/users/components/GrantTrialDaysDialog';
import { fetchApi } from '@/lib/api/client';
import { ApiError } from '@/lib/errors';
import { expectDraftIsGuarded } from '../../helpers/expect-draft-is-guarded';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

function Harness() {
    const [open, setOpen] = useState(true);
    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
            >
                Abrir
            </button>
            <GrantTrialDaysDialog
                userName="Ana Pérez"
                open={open}
                onOpenChange={setOpen}
                userId="11111111-1111-4111-8111-111111111111"
                vertical={VerticalEnum.ACCOMMODATION}
                mode="extend"
                currentEndsAt="2027-01-10T12:00:00.000Z"
                now={new Date('2027-01-01T12:00:00.000Z')}
            />
        </>
    );
}

const reason = () => screen.getByLabelText('Motivo');
const days = () => screen.getByLabelText('Días');
const confirm = () => screen.getByRole('button', { name: 'Confirmar' });
const draft = 'Problema con la carga';

function setup() {
    renderWithProviders(<Harness />);
    return userEvent.setup({ delay: null });
}

describe('GrantTrialDaysDialog with unsaved data', () => {
    beforeEach(() => {
        vi.mocked(fetchApi).mockReset();
        vi.mocked(fetchApi).mockResolvedValue({
            data: {
                data: {
                    previousEndsAt: '2027-01-10T12:00:00.000Z',
                    endsAt: '2027-02-09T12:00:00.000Z',
                    totalDays: 60
                }
            }
        } as Awaited<ReturnType<typeof fetchApi>>);
    });

    it.each([
        0, 366
    ])('lists both errors and focuses days when submitting %i days', async (value) => {
        setup();
        fireEvent.change(days(), { target: { value: String(value) } });
        fireEvent.click(confirm());

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent('Revisá los campos marcados: hay 2 para corregir.');
        expect(alert).toHaveTextContent('Los días tienen que ser un número entero entre 1 y 365.');
        expect(alert).toHaveTextContent('Escribí el motivo (hasta 1000 caracteres).');
        expect(days()).toHaveFocus();
        expect(fetchApi).not.toHaveBeenCalled();
    });

    it('focuses the only missing field with valid days', async () => {
        setup();
        fireEvent.click(confirm());
        expect(await screen.findByRole('alert')).toHaveTextContent('Revisá el campo marcado.');
        expect(reason()).toHaveFocus();
    });

    it('marks both fields from an API 400 and keeps the draft ready to retry', async () => {
        vi.mocked(fetchApi).mockRejectedValueOnce(
            new ApiError('Invalid', {
                status: 400,
                body: {
                    error: {
                        code: 'VALIDATION_ERROR',
                        messageKey: 'validationError.validation.failed',
                        details: [
                            {
                                field: 'days',
                                messageKey: 'validationError.field.tooBig',
                                code: 'TOO_BIG',
                                userFriendlyMessage: 'Days is too high'
                            },
                            {
                                field: 'reason',
                                messageKey: 'validationError.field.tooSmall',
                                code: 'TOO_SMALL'
                            }
                        ]
                    }
                }
            })
        );
        setup();
        fireEvent.change(days(), { target: { value: '45' } });
        fireEvent.change(reason(), { target: { value: draft } });
        fireEvent.click(confirm());

        const alert = await screen.findByRole('alert');
        expect(within(alert).getAllByRole('listitem')).toHaveLength(2);
        expect(days()).toHaveAccessibleDescription('Revisá el valor de este campo.');
        expect(reason()).toHaveAccessibleDescription('El valor es demasiado corto');
        expect(days()).toHaveValue(45);
        expect(reason()).toHaveValue(draft);
        expect(confirm()).toBeEnabled();
        expect(screen.queryByText('Días otorgados')).not.toBeInTheDocument();
    });

    it('shows the conflict inline and leaves the draft editable', async () => {
        vi.mocked(fetchApi).mockRejectedValueOnce(new ApiError('Conflict', { status: 409 }));
        setup();
        fireEvent.change(reason(), { target: { value: draft } });
        fireEvent.click(confirm());

        expect(await screen.findByRole('alert')).toHaveTextContent(
            'La prueba cambió de estado mientras tanto. Recargá la página y probá de nuevo.'
        );
        expect(reason()).toHaveValue(draft);
        expect(confirm()).toBeEnabled();
    });

    it('asks before discarding a reason and opens empty afterwards', async () => {
        const user = setup();
        fireEvent.change(days(), { target: { value: '45' } });
        await user.type(reason(), draft);
        await user.click(
            within(screen.getByRole('dialog')).getByRole('button', { name: 'Cerrar' })
        );
        await user.click(
            within(await screen.findByRole('alertdialog')).getByRole('button', {
                name: 'Seguir editando'
            })
        );
        expect(days()).toHaveValue(45);
        expect(reason()).toHaveValue(draft);
        await expectDraftIsGuarded({
            user,
            field: reason,
            value: 'Problema con la carga',
            cancelName: 'Cancelar'
        });
        expect(fetchApi).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Abrir' }));
        expect(reason()).toHaveValue('');
        expect(days()).toHaveValue(30);
    });

    it('asks when only the days changed', async () => {
        const user = setup();
        await user.clear(days());
        await user.type(days(), '45');
        await expectDraftIsGuarded({ user, field: days, value: 45, cancelName: 'Cancelar' });
    });

    it.each(['cancel', 'escape'])('closes untouched via %s without asking', async (via) => {
        const user = setup();
        if (via === 'escape') await user.keyboard('{Escape}');
        else await user.click(screen.getByRole('button', { name: 'Cancelar' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    });

    it('closes after saving without asking', async () => {
        const user = setup();
        await user.type(reason(), 'Problema con la carga');
        // jsdom does not submit the form from a user-event click (PointerEvent stub).
        fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
        expect(fetchApi).toHaveBeenCalledTimes(1);
        expect(await screen.findByText(/La prueba ahora vence el.*9.*febrero/i)).toBeVisible();
        await user.click(screen.getByRole('button', { name: 'Abrir' }));
        expect(days()).toHaveValue(30);
        expect(reason()).toHaveValue('');
    });
});

it('says whose trial the days are for', () => {
    renderWithProviders(<Harness />);
    expect(screen.getByRole('dialog')).toHaveTextContent('Ana Pérez');
});
