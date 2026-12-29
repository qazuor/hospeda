import { VerticalEnum } from '@repo/schemas';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GrantTrialDaysDialog } from '@/features/users/components/GrantTrialDaysDialog';
import { fetchApi } from '@/lib/api/client';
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

    it('asks before discarding a reason and opens empty afterwards', async () => {
        const user = setup();
        await user.type(reason(), 'Problema con la carga');
        await expectDraftIsGuarded({
            user,
            field: reason,
            value: 'Problema con la carga',
            cancelName: 'Cancelar'
        });
        expect(fetchApi).not.toHaveBeenCalled();
        await user.click(screen.getByRole('button', { name: 'Abrir' }));
        expect(reason()).toHaveValue('');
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
    });
});
