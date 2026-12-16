import { formatNumber } from '@repo/i18n/web';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';

/** Editorial namespaces for public collection routes. */
export type TypeLandingVertical = 'accommodation' | 'event' | 'venue' | 'experience';

interface CopyInput {
    readonly vertical: TypeLandingVertical;
    readonly type: string;
    readonly locale: SupportedLocale;
    readonly total?: number;
    /** One entry per returned listing; include undefined for unknown destinations. */
    readonly destinations?: readonly (string | undefined)[];
}

const indices = [1, 2, 3] as const;
const missing = '\u0000';

function summarizeDestinations({
    destinations,
    locale
}: Pick<Required<CopyInput>, 'destinations' | 'locale'>) {
    const counts = new Map<string, number>();
    for (const destination of destinations) {
        const name = destination?.trim();
        if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    const names = [...counts]
        .sort(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b, locale))
        .slice(0, 3)
        .map(([name]) => name);

    return {
        places: new Intl.ListFormat(locale, { type: 'conjunction' }).format(names),
        allLocated:
            [...counts.values()].reduce((sum, count) => sum + count, 0) === destinations.length
    };
}

/** Resolve complete editorial copy in the requested locale, or omit it if a required key is missing. */
export function resolveTypeLandingCopy({
    vertical,
    type,
    locale,
    total,
    destinations = []
}: CopyInput) {
    const { t } = createTranslations(locale);
    const prefix = `type-landings.${vertical}.${type}`;
    const intro =
        vertical === 'experience'
            ? []
            : [t(`${prefix}.intro1`, missing), t(`${prefix}.intro2`, missing)];
    const choosingTitle = t('type-landings.choosingTitle', missing);
    const faqTitle = t('type-landings.faqTitle', missing);
    const tips = indices.map((index) => t(`${prefix}.tip${index}`, missing));
    const faqs = indices.map((index) => ({
        question: t(`${prefix}.question${index}`, missing),
        answer: t(`${prefix}.answer${index}`, missing)
    }));
    const required = [
        ...intro,
        choosingTitle,
        faqTitle,
        ...tips,
        ...faqs.flatMap(({ question, answer }) => [question, answer])
    ];
    if (required.some((value) => value === missing || !value.trim())) return null;

    if (
        vertical !== 'experience' &&
        total !== undefined &&
        Number.isSafeInteger(total) &&
        total > 0
    ) {
        // A partial response cannot tell us which destinations represent the collection.
        const complete =
            total > 1 && destinations.length === total
                ? summarizeDestinations({ destinations, locale })
                : undefined;
        const scope = total === 1 ? 'single' : complete?.allLocated ? 'complete' : 'countOnly';
        const inventory = t(`type-landings.inventory.${scope}`, missing, {
            count: formatNumber({ value: total, locale }),
            places: complete?.places ?? ''
        });
        if (inventory !== missing && inventory.trim()) intro.push(inventory);
    }

    return { intro, choosingTitle, tips, faqTitle, faqs };
}
