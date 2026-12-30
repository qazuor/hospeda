/**
 * Puts errors on the fields of a form a screen builds by itself, to see how it shows them.
 *
 * A screen without validators of its own has no other way to reach that state in a test:
 *
 * ```ts
 * vi.mock('@tanstack/react-form', async (importActual) => {
 *     const { captureForms } = await import('../helpers/captured-form');
 *     return captureForms({ library: await importActual() });
 * });
 * ```
 */
import { act } from '@testing-library/react';

type FormLibrary = typeof import('@tanstack/react-form');

interface FieldMeta {
    readonly errorMap?: Readonly<Record<string, unknown>>;
}

/** The part of a form that writes the state of a field. */
interface CapturedForm {
    setFieldMeta(field: string, update: (meta: FieldMeta) => FieldMeta): void;
}

let captured: CapturedForm | null = null;

/** The library, with a `useForm` that remembers the last form it made. */
export function captureForms({ library }: { readonly library: FormLibrary }): FormLibrary {
    const useForm = ((options: Parameters<FormLibrary['useForm']>[0]) => {
        const form = library.useForm(options);
        captured = form as unknown as CapturedForm;
        return form;
    }) as FormLibrary['useForm'];
    return { ...library, useForm };
}

/**
 * Leaves a touched field with one error, or with two when `onBlur` is given.
 *
 * @throws {Error} When no form was mounted.
 */
export function setFieldErrors({
    field,
    onChange,
    onBlur
}: {
    readonly field: string;
    readonly onChange: unknown;
    readonly onBlur?: unknown;
}): void {
    const form = captured;
    if (!form) throw new Error('No form was mounted');
    act(() => {
        form.setFieldMeta(field, (meta) => ({
            ...meta,
            isTouched: true,
            errorMap: { ...meta.errorMap, onChange, ...(onBlur ? { onBlur } : {}) }
        }));
    });
}
