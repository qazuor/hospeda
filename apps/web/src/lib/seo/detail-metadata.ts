import { BRAND_NAME, TITLE_SEPARATOR } from '../constants';
import { formatNumber } from '../format-utils';
import type { SupportedLocale } from '../i18n';
import { createTranslations } from '../i18n';
import { resolveSeoOverride } from '../seo';

const TITLE_LIMIT = 60;
const DESCRIPTION_MIN = 120;
const DESCRIPTION_LIMIT = 155;
const CURATED_DESCRIPTION_LIMIT = 160;
const BRAND_SUFFIX = `${TITLE_SEPARATOR}${BRAND_NAME}`;
const CURATED_BRAND_SUFFIX = new RegExp(`[|–—·:-]\\s*${BRAND_NAME}$`, 'iu');

interface DetailMetadataInput {
    readonly locale: SupportedLocale;
    readonly name: string;
    readonly summary?: string | null;
    /**
     * Set (to the language shown) when `summary` is not in the page language,
     * i.e. it fell back to Spanish on en/pt (`resolveBlockLangs(...).summary`).
     * Such a summary is never published as the description (HOS-3212).
     */
    readonly summaryLang?: string;
    readonly seo?: { readonly title?: string | null; readonly description?: string | null } | null;
    /**
     * Translated overrides (`{ en?, pt? }`, HOS-3170). Read only on en/pt,
     * where `seo` (Spanish) is never read.
     */
    readonly seoI18n?: unknown;
}

interface EventMetadataInput extends DetailMetadataInput {
    readonly city?: string;
    readonly venue?: string;
    readonly startDate?: string;
    readonly endDate?: string;
    readonly precision?: 'EXACT' | 'MONTH';
    readonly isAllDay?: boolean;
    readonly isPast: boolean;
    readonly isCancelled?: boolean;
    readonly hasNearbyStays?: boolean;
}

interface DestinationMetadataInput extends DetailMetadataInput {
    readonly province?: string | null;
    readonly accommodationsCount?: number;
}

function clean({ value }: { readonly value?: string | null }) {
    return (value ?? '').replace(/\s+/gu, ' ').trim();
}

function length({ value }: { readonly value: string }) {
    return Array.from(value).length;
}

function fitsTitle(value: string) {
    return Boolean(value) && length({ value }) <= TITLE_LIMIT;
}

function fitCuratedTitle({ title }: { readonly title: string }) {
    const existingSuffix = title.match(CURATED_BRAND_SUFFIX)?.[0];
    const branded = title === BRAND_NAME || existingSuffix ? title : `${title}${BRAND_SUFFIX}`;
    if (fitsTitle(branded)) return branded;

    return existingSuffix ? title.slice(0, -existingSuffix.length).trimEnd() : title;
}

function readCurated({ locale, seo, seoI18n }: DetailMetadataInput) {
    // Spanish reads `seo`; en/pt read only their own `seoI18n` entry (HOS-3170),
    // so a locale without a translated override falls to the generated copy.
    const override = resolveSeoOverride({ locale, seo, seoI18n });
    const title = override.title?.trim();
    const description = override.description?.trim();
    const size = description ? length({ value: description }) : 0;
    // An editor-written description always beats the template, whatever its length,
    // as long as it fits what search engines show.
    return {
        title: title ? fitCuratedTitle({ title }) : undefined,
        description: size > 0 && size <= CURATED_DESCRIPTION_LIMIT ? description : undefined
    };
}

function joinLocation({ name, locality }: { readonly name: string; readonly locality: string }) {
    const canonicalize = (value: string) =>
        value
            .normalize('NFD')
            .replace(/\p{M}/gu, '')
            .toLowerCase()
            .replace(/[^\p{L}\p{N}]+/gu, ' ')
            .trim();
    if (!locality || ` ${canonicalize(name)} `.includes(` ${canonicalize(locality)} `)) return name;
    return `${name}, ${locality}`;
}

function summaryFragments({
    summary,
    summaryLang,
    locale
}: Pick<DetailMetadataInput, 'summary' | 'summaryLang' | 'locale'>) {
    // A summary that fell back to Spanish never feeds a description in another language.
    const sentences = new Intl.Segmenter(locale, { granularity: 'sentence' }).segment(
        summaryLang ? '' : clean({ value: summary })
    );
    const fragments: { text: string; size: number }[] = [];
    const prefix: string[] = [];
    let prefixSize = 0;
    for (const { segment } of sentences) {
        const text = segment.trim();
        const size = length({ value: text });
        if (!/[.!?][”"’']?$/u.test(text) || /…|\.{3}/u.test(text) || size > DESCRIPTION_LIMIT) {
            // Prefixes may not skip a sentence, but later single sentences are still eligible.
            prefixSize = DESCRIPTION_LIMIT + 1;
            continue;
        }
        prefixSize += (prefix.length ? 1 : 0) + size;
        if (prefixSize <= DESCRIPTION_LIMIT) {
            prefix.push(text);
            if (prefix.length > 1) fragments.push({ text: prefix.join(' '), size: prefixSize });
        }
        fragments.push({ text, size });
    }
    return fragments.sort((a, b) => b.size - a.size);
}

function buildDescription({
    identityLeads,
    genericLeads = [],
    summary,
    summaryLang,
    tail,
    locale
}: {
    readonly identityLeads: readonly string[];
    readonly genericLeads?: readonly string[];
    readonly summary?: string | null;
    readonly summaryLang?: string;
    readonly tail?: string;
    readonly locale: SupportedLocale;
}) {
    const fits = (value: string) => length({ value }) <= DESCRIPTION_LIMIT;
    const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' ');
    const fragments = summaryFragments({ summary, summaryLang, locale });
    const longest = fragments[0];
    const withFragment = (lead: string, ending?: string) => {
        const overhead = length({ value: lead }) + 1 + (ending ? length({ value: ending }) + 1 : 0);
        const fragment = fragments.find(({ size }) => {
            const total = overhead + size;
            return (
                total <= DESCRIPTION_LIMIT && (size === longest?.size || total >= DESCRIPTION_MIN)
            );
        });
        return fragment ? join(lead, fragment.text, ending) : undefined;
    };

    // Exhaust dated or localized leads before generic ones, even if it costs the tail.
    for (const leads of [identityLeads, genericLeads]) {
        if (tail) {
            for (const lead of leads) {
                const description = withFragment(lead, tail);
                if (description) return description;
            }
        }
        for (const lead of leads) {
            const description = withFragment(lead);
            if (description) return description;
        }
    }

    // Without an identifying lead, keep the longest fragment and add the tail only if it fits.
    if (longest) {
        const withTail = join(longest.text, tail);
        return fits(withTail) ? withTail : longest.text;
    }

    const leads = [...identityLeads, ...genericLeads];
    const withTail = tail && leads.find((lead) => fits(join(lead, tail)));
    return withTail ? join(withTail, tail) : (leads.find(fits) ?? '');
}

function eventDates({ locale, startDate, endDate, precision, isAllDay }: EventMetadataInput) {
    const start = new Date(startDate ?? '');
    if (!Number.isFinite(start.getTime())) return { year: '', short: '', readable: '' };
    const end = new Date(endDate ?? '');
    const estimated = precision === 'MONTH';
    const timeZone = estimated || isAllDay ? 'UTC' : 'America/Argentina/Buenos_Aires';
    const yearFormatter = new Intl.DateTimeFormat(locale, { timeZone, year: 'numeric' });
    const year = yearFormatter.format(start);
    const rangeEnd = end > start ? end : start;
    const month = 'long';
    if (estimated) {
        return {
            year,
            short: '',
            readable: new Intl.DateTimeFormat(locale, { timeZone, month, year: 'numeric' }).format(
                start
            )
        };
    }
    const format = (withYear: boolean) =>
        new Intl.DateTimeFormat(locale, {
            day: 'numeric',
            month,
            timeZone,
            ...(withYear ? { year: 'numeric' } : {})
        }).formatRange(start, rangeEnd);
    const short = format(yearFormatter.format(rangeEnd) !== year);
    return {
        year,
        short: locale === 'es' ? short.replace(/(\d)\s*–\s*(?=\d)/u, '$1 al ') : short,
        readable: format(true)
    };
}

/** Build final head fields for a public event detail after the routing decision. */
export function buildEventDetailMetadata(input: EventMetadataInput) {
    const { locale } = input;
    const curated = readCurated(input);
    if (curated.title && curated.description)
        return { title: curated.title, description: curated.description };

    const { t } = createTranslations(locale);
    const dates = eventDates(input);
    const name = clean({ value: input.name });
    const nameWithYear =
        dates.year && !/\b(?:19|20)\d{2}\b/u.test(name) ? `${name} ${dates.year}` : name;
    const city = clean({ value: input.city });
    const venue = clean({ value: input.venue });
    const identity = joinLocation({ name: nameWithYear, locality: city });
    const isHistorical = input.isPast || input.isCancelled;
    const datedTitle = (subject: string) => (dates.short ? `${subject} — ${dates.short}` : subject);
    const hook = !isHistorical && input.hasNearbyStays ? t('events.serp.whereToStay') : '';
    const candidates = isHistorical
        ? [identity]
        : [
              hook ? `${datedTitle(identity)}: ${hook}` : '',
              datedTitle(identity),
              datedTitle(nameWithYear),
              identity
          ];
    const title = curated.title ?? candidates.find(fitsTitle) ?? nameWithYear;
    if (curated.description) return { title, description: curated.description };

    const place = venue ? joinLocation({ name: venue, locality: city }) : city;
    const datedName = name.endsWith(` ${dates.year}`)
        ? name.slice(0, -(dates.year.length + 1))
        : name;
    const args = {
        name: dates.readable ? datedName || name : nameWithYear,
        date: dates.readable,
        place
    };
    const details = t('events.serp.details', undefined, args);
    const identityLeads: string[] = [];
    if (!input.isCancelled && dates.readable) {
        const dateKey = input.isPast
            ? input.precision === 'MONTH'
                ? 'pastEstimated'
                : 'pastConfirmed'
            : input.precision === 'MONTH'
              ? 'estimated'
              : 'confirmed';
        if (place) {
            identityLeads.push(t(`events.serp.${dateKey}At`, undefined, args));
            if (city && place !== city)
                identityLeads.push(
                    t(`events.serp.${dateKey}At`, undefined, { ...args, place: city })
                );
        }
        identityLeads.push(t(`events.serp.${dateKey}`, undefined, args));
    } else if (!input.isCancelled && place) {
        identityLeads.push(
            t(input.isPast ? 'events.serp.pastAt' : 'events.serp.at', undefined, args)
        );
    }
    const eventGuide = t('events.serp.eventGuide');
    const tail = hook ? t('events.serp.nearbyStays') : undefined;
    const description = buildDescription({
        identityLeads,
        genericLeads: [details, eventGuide],
        summary: input.summary,
        summaryLang: input.summaryLang,
        tail,
        locale
    });
    const editionDetails = t('events.serp.editionDetails');
    return {
        title,
        description:
            !tail &&
            !description.includes(details) &&
            !description.includes(eventGuide) &&
            length({ value: description }) < DESCRIPTION_MIN &&
            length({ value: `${description} ${editionDetails}` }) <= DESCRIPTION_LIMIT
                ? `${description} ${editionDetails}`
                : description
    };
}

/** Build final head fields from curated copy or destination facts and a positive stay count. */
export function buildDestinationDetailMetadata(input: DestinationMetadataInput) {
    const { locale } = input;
    const curated = readCurated(input);
    if (curated.title && curated.description)
        return { title: curated.title, description: curated.description };

    const { t, tPlural } = createTranslations(locale);
    const name = clean({ value: input.name });
    const identity = joinLocation({ name, locality: clean({ value: input.province }) });
    const candidates = [
        `${identity}: ${t('destinations.serp.visitAndStay')}`,
        `${identity}: ${t('destinations.serp.visit')}`,
        identity
    ];
    const count = input.accommodationsCount;
    const tail =
        count !== undefined && Number.isSafeInteger(count) && count > 0
            ? tPlural('destinations.serp.stays', count, {
                  displayCount: formatNumber({ value: count, locale })
              })
            : undefined;
    return {
        title: curated.title ?? candidates.find(fitsTitle) ?? name,
        description:
            curated.description ??
            buildDescription({
                identityLeads: [t('destinations.serp.explore', undefined, { place: identity })],
                summary: input.summary,
                summaryLang: input.summaryLang,
                tail,
                locale
            })
    };
}
