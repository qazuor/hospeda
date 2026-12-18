/**
 * @file use-signup-promo-preview.ts
 * @description HOS-3143: previews a promo code typed at the signup checkout, so the plan summary
 * shows the first charge Mercado Pago will make with it before the person leaves the site. The
 * amounts come from the signup notice (`?promoCode=`), which runs the checkout's own promo rules;
 * nothing is priced here.
 */
import { useCallback, useRef, useState } from 'react';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { resolveSignupPlanSummary, type SignupPlanSummary } from '@/lib/billing/signup-checkout';
import { normalizeSignupPromoCode, readSignupPromoRejection } from '@/lib/billing/signup-promo';

/** Message key shown when the preview could not be read (the code is judged again on confirm). */
export const SIGNUP_PROMO_PREVIEW_FAILED_KEY =
    'billing.checkout.signup.promoCode.errors.previewFailed';

/** What {@link useSignupPromoPreview} returns. */
export interface SignupPromoPreview {
    /** The summary to render: the previewed one while a code is applied, else the page's. */
    readonly summary: SignupPlanSummary | null;
    /** The normalized code whose preview is shown, or null. */
    readonly appliedCode: string | null;
    readonly applying: boolean;
    /**
     * Preview `code`. Resolves the message key of its refusal, or null when it was applied (or
     * the field is empty, which clears the preview). `stale` is true when the code was edited,
     * or applied again, while this request was in flight: its answer was dropped, and the
     * caller must not show its outcome either.
     */
    readonly apply: (input: { readonly code: string }) => Promise<{
        readonly errorKey: string | null;
        readonly stale?: true;
    }>;
    /** Drop the preview, back to the page's summary (the typed code changed). */
    readonly clear: () => void;
}

/**
 * Hold the previewed summary of a typed promo code.
 *
 * @param input.billingOptionId - The option being bought.
 * @param input.planSummary - The summary the page rendered without a typed code.
 */
export function useSignupPromoPreview({
    billingOptionId,
    planSummary
}: {
    readonly billingOptionId: string;
    readonly planSummary: SignupPlanSummary | null;
}): SignupPromoPreview {
    const [preview, setPreview] = useState<{
        readonly code: string;
        readonly plan: SignupPlanSummary;
    } | null>(null);
    const [applying, setApplying] = useState(false);
    // Each apply and each clear takes a new ticket; an answer whose ticket is no longer the
    // latest belongs to a code the person already changed, so it never lands.
    const latest = useRef(0);
    const clear = useCallback(() => {
        latest.current += 1;
        setApplying(false);
        setPreview(null);
    }, []);
    const apply = useCallback(
        async ({ code }: { readonly code: string }) => {
            latest.current += 1;
            const ticket = latest.current;
            const promoCode = normalizeSignupPromoCode({ value: code });
            if (!promoCode) {
                setApplying(false);
                setPreview(null);
                return { errorKey: null };
            }
            setApplying(true);
            try {
                const result = await billingSubscriptionApi.signupNotice({
                    billingOptionId,
                    promoCode
                });
                if (ticket !== latest.current) return { errorKey: null, stale: true as const };
                if (!result.ok) {
                    setPreview(null);
                    const rejection = readSignupPromoRejection({ error: result.error });
                    return { errorKey: rejection?.messageKey ?? SIGNUP_PROMO_PREVIEW_FAILED_KEY };
                }
                const plan = resolveSignupPlanSummary({ result });
                if (!plan) {
                    setPreview(null);
                    return { errorKey: SIGNUP_PROMO_PREVIEW_FAILED_KEY };
                }
                setPreview({ code: promoCode, plan });
                return { errorKey: null };
            } catch {
                if (ticket !== latest.current) return { errorKey: null, stale: true as const };
                setPreview(null);
                return { errorKey: SIGNUP_PROMO_PREVIEW_FAILED_KEY };
            } finally {
                if (ticket === latest.current) setApplying(false);
            }
        },
        [billingOptionId]
    );
    return {
        summary: preview?.plan ?? planSummary,
        appliedCode: preview?.code ?? null,
        applying,
        apply,
        clear
    };
}
