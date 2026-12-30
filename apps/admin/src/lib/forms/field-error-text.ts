/**
 * Finds the first readable message among the errors of a field.
 *
 * A validator can answer with a text, a Zod issue (`{ message }`) or a list of either, so an
 * error is never safe to print as it comes: an issue would read "[object Object]".
 *
 * @param input - `errors`: what the field reports, usually `field.state.meta.errors`.
 * @returns The message, or `undefined` when there is nothing to read.
 *
 * @example
 * ```ts
 * fieldErrorText({ errors: [undefined, [{ message: 'Required' }]] }); // 'Required'
 * fieldErrorText({ errors: [] }); // undefined
 * ```
 */
export function fieldErrorText({ errors }: { readonly errors: unknown }): string | undefined {
    if (typeof errors === 'string') return errors.trim() === '' ? undefined : errors;
    if (Array.isArray(errors)) {
        for (const error of errors) {
            const text = fieldErrorText({ errors: error });
            if (text !== undefined) return text;
        }
        return undefined;
    }
    if (typeof errors === 'object' && errors !== null && 'message' in errors) {
        return typeof errors.message === 'string'
            ? fieldErrorText({ errors: errors.message })
            : undefined;
    }
    return undefined;
}

/**
 * Joins the messages of all the errors of a field, for the screens that show every one of them.
 *
 * @param input - `errors`: what the field reports, usually `field.state.meta.errors`.
 * @returns The messages separated by commas, or `undefined` when there is nothing to read.
 *
 * @example
 * ```ts
 * fieldErrorsText({ errors: ['Required', { message: 'Too short' }] }); // 'Required, Too short'
 * ```
 */
export function fieldErrorsText({ errors }: { readonly errors: unknown }): string | undefined {
    const texts = (Array.isArray(errors) ? errors.flat(Number.POSITIVE_INFINITY) : [errors])
        .map((error: unknown) => fieldErrorText({ errors: error }))
        .filter((text) => text !== undefined);
    return texts.length > 0 ? texts.join(', ') : undefined;
}
