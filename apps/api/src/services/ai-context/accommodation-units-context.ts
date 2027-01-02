/**
 * The units and common areas of a complex or hotel in the AI chat context (HOS-55).
 *
 * Such a listing has no single price nor a single capacity: each group of identical units has its
 * own. This block takes the place of the two sections that gave one figure for the whole place.
 *
 * It reads the PUBLIC projection only (`public-unit-projection.ts`), so unit names, calendar notes,
 * imported events and guests cannot reach the model: the input does not carry them.
 *
 * Labels are in Spanish like the rest of the context; the closed values use the wording of the
 * public page, in its language. Every text the owner wrote goes inside the owner-data fence.
 *
 * @module apps/api/services/ai-context/accommodation-units-context
 */

import { type Locale, pluralize, unitNounLabel } from '@repo/i18n';
import type {
    AccommodationPublicUnitFields,
    PublicCommonArea,
    PublicUnitGroup
} from '@repo/schemas';
import { amenityLabel, formatContextPrice, translateCatalogKey } from './listing-labels.js';
import { fenceOwnerValue, sanitizeOwnerDelimiters, truncateAtWord } from './owner-data-fence.js';

/**
 * Size limit of the whole block, in characters (about 6,000 tokens).
 *
 * 50 groups and 30 common areas are the most a listing can have. With names of 80 characters, and
 * only what is never cut (name, count, capacity, price; name and cost of an area), they take less
 * than 20,000 characters. The tests measure that case, so the limit always has room for it.
 */
export const CONTEXT_UNITS_MAX_CHARS = 24_000;

/** The longest group or area name a listing can save. A longer translation is not used. */
const NAME_MAX_CHARS = 80;

/** What is left of the optional parts at one step of the cut. */
interface DetailLevel {
    /** Longest description; 0 leaves them out. */
    readonly descriptionChars: number;
    /** Most amenities of one group; 0 leaves them out. */
    readonly amenities: number;
    /** Bedrooms, beds, bathroom, surface, and the hours of an area. */
    readonly secondaryFacts: boolean;
}

const ALL = Number.POSITIVE_INFINITY;

/** Descriptions are cut first, then amenities. The last step is only for an extreme listing. */
const DETAIL_LEVELS: readonly DetailLevel[] = [
    ...[ALL, 600, 400, 250, 150, 80, 0].map((descriptionChars) => ({
        descriptionChars,
        amenities: ALL,
        secondaryFacts: true
    })),
    ...[12, 6, 3, 0].map((amenities) => ({ descriptionChars: 0, amenities, secondaryFacts: true })),
    { descriptionChars: 0, amenities: 0, secondaryFacts: false }
];

const HEADING = '### Unidades, precios y capacidad';
const NO_SINGLE_FIGURE =
    'No hay un precio único ni una capacidad única para todo el lugar: dependen del grupo de unidades.';
const TRIMMED_NOTE =
    '(Parte del detalle de las unidades no se incluyó por espacio: si un dato no está arriba, decí que la ficha no lo detalla acá y sugerí consultar al lugar.)';

/** A text of the public page in the page's language, with its plural when it has a count. */
function pageText({
    key,
    locale,
    count
}: {
    readonly key: string;
    readonly locale: Locale;
    readonly count?: number;
}): string {
    const t = (suffix: string): string =>
        translateCatalogKey({ key: `accommodations.units.${suffix}`, locale }).label ?? suffix;
    if (count === undefined) return t(key);
    return pluralize({ t, key, count }).replaceAll('{{count}}', String(count));
}

/**
 * Makes an owner text safe for one line of the list. The fence removes its exact markers; this also
 * breaks what only looks like one (other case, spaces or invisible characters in the middle), and
 * removes the line breaks and invisible characters that could draw a false structure.
 */
function cleanOwnerText(text: string): string {
    return sanitizeOwnerDelimiters(
        text
            .replace(/[\p{Cf}\p{Cs}]/gu, '')
            .replace(/[\p{Cc}\s]+/gu, ' ')
            .replace(/[<＜]{2,}/g, '<')
            .replace(/[>＞]{2,}/g, '>')
    ).trim();
}

/** The owner's text in the page's language, else the original. Same rule as the public page. */
function resolveOwnerText({
    text,
    i18n,
    locale,
    maxTranslationChars = ALL
}: {
    readonly text: string | null;
    readonly i18n: PublicUnitGroup['nameI18n'];
    readonly locale: Locale;
    readonly maxTranslationChars?: number;
}): string {
    const translated = locale === 'es' ? '' : cleanOwnerText(i18n?.[locale] ?? '');
    return translated && translated.length <= maxTranslationChars
        ? translated
        : cleanOwnerText(text ?? '');
}

/** A fenced description no longer than the step allows, or nothing. */
function buildDescriptionLines({
    source,
    locale,
    maxChars
}: {
    readonly source: Pick<PublicUnitGroup, 'description' | 'descriptionI18n'>;
    readonly locale: Locale;
    readonly maxChars: number;
}): readonly string[] {
    if (maxChars === 0) return [];
    const text = resolveOwnerText({
        text: source.description,
        i18n: source.descriptionI18n,
        locale
    });
    if (!text) return [];
    // The cut goes before the fence, so it can never take the closing marker. A cut in the middle
    // of an emoji leaves half a character, which some providers reject.
    const cut = truncateAtWord(text, maxChars).replace(/\p{Cs}/gu, '');
    return [`  Descripción: ${fenceOwnerValue(cut)}`];
}

/** "1 cama doble, 2 camas simples". The saved list may repeat a kind, so it is added up. */
function describeBeds({
    beds,
    locale
}: {
    readonly beds: PublicUnitGroup['beds'];
    readonly locale: Locale;
}): string {
    const byKind = new Map<string, number>();
    for (const { kind, count } of beds) byKind.set(kind, (byKind.get(kind) ?? 0) + count);
    return [...byKind]
        .filter(([, count]) => count > 0)
        .map(([kind, count]) => pageText({ key: `bed.${kind}.full`, locale, count }))
        .join(', ');
}

/** The bathroom as the page tells it. Private and none contradict each other: it says neither. */
function describeBathroom({
    group: { bathroomKind, bathrooms, saleMode },
    locale
}: {
    readonly group: PublicUnitGroup;
    readonly locale: Locale;
}): string {
    if (bathroomKind === 'SHARED') return pageText({ key: 'card.sharedBathroom', locale });
    if (bathrooms === 0) return '';
    if (saleMode === 'BED') return pageText({ key: 'card.dormBathroom', locale });
    return bathrooms
        ? pageText({ key: 'card.bathrooms', locale, count: bathrooms })
        : pageText({ key: 'card.privateBathroom', locale });
}

/** What the group is, how many there are and how many people fit: never cut. */
function describeCapacity({
    group: { saleMode, capacity, operativeCount },
    unitNoun,
    locale
}: {
    readonly group: PublicUnitGroup;
    readonly unitNoun: NonNullable<AccommodationPublicUnitFields['unitNoun']>;
    readonly locale: Locale;
}): readonly string[] {
    if (saleMode === 'BED') {
        return [
            `Tipo: ${capacity ? pageText({ key: 'card.dormBeds', locale, count: capacity }) : pageText({ key: 'card.dorm', locale })}`,
            `Cantidad: ${operativeCount}`,
            `Capacidad: ${capacity ? '' : 'la cantidad de camas no figura en la ficha, '}${pageText({ key: 'card.guestPerBed', locale })}`
        ];
    }
    return [
        `Cantidad: ${unitNounLabel({ noun: unitNoun, count: operativeCount, locale })}`,
        `Capacidad de cada unidad: ${capacity ? pageText({ key: 'card.guests', locale, count: capacity }) : 'no figura en la ficha'}`
    ];
}

/** The price with its unit and currency, or that the listing does not say it: never cut. */
function describePrice({
    group: { price, currency, saleMode },
    locale
}: {
    readonly group: PublicUnitGroup;
    readonly locale: Locale;
}): string {
    if (!price) return 'Precio: no figura en la ficha, hay que consultarlo';
    const { text } = formatContextPrice({ amount: price, currency, locale });
    return saleMode === 'BED'
        ? `Precio por cama: ${text} ${pageText({ key: 'card.perBedAndNight', locale })}`
        : `Precio de cada unidad: ${text} ${pageText({ key: 'card.perNight', locale })}`;
}

/** What is cut only when nothing else is left to cut. */
function describeSecondaryFacts({
    group,
    unitNoun,
    locale
}: {
    readonly group: PublicUnitGroup;
    readonly unitNoun: AccommodationPublicUnitFields['unitNoun'];
    readonly locale: Locale;
}): readonly string[] {
    const { bedrooms, saleMode, areaM2 } = group;
    const isDorm = saleMode === 'BED';
    // A room with one bedroom only repeats itself, and a dorm has none to tell.
    const hasBedrooms = bedrooms !== null && !isDorm && !(unitNoun === 'ROOM' && bedrooms < 2);
    const beds = isDorm ? '' : describeBeds({ beds: group.beds, locale });
    const bathroom = describeBathroom({ group, locale });
    return [
        ...(hasBedrooms
            ? [
                  `Dormitorios: ${bedrooms === 0 ? pageText({ key: 'card.studio', locale }) : bedrooms}`
              ]
            : []),
        ...(beds ? [`Camas: ${beds}`] : []),
        ...(bathroom ? [`Baño: ${bathroom}`] : []),
        ...(areaM2 ? [`Superficie: ${areaM2} m²`] : [])
    ];
}

/** The lines of one group. */
function buildGroupLines({
    group,
    index,
    unitNoun,
    locale,
    level
}: {
    readonly group: PublicUnitGroup;
    readonly index: number;
    readonly unitNoun: NonNullable<AccommodationPublicUnitFields['unitNoun']>;
    readonly locale: Locale;
    readonly level: DetailLevel;
}): readonly string[] {
    const name = resolveOwnerText({
        text: group.name,
        i18n: group.nameI18n,
        locale,
        maxTranslationChars: NAME_MAX_CHARS
    });
    const facts = [
        ...describeCapacity({ group, unitNoun, locale }),
        ...(level.secondaryFacts ? describeSecondaryFacts({ group, unitNoun, locale }) : []),
        describePrice({ group, locale })
    ];
    const shown = group.amenities.slice(0, level.amenities);
    const hidden = group.amenities.length - shown.length;
    const labels = shown.map(({ slug }) => amenityLabel({ slug, locale }).label).join(', ');
    return [
        `- **Grupo ${index + 1}**: ${fenceOwnerValue(name)}`,
        `  ${facts.join('. ')}`,
        ...(labels
            ? [`  Comodidades propias: ${labels}${hidden > 0 ? ` (y ${hidden} más)` : ''}`]
            : []),
        ...buildDescriptionLines({ source: group, locale, maxChars: level.descriptionChars })
    ];
}

/** The lines of one common area. */
function buildAreaLines({
    area,
    locale,
    level
}: {
    readonly area: PublicCommonArea;
    readonly locale: Locale;
    readonly level: DetailLevel;
}): readonly string[] {
    const name = resolveOwnerText({
        text: area.name,
        i18n: area.nameI18n,
        locale,
        maxTranslationChars: NAME_MAX_CHARS
    });
    const schedule = level.secondaryFacts ? cleanOwnerText(area.schedule ?? '') : '';
    const cost = pageText({
        key: area.isPaidExtra ? 'commonAreas.paidExtra' : 'commonAreas.included',
        locale
    });
    return [
        `- ${fenceOwnerValue(name)}. Uso: ${cost}${schedule ? `. Horario: ${fenceOwnerValue(schedule)}` : ''}`,
        ...buildDescriptionLines({ source: area, locale, maxChars: level.descriptionChars })
    ];
}

/** Input of {@link buildUnitsContextBlock}. */
export interface UnitsContextInput {
    /** The public groups, in the owner's order. */
    readonly groups: AccommodationPublicUnitFields['unitGroups'];
    /** The public common areas, in the owner's order. */
    readonly commonAreas: AccommodationPublicUnitFields['commonAreas'];
    /** The owner's word for the units; "room" when there is none, as on the page. */
    readonly unitNoun: AccommodationPublicUnitFields['unitNoun'];
    /** Page locale. */
    readonly locale: Locale;
    /** Size limit of the block. */
    readonly maxChars?: number;
}

/**
 * Builds the units block. PURE: no I/O.
 *
 * Over the limit it cuts descriptions, then amenities, then the secondary facts, and says so. The
 * name, count, capacity and price of a group are never cut, whatever the limit.
 *
 * @param input - See {@link UnitsContextInput}.
 * @returns `{ block }`, heading included.
 */
export function buildUnitsContextBlock({
    groups,
    commonAreas,
    unitNoun,
    locale,
    maxChars = CONTEXT_UNITS_MAX_CHARS
}: UnitsContextInput): { readonly block: string } {
    const render = (level: DetailLevel, isCut: boolean): string =>
        [
            HEADING,
            NO_SINGLE_FIGURE,
            ...(groups.length === 0
                ? ['La ficha no tiene unidades publicadas en este momento.']
                : groups.flatMap((group, index) =>
                      buildGroupLines({ group, index, unitNoun: unitNoun ?? 'ROOM', locale, level })
                  )),
            ...(commonAreas.length === 0
                ? []
                : [
                      '',
                      '### Áreas comunes',
                      ...commonAreas.flatMap((area) => buildAreaLines({ area, locale, level }))
                  ]),
            ...(isCut ? [TRIMMED_NOTE] : [])
        ].join('\n');

    let block = '';
    for (const [step, level] of DETAIL_LEVELS.entries()) {
        block = render(level, step > 0);
        if (block.length <= maxChars) break;
    }
    return { block };
}

/**
 * The block when the units could not be read. It gives no figure: the ones saved on the listing
 * ("from" price, largest capacity) would be false for the whole place.
 *
 * @returns `{ block }`, heading included.
 */
export function buildUnitsUnavailableBlock(): { readonly block: string } {
    return {
        block: [
            HEADING,
            NO_SINGLE_FIGURE,
            'El detalle de las unidades, sus precios y su capacidad no está disponible en este momento: decilo así y sugerí consultar al lugar.'
        ].join('\n')
    };
}
