import es from '@repo/i18n/locales/es/admin-common.json';
import integrations from '@repo/i18n/locales/es/admin-integrations.json';
import qr from '@repo/i18n/locales/es/admin-qr-codes.json';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ReactElement, useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ClientCreateDialog } from '@/features/integrations/components/ClientCreateDialog';
import { ClientEditForm } from '@/features/integrations/components/ClientEditForm';
import { RotateCredentialDialog } from '@/features/integrations/components/RotateCredentialDialog';
import type { WireClientListItem } from '@/features/integrations/types';
import { PartnerForm } from '@/features/partners/components/PartnerForm';
import { QrCodeForm } from '@/features/qr-codes/components/QrCodeForm';
import { fetchApi } from '@/lib/api/client';
import { ApiError } from '@/lib/errors';
import { createTestQueryClient } from '../../helpers/create-test-query-client';

vi.unmock('@/hooks/use-translations');
vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/hooks/use-user-permissions', () => ({
    useHasPermission: () => true,
    useUserPermissions: () => []
}));
vi.mock('@/components/shared/UnsavedChangesGuard', async (original) => ({
    ...(await original<typeof import('@/components/shared/UnsavedChangesGuard')>()),
    UnsavedChangesGuard: () => null
}));

const byTestId = (id: string) => screen.getByTestId(id) as HTMLInputElement;
const type = (element: Element, value: string) => fireEvent.change(element, { target: { value } });
const renderWithClient = (ui: ReactElement) =>
    render(<QueryClientProvider client={createTestQueryClient()}>{ui}</QueryClientProvider>);
const serverFailure = () => new ApiError('boom', { status: 500 });
const lastBody = () => vi.mocked(fetchApi).mock.calls.at(-1)?.[0].body;

beforeEach(() => {
    vi.mocked(fetchApi).mockReset();
});

describe('integration client creation', () => {
    const onCreated = vi.fn();
    function Harness() {
        const [open, setOpen] = useState(true);
        return (
            <>
                <button
                    type="button"
                    onClick={() => setOpen(true)}
                >
                    abrir
                </button>
                <ClientCreateDialog
                    open={open}
                    onOpenChange={setOpen}
                    onCreated={onCreated}
                />
            </>
        );
    }
    const save = () => fireEvent.click(byTestId('integration-create-submit'));
    const fill = () => {
        type(byTestId('integration-slug'), ' crm ');
        type(byTestId('integration-name'), 'CRM');
    };

    it('announces the invalid fields and focuses the first one', async () => {
        renderWithClient(<Harness />);
        save();
        expect(await screen.findByText(/hay 2 para corregir/)).toBeVisible();
        expect(byTestId('integration-slug')).toHaveFocus();
        expect(byTestId('integration-name')).toHaveAttribute('aria-invalid', 'true');
        expect(fetchApi).not.toHaveBeenCalled();
    });

    it('keeps the draft on a server failure, then sends the exact body', async () => {
        vi.mocked(fetchApi).mockRejectedValueOnce(serverFailure());
        renderWithClient(<Harness />);
        fill();
        save();
        expect(await screen.findByRole('alert')).toHaveTextContent(integrations.form.createError);
        expect(byTestId('integration-name').value).toBe('CRM');
        vi.mocked(fetchApi).mockResolvedValue({
            data: { data: { client: {}, apiKey: 'k' } },
            status: 201
        });
        save();
        await waitFor(() =>
            expect(onCreated).toHaveBeenCalledWith({ title: 'created', apiKey: 'k' })
        );
        expect(lastBody()).toMatchObject({ slug: 'crm', name: 'CRM', webhookUrl: null });
    });

    it('asks before discarding and reopens empty', async () => {
        renderWithClient(<Harness />);
        fill();
        fireEvent.keyDown(byTestId('integration-name'), { key: 'Escape' });
        fireEvent.click(await screen.findByText(es.unsavedChanges.leave));
        await waitFor(() => expect(screen.queryByTestId('integration-name')).toBeNull());
        fireEvent.click(screen.getByText('abrir'));
        expect(byTestId('integration-name').value).toBe('');
    });
});

describe('integration client edit', () => {
    const client = {
        id: 'c1',
        name: 'CRM',
        webhookUrl: null,
        eventTypes: [],
        scopes: [],
        active: true
    } as unknown as WireClientListItem;
    const save = () => fireEvent.click(byTestId('integration-edit-save'));

    it('marks a bad URL, then keeps the draft on a server failure', async () => {
        renderWithClient(<ClientEditForm client={client} />);
        type(byTestId('integration-edit-webhook'), 'nope');
        save();
        expect(await screen.findByText('Revisá el campo marcado.')).toBeVisible();
        expect(byTestId('integration-edit-webhook')).toHaveFocus();
        expect(fetchApi).not.toHaveBeenCalled();

        vi.mocked(fetchApi).mockRejectedValue(serverFailure());
        type(byTestId('integration-edit-webhook'), 'https://crm.example.test/hook');
        save();
        expect(await screen.findByRole('alert')).toHaveTextContent(integrations.detail.saveError);
        expect(byTestId('integration-edit-webhook').value).toBe('https://crm.example.test/hook');
        expect(lastBody()).toEqual({
            name: 'CRM',
            webhookUrl: 'https://crm.example.test/hook',
            eventTypes: [],
            active: true
        });
    });
});

describe('credential rotation', () => {
    const onRevealed = vi.fn();
    const onOpenChange = vi.fn();
    const setup = () =>
        renderWithClient(
            <RotateCredentialDialog
                clientName="CRM"
                clientId="c1"
                kind="key"
                onOpenChange={onOpenChange}
                onRevealed={onRevealed}
            />
        );
    const save = () => fireEvent.click(byTestId('integration-rotate-confirm'));

    it('refuses a grace period out of range with the screen text', async () => {
        setup();
        type(byTestId('integration-grace-hours'), '500');
        save();
        expect(await screen.findByText('Revisá el campo marcado.')).toBeVisible();
        expect(byTestId('integration-grace-hours')).toHaveFocus();
        expect(byTestId('integration-grace-hours')).toHaveAccessibleDescription(
            integrations.rotate.invalid
        );
        expect(fetchApi).not.toHaveBeenCalled();
    });

    it('stays open with the draft on failure and sends the number', async () => {
        vi.mocked(fetchApi).mockRejectedValue(serverFailure());
        setup();
        type(byTestId('integration-grace-hours'), '12');
        save();
        expect(await screen.findByRole('alert')).toHaveTextContent(integrations.common.actionError);
        expect(byTestId('integration-grace-hours').value).toBe('12');
        expect(onOpenChange).not.toHaveBeenCalled();
        expect(lastBody()).toEqual({ graceHours: 12 });
    });

    it('asks before discarding', async () => {
        setup();
        type(byTestId('integration-grace-hours'), '12');
        fireEvent.keyDown(byTestId('integration-grace-hours'), { key: 'Escape' });
        fireEvent.click(await screen.findByText(es.unsavedChanges.stay));
        expect(byTestId('integration-grace-hours').value).toBe('12');
        expect(onOpenChange).not.toHaveBeenCalled();
    });
});

describe('partner form', () => {
    const save = () => fireEvent.click(screen.getByRole('button', { name: 'Crear partner' }));

    it('lists every missing field and focuses the first one', async () => {
        const onSubmit = vi.fn();
        renderWithClient(
            <PartnerForm
                withClaimEmail
                submitLabel="Crear partner"
                onSubmit={onSubmit}
            />
        );
        save();
        expect(await screen.findByText(/hay 4 para corregir/)).toBeVisible();
        expect(screen.getByRole('textbox', { name: /^Nombre/ })).toHaveFocus();
        expect(screen.getByRole('textbox', { name: /^Slug/ })).toHaveAccessibleDescription(
            'El slug es requerido'
        );
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it('marks the field the API names and keeps the draft', async () => {
        const onSubmit = vi.fn().mockRejectedValue(
            new ApiError('Invalid', {
                status: 400,
                body: {
                    error: {
                        code: 'VALIDATION_ERROR',
                        messageKey: 'validationError.validation.failed',
                        details: [
                            {
                                field: 'websiteUrl',
                                messageKey: 'zodError.partner.websiteUrl.invalid',
                                code: 'INVALID_STRING'
                            }
                        ]
                    }
                }
            })
        );
        renderWithClient(
            <PartnerForm
                submitLabel="Crear partner"
                initialData={{
                    name: 'Uno',
                    slug: 'uno',
                    typeId: 'f2336000-0000-4000-8000-000000000020'
                }}
                onSubmit={onSubmit}
            />
        );
        save();
        const url = screen.getByLabelText('Sitio web');
        await waitFor(() => expect(url).toHaveAttribute('aria-invalid', 'true'));
        expect(screen.getByRole('textbox', { name: /^Nombre/ })).toHaveValue('Uno');
    });
});

describe('QR code form', () => {
    const save = () => fireEvent.click(screen.getByRole('button', { name: /Guardar/ }));
    const label = () => document.querySelector('[name="label"]') as HTMLInputElement;
    const url = () => document.querySelector('[name="targetUrl"]') as HTMLInputElement;

    it('says which field is missing with its own copy', async () => {
        const onSubmit = vi.fn();
        renderWithClient(
            <QrCodeForm
                mode="create"
                onSubmit={onSubmit}
                onCancel={vi.fn()}
            />
        );
        save();
        expect(await screen.findByRole('alert')).toHaveTextContent(qr.messages.requiredLabel);
        expect(label()).toHaveFocus();
        type(label(), 'Cartel');
        save();
        await waitFor(() => expect(url()).toHaveAttribute('aria-invalid', 'true'));
        expect(screen.getByRole('alert')).toHaveTextContent(qr.messages.requiredTargetUrl);
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it('explains a code outside the QR alphabet next to its field', async () => {
        const onSubmit = vi.fn();
        const { container } = renderWithClient(
            <QrCodeForm
                mode="create"
                onSubmit={onSubmit}
                onCancel={vi.fn()}
            />
        );
        type(label(), 'Cartel');
        type(url(), 'https://hospeda.com.ar/es/');
        const slug = container.querySelector('input[name="slug"]') as HTMLInputElement;
        type(slug, 'no-valido');
        save();

        const alert = await screen.findByRole('alert');
        expect(alert).toHaveTextContent(qr.messages.invalid);
        expect(alert).toHaveTextContent(qr.messages.fieldInvalid);
        expect(slug).toHaveAttribute('aria-invalid', 'true');
        expect(onSubmit).not.toHaveBeenCalled();
    });

    it('keeps the draft and shows the screen text when saving fails', async () => {
        renderWithClient(
            <QrCodeForm
                mode="create"
                onSubmit={vi.fn().mockRejectedValue(serverFailure())}
                onCancel={vi.fn()}
            />
        );
        type(label(), 'Cartel');
        type(url(), 'https://hospeda.com.ar/es/');
        save();
        expect(await screen.findByRole('alert')).toHaveTextContent(qr.messages.createError);
        expect(url().value).toBe('https://hospeda.com.ar/es/');
    });
});
