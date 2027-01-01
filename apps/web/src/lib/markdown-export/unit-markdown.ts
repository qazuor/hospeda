/**
 * @file markdown-export/unit-markdown.ts
 * @description What the Markdown twin of a complex or hotel says about its units and common areas
 * (HOS-55). Every text comes from the builders of the public page, so the two cannot disagree.
 *
 * Reads the PROJECTED payload (`pickPublicFields`): it carries no id and no photo. The owner's
 * texts are escaped like every other field.
 */

import type {
    AccommodationPublicUnitFields,
    PublicCommonArea,
    PublicUnitGroup
} from '@repo/schemas';
import { getListingContactPrice } from '../listing-contact/listing-contact-price';
import { buildCommonAreas, buildUnitGroupSection } from '../units/unit-group-view';
import { placeOf, resolveFromPrice } from '../units/unit-page-facts';
import { type MarkdownSection, renderBulletList, renderLabelled } from './markdown-document';
import {
    type MarkdownRenderContext,
    type ProjectedPayload,
    readRecords,
    readString
} from './render-context';
import { escapeMarkdownText } from './rich-text-to-markdown';

/**
 * The unit fields of the projected payload. The page's builders expect ids and photos, which the
 * document never says: they are filled empty.
 *
 * @param input.payload - The projected payload.
 * @returns The fields, or `undefined` for a common listing.
 */
export function readListingUnits({
    payload
}: {
    readonly payload: ProjectedPayload;
}): AccommodationPublicUnitFields | undefined {
    const family = readString(payload, 'family');
    if (family !== 'COMPLEX' && family !== 'HOTEL') return undefined;
    const unitGroups = readRecords(payload, 'unitGroups').map(
        (group) =>
            ({
                ...group,
                id: '',
                photos: [],
                beds: readRecords(group, 'beds'),
                amenities: readRecords(group, 'amenities')
                // TYPE-WORKAROUND: public shape minus ids and photos, filled here.
            }) as unknown as PublicUnitGroup
    );
    // TYPE-WORKAROUND: same as the groups above.
    const commonAreas = readRecords(payload, 'commonAreas').map(
        (area) => ({ ...area, id: '', photos: [] }) as unknown as PublicCommonArea
    );
    return {
        family,
        unitNoun: payload.unitNoun as AccommodationPublicUnitFields['unitNoun'],
        unitCount: payload.unitCount as number,
        unitGroups,
        commonAreas
    };
}

/** A `###` heading with an owner's name, which cannot declare a section anchor of its own. */
function ownerHeading(name: string): string {
    return `### ${escapeMarkdownText({ text: name }).trim().replaceAll('{#', '{\\#')}`;
}

/** The blocks of one group or area, without the empty ones. */
function joinBlocks(blocks: readonly string[]): string {
    return blocks.filter(Boolean).join('\n\n');
}

/**
 * The category of the listing: complex, hotel or hostel.
 *
 * @returns The labelled line of the details section.
 */
export function buildUnitCategoryLine({
    context: { t },
    units,
    type
}: {
    readonly context: MarkdownRenderContext;
    readonly units: AccommodationPublicUnitFields;
    readonly type: string;
}): string {
    const place = placeOf({ family: units.family, type });
    return renderLabelled({
        label: t('common.markdownExport.labels.category'),
        value: t(
            place === 'complex'
                ? 'accommodations.units.listing.complex'
                : `accommodations.types.${place}`
        )
    });
}

/**
 * The "From" price of the page, per night or per bed.
 *
 * @returns The labelled line, or `''` when no group has a price.
 */
export function buildUnitPriceLine({
    context: { t, locale },
    units
}: {
    readonly context: MarkdownRenderContext;
    readonly units: AccommodationPublicUnitFields;
}): string {
    const price = resolveFromPrice({ unitGroups: units.unitGroups });
    if (price.onRequest) return '';
    const display = getListingContactPrice({ price, locale });
    if (!display) return '';
    return renderLabelled({
        label: t('common.markdownExport.labels.priceFrom'),
        value: [display.amount, display.unit].filter(Boolean).join(' ')
    });
}

/**
 * The unit cards of the page: one block for each group.
 *
 * @returns The section; its body is empty when there is no group to show.
 */
export function buildUnitsSection({
    context: { t, locale },
    units
}: {
    readonly context: MarkdownRenderContext;
    readonly units: AccommodationPublicUnitFields;
}): MarkdownSection {
    const view = buildUnitGroupSection({ units, locale });
    const groups = (view?.groups ?? []).map((group) => {
        const facts = renderBulletList({
            items: [
                group.kindLabel,
                group.countLabel,
                group.guestsLabel,
                group.bedsLabel,
                group.bathroomLabel,
                group.areaLabel
            ].filter((item): item is string => Boolean(item))
        });
        const labelled = [
            group.amenities.length > 0
                ? `- ${renderLabelled({
                      label: t('common.markdownExport.labels.amenities'),
                      value: group.amenities.join(', ')
                  })}`
                : '',
            group.price
                ? `- ${renderLabelled({
                      label: t('common.markdownExport.labels.price'),
                      value: `${group.price.amount} ${group.price.unit}`
                  })}`
                : ''
        ];
        return joinBlocks([
            ownerHeading(group.name.text),
            [facts, ...labelled].filter(Boolean).join('\n'),
            escapeMarkdownText({ text: group.description?.text ?? '' }).trim()
        ]);
    });
    return {
        key: 'units',
        heading: view?.title ?? '',
        body: joinBlocks([escapeMarkdownText({ text: view?.summary ?? '' }), ...groups])
    };
}

/**
 * The shared spaces of the place, with their hours and whether they cost extra.
 *
 * @returns The section; its body is empty when there is no area.
 */
export function buildCommonAreasSection({
    context: { t, locale },
    units
}: {
    readonly context: MarkdownRenderContext;
    readonly units: AccommodationPublicUnitFields;
}): MarkdownSection {
    const areas = buildCommonAreas({ areas: units.commonAreas, locale }).map((area) =>
        joinBlocks([
            ownerHeading(area.name.text),
            renderBulletList({
                items: [
                    area.schedule
                        ? `${t('accommodations.units.commonAreas.schedule')} ${area.schedule.text}`
                        : '',
                    area.costLabel
                ]
            }),
            escapeMarkdownText({ text: area.description?.text ?? '' }).trim()
        ])
    );
    return {
        key: 'commonAreas',
        heading: t('accommodations.units.commonAreas.title'),
        body: joinBlocks(areas)
    };
}
