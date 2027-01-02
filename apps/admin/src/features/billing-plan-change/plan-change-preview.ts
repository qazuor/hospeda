import { isMissingTranslation, type TranslationKey } from '@repo/i18n';

type Translate = (key: TranslationKey) => string;

/** Returns the localized plan name, falling back to the internal catalog name. */
export function planLabel(args: {
    readonly slug: string;
    readonly name: string;
    readonly t: Translate;
}): string {
    const key = `billing.plan.${args.slug}.name`;
    const translated = args.t(key as TranslationKey);
    return isMissingTranslation({ key, value: translated }) ? args.name : translated;
}

/** Returns the localized billing cycle label. */
export function cycleLabel(args: { readonly cycle: string; readonly t: Translate }): string {
    const key = `admin-billing.planCatalogEditor.cycles.${args.cycle}`;
    const translated = args.t(key as TranslationKey);
    return isMissingTranslation({ key, value: translated }) ? args.cycle : translated;
}

/**
 * What the confirmation says about when the change applies. The server decides it (`timing`); the
 * panel never works it out from the direction or the cycle (HOS-55, AC-14.15).
 */
export function resolvePlanChangePreview(args: {
    readonly timing: 'IMMEDIATE' | 'PERIOD_END' | null;
    readonly nextChargeAt: string | null;
}): { readonly mode: 'AT_CYCLE_END' | 'NEEDS_CHECKOUT'; readonly date: string | null } {
    return args.timing === 'PERIOD_END'
        ? { mode: 'AT_CYCLE_END', date: args.nextChargeAt }
        : { mode: 'NEEDS_CHECKOUT', date: null };
}
