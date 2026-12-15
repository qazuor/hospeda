/**
 * @file experience/experience-type-collection.ts
 * @description Pure helpers for the experience type landing pages
 * (`/{locale}/experiencias/tipo/<slug>/`, HOS-3040).
 *
 * Mirrors `alojamientos/tipo/[type]` (slug map + resolver) and the venue
 * `rubro` collections (copy resolver, sitemap path, empty rule). The URL
 * segment is a Spanish slug; the API filter is the `ExperienceTypeEnum` value.
 * Like every other facet path, the segment is identical in every locale: only
 * the `/{lang}/` prefix changes. The page, the sitemap and the index links all
 * consume these helpers so they agree on what a valid landing is.
 *
 * Every function is RO-RO and side-effect free.
 */

import { ExperienceTypeEnum } from '@repo/schemas';
import { buildUrl } from '@/lib/urls';
import type { SupportedLocale, TranslationFn } from '../i18n';

/**
 * Canonical Spanish URL slug for every `ExperienceTypeEnum` value. Keyed by the
 * enum so TypeScript fails to compile when a member is added without a slug.
 */
export const EXPERIENCE_TYPE_SLUG_BY_ENUM: Readonly<Record<ExperienceTypeEnum, string>> =
    Object.freeze({
        [ExperienceTypeEnum.CAR_RENTAL]: 'alquiler-de-autos',
        [ExperienceTypeEnum.BIKE_RENTAL]: 'alquiler-de-bicicletas',
        [ExperienceTypeEnum.KAYAK_RENTAL]: 'alquiler-de-kayaks',
        [ExperienceTypeEnum.QUAD_RENTAL]: 'alquiler-de-cuadriciclos',
        [ExperienceTypeEnum.TOUR_GUIDE]: 'guias-turisticos',
        [ExperienceTypeEnum.GUIDED_VISIT]: 'visitas-guiadas',
        [ExperienceTypeEnum.EXCURSION]: 'excursiones',
        [ExperienceTypeEnum.BOAT_TRIP]: 'paseos-en-lancha',
        [ExperienceTypeEnum.FISHING_CHARTER]: 'pesca-deportiva',
        [ExperienceTypeEnum.BIRD_WATCHING]: 'avistamiento-de-aves',
        [ExperienceTypeEnum.CULTURAL_TOUR]: 'tours-culturales',
        [ExperienceTypeEnum.WINE_TASTING]: 'degustaciones-de-vinos',
        [ExperienceTypeEnum.OUTDOOR_ADVENTURE]: 'aventura-al-aire-libre',
        [ExperienceTypeEnum.OTHER]: 'otras-experiencias'
    });

const ENUM_BY_SLUG: ReadonlyMap<string, ExperienceTypeEnum> = new Map(
    (Object.entries(EXPERIENCE_TYPE_SLUG_BY_ENUM) as [ExperienceTypeEnum, string][]).map(
        ([type, slug]) => [slug, type]
    )
);

/** A resolved experience type landing: its enum value and canonical slug. */
export interface ExperienceTypeCollection {
    /** Enum value used as the API `type` filter. */
    readonly type: ExperienceTypeEnum;
    /** Canonical Spanish URL slug. */
    readonly urlSlug: string;
}

/**
 * Lists every experience type landing, in enum order.
 *
 * @returns One entry per `ExperienceTypeEnum` value.
 */
export function listExperienceTypeCollections(): readonly ExperienceTypeCollection[] {
    return (Object.values(ExperienceTypeEnum) as ExperienceTypeEnum[]).map((type) => ({
        type,
        urlSlug: EXPERIENCE_TYPE_SLUG_BY_ENUM[type]
    }));
}

/**
 * Resolves a route segment to its type landing. Absent, empty or unknown
 * segments (including the English enum value and a differently-cased slug)
 * yield `null` so the page answers 404. The slug is re-derived from the enum,
 * never echoed from the parameter.
 *
 * @param input.urlSlug - The raw `[type]` segment, unvalidated.
 * @returns The resolved collection, or `null`.
 */
export function resolveExperienceTypeCollection({
    urlSlug
}: {
    readonly urlSlug: string | undefined;
}): ExperienceTypeCollection | null {
    if (urlSlug === undefined || urlSlug.length === 0) return null;
    const type = ENUM_BY_SLUG.get(urlSlug);
    if (!type) return null;
    return { type, urlSlug: EXPERIENCE_TYPE_SLUG_BY_ENUM[type] };
}

/**
 * Builds the locale-prefixed path of a type landing.
 *
 * @param input.locale - Active locale.
 * @param input.type - Experience type enum value.
 * @returns The path with trailing slash, e.g. `/es/experiencias/tipo/excursiones/`.
 */
export function buildExperienceTypeCollectionPath({
    locale,
    type
}: {
    readonly locale: SupportedLocale;
    readonly type: ExperienceTypeEnum;
}): string {
    return buildUrl({ locale, path: `experiencias/tipo/${EXPERIENCE_TYPE_SLUG_BY_ENUM[type]}` });
}

/**
 * Builds the locale-agnostic sitemap path of a type landing (leading and
 * trailing slash; the sitemap prefixes each locale itself).
 *
 * @param input.type - Experience type enum value.
 * @returns The path, e.g. `/experiencias/tipo/excursiones/`.
 */
export function buildExperienceTypeCollectionSitemapPath({
    type
}: {
    readonly type: ExperienceTypeEnum;
}): string {
    return `/experiencias/tipo/${EXPERIENCE_TYPE_SLUG_BY_ENUM[type]}/`;
}

/** Landing copy resolved for a type, destination and locale. */
export interface ExperienceTypeCollectionCopy {
    readonly typeName: string;
    readonly pageTitle: string;
    readonly description: string;
    readonly heading: string;
    readonly intro: string;
    readonly ogTagline: string;
}

/**
 * Resolves the localized landing copy (shared template + per-type name).
 *
 * @param input.type - Experience type enum value.
 * @param input.destinationName - Destination name for the `{{destino}}` placeholder.
 * @param input.t - Translation function.
 * @returns Title, description, heading, intro and OG tagline.
 */
export function resolveExperienceTypeCollectionCopy({
    type,
    destinationName,
    t
}: {
    readonly type: ExperienceTypeEnum;
    readonly destinationName: string;
    readonly t: TranslationFn;
}): ExperienceTypeCollectionCopy {
    const typeName = t(`experience.collections.names.${type}`, t(`experience.type.${type}`, type));
    const params = { destino: destinationName, type: typeName };
    return {
        typeName,
        pageTitle: t('experience.collections.pageTitle', undefined, params),
        description: t('experience.collections.description', undefined, params),
        heading: t('experience.collections.heading', undefined, params),
        intro: t('experience.collections.intro', undefined, params),
        ogTagline: t('experience.collections.ogTagline', undefined, params)
    };
}

/**
 * Decides whether a landing has nothing to index. A failed API request is NOT
 * emptiness: a transient 5xx must not drop the page out of the index.
 *
 * @param input.fetchOk - Whether the listing fetch succeeded.
 * @param input.total - Total reported by that fetch.
 * @returns `true` only when the fetch succeeded and reported zero results.
 */
export function isExperienceTypeCollectionEmpty({
    fetchOk,
    total
}: {
    readonly fetchOk: boolean;
    readonly total: number;
}): boolean {
    return fetchOk && total === 0;
}

/**
 * Resolves the canonical base path a type pagination shim paginates under.
 *
 * The shim must validate the type BEFORE delegating to the shared pagination
 * helper: that helper answers `/page/1/` with a 301 before the landing ever
 * runs, so an unknown type would be redirected instead of answering 404.
 *
 * @param input.lang - The `[lang]` route param.
 * @param input.typeParam - The raw `[type]` route param.
 * @returns `/{lang}/experiencias/tipo/{canonical-slug}/`, or `null` for an unknown type.
 */
export function resolveExperienceTypePaginationBasePath({
    lang,
    typeParam
}: {
    readonly lang: string | undefined;
    readonly typeParam: string | undefined;
}): string | null {
    const collection = resolveExperienceTypeCollection({ urlSlug: typeParam });
    if (!collection) return null;
    return `/${lang}/experiencias/tipo/${collection.urlSlug}/`;
}

/** One link to a type landing. */
export interface ExperienceTypeLink<TIcon> {
    readonly label: string;
    readonly href: string;
    readonly active: boolean;
    readonly icon: TIcon;
}

/**
 * Builds one crawlable PATH link per type landing (not a `?type=` facet), for
 * the index "browse by type" block and the sibling chips on each landing.
 *
 * @param input.locale - Active locale.
 * @param input.t - Translation function.
 * @param input.activeType - Type to flag as active (a landing's own type).
 * @param input.iconFor - Resolves the chip icon for a type.
 * @returns One link per `ExperienceTypeEnum` value, in enum order.
 */
export function buildExperienceTypeLinks<TIcon>({
    locale,
    t,
    activeType,
    iconFor
}: {
    readonly locale: SupportedLocale;
    readonly t: TranslationFn;
    readonly activeType?: ExperienceTypeEnum;
    readonly iconFor: (input: { readonly type: ExperienceTypeEnum }) => TIcon;
}): readonly ExperienceTypeLink<TIcon>[] {
    return listExperienceTypeCollections().map(({ type }) => ({
        label: t(`experience.type.${type}`, type),
        href: buildExperienceTypeCollectionPath({ locale, type }),
        active: type === activeType,
        icon: iconFor({ type })
    }));
}
