import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { ApiContractError, ApiError } from '@/lib/errors';
import { SubmitNotice, useAppForm } from '@/lib/forms';

const GENERIC = 'Revisá el valor de este campo.';

const { catalog } = vi.hoisted(() => ({
    catalog: {
        'admin-entities.formErrors.invalidValue': 'Revisá el valor de este campo.',
        'known.key': 'Mensaje traducido',
        'error.form.save-failed': 'No se pudo guardar.',
        'common.apiError.ADDON_LISTING_SOFT_DELETED': 'La ficha fue eliminada.',
        'admin-common.toastErrors.api.contractWrite': 'Puede haberse guardado igual.',
        'namespace.key': { nested: 'x' }
    } as Record<string, unknown>
}));

vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({
        t: (key: string) => catalog[key] ?? `[MISSING: ${key}]`
    })
}));

function Harness({
    schema,
    onSave = vi.fn()
}: {
    readonly schema: z.ZodType<unknown, { value: string }>;
    readonly onSave?: () => Promise<void>;
}) {
    const { form, formProps, noticeProps } = useAppForm({
        schema,
        defaultValues: { value: '' },
        onSave
    });
    return (
        <form {...formProps}>
            <SubmitNotice {...noticeProps} />
            <form.Field name="value">
                {(field) => (
                    <input
                        aria-label="Valor"
                        name={field.name}
                        value={field.state.value}
                        onChange={(event) => field.handleChange(event.target.value)}
                    />
                )}
            </form.Field>
            <button type="submit">Guardar</button>
        </form>
    );
}

const rejecting = (message?: string) =>
    z.object({
        value: message === undefined ? z.string().min(1) : z.string().refine(() => false, message)
    });

describe('useAppForm messages', () => {
    it.each([
        ['a translated key', 'known.key', 'Mensaje traducido'],
        [
            'literal prose',
            'El aviso no puede ser menor que 60 días',
            'El aviso no puede ser menor que 60 días'
        ],
        ['a literal sentence with a final dot', 'Falta el plazo.', 'Falta el plazo.'],
        ['an untranslated key', 'zodError.unknown.thing', GENERIC],
        ['a key that resolves to a namespace', 'namespace.key', GENERIC],
        ['the English prose of Zod', undefined, GENERIC],
        ['the English note of a shared schema', 'Expected YYYY-MM', GENERIC]
    ])('shows %s', async (_name, message, expected) => {
        render(<Harness schema={rejecting(message)} />);
        fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

        expect(await screen.findByRole('alert')).toHaveTextContent(expected);
    });

    it.each([
        [
            'the translated reason of a refusal',
            new ApiError('raw English text', {
                status: 422,
                body: {
                    success: false,
                    error: {
                        code: 'VALIDATION_ERROR',
                        message: 'raw English text',
                        reason: 'ADDON_LISTING_SOFT_DELETED'
                    }
                }
            }),
            'La ficha fue eliminada.'
        ],
        [
            'that an unreadable answer may have been saved',
            new ApiContractError({
                path: '/api/v1/admin/x',
                method: 'POST',
                status: 200,
                reason: 'EMPTY'
            }),
            'Puede haberse guardado igual.'
        ],
        [
            'the generic text when there is no reason',
            new ApiError('raw English text', { status: 500 }),
            'No se pudo guardar.'
        ]
    ])('a failed save shows %s', async (_name, error, expected) => {
        render(
            <Harness
                schema={z.object({ value: z.string() })}
                onSave={() => Promise.reject(error)}
            />
        );
        fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));

        const notice = await screen.findByRole('alert');
        expect(notice).toHaveTextContent(expected);
        expect(notice).not.toHaveTextContent('raw English text');
    });
});
