/**
 * @file requested-units-draft.ts
 * @description What an inquiry to a complex or hotel asks about (HOS-55): the options of "¿Por cuál
 * consultás?", how each one is worded, and the bridge from the «Consultar» links of the page to the
 * contact panel. Safe in the browser: it reads only the keys the page ships.
 */

import { INQUIRY_MAX_UNIT_COUNT, type RequestedUnitInput } from '@repo/schemas';
import { createTranslations, type SupportedLocale } from '../i18n';
import { joinList } from './unit-beds';
import type { UnitConsultItem } from './unit-group-consult';

/** The units a visitor can ask about, built by the server (`buildRequestableUnits`). */
export interface RequestableUnits {
    /** The owner's word for the units, in the language of the page. */
    readonly noun: { readonly singular: string; readonly plural: string };
    readonly groups: readonly {
        readonly id: string;
        readonly name: string;
        readonly saleMode: 'UNIT' | 'BED';
    }[];
}

/** A combination the page suggests, and for how many people. */
export interface UnitSuggestion {
    readonly guests: number;
    readonly items: readonly UnitConsultItem[];
}

/** One option of "¿Por cuál consultás?". */
export interface UnitOption {
    /** A group id, a combination as JSON, or {@link GENERAL_INQUIRY}. */
    readonly value: string;
    readonly label: string;
    readonly items: readonly UnitConsultItem[];
}

/** The value of "Todavía no sé": the inquiry goes to the whole place. */
export const GENERAL_INQUIRY = '';

/** What choosing a group asks for: one unit or, in a dorm, a bed for each person. */
function groupItems({
    group,
    guests
}: {
    readonly group: RequestableUnits['groups'][number];
    readonly guests: number | undefined;
}): readonly UnitConsultItem[] {
    const count = group.saleMode === 'BED' ? Math.min(guests ?? 1, INQUIRY_MAX_UNIT_COUNT) : 1;
    return [{ groupId: group.id, count }];
}

/** Whether two requests ask for the same. */
function isSameRequest(
    a: readonly UnitConsultItem[],
    b: readonly UnitConsultItem[] | undefined
): boolean {
    return (
        a.length === b?.length &&
        a.every(({ groupId, count }, index) => {
            const other = b[index];
            return other?.groupId === groupId && other.count === count;
        })
    );
}

/**
 * Words a request: `2 cabañas "Cabaña Coral" y 1 cabaña "Loft"`, `5 camas en "Dormi mixto"`.
 *
 * @param input.units - The units of the listing.
 * @param input.items - What is asked for.
 * @param input.locale - The language of the page.
 */
export function describeRequestedUnits({
    units: { groups, noun },
    items,
    locale
}: {
    readonly units: RequestableUnits;
    readonly items: readonly UnitConsultItem[];
    readonly locale: SupportedLocale;
}): string {
    const { tPlural } = createTranslations(locale);
    return joinList({
        locale,
        items: items.flatMap(({ groupId, count }) => {
            const group = groups.find(({ id }) => id === groupId);
            if (!group) return [];
            const name = `"${group.name}"`;
            return group.saleMode === 'BED'
                ? tPlural('accommodations.units.finder.bedsIn', count, { name })
                : `${count} ${count === 1 ? noun.singular : noun.plural} ${name}`;
        })
    });
}

/**
 * Says which option a «Consultar» of the page opens the panel with.
 *
 * @param input.units - The units of the listing.
 * @param input.requested - What the link asked about.
 * @returns The value of the option; {@link GENERAL_INQUIRY} when it named no unit of the listing.
 */
export function resolveUnitChoice({
    units: { groups },
    requested: { items, guests }
}: {
    readonly units: RequestableUnits;
    readonly requested: {
        readonly guests?: number;
        readonly items: readonly UnitConsultItem[];
    };
}): string {
    const isKnown = items.every(({ groupId }) => groups.some(({ id }) => id === groupId));
    if (items.length === 0 || !isKnown) return GENERAL_INQUIRY;
    const group = groups.find((candidate) =>
        isSameRequest(items, groupItems({ group: candidate, guests }))
    );
    return group?.id ?? JSON.stringify(items);
}

/**
 * Builds the options: "Todavía no sé", the combinations suggested for this many people, and each
 * group. The chosen combination always stays, even when the page no longer suggests it.
 *
 * @param input.units - The units of the listing.
 * @param input.guests - Party size in the form, when it is a valid one.
 * @param input.suggestions - What the page suggests, from {@link readUnitSuggestions}.
 * @param input.choice - Value of the chosen option.
 * @param input.locale - The language of the page.
 */
export function buildUnitOptions({
    units,
    guests,
    suggestions,
    choice,
    locale
}: {
    readonly units: RequestableUnits;
    readonly guests: number | undefined;
    readonly suggestions: readonly UnitSuggestion[];
    readonly choice: string;
    readonly locale: SupportedLocale;
}): readonly [UnitOption, ...UnitOption[]] {
    const { t } = createTranslations(locale);
    const groupIds = units.groups.map(({ id }) => id);
    const combinations = new Set(
        suggestions
            .filter((suggestion) => guests === undefined || suggestion.guests === guests)
            .map((requested) => resolveUnitChoice({ units, requested }))
            .filter((value) => value !== GENERAL_INQUIRY && !groupIds.includes(value))
    );
    if (choice !== GENERAL_INQUIRY && !groupIds.includes(choice)) combinations.add(choice);

    const option = (value: string, items: readonly UnitConsultItem[]): UnitOption => ({
        value,
        label: describeRequestedUnits({ units, items, locale }),
        items
    });
    return [
        { value: GENERAL_INQUIRY, label: t('accommodations.units.consult.notSure'), items: [] },
        ...[...combinations].map((value) => option(value, JSON.parse(value))),
        ...units.groups.map((group) => option(group.id, groupItems({ group, guests })))
    ];
}

/**
 * Reads the combinations the finder suggests right now, from their «Consultar» links.
 *
 * @param input.document - The page.
 */
export function readUnitSuggestions({
    document
}: {
    readonly document: Document;
}): readonly UnitSuggestion[] {
    const links = document.querySelectorAll<HTMLElement>(
        'a[data-unit-group-consult][data-unit-items]'
    );
    return [...links].map(({ dataset: { unitGuests, unitItems } }) => ({
        guests: Number(unitGuests),
        items: JSON.parse(unitItems ?? '[]')
    }));
}

/**
 * Shapes a request for the API.
 *
 * @param input.items - What is asked for.
 * @returns The lines to send, or `undefined` for a general inquiry.
 */
export function toRequestedUnits({
    items
}: {
    readonly items: readonly UnitConsultItem[];
}): readonly RequestedUnitInput[] | undefined {
    if (items.length === 0) return undefined;
    return items.map(({ groupId, count }) => ({ unitGroupId: groupId, count }));
}
