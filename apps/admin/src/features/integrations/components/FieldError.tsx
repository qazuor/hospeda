/** The inline message of one field, tied to its control by `id`. */
export function FieldError({ id, message }: { readonly id: string; readonly message?: string }) {
    if (!message) return null;
    return (
        <span
            id={id}
            aria-hidden="true"
            className="block text-destructive text-xs"
        >
            {message}
        </span>
    );
}
