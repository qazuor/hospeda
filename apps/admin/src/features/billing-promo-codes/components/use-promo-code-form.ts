import { useForm } from '@tanstack/react-form';
import { initialPromoCodeFormValues, type PromoCodeFormValues } from './promo-code-form-values';

/**
 * Creates the form of a new promo code, with its initial values.
 *
 * Its type comes from here ({@link PromoCodeForm}), so no component writes the generics of the
 * library by hand.
 *
 * @param input - `onSubmit`: receives the values when the operator asks to review the code.
 * @returns The form.
 */
export function usePromoCodeForm({
    onSubmit
}: {
    readonly onSubmit: (input: { readonly value: PromoCodeFormValues }) => void;
}) {
    return useForm({ defaultValues: initialPromoCodeFormValues, onSubmit });
}

/** The form {@link usePromoCodeForm} returns, for the components that draw its fields. */
export type PromoCodeForm = ReturnType<typeof usePromoCodeForm>;
