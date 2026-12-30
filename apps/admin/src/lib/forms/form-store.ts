import { useStore } from '@tanstack/react-form';

/**
 * What the panel uses of an entity form, whatever its fields are.
 *
 * It exists so nobody names the types of TanStack Form, whose generics change between major
 * versions: any form made with `useForm` fits here.
 */
export interface AnyEntityForm {
    /** Snapshot of the form. It does not re-render: read values with {@link useFormValues}. */
    readonly state: { readonly values: Record<string, unknown> };
    /** Store the form writes to, closed on purpose: only {@link useFormValues} opens it. */
    readonly store: unknown;
    /** Writes one field. */
    setFieldValue(field: string, value: unknown): void;
    /** Goes back to the initial values. */
    reset(): void;
}

/**
 * Reads the values of a form and re-renders on every change, also the ones made from code.
 *
 * @param input - `form`: the form to read.
 * @returns The current values, by field id.
 */
export function useFormValues({
    form
}: {
    readonly form: Pick<AnyEntityForm, 'store'>;
}): Record<string, unknown> {
    // TYPE-WORKAROUND: the store of the library is invariant in the values of the form, so no
    // type fits every form. This is the only place of the entity form that opens it.
    const store = form.store as Parameters<typeof useStore>[0];
    return useStore(store, (state) => (state as AnyEntityForm['state']).values);
}
