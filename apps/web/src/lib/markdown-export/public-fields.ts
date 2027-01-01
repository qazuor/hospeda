/**
 * @file markdown-export/public-fields.ts
 * @description The fields of a public payload the `.md` twin of a detail page
 * may read (HOS-962).
 *
 * The Markdown export is read by AI agents, so it follows the same definition
 * of "public" the on-site AI chat uses (HOS-888). That definition lives in the
 * API (`apps/api/src/services/ai-context/`) as the fields each context builder
 * reads from the listing row; it is not importable from the web. So:
 *
 * - every renderer reads ONLY the projection {@link pickPublicFields} returns,
 *   never the raw payload: a field missing from the allowlist below is
 *   `undefined` to the renderer, whatever the API starts sending;
 * - `test/lib/markdown-export/public-fields.test.ts` freezes this allowlist
 *   (adding a field fails), asserts every field exists on the entity's
 *   `*PublicSchema`, that none is a private field, and — for the three
 *   listings that have an AI chat — that every field is one the API's AI
 *   context reads (it reads the API source). If the AI stops reading a field,
 *   or a field is added here that the AI does not read, the test fails.
 *
 * Deliberately absent, for every entity: ids, owner, contact info, emails,
 * phones, WhatsApp, social networks, coordinates and street addresses, media,
 * SEO overrides, moderation/visibility state.
 *
 * Shape: `true` keeps a scalar (or an i18n object as a whole); a nested
 * allowlist keeps an object, or every element of an array, projected the same
 * way.
 */

/** Allowlist node: keep the value as is, or project it with a nested allowlist. */
export type PublicFieldRule = true | PublicFieldAllowlist;

/** Field name → rule. */
export interface PublicFieldAllowlist {
    readonly [field: string]: PublicFieldRule;
}

/** Entities that have a Markdown twin. */
export type MarkdownEntityType =
    | 'accommodation'
    | 'venue'
    | 'experience'
    | 'destination'
    | 'event'
    | 'post';

/** FAQ items: question/answer text only (owner-authored, shown on the page). */
const FAQ_FIELDS: PublicFieldAllowlist = {
    question: true,
    answer: true,
    questionI18n: true,
    answerI18n: true
};

/**
 * FAQ items of a listing with an AI chat: the text plus the channel flag that
 * decides whether an agent may use the FAQ (HOS-393). The flag is read to
 * filter, never rendered.
 */
const LISTING_FAQ_FIELDS: PublicFieldAllowlist = { ...FAQ_FIELDS, isUsableByAi: true };

/** Catalog relation items: the slug resolves to the localized label. */
const CATALOG_ITEM_FIELDS: PublicFieldAllowlist = { slug: true };

/** A reference to a public destination: its name and its own public slug. */
const DESTINATION_REF_FIELDS: PublicFieldAllowlist = { name: true, slug: true };

/**
 * The units of a complex or hotel (HOS-55): the public fields of the detail page, without the ids
 * of the groups and areas and without their photos.
 */
const UNIT_GROUP_FIELDS: PublicFieldAllowlist = {
    name: true,
    nameI18n: true,
    description: true,
    descriptionI18n: true,
    saleMode: true,
    price: true,
    currency: true,
    capacity: true,
    bedrooms: true,
    bathrooms: true,
    bathroomKind: true,
    beds: { kind: true, count: true },
    areaM2: true,
    operativeCount: true,
    amenities: CATALOG_ITEM_FIELDS
};

/** The shared spaces of a complex or hotel (HOS-55). */
const COMMON_AREA_FIELDS: PublicFieldAllowlist = {
    name: true,
    nameI18n: true,
    description: true,
    descriptionI18n: true,
    schedule: true,
    isPaidExtra: true
};

/**
 * The allowlist per entity. Frozen by a test: change it only together with
 * the AI chat context (HOS-888) and the test's snapshot.
 */
export const MARKDOWN_PUBLIC_FIELDS: Readonly<Record<MarkdownEntityType, PublicFieldAllowlist>> = {
    accommodation: {
        slug: true,
        name: true,
        nameI18n: true,
        summary: true,
        summaryI18n: true,
        description: true,
        descriptionI18n: true,
        richDescription: true,
        richDescriptionI18n: true,
        type: true,
        cityDestination: DESTINATION_REF_FIELDS,
        extraInfo: { capacity: true, bedrooms: true, beds: true, bathrooms: true },
        price: { price: true, currency: true },
        amenities: CATALOG_ITEM_FIELDS,
        features: CATALOG_ITEM_FIELDS,
        family: true,
        unitNoun: true,
        unitCount: true,
        unitGroups: UNIT_GROUP_FIELDS,
        commonAreas: COMMON_AREA_FIELDS,
        faqs: LISTING_FAQ_FIELDS,
        averageRating: true,
        reviewsCount: true
    },
    venue: {
        slug: true,
        name: true,
        nameI18n: true,
        summary: true,
        summaryI18n: true,
        description: true,
        descriptionI18n: true,
        richDescription: true,
        type: true,
        destination: DESTINATION_REF_FIELDS,
        priceRange: true,
        openingHours: true,
        amenities: CATALOG_ITEM_FIELDS,
        faqs: LISTING_FAQ_FIELDS,
        averageRating: true,
        reviewsCount: true
    },
    experience: {
        slug: true,
        name: true,
        nameI18n: true,
        summary: true,
        summaryI18n: true,
        description: true,
        descriptionI18n: true,
        richDescription: true,
        type: true,
        destination: DESTINATION_REF_FIELDS,
        priceFrom: true,
        priceUnit: true,
        isPriceOnRequest: true,
        durationMinutes: true,
        openingHours: true,
        meetingPoint: true,
        meetingPointDirections: true,
        meetingPointDirectionsEnabled: true,
        whatToBring: true,
        requirements: true,
        amenities: CATALOG_ITEM_FIELDS,
        faqs: LISTING_FAQ_FIELDS,
        averageRating: true,
        reviewsCount: true
    },
    destination: {
        slug: true,
        name: true,
        summary: true,
        summaryI18n: true,
        description: true,
        descriptionI18n: true,
        destinationType: true,
        faqs: FAQ_FIELDS,
        averageRating: true,
        reviewsCount: true
    },
    event: {
        slug: true,
        name: true,
        nameI18n: true,
        summary: true,
        summaryI18n: true,
        description: true,
        descriptionI18n: true,
        category: true,
        date: { start: true, end: true, isAllDay: true },
        pricing: { isFree: true, price: true, priceFrom: true, priceTo: true, currency: true },
        location: { placeName: true, cityDestination: DESTINATION_REF_FIELDS }
    },
    post: {
        slug: true,
        title: true,
        titleI18n: true,
        summary: true,
        summaryI18n: true,
        content: true,
        contentI18n: true,
        category: true,
        publishedAt: true,
        updatedAt: true
    }
};

/** Whether a value is a plain (non-array) object. */
function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Projects one value through a rule. Returns `undefined` when nothing survives. */
function projectValue(value: unknown, rule: PublicFieldRule): unknown {
    if (value === undefined) return undefined;
    if (rule === true) return value;
    if (Array.isArray(value)) {
        return value
            .map((item) => (isPlainObject(item) ? projectObject(item, rule) : undefined))
            .filter((item) => item !== undefined);
    }
    if (isPlainObject(value)) return projectObject(value, rule);
    // A scalar where an object was expected (or null): nothing nested to keep.
    return value === null ? null : undefined;
}

/** Projects an object through an allowlist. */
function projectObject(
    source: Readonly<Record<string, unknown>>,
    allowlist: PublicFieldAllowlist
): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [field, rule] of Object.entries(allowlist)) {
        const projected = projectValue(source[field], rule);
        if (projected !== undefined) out[field] = projected;
    }
    return out;
}

/**
 * Projects a raw public API payload onto the entity's Markdown allowlist.
 *
 * @param params.entityType - Which allowlist applies.
 * @param params.payload - The raw public detail payload.
 * @returns A new object holding only allowlisted fields (nested objects and
 *   array items projected recursively).
 *
 * @example
 * pickPublicFields({ entityType: 'post', payload: { title: 'A', authorId: 'x' } });
 * // → { title: 'A' }
 */
export function pickPublicFields({
    entityType,
    payload
}: {
    readonly entityType: MarkdownEntityType;
    readonly payload: Readonly<Record<string, unknown>>;
}): Readonly<Record<string, unknown>> {
    return projectObject(payload, MARKDOWN_PUBLIC_FIELDS[entityType]);
}
