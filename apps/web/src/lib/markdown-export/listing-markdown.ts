/**
 * @file markdown-export/listing-markdown.ts
 * @description Markdown twins of the three listing detail pages (HOS-962):
 * accommodations, venues (comer y salir) and experiences.
 *
 * Each renderer receives the payload already projected by `pickPublicFields`,
 * so a field outside the allowlist cannot reach the output even by mistake.
 */

import { translateAmenityName } from '@/lib/catalog-names';
import { formatPrice } from '@/lib/format-utils';
import { buildMarkdownDocument, renderBulletList, renderLabelled } from './markdown-document';
import {
    amenityLabels,
    buildDescriptionSection,
    buildDestinationLines,
    buildFaqSection,
    buildHoursSection,
    buildMetaLines,
    buildReviewsSection,
    buildServicesSection,
    type MarkdownRenderContext,
    type ProjectedPayload,
    readNumber,
    readRecord,
    readRecords,
    readString,
    readStrings,
    resolveText,
    translateOr
} from './render-context';
import {
    buildCommonAreasSection,
    buildUnitCategoryLine,
    buildUnitPriceLine,
    buildUnitsSection,
    readListingUnits
} from './unit-markdown';

/** Input every listing renderer takes. */
export interface ListingMarkdownInput {
    /** Payload projected by `pickPublicFields`. */
    readonly payload: ProjectedPayload;
    /** Render context. */
    readonly context: MarkdownRenderContext;
}

/** Name + summary + body of a listing, resolved for the locale. */
function resolveListingTexts({ payload, context }: ListingMarkdownInput) {
    const { locale } = context;
    const name = resolveText({ payload, i18nKey: 'nameI18n', legacyKey: 'name', locale });
    const summary = resolveText({ payload, i18nKey: 'summaryI18n', legacyKey: 'summary', locale });
    const rich = resolveText({
        payload,
        i18nKey: 'richDescriptionI18n',
        legacyKey: 'richDescription',
        locale
    });
    const description = resolveText({
        payload,
        i18nKey: 'descriptionI18n',
        legacyKey: 'description',
        locale
    });
    return { name, summary, body: rich || description };
}

/**
 * Markdown twin of an accommodation detail page. A complex or hotel (HOS-55) swaps the single
 * capacity and price for its groups and common areas.
 *
 * @param input - See {@link ListingMarkdownInput}.
 * @returns The Markdown document.
 */
export function buildAccommodationMarkdown(input: ListingMarkdownInput): string {
    const { payload, context } = input;
    const { t, locale } = context;
    const { name, summary, body } = resolveListingTexts(input);

    const type = readString(payload, 'type');
    const extraInfo = readRecord(payload, 'extraInfo');
    // `undefined` for a common listing, whose document does not change.
    const units = readListingUnits({ payload });
    const details: string[] = [];
    if (type) {
        details.push(
            renderLabelled({
                label: t('common.markdownExport.labels.type'),
                value: translateOr({
                    t,
                    key: `accommodations.types.${type.toLowerCase()}`,
                    fallback: type
                })
            })
        );
    }
    if (units) details.push(buildUnitCategoryLine({ context, units, type }));
    // The single counts of a complex or hotel are derived from its groups: never said.
    const counts = units
        ? []
        : ([
              ['capacity', 'capacity'],
              ['bedrooms', 'bedrooms'],
              ['beds', 'beds'],
              ['bathrooms', 'bathrooms']
          ] as const);
    for (const [field, label] of counts) {
        const value = readNumber(extraInfo, field);
        if (value !== null && value > 0) {
            details.push(
                renderLabelled({
                    label: t(`common.markdownExport.labels.${label}`),
                    value: String(value)
                })
            );
        }
    }

    const price = readRecord(payload, 'price');
    const amount = readNumber(price, 'price');
    const prices = units
        ? buildUnitPriceLine({ context, units })
        : amount !== null && amount > 0
          ? renderLabelled({
                label: t('common.markdownExport.labels.priceFrom'),
                value: `${formatPrice({ amount, currency: readString(price, 'currency') || 'ARS', locale })} ${t('common.markdownExport.labels.perNight')}`
            })
          : '';

    const features = readRecords(payload, 'features')
        .map((item) => readString(item, 'slug'))
        .filter((slug) => slug.length > 0)
        .map((slug) =>
            translateOr({
                t,
                key: `accommodations.featureNames.${slug}`,
                fallback: translateAmenityName({ t, name: slug })
            })
        );

    return buildMarkdownDocument({
        title: name,
        summary,
        meta: buildMetaLines({ context, payload }),
        sections: [
            buildDescriptionSection({ context, body }),
            {
                key: 'location',
                heading: t('common.markdownExport.sections.location'),
                body: buildDestinationLines({
                    context,
                    destination: readRecord(payload, 'cityDestination')
                }).join('\n')
            },
            {
                key: 'details',
                heading: t('common.markdownExport.sections.details'),
                body: details.map((line) => `- ${line}`).join('\n')
            },
            ...(units ? [buildUnitsSection({ context, units })] : []),
            buildServicesSection({
                context,
                groups: [
                    {
                        label: t('common.markdownExport.labels.amenities'),
                        items: amenityLabels({ context, payload })
                    },
                    { label: t('common.markdownExport.labels.features'), items: features }
                ]
            }),
            ...(units ? [buildCommonAreasSection({ context, units })] : []),
            { key: 'prices', heading: t('common.markdownExport.sections.prices'), body: prices },
            buildFaqSection({ context }),
            buildReviewsSection({ context, payload })
        ]
    });
}

/**
 * Markdown twin of a venue (comer y salir) detail page.
 *
 * @param input - See {@link ListingMarkdownInput}.
 * @returns The Markdown document.
 */
export function buildVenueMarkdown(input: ListingMarkdownInput): string {
    const { payload, context } = input;
    const { t } = context;
    const { name, summary, body } = resolveListingTexts(input);

    const type = readString(payload, 'type');
    const priceRange = readString(payload, 'priceRange');
    const details = type
        ? [
              renderLabelled({
                  label: t('common.markdownExport.labels.type'),
                  value: translateOr({ t, key: `venue.types.${type}`, fallback: type })
              })
          ]
        : [];

    return buildMarkdownDocument({
        title: name,
        summary,
        meta: buildMetaLines({ context, payload }),
        sections: [
            buildDescriptionSection({ context, body }),
            {
                key: 'location',
                heading: t('common.markdownExport.sections.location'),
                body: buildDestinationLines({
                    context,
                    destination: readRecord(payload, 'destination')
                }).join('\n')
            },
            {
                key: 'details',
                heading: t('common.markdownExport.sections.details'),
                body: details.map((line) => `- ${line}`).join('\n')
            },
            buildHoursSection({ context, payload }),
            buildServicesSection({
                context,
                groups: [
                    {
                        label: t('common.markdownExport.labels.amenities'),
                        items: amenityLabels({ context, payload })
                    }
                ]
            }),
            {
                key: 'prices',
                heading: t('common.markdownExport.sections.prices'),
                body: priceRange
                    ? renderLabelled({
                          label: t('common.markdownExport.labels.priceRange'),
                          value: translateOr({
                              t,
                              key: `venue.card.priceRange.${priceRange}`,
                              fallback: priceRange
                          })
                      })
                    : ''
            },
            buildFaqSection({ context }),
            buildReviewsSection({ context, payload })
        ]
    });
}

/** The price line of an experience (centavos in the payload). */
function experiencePriceLine({ payload, context }: ListingMarkdownInput): string {
    const { t, locale } = context;
    if (payload.isPriceOnRequest === true) return t('common.markdownExport.labels.priceOnRequest');
    const cents = readNumber(payload, 'priceFrom');
    if (cents === null || cents <= 0) return '';
    const unit = readString(payload, 'priceUnit');
    const unitLabel = unit
        ? translateOr({ t, key: `experience.priceUnit.${unit}`, fallback: '' })
        : '';
    const amount = formatPrice({ amount: cents / 100, currency: 'ARS', locale });
    return renderLabelled({
        label: t('common.markdownExport.labels.priceFrom'),
        value: [amount, unitLabel].filter(Boolean).join(' ')
    });
}

/**
 * Markdown twin of an experience detail page.
 *
 * @param input - See {@link ListingMarkdownInput}.
 * @returns The Markdown document.
 */
export function buildExperienceMarkdown(input: ListingMarkdownInput): string {
    const { payload, context } = input;
    const { t } = context;
    const { name, summary, body } = resolveListingTexts(input);

    const type = readString(payload, 'type');
    const duration = readNumber(payload, 'durationMinutes');
    const details: string[] = [];
    if (type) {
        details.push(
            renderLabelled({
                label: t('common.markdownExport.labels.type'),
                value: translateOr({ t, key: `experience.type.${type}`, fallback: type })
            })
        );
    }
    if (duration !== null && duration > 0) {
        details.push(
            renderLabelled({
                label: t('common.markdownExport.labels.duration'),
                value: context.tPlural('common.markdownExport.labels.durationMinutes', duration)
            })
        );
    }

    const meetingPoint = readString(payload, 'meetingPoint');
    const locationLines = [
        ...buildDestinationLines({ context, destination: readRecord(payload, 'destination') })
    ];
    if (meetingPoint) {
        locationLines.push(
            renderLabelled({
                label: t('common.markdownExport.labels.meetingPoint'),
                value: meetingPoint
            })
        );
    }
    // Directions are an entitlement-gated block (HOS-1049): the page shows them
    // only when the payload says so, and so does this document.
    const directions =
        payload.meetingPointDirectionsEnabled === true
            ? readStrings(payload, 'meetingPointDirections')
            : [];

    const whatToBring = readStrings(payload, 'whatToBring');
    const requirements = readStrings(payload, 'requirements');
    const requirementBlocks: string[] = [];
    if (whatToBring.length > 0) {
        requirementBlocks.push(
            `### ${t('common.markdownExport.labels.whatToBring')}\n\n${renderBulletList({ items: whatToBring })}`
        );
    }
    if (requirements.length > 0) {
        requirementBlocks.push(
            `### ${t('common.markdownExport.labels.requirements')}\n\n${renderBulletList({ items: requirements })}`
        );
    }

    return buildMarkdownDocument({
        title: name,
        summary,
        meta: buildMetaLines({ context, payload }),
        sections: [
            buildDescriptionSection({ context, body }),
            {
                key: 'location',
                heading: t('common.markdownExport.sections.location'),
                body: locationLines.join('\n\n')
            },
            {
                key: 'directions',
                heading: t('common.markdownExport.sections.directions'),
                body: directions
                    .map(
                        (step, index) =>
                            `${index + 1}. ${renderBulletList({ items: [step] }).slice(2)}`
                    )
                    .join('\n')
            },
            {
                key: 'details',
                heading: t('common.markdownExport.sections.details'),
                body: details.map((line) => `- ${line}`).join('\n')
            },
            buildHoursSection({ context, payload }),
            {
                key: 'prices',
                heading: t('common.markdownExport.sections.prices'),
                body: experiencePriceLine(input)
            },
            {
                key: 'requirements',
                heading: t('common.markdownExport.sections.requirements'),
                body: requirementBlocks.join('\n\n')
            },
            buildServicesSection({
                context,
                groups: [
                    {
                        label: t('common.markdownExport.labels.amenities'),
                        items: amenityLabels({ context, payload })
                    }
                ]
            }),
            buildFaqSection({ context }),
            buildReviewsSection({ context, payload })
        ]
    });
}
