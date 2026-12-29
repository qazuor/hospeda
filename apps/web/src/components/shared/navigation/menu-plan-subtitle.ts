/**
 * The «Mi suscripción» line of the account surfaces (user menu, profile row): the business
 * plans the account pays for come first, and an inherited Turista VIP is said to be included
 * instead of standing in for them.
 */
import { formatDate } from '@/lib/format-utils';
import type { SupportedLocale, TranslationFn } from '@/lib/i18n';
import type { MenuBusinessPlan, MenuPlan } from './tourist-menu-plan';

const VERTICAL_PLAN_KEY: Record<MenuBusinessPlan['vertical'], string> = {
    accommodation: 'common.card.verticalPlan.accommodation',
    venue: 'common.card.verticalPlan.venue',
    experience: 'common.card.verticalPlan.experience',
    partner: 'common.card.verticalPlan.partner'
};

/**
 * How a plan name may already say its vertical. Catalogue names are free text
 * («Alojamiento Premium», «Partner Oro»), in any of the three languages.
 */
const VERTICAL_WORDS: Record<MenuBusinessPlan['vertical'], readonly string[]> = {
    accommodation: ['alojamiento', 'accommodation', 'hospedagem'],
    venue: ['comer y salir', 'food & nightlife', 'comer e sair'],
    experience: ['experiencia', 'experiência', 'experience'],
    partner: ['aliado', 'partner', 'parceiro']
};

/** A business plan named with its vertical exactly once. */
function businessPlanLabel({
    plan: { vertical, name },
    t
}: {
    readonly plan: MenuBusinessPlan;
    readonly t: TranslationFn;
}): string {
    const lower = name.toLocaleLowerCase('es');
    return VERTICAL_WORDS[vertical].some((word) => lower.includes(word))
        ? name
        : t(VERTICAL_PLAN_KEY[vertical], undefined, { plan: name });
}

/**
 * Resolve the line for the plans an account holds.
 *
 * @param input.plan - The plans read by `readMenuPlan`, `null` while loading or on failure.
 * @param input.locale - Active locale.
 * @param input.t - Translator.
 * @returns The line, or `null` when there is nothing to say.
 */
export function resolveMenuPlanSubtitle({
    plan,
    locale,
    t
}: {
    readonly plan: MenuPlan | null;
    readonly locale: SupportedLocale;
    readonly t: TranslationFn;
}): string | null {
    if (!plan) return null;
    const business = (plan.businessPlans ?? [])
        .map((businessPlan) => businessPlanLabel({ plan: businessPlan, t }))
        .join(', ');
    if (business && plan.included)
        return t('common.card.plansWithIncluded', undefined, {
            plans: business,
            included: plan.name
        });
    // The free tourist floor adds nothing next to a paid business plan.
    if (business && !plan.paid) return business;
    if (!plan.paid) return t('common.card.currentPlan', undefined, { plan: plan.name });
    const tourist = plan.until
        ? t('common.card.planUntil', undefined, {
              plan: plan.name,
              date: formatDate({
                  date: plan.until,
                  locale,
                  options: {
                      day: '2-digit',
                      month: '2-digit',
                      timeZone: 'America/Argentina/Buenos_Aires'
                  }
              })
          })
        : plan.name;
    return business ? `${business}, ${tourist}` : tourist;
}
