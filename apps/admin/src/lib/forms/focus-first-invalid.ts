/** Focus the first invalid control in this form, in DOM order. */
export function focusFirstInvalid({ form }: { readonly form: HTMLFormElement | null }) {
    form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
}
