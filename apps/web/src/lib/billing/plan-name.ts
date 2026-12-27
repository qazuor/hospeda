type Translator = (key: string, fallback?: string) => string;

/**
 * Minimal runtime plan shape required to localize a plan name.
 */
interface PlanLike {
    readonly slug: string;
    readonly name: string;
    /** Accepted so callers holding a full plan can pass it unchanged; not read here. */
    readonly description?: string;
}

/**
 * Get the localized human-readable name for a plan.
 *
 * Tries `billing.plan.<slug>.name`. Falls back to the English `plan.name` from
 * the billing config so missing translations never produce an empty card.
 */
export function getPlanName(input: { plan: PlanLike; t: Translator }): string {
    const { plan, t } = input;
    return t(`billing.plan.${plan.slug}.name`, plan.name);
}

/**
 * Short name of a plan inside its own group on the pricing page (HOS-55): "Básico" under
 * "Complejos", where the full "Complejo Básico" would only repeat the group. Plans whose name is
 * already the tier (every one but complexes and hotels) read the same as {@link getPlanName}.
 *
 * @param input.plan - Plan slug and stored name.
 * @param input.t - Translator.
 * @returns The tier name.
 */
export function getPlanTierName(input: { plan: PlanLike; t: Translator }): string {
    const { plan, t } = input;
    return t(`billing.plan.${plan.slug}.tierName`, getPlanName({ plan, t }));
}

/** Vertical whose single plan reads as the vertical label ("Turista VIP"). */
const TOURIST_VERTICAL = 'tourist';

/** Translation key of the tourist vertical label, shared with the checkout. */
const TOURIST_VERTICAL_LABEL_KEY = 'billing.checkout.signup.vertical.tourist';

/**
 * Plan name for surfaces that show it OUTSIDE a pricing grid (checkout summary,
 * Mi suscripcion), where "VIP" alone means nothing (HOS-2752).
 *
 * Mirrors the server's `resolvePlanDisplayName`, which builds the MercadoPago
 * reason ("Hospeda · Turista VIP"): the tourist plan reads as its vertical label,
 * and every other plan keeps the catalog name resolved by {@link getPlanName}.
 *
 * @param input.plan - Plan slug and stored name.
 * @param input.vertical - The plan's vertical id, when known.
 * @param input.t - Translator.
 * @returns The display name.
 */
export function getPlanDisplayName(input: {
    readonly plan: PlanLike;
    readonly vertical?: string | null;
    readonly t: Translator;
}): string {
    const { plan, vertical, t } = input;
    if (vertical === TOURIST_VERTICAL) {
        const label = t(TOURIST_VERTICAL_LABEL_KEY, '');
        if (label.trim() !== '') return label;
    }
    return getPlanName({ plan, t });
}

/**
 * Upper-cases the first letter of a label that is stored lowercase for use
 * mid-sentence, for surfaces that show it on its own (a summary row value).
 *
 * @param input.label - The translated label.
 * @param input.locale - Locale used for the case mapping.
 * @returns The label with a capital initial.
 */
export function capitalizeLabel(input: {
    readonly label: string;
    readonly locale: string;
}): string {
    const { label, locale } = input;
    return `${label.charAt(0).toLocaleUpperCase(locale)}${label.slice(1)}`;
}
