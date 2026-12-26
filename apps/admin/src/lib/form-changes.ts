/**
 * Tells whether a TanStack form holds something the operator would lose.
 */

/**
 * Compares the values of a form with its defaults. Unlike `form.state.isDirty`,
 * typing something and undoing it by hand does not count as a change.
 *
 * @param input - `form`: the TanStack form.
 * @returns Whether the current values differ from the defaults.
 */
export function hasFormChanges({
    form
}: {
    readonly form: {
        readonly state: { readonly values: unknown };
        readonly options: { readonly defaultValues?: unknown };
    };
}): boolean {
    return JSON.stringify(form.state.values) !== JSON.stringify(form.options.defaultValues);
}
