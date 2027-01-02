import es from '@repo/i18n/locales/es/admin-billing.json';
import { VerticalEnum } from '@repo/schemas';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { CreatePlanDialog } from '@/features/billing-plan-catalog/components/CreatePlanDialog';
import { fetchApi } from '@/lib/api/client';
import { ApiError } from '@/lib/errors';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

const copy = es.planCatalogEditor;
const slug = () => screen.getByLabelText(copy.createPlan.slug);
const name = () => screen.getByLabelText(copy.createPlan.name);

function Harness() {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
            >
                {copy.actions.createPlan}
            </button>
            <CreatePlanDialog
                open={open}
                vertical={VerticalEnum.ACCOMMODATION}
                onOpenChange={setOpen}
                onCreated={() => {}}
            />
        </>
    );
}

function setup() {
    renderWithProviders(<Harness />);
    const user = userEvent.setup({ delay: null });
    const open = () => user.click(screen.getByRole('button', { name: copy.actions.createPlan }));
    return { user, open };
}

beforeEach(() => {
    vi.mocked(fetchApi).mockReset();
});

it('announces both missing plan fields and focuses the first one', async () => {
    const { open } = setup();
    await open();
    const save = screen.getByRole('button', { name: copy.createPlan.submit });
    save.focus();
    fireEvent.click(save);
    expect(
        await screen.findByText('Revisá los campos marcados: hay 2 para corregir.')
    ).toBeVisible();
    expect(slug()).toHaveFocus();
    expect(name()).toHaveAttribute('aria-invalid', 'true');
    expect(fetchApi).not.toHaveBeenCalled();
});

it('names a hidden API field and keeps the plan draft available for retry', async () => {
    vi.mocked(fetchApi).mockRejectedValue(
        new ApiError('Invalid', {
            status: 400,
            body: {
                error: {
                    code: 'VALIDATION_ERROR',
                    messageKey: 'validationError.validation.failed',
                    details: [
                        {
                            field: 'hiddenField',
                            messageKey: 'zodError.whatsappLinkReview.reason.min',
                            code: 'TOO_SMALL'
                        }
                    ]
                }
            }
        })
    );
    const { user, open } = setup();
    await open();
    await user.type(slug(), 'new-plan');
    await user.type(name(), 'New plan');
    const save = screen.getByRole('button', { name: copy.createPlan.submit });
    fireEvent.click(save);
    expect(await screen.findByRole('alert')).toHaveTextContent(
        'El dato "hiddenField" (no está en esta pantalla)'
    );
    expect(name()).toHaveValue('New plan');
    expect(save).toBeEnabled();
    expect(fetchApi).toHaveBeenCalledOnce();
});

it('keeps the draft when staying, then resets it after confirmed discard', async () => {
    const { user, open } = setup();
    await open();
    await user.type(name(), 'Draft plan');

    await user.keyboard('{Escape}');
    await user.click(await screen.findByRole('button', { name: 'Seguir editando' }));
    expect(name()).toHaveValue('Draft plan');

    await user.keyboard('{Escape}');
    await user.click(await screen.findByRole('button', { name: 'Descartar y salir' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await open();
    expect(name()).toHaveValue('');
    expect(fetchApi).not.toHaveBeenCalled();
});

it('reopens with defaults after a successful save', async () => {
    vi.mocked(fetchApi).mockResolvedValue({ data: { data: {} }, status: 200 });
    const { user, open } = setup();
    await open();
    await user.type(slug(), 'new-plan');
    await user.type(name(), 'New plan');
    fireEvent.click(screen.getByRole('button', { name: copy.createPlan.submit }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(fetchApi).toHaveBeenCalledOnce();
    await open();
    expect(slug()).toHaveValue('');
    expect(name()).toHaveValue('');
});
