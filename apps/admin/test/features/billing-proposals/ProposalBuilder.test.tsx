import {
    type CommercialProposalDetail,
    type CommercialProposalOptions,
    VerticalEnum
} from '@repo/schemas';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { ProposalBuilder } from '@/features/billing-proposals/components/builder/ProposalBuilder';
import { ApiError } from '@/lib/errors';
import { renderWithProviders } from '../../helpers/render-with-providers';

vi.unmock('@/hooks/use-translations');
const mocks = vi.hoisted(() => ({
    create: vi.fn(),
    issue: vi.fn(),
    save: vi.fn(),
    link: vi.fn(),
    discard: vi.fn(),
    navigate: vi.fn(),
    reload: vi.fn(),
    optionsRead: vi.fn(),
    optionsRetry: vi.fn(),
    catalogState: 'ready' as 'ready' | 'loading' | 'error',
    detail: undefined as unknown,
    dirty: (): boolean => false,
    saving: (): boolean => false
}));
vi.mock('@tanstack/react-router', async (load) => ({
    ...(await load<object>()),
    useNavigate: () => mocks.navigate
}));
vi.mock('@/features/billing-proposals/hooks/use-proposal-mutations', () => ({
    useIssueProposal: () => ({ mutateAsync: mocks.issue })
}));
vi.mock('@/components/shared/UnsavedChangesGuard', () => ({
    UnsavedChangesGuard: (props: { isDirty: () => boolean; isSaving: () => boolean }) => {
        mocks.dirty = props.isDirty;
        mocks.saving = props.isSaving;
        return null;
    }
}));
vi.mock('@/hooks/use-platform-setting', () => ({
    usePlatformSetting: () => ({
        data: {
            row: {
                value: {
                    validityDays: 30,
                    conditions: { es: 'Condiciones', en: 'Terms', pt: 'Termos' }
                }
            }
        }
    })
}));
vi.mock('@/components/entity-form/fields/entity-selects/UserSelectField', () => ({
    UserSelectField: ({ onChange }: { onChange: (value: string) => void }) => (
        <button
            type="button"
            onClick={() => onChange(ID)}
        >
            Link account
        </button>
    )
}));
const ID = '11111111-1111-4111-8111-111111111111';
const options: CommercialProposalOptions = {
    verticals: [
        {
            vertical: VerticalEnum.PARTNER,
            plans: [
                {
                    planId: ID,
                    planVersionId: ID,
                    name: 'Partner',
                    inheritsTouristVip: false,
                    entitlements: [],
                    limits: []
                }
            ],
            entitlements: [],
            limits: [],
            complements: []
        }
    ],
    cardAmountBounds: { floorMinor: 1, ceilingMinor: 99999999 }
};
vi.mock('@/features/billing-proposals/hooks', () => ({
    useCreateProposal: () => ({ mutateAsync: mocks.create }),
    useSaveProposalDraft: () => ({ mutateAsync: mocks.save }),
    useLinkProposalAccount: () => ({ mutateAsync: mocks.link }),
    useDiscardProposalDraft: () => ({ mutateAsync: mocks.discard }),
    useProposalOptions: (input: { locale: string }) => {
        mocks.optionsRead(input);
        if (input.locale === 'en' && mocks.catalogState !== 'ready')
            return {
                data: undefined,
                isPending: mocks.catalogState === 'loading',
                isError: mocks.catalogState === 'error',
                refetch: mocks.optionsRetry
            };
        return { data: options };
    },
    useProposalDetail: () => ({ data: mocks.detail, refetch: mocks.reload })
}));
const detail: CommercialProposalDetail = {
    defaultEmail: null,
    id: ID,
    number: 42,
    status: 'DRAFT',
    showsOutcome: null,
    linkedUserId: null,
    outcome: null,
    outcomeVersionNumber: null,
    outcomeNote: null,
    outcomeAt: null,
    outcomeByName: null,
    erasedAt: null,
    createdAt: new Date('2026-12-01T00:00:00.000Z'),
    updatedAt: new Date('2026-12-01T00:00:00.000Z'),
    warnings: [],
    draftLineBases: [{ planVersionId: ID, entitlements: [], limits: [] }],
    versions: [
        {
            id: ID,
            versionNumber: 1,
            status: 'DRAFT',
            locale: 'es',
            recipientName: 'Ana',
            recipientEmail: 'ana@example.test',
            recipientCompany: null,
            content: {
                schemaVersion: 1,
                lines: [
                    {
                        vertical: VerticalEnum.PARTNER,
                        planId: ID,
                        planVersionId: ID,
                        planName: 'Partner',
                        adjusted: false,
                        entitlements: [],
                        limits: [],
                        complements: []
                    }
                ],
                items: ['Support']
            },
            amountMinor: 10000,
            currency: 'ARS',
            cycle: 'monthly',
            paymentMethod: 'MANUAL',
            validityDays: 15,
            conditionsText: 'Old terms',
            validUntil: null,
            issuedAt: null,
            issuedByName: null,
            createdByName: null,
            updatedAt: new Date('2026-12-01T00:00:00.000Z'),
            document: null,
            sends: []
        }
    ]
};
const user = userEvent.setup({ delay: null });
it.each([
    false,
    true
])('does not report its own locale save as remote, including link failure (%s)', async (linkFails) => {
    mocks.detail = detail;
    let finish!: () => void;
    mocks.link.mockImplementation(
        () =>
            new Promise<void>((resolve, reject) => {
                finish = () => (linkFails ? reject(new Error('Link unavailable')) : resolve());
            })
    );
    const view = renderWithProviders(<ProposalBuilder id={ID} />);
    await user.click(screen.getByRole('combobox', { name: 'Idioma' }));
    await user.click(screen.getByRole('option', { name: 'EN' }));
    await user.click(screen.getByText('Link account'));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar borrador' }));
    await waitFor(() => expect(mocks.link).toHaveBeenCalledOnce());
    mocks.detail = {
        ...detail,
        versions: detail.versions.map((version) => ({
            ...version,
            locale: 'en',
            updatedAt: new Date('2026-12-02')
        }))
    };
    view.rerender(<ProposalBuilder id={ID} />);
    expect(screen.queryByText(/otra pestaña/)).not.toBeInTheDocument();
    await act(async () => finish());
    expect(screen.queryByText(/otra pestaña/)).not.toBeInTheDocument();
    if (linkFails) {
        expect(screen.getByRole('alert')).toBeInTheDocument();
        expect(mocks.dirty()).toBe(true);
    }
});
const submit = async () => {
    await act(async () => {
        fireEvent.submit(
            (screen.getByRole('button', { name: 'Guardar borrador' }) as HTMLButtonElement)
                .form as HTMLFormElement
        );
    });
};
beforeEach(() => {
    vi.clearAllMocks();
    mocks.detail = undefined;
    mocks.issue.mockResolvedValue({ id: ID, number: 42, versionNumber: 1 });
    mocks.catalogState = 'ready';
    mocks.create.mockResolvedValue({
        id: ID,
        number: 42,
        versionNumber: 1,
        updatedAt: '2026-12-02T00:00:00.000Z'
    });
    mocks.save.mockResolvedValue({
        id: ID,
        number: 42,
        versionNumber: 1,
        updatedAt: '2026-12-02T00:00:00.000Z'
    });
    mocks.link.mockResolvedValue({ id: ID });
    mocks.reload.mockResolvedValue({ data: detail });
});
it('saves dirty edits before issuing with the new timestamp and leaves without a dirty prompt', async () => {
    mocks.detail = detail;
    renderWithProviders(<ProposalBuilder id={ID} />);
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Changed' } });
    await user.click(screen.getByRole('button', { name: 'Emitir' }));
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() =>
        expect(mocks.issue).toHaveBeenCalledWith({
            id: ID,
            body: { expectedUpdatedAt: '2026-12-02T00:00:00.000Z' }
        })
    );
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.navigate).toHaveBeenCalledWith({
        to: '/clientes/propuestas/$id',
        params: { id: ID }
    });
    expect(mocks.dirty()).toBe(false);
});
it('starts a new proposal with a removable unselected Partner and the configured validity', async () => {
    renderWithProviders(<ProposalBuilder />);
    expect(screen.getByLabelText('Validez en días')).toHaveValue(30);
    expect(screen.getByText('Sugerida')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Plan base' })).toHaveTextContent('Elegí un plan');
    expect(screen.getByRole('button', { name: 'Guardar borrador' })).toBeDisabled();
    expect(screen.getByText(/Elegí un plan para cada línea/)).toBeInTheDocument();
});
it('edits a saved draft without adding a suggestion and advances the concurrency token', async () => {
    mocks.detail = detail;
    renderWithProviders(<ProposalBuilder id={ID} />);
    expect(screen.getByLabelText('Validez en días')).toHaveValue(15);
    expect(screen.getByRole('button', { name: 'Guardar borrador' })).toBeEnabled();
    await user.click(screen.getByText('Link account'));
    await submit();
    expect(mocks.save).toHaveBeenLastCalledWith({
        id: ID,
        body: expect.objectContaining({ expectedUpdatedAt: '2026-12-01T00:00:00.000Z' })
    });
    expect(mocks.save.mock.calls[0]?.[0].body).not.toHaveProperty('linkedUserId');
    expect(mocks.link).toHaveBeenCalledWith({ id: ID, body: { userId: ID } });
    await submit();
    expect(mocks.save).toHaveBeenLastCalledWith({
        id: ID,
        body: expect.objectContaining({ expectedUpdatedAt: '2026-12-02T00:00:00.000Z' })
    });
    expect(mocks.link).toHaveBeenCalledTimes(1);
    expect(mocks.dirty()).toBe(false);
});
it.each([
    true,
    false
])('creates version one with optional account linkage (%s) and navigates without a dirty warning', async (linked) => {
    renderWithProviders(<ProposalBuilder />);
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Ana' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'new@example.test' } });
    await user.click(screen.getByRole('combobox', { name: 'Plan base' }));
    await user.click(screen.getByRole('option', { name: 'Partner' }));
    fireEvent.change(screen.getByLabelText(/Total/), { target: { value: '100' } });
    if (linked) await user.click(screen.getByText('Link account'));
    await submit();
    expect(mocks.create).toHaveBeenCalledWith({
        body: expect.objectContaining({
            recipientEmail: 'new@example.test',
            validityDays: 30
        })
    });
    if (linked) expect(mocks.create.mock.calls[0]?.[0].body.linkedUserId).toBe(ID);
    else expect(mocks.create.mock.calls[0]?.[0].body).not.toHaveProperty('linkedUserId');
    expect(mocks.link).not.toHaveBeenCalled();
    expect(mocks.navigate).toHaveBeenCalledWith({
        to: '/clientes/propuestas/$id/edit',
        params: { id: ID }
    });
    expect(mocks.dirty()).toBe(false);
});
it('requests options in the newly chosen language', async () => {
    renderWithProviders(<ProposalBuilder />);
    await user.click(screen.getByRole('combobox', { name: 'Idioma' }));
    await user.click(screen.getByRole('option', { name: 'EN' }));
    expect(mocks.optionsRead).toHaveBeenCalledWith({ locale: 'en' });
});
it.each([
    'locale',
    'issued'
] as const)('preserves local edits when a background refetch changes %s', async (change) => {
    mocks.detail = detail;
    const view = renderWithProviders(<ProposalBuilder id={ID} />);
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Local edit' } });
    const original = screen.getByLabelText('Nombre');
    mocks.catalogState = 'loading';
    mocks.detail = {
        ...detail,
        versions: detail.versions.map((version) => ({
            ...version,
            ...(change === 'locale' ? { locale: 'en' } : { status: 'ISSUED' })
        }))
    };
    view.rerender(<ProposalBuilder id={ID} />);
    expect(screen.getByLabelText('Nombre')).toBe(original);
    expect(original).toHaveValue('Local edit');
    expect(screen.getByRole('alert')).toHaveTextContent('El borrador cambió en otra pestaña');
    expect(mocks.dirty()).toBe(true);
    if (change === 'issued')
        expect(screen.getByRole('button', { name: 'Guardar borrador' })).toBeDisabled();
});
it('requires confirmation before discarding a saved draft', async () => {
    mocks.detail = detail;
    renderWithProviders(<ProposalBuilder id={ID} />);
    const opener = screen.getByRole('button', { name: 'Descartar borrador' });
    await user.click(opener);
    expect(mocks.discard).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(opener).toHaveFocus());
    await user.click(opener);
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Se va a borrar la propuesta entera');
    await user.click(screen.getByRole('button', { name: 'Borrar propuesta' }));
    expect(mocks.discard).toHaveBeenCalledWith({ id: ID });
    expect(mocks.navigate).toHaveBeenCalledWith({ to: '/clientes/propuestas' });
});
it.each([
    'loading',
    'error'
] as const)('explains unavailable language options (%s) without blaming the plan', async (state) => {
    mocks.detail = detail;
    mocks.catalogState = state;
    renderWithProviders(<ProposalBuilder id={ID} />);
    await user.click(screen.getByRole('combobox', { name: 'Idioma' }));
    await user.click(screen.getByRole('option', { name: 'EN' }));
    expect(screen.getByRole('button', { name: 'Guardar borrador' })).toBeDisabled();
    expect(screen.queryByText(/Elegí un plan para cada línea/)).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
        state === 'loading' ? 'Cargando las opciones' : 'No pudimos cargar las opciones'
    );
    if (state === 'error') {
        await user.click(screen.getByRole('button', { name: 'Reintentar' }));
        expect(mocks.optionsRetry).toHaveBeenCalledTimes(1);
    }
});
it('explains that discarding a later draft preserves issued versions', async () => {
    mocks.detail = {
        ...detail,
        versions: [
            ...detail.versions,
            { ...detail.versions[0], status: 'ISSUED', versionNumber: 0 }
        ]
    };
    renderWithProviders(<ProposalBuilder id={ID} />);
    await user.click(screen.getByRole('button', { name: 'Descartar borrador' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent(
        'Las versiones emitidas se conservan'
    );
    await user.click(screen.getByRole('button', { name: 'Borrar borrador' }));
    expect(mocks.discard).toHaveBeenCalledWith({ id: ID });
});
it('keeps unsaved text after conflict until reloading is confirmed', async () => {
    mocks.detail = detail;
    mocks.reload.mockResolvedValue({
        data: {
            ...detail,
            versions: detail.versions.map((version) => ({
                ...version,
                updatedAt: new Date('2026-12-03T00:00:00.000Z')
            }))
        }
    });
    mocks.save.mockRejectedValueOnce(
        new ApiError('conflict', {
            status: 409,
            body: { error: { reason: 'PROPOSAL_DRAFT_CHANGED' } }
        })
    );
    renderWithProviders(<ProposalBuilder id={ID} />);
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Local edit' } });
    expect(mocks.dirty()).toBe(true);
    await submit();
    await user.click(screen.getByRole('button', { name: 'Recargar borrador' }));
    expect(screen.getByLabelText('Nombre')).toHaveValue('Local edit');
    expect(mocks.reload).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(screen.getByLabelText('Nombre')).toHaveValue('Ana'));
    await submit();
    expect(mocks.save).toHaveBeenLastCalledWith({
        id: ID,
        body: expect.objectContaining({ expectedUpdatedAt: '2026-12-03T00:00:00.000Z' })
    });
});
it('retries account linkage using the token already returned by the saved draft', async () => {
    mocks.detail = detail;
    mocks.link.mockRejectedValueOnce(new Error('network'));
    renderWithProviders(<ProposalBuilder id={ID} />);
    await user.click(screen.getByText('Link account'));
    await submit();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(mocks.dirty()).toBe(true);
    await submit();
    expect(mocks.save).toHaveBeenLastCalledWith({
        id: ID,
        body: expect.objectContaining({ expectedUpdatedAt: '2026-12-02T00:00:00.000Z' })
    });
    expect(mocks.link).toHaveBeenCalledTimes(2);
    expect(mocks.dirty()).toBe(false);
});
it('suspends the dirty guard while saving and restores it after failure', async () => {
    mocks.detail = detail;
    let reject!: (error: Error) => void;
    mocks.save.mockReturnValueOnce(
        new Promise((_resolve, fail) => {
            reject = fail;
        })
    );
    renderWithProviders(<ProposalBuilder id={ID} />);
    fireEvent.change(screen.getByLabelText('Nombre'), { target: { value: 'Local edit' } });
    expect(mocks.saving()).toBe(false);
    await submit();
    expect(mocks.dirty()).toBe(true);
    expect(mocks.saving()).toBe(true);
    await act(async () => {
        reject(new Error('network'));
    });
    await waitFor(() => expect(mocks.saving()).toBe(false));
    expect(mocks.dirty()).toBe(true);
});
it('associates a server path with its field and focuses the error', async () => {
    mocks.detail = detail;
    mocks.save.mockRejectedValue(
        new ApiError('invalid', {
            status: 400,
            body: {
                error: { reason: 'PROPOSAL_TEXT_NOT_PRINTABLE', details: { path: 'recipientName' } }
            }
        })
    );
    renderWithProviders(<ProposalBuilder id={ID} />);
    await submit();
    await waitFor(() =>
        expect(screen.getByLabelText('Nombre')).toHaveAttribute('aria-invalid', 'true')
    );
    expect(screen.getByLabelText('Nombre')).toHaveFocus();
    expect(mocks.dirty()).toBe(false);
});
