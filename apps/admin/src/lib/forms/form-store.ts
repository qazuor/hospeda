import { useSelector } from '@tanstack/react-form';

interface FormValuesSnapshot {
    readonly values: Record<string, unknown>;
}

interface FormValuesStore {
    get(): FormValuesSnapshot;
    subscribe(listener: (snapshot: FormValuesSnapshot) => void): { unsubscribe(): void };
}

/**
 * What the panel uses of an entity form, whatever its fields are.
 *
 * It exists so nobody names the types of TanStack Form, whose generics change between major
 * versions: any form made with `useForm` fits here.
 */
export interface AnyEntityForm {
    /** Snapshot of the form. It does not re-render: read values with {@link useFormValues}. */
    readonly state: { readonly values: Record<string, unknown> };
    /** Read-only view of the store the form writes to. */
    readonly store: FormValuesStore;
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
    return useSelector(form.store, (state) => state.values);
}
