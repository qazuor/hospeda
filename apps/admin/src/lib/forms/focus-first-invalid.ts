/** Focus the first invalid control in this form, in DOM order. */
export function focusFirstInvalid({ form }: { readonly form: HTMLFormElement | null }) {
    form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
}

/**
 * Lists the controls whose typed text the browser cannot read, such as "5e" in a number or
 * half a date. Their `value` is `''`, so only `validity` tells them apart from an empty one.
 */
export function badInputControls({
    form
}: {
    readonly form: HTMLFormElement | null;
}): HTMLInputElement[] {
    return Array.from(
        form?.querySelectorAll<HTMLInputElement>('input:not(:disabled)') ?? []
    ).filter((control) => control.validity.badInput);
}
