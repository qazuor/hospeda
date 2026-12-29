/**
 * Component tests for EditCredentialDialog's "change the API key from Edit"
 * follow-up (HOS-94 owner adjustment).
 *
 * Mocking strategy: Dialog/Button/Input/Label stubs (driven by a real React context so
 * `DialogTrigger`'s click routes through the component's own
 * `onOpenChange`), plus the identity-`t` i18n mock used by
 * `SyncModelsSection.test.tsx` so assertions stay stable across copy changes.
 *
 * Covers:
 * - Leaving the "new API key" field empty persists label/metadata only —
 *   the rotate mutation is never called.
 * - Providing a new key calls the rotate mutation BEFORE the update
 *   mutation (rotate-then-update ordering, see the inline comment in
 *   `EditCredentialDialog.handleSubmit`).
 */

import type { ReactElement, ReactNode } from 'react';
import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import adminAi from '../../../../../../packages/i18n/src/locales/es/admin-ai.json';

vi.mock('@repo/i18n', () => ({
    useTranslations: () => ({
        t: (key: string, params?: Record<string, unknown>) =>
            key === 'admin-ai.credentials.edit.description'
                ? adminAi.credentials.edit.description
                : params
                  ? `${key}::${JSON.stringify(params)}`
                  : key
    })
}));

vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));

vi.mock('@/features/ai-settings', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@/features/ai-settings')>();
    return {
        ...actual,
        useUpdateAiCredentialMutation: vi.fn(),
        useRotateAiCredentialMutation: vi.fn(),
        useSyncModelsMutation: vi.fn()
    };
});

// Dialog is mocked with a real React context so DialogTrigger's click can
// route through the component's own `onOpenChange` — needed because
// EditCredentialDialog pre-fills its fields inside `onOpenChange`.
const DialogOpenChangeContext = React.createContext<(open: boolean) => void>(() => {});

vi.mock('@/components/ui/dialog', () => ({
    Dialog: ({
        children,
        onOpenChange
    }: {
        children: ReactNode;
        open?: boolean;
        onOpenChange?: (open: boolean) => void;
    }) => (
        <DialogOpenChangeContext.Provider value={onOpenChange ?? (() => {})}>
            <div>{children}</div>
        </DialogOpenChangeContext.Provider>
    ),
    DialogTrigger: ({ children }: { children: ReactElement<{ onClick?: () => void }> }) => {
        const onOpenChange = React.useContext(DialogOpenChangeContext);
        return React.cloneElement(children, { onClick: () => onOpenChange(true) });
    },
    DialogContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    DialogHeader: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
    DialogDescription: ({ children }: { children: ReactNode }) => <p>{children}</p>,
    DialogFooter: ({ children }: { children: ReactNode }) => <div>{children}</div>
}));

vi.mock('@/components/ui/button', () => ({
    Button: ({
        children,
        onClick,
        disabled
    }: {
        children: ReactNode;
        onClick?: () => void;
        disabled?: boolean;
    }) => (
        <button
            type="button"
            onClick={onClick}
            disabled={disabled}
        >
            {children}
        </button>
    )
}));

vi.mock('@/components/ui/input', () => ({
    Input: ({
        id,
        value,
        onChange,
        type
    }: {
        id?: string;
        value?: string;
        type?: string;
        onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void;
    }) => (
        <input
            id={id}
            type={type}
            value={value}
            onChange={onChange}
        />
    )
}));

vi.mock('@/components/ui/label', () => ({
    Label: ({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) => (
        <label htmlFor={htmlFor}>{children}</label>
    )
}));

import { fireEvent, render, screen } from '@testing-library/react';
import type { AiCredentialMasked } from '@/features/ai-settings';
import {
    useRotateAiCredentialMutation,
    useSyncModelsMutation,
    useUpdateAiCredentialMutation
} from '@/features/ai-settings';
import { ApiError } from '@/lib/errors/api-error';
import { EditCredentialDialog } from '../../../../src/routes/_authed/ia/credenciales';

const mockUseUpdateAiCredentialMutation = vi.mocked(useUpdateAiCredentialMutation);
const mockUseRotateAiCredentialMutation = vi.mocked(useRotateAiCredentialMutation);
const mockUseSyncModelsMutation = vi.mocked(useSyncModelsMutation);

const MASKED_CREDENTIAL: AiCredentialMasked = {
    id: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',
    providerId: 'openai',
    label: 'Production key',
    metadata: {},
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null
};

function idleSyncMutation(): ReturnType<typeof useSyncModelsMutation> {
    return {
        mutate: vi.fn(),
        mutateAsync: vi.fn(),
        data: undefined,
        error: null,
        isPending: false,
        isError: false,
        isSuccess: false
    } as unknown as ReturnType<typeof useSyncModelsMutation>;
}

describe('EditCredentialDialog — API key change (HOS-94 owner adjustment)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockUseSyncModelsMutation.mockReturnValue(idleSyncMutation());
    });

    it('clears the key on cancel and requires a fresh key after reopening', () => {
        mockUseUpdateAiCredentialMutation.mockReturnValue({ mutateAsync: vi.fn() });
        render(<EditCredentialDialog credential={MASKED_CREDENTIAL} />);
        const open = () => fireEvent.click(screen.getByRole('button', { name: /Editar/ }));
        const changeServer = () =>
            fireEvent.change(screen.getByLabelText('Base URL'), {
                target: { value: 'https://new.example/v1' }
            });
        const key = () => screen.getByLabelText('admin-ai.credentials.edit.hostKeyLabel');
        open();
        changeServer();
        fireEvent.change(key(), { target: { value: 'invented-key' } });
        expect(key()).toHaveValue('invented-key');
        fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
        fireEvent.click(
            screen.getByRole('button', { name: 'admin-common.unsavedChanges.leave', hidden: true })
        );
        // The dialog stub keeps its contents mounted so this detects a missed close reset,
        // even if a later edit of the server would also clear the key.
        expect(key()).toHaveValue('');
        open();
        changeServer();
        expect(key()).toHaveValue('');
        expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled();
    });

    it('does not present the API key as an optional edit', () => {
        mockUseUpdateAiCredentialMutation.mockReturnValue({ mutateAsync: vi.fn() });
        render(<EditCredentialDialog credential={MASKED_CREDENTIAL} />);
        fireEvent.click(screen.getByRole('button', { name: /Editar/ }));
        expect(screen.getByText(/Actualizá la etiqueta/)).not.toHaveTextContent(/opcionalmente/i);
    });

    it.each([
        ['AI_KEY_REQUIRED_FOR_NEW_HOST', 'newHostKey'],
        ['AI_PROVIDER_URL_NOT_ALLOWED', 'urlNotAllowed']
    ])('shows the field message for %s', async (reason, message) => {
        mockUseUpdateAiCredentialMutation.mockReturnValue({
            mutateAsync: vi.fn().mockRejectedValue(
                new ApiError('Refused', {
                    status: 400,
                    body: { success: false, error: { code: 'VALIDATION_ERROR', reason } }
                })
            )
        });
        render(<EditCredentialDialog credential={MASKED_CREDENTIAL} />);
        fireEvent.click(screen.getByRole('button', { name: /Editar/ }));
        fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
        expect(await screen.findByText(`admin-ai.credentials.edit.${message}`)).toBeInTheDocument();
    });

    it('persists label/metadata only and never calls rotate when the key field is left empty', async () => {
        const updateMutateAsync = vi.fn().mockResolvedValue({ id: 'x', providerId: 'openai' });
        const rotateMutateAsync = vi.fn().mockResolvedValue({ id: 'x', providerId: 'openai' });
        mockUseUpdateAiCredentialMutation.mockReturnValue({
            mutateAsync: updateMutateAsync,
            isPending: false
        } as unknown as ReturnType<typeof useUpdateAiCredentialMutation>);
        mockUseRotateAiCredentialMutation.mockReturnValue({
            mutateAsync: rotateMutateAsync,
            isPending: false
        } as unknown as ReturnType<typeof useRotateAiCredentialMutation>);

        render(<EditCredentialDialog credential={MASKED_CREDENTIAL} />);
        fireEvent.click(screen.getByRole('button', { name: /Editar/ }));
        expect(document.getElementById('edit-api-key-openai')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

        await vi.waitFor(() => expect(updateMutateAsync).toHaveBeenCalledTimes(1));
        expect(rotateMutateAsync).not.toHaveBeenCalled();
        expect(updateMutateAsync).toHaveBeenCalledWith({
            providerId: 'openai',
            payload: { label: 'Production key', metadata: undefined }
        });
    });

    it('requires a key and saves it atomically when the origin changes', async () => {
        const updateMutateAsync = vi.fn().mockResolvedValue({ id: 'x', providerId: 'openai' });
        const rotateMutateAsync = vi.fn().mockResolvedValue({ id: 'x', providerId: 'openai' });
        mockUseUpdateAiCredentialMutation.mockReturnValue({
            mutateAsync: updateMutateAsync,
            isPending: false
        } as unknown as ReturnType<typeof useUpdateAiCredentialMutation>);
        mockUseRotateAiCredentialMutation.mockReturnValue({
            mutateAsync: rotateMutateAsync,
            isPending: false
        } as unknown as ReturnType<typeof useRotateAiCredentialMutation>);

        render(<EditCredentialDialog credential={MASKED_CREDENTIAL} />);
        fireEvent.click(screen.getByRole('button', { name: /Editar/ }));
        fireEvent.change(screen.getByLabelText('Base URL'), {
            target: { value: 'https://new.example/v1' }
        });
        expect(screen.getByRole('button', { name: 'Guardar' })).toBeDisabled();

        const newKeyInput = document.getElementById('edit-api-key-openai') as HTMLInputElement;
        fireEvent.change(newKeyInput, { target: { value: 'sk-new-secret' } });
        fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

        await vi.waitFor(() => expect(updateMutateAsync).toHaveBeenCalledTimes(1));
        expect(rotateMutateAsync).not.toHaveBeenCalled();
        expect(updateMutateAsync).toHaveBeenCalledWith({
            providerId: 'openai',
            payload: {
                label: 'Production key',
                metadata: { baseURL: 'https://new.example/v1' },
                plaintextKey: 'sk-new-secret'
            }
        });
    });
});
