/**
 * HOS-962 — the fields a Markdown twin may read.
 *
 * Four locks on `MARKDOWN_PUBLIC_FIELDS`:
 *
 * 1. FROZEN: the allowlist is spelled out here literally. Adding a field fails
 *    until this test is edited too — on purpose, so a new field is a reviewed
 *    decision, never a side effect.
 * 2. PUBLIC: every top-level field exists on the entity's `*PublicSchema` (the
 *    API's own definition of what a stranger may read).
 * 3. NOT PRIVATE: no field, at any depth, names contact data, ids, the owner,
 *    coordinates or an address.
 * 4. ALIGNED WITH THE AI CHAT (HOS-888): for the three listings that have an
 *    AI chat, every field is one the API's AI context builder reads. The
 *    definition lives in `apps/api/src/services/` and cannot be imported from
 *    the web, so the evidence is read from its SOURCE: if the AI stops reading
 *    a field, or a field is added here that the AI does not read, this fails.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    AccommodationPublicDetailSchema,
    DestinationPublicSchema,
    EventPublicSchema,
    ExperiencePublicSchema,
    PostPublicSchema,
    VenuePublicSchema
} from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    MARKDOWN_PUBLIC_FIELDS,
    type MarkdownEntityType,
    type PublicFieldAllowlist,
    pickPublicFields
} from '@/lib/markdown-export/public-fields';

/** Flattens an allowlist into dotted paths (`price.currency`). */
function paths(allowlist: PublicFieldAllowlist, prefix = ''): string[] {
    return Object.entries(allowlist).flatMap(([field, rule]) =>
        rule === true ? [`${prefix}${field}`] : paths(rule, `${prefix}${field}.`)
    );
}

const FROZEN: Readonly<Record<MarkdownEntityType, readonly string[]>> = {
    accommodation: [
        'slug',
        'name',
        'nameI18n',
        'summary',
        'summaryI18n',
        'description',
        'descriptionI18n',
        'richDescription',
        'richDescriptionI18n',
        'type',
        'cityDestination.name',
        'cityDestination.slug',
        'extraInfo.capacity',
        'extraInfo.bedrooms',
        'extraInfo.beds',
        'extraInfo.bathrooms',
        'price.price',
        'price.currency',
        'amenities.slug',
        'features.slug',
        'family',
        'unitNoun',
        'unitCount',
        'unitGroups.name',
        'unitGroups.nameI18n',
        'unitGroups.description',
        'unitGroups.descriptionI18n',
        'unitGroups.saleMode',
        'unitGroups.price',
        'unitGroups.currency',
        'unitGroups.capacity',
        'unitGroups.bedrooms',
        'unitGroups.bathrooms',
        'unitGroups.bathroomKind',
        'unitGroups.beds.kind',
        'unitGroups.beds.count',
        'unitGroups.areaM2',
        'unitGroups.operativeCount',
        'unitGroups.amenities.slug',
        'commonAreas.name',
        'commonAreas.nameI18n',
        'commonAreas.description',
        'commonAreas.descriptionI18n',
        'commonAreas.schedule',
        'commonAreas.isPaidExtra',
        'faqs.question',
        'faqs.answer',
        'faqs.questionI18n',
        'faqs.answerI18n',
        'faqs.isUsableByAi',
        'averageRating',
        'reviewsCount'
    ],
    venue: [
        'slug',
        'name',
        'nameI18n',
        'summary',
        'summaryI18n',
        'description',
        'descriptionI18n',
        'richDescription',
        'type',
        'destination.name',
        'destination.slug',
        'priceRange',
        'openingHours',
        'amenities.slug',
        'faqs.question',
        'faqs.answer',
        'faqs.questionI18n',
        'faqs.answerI18n',
        'faqs.isUsableByAi',
        'averageRating',
        'reviewsCount'
    ],
    experience: [
        'slug',
        'name',
        'nameI18n',
        'summary',
        'summaryI18n',
        'description',
        'descriptionI18n',
        'richDescription',
        'type',
        'destination.name',
        'destination.slug',
        'priceFrom',
        'priceUnit',
        'isPriceOnRequest',
        'durationMinutes',
        'openingHours',
        'meetingPoint',
        'meetingPointDirections',
        'meetingPointDirectionsEnabled',
        'whatToBring',
        'requirements',
        'amenities.slug',
        'faqs.question',
        'faqs.answer',
        'faqs.questionI18n',
        'faqs.answerI18n',
        'faqs.isUsableByAi',
        'averageRating',
        'reviewsCount'
    ],
    destination: [
        'slug',
        'name',
        'summary',
        'summaryI18n',
        'description',
        'descriptionI18n',
        'destinationType',
        'faqs.question',
        'faqs.answer',
        'faqs.questionI18n',
        'faqs.answerI18n',
        'averageRating',
        'reviewsCount'
    ],
    event: [
        'slug',
        'name',
        'nameI18n',
        'summary',
        'summaryI18n',
        'description',
        'descriptionI18n',
        'category',
        'date.start',
        'date.end',
        'date.isAllDay',
        'pricing.isFree',
        'pricing.price',
        'pricing.priceFrom',
        'pricing.priceTo',
        'pricing.currency',
        'location.placeName',
        'location.cityDestination.name',
        'location.cityDestination.slug'
    ],
    post: [
        'slug',
        'title',
        'titleI18n',
        'summary',
        'summaryI18n',
        'content',
        'contentI18n',
        'category',
        'publishedAt',
        'updatedAt'
    ]
};

const PUBLIC_SCHEMAS: Readonly<Record<MarkdownEntityType, { readonly shape: object }>> = {
    // The detail schema: the unit fields (HOS-55) are only there.
    accommodation: AccommodationPublicDetailSchema,
    venue: VenuePublicSchema,
    experience: ExperiencePublicSchema,
    destination: DestinationPublicSchema,
    event: EventPublicSchema,
    post: PostPublicSchema
};

/** Any path segment matching this is private and must never be allowlisted. */
const PRIVATE_SEGMENT =
    /^(id|\w+Id|owner|contactInfo|email|\w*Email|phone|\w*Phone|whatsapp|socialNetworks|coordinates|lat|long|\w+Lat|\w+Long|street|number|floor|apartment|address|fullAddress|media|seo|visibility|moderationState|lifecycleState|organizer|author|contact\w*)$/;

describe('MARKDOWN_PUBLIC_FIELDS', () => {
    const entities = Object.keys(FROZEN) as MarkdownEntityType[];

    it('covers exactly the six public detail entities', () => {
        expect(Object.keys(MARKDOWN_PUBLIC_FIELDS).sort()).toEqual([...entities].sort());
    });

    for (const entityType of entities) {
        describe(entityType, () => {
            const allPaths = paths(MARKDOWN_PUBLIC_FIELDS[entityType]);

            it('is frozen: adding or removing a field must edit this test', () => {
                expect(allPaths).toEqual(FROZEN[entityType]);
            });

            it('only names fields of the public schema', () => {
                const shapeKeys = Object.keys(PUBLIC_SCHEMAS[entityType].shape);
                for (const field of Object.keys(MARKDOWN_PUBLIC_FIELDS[entityType])) {
                    expect(shapeKeys, `${entityType}.${field}`).toContain(field);
                }
            });

            it('never names a private field, at any depth', () => {
                for (const path of allPaths) {
                    for (const segment of path.split('.')) {
                        expect(PRIVATE_SEGMENT.test(segment), `${entityType}: ${path}`).toBe(false);
                    }
                }
            });
        });
    }
});

describe('pickPublicFields', () => {
    it('drops every field outside the allowlist, nested ones included', () => {
        // Arrange
        const payload = {
            id: 'x',
            name: 'Casa',
            ownerId: 'o',
            contactInfo: { mobilePhone: '1' },
            price: { price: 10, currency: 'ARS', discounts: [{ secret: true }] },
            faqs: [{ id: 'f', question: 'Q', answer: 'A', isUsableByAi: false, category: 'c' }],
            amenities: [{ amenityId: 'a', slug: 'wifi', additionalCost: 5 }],
            cityDestination: { id: 'd', name: 'Colón', slug: 'colon', pathIds: 'p' }
        };

        // Act
        const projected = pickPublicFields({ entityType: 'accommodation', payload });

        // Assert
        expect(projected).toEqual({
            name: 'Casa',
            price: { price: 10, currency: 'ARS' },
            faqs: [{ question: 'Q', answer: 'A', isUsableByAi: false }],
            amenities: [{ slug: 'wifi' }],
            cityDestination: { name: 'Colón', slug: 'colon' }
        });
    });

    it('keeps a null nested object as null and ignores a scalar where an object belongs', () => {
        const projected = pickPublicFields({
            entityType: 'accommodation',
            payload: { price: null, extraInfo: 'oops' }
        });

        expect(projected).toEqual({ price: null });
    });
});

/**
 * AI-context evidence per listing (HOS-888). Each Markdown field maps to the
 * token its AI context builder uses to read the same information. Fields
 * normalize first: an `…I18n` sibling and the `rich…` variant are the same
 * prose as their base field.
 */
const AI_CONTEXT: Readonly<
    Record<
        'accommodation' | 'venue' | 'experience',
        { readonly file: string; readonly evidence: Readonly<Record<string, string>> }
    >
> = {
    accommodation: {
        file: 'accommodation-ai-context.ts',
        evidence: {
            name: 'accommodation.name',
            summary: 'accommodation.summary',
            description: 'accommodation.description',
            type: 'accommodation.type',
            cityDestination: 'accommodation.destination',
            extraInfo: 'accommodation.extraInfo',
            price: 'accommodation.price',
            amenities: 'safeLoadAmenities',
            features: 'safeLoadFeatures',
            faqs: 'safeLoadFaqs',
            averageRating: 'accommodation.averageRating',
            reviewsCount: 'accommodation.reviewsCount',
            // HOS-55: a complex or hotel. The fields of a group or area are checked below.
            family: 'accommodation.family',
            unitNoun: 'units.unitNoun',
            // The chat counts the units of each group; their sum is this field.
            unitCount: 'units.unitGroups',
            unitGroups: 'units.unitGroups',
            commonAreas: 'units.commonAreas'
        }
    },
    venue: {
        file: 'ai-context/venue-ai-context.ts',
        evidence: {
            name: 'venue.name',
            summary: 'venue.summary',
            description: 'venue.description',
            type: 'venue.type',
            priceRange: 'venue.priceRange',
            openingHours: 'venue.openingHours',
            amenities: 'safeLoadListingAmenities',
            faqs: 'safeLoadFaqs',
            averageRating: 'venue.averageRating',
            reviewsCount: 'venue.reviewsCount'
        }
    },
    experience: {
        file: 'ai-context/experience-ai-context.ts',
        evidence: {
            name: 'experience.name',
            summary: 'experience.summary',
            description: 'experience.description',
            type: 'experience.type',
            priceFrom: 'experience.priceFrom',
            priceUnit: 'experience.priceUnit',
            isPriceOnRequest: 'experience.isPriceOnRequest',
            durationMinutes: 'experience.durationMinutes',
            openingHours: 'experience.openingHours',
            meetingPoint: 'experience.meetingPoint',
            meetingPointDirections: 'experience.meetingPointDirections',
            meetingPointDirectionsEnabled: 'includeDirections',
            whatToBring: 'experience.whatToBring',
            requirements: 'experience.requirements',
            amenities: 'safeLoadListingAmenities',
            faqs: 'safeLoadFaqs',
            averageRating: 'experience.averageRating',
            reviewsCount: 'experience.reviewsCount'
        }
    }
};

/**
 * Fields with no AI counterpart, each for a stated reason. Frozen too.
 * - `slug`: the URL itself, not content.
 * - `destination`: a reference to another PUBLIC entity (its name and its own
 *   public URL), shown on every card of the site.
 */
const AI_EXEMPT: Readonly<Record<keyof typeof AI_CONTEXT, readonly string[]>> = {
    accommodation: ['slug'],
    venue: ['slug', 'destination'],
    experience: ['slug', 'destination']
};

/**
 * What the units context builder reads of each group and common area (HOS-55), by the path of the
 * Markdown field. Every `unitGroups.*` and `commonAreas.*` path needs an entry.
 */
const UNIT_EVIDENCE: Readonly<Record<string, string>> = {
    'unitGroups.name': 'text: group.name',
    'unitGroups.nameI18n': 'i18n: group.nameI18n',
    'unitGroups.description': 'text: source.description',
    'unitGroups.descriptionI18n': 'i18n: source.descriptionI18n',
    'unitGroups.saleMode': "saleMode === 'BED'",
    'unitGroups.price': 'amount: price',
    'unitGroups.currency': 'formatContextPrice({ amount: price, currency',
    'unitGroups.capacity': 'count: capacity',
    'unitGroups.bedrooms': 'bedrooms === 0',
    'unitGroups.bathrooms': 'count: bathrooms',
    'unitGroups.bathroomKind': "bathroomKind === 'SHARED'",
    'unitGroups.beds.kind': 'const { kind, count } of beds',
    'unitGroups.beds.count': 'beds: group.beds',
    'unitGroups.areaM2': 'Superficie: ',
    'unitGroups.operativeCount': 'count: operativeCount',
    'unitGroups.amenities.slug': 'group.amenities',
    'commonAreas.name': 'text: area.name',
    'commonAreas.nameI18n': 'i18n: area.nameI18n',
    'commonAreas.description': 'source: area',
    'commonAreas.descriptionI18n': 'source: area',
    'commonAreas.schedule': 'area.schedule',
    'commonAreas.isPaidExtra': 'area.isPaidExtra'
};

/** `nameI18n` → `name`, `richDescription(I18n)` → `description`. */
function concept(field: string): string {
    const base = field.replace(/I18n$/, '');
    return base === 'richDescription' ? 'description' : base;
}

describe('alignment with the AI chat context (HOS-888)', () => {
    for (const [entityType, { file, evidence }] of Object.entries(AI_CONTEXT) as [
        keyof typeof AI_CONTEXT,
        (typeof AI_CONTEXT)[keyof typeof AI_CONTEXT]
    ][]) {
        const source = readFileSync(
            resolve(__dirname, '../../../../api/src/services', file),
            'utf8'
        );

        it(`${entityType}: every Markdown field is read by the AI context`, () => {
            for (const field of Object.keys(MARKDOWN_PUBLIC_FIELDS[entityType])) {
                if (AI_EXEMPT[entityType].includes(field)) continue;
                const token = evidence[concept(field)];
                expect(token, `${entityType}.${field} has no AI evidence`).toBeDefined();
                expect(source, `${file} no longer reads ${token}`).toContain(token as string);
            }
        });
    }

    it('accommodation: every unit and common area field is read by the units context', () => {
        const source = readFileSync(
            resolve(
                __dirname,
                '../../../../api/src/services/ai-context/accommodation-units-context.ts'
            ),
            'utf8'
        );
        const unitPaths = paths(MARKDOWN_PUBLIC_FIELDS.accommodation).filter((path) =>
            /^(unitGroups|commonAreas)\./.test(path)
        );

        expect(unitPaths.length).toBeGreaterThan(0);
        expect(unitPaths.sort()).toEqual(Object.keys(UNIT_EVIDENCE).sort());
        for (const [path, token] of Object.entries(UNIT_EVIDENCE)) {
            expect(source, `the units context no longer reads ${path}`).toContain(token);
        }
    });
});
