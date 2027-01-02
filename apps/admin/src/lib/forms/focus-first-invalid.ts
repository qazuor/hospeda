/**
 * Focus the first invalid control in this form, in DOM order.
 *
 * @returns `false` while that control is disabled and cannot take the focus.
 */
export function focusFirstInvalid({ form }: { readonly form: HTMLFormElement | null }): boolean {
    const control = form?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (control?.matches(':disabled')) return false;
    control?.focus();
    return true;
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
