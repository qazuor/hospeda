/**
 * What a form of a unit group holds, and how it becomes a request (HOS-55). The web editor of the
 * owner and the admin panel share it, so both read what was typed in the same way. The rules are
 * the ones of the API: this only reads the text and hands it to its schemas.
 *
 * @module entities/accommodation-unit/unit-group-form
 */
import type { AccommodationFamily, BedKind, UnitNoun } from '../../enums/index.js';
import {
    type OwnerListedUnitGroup,
    type OwnerUnitGroup,
    type UnitGroupCreateHttpBody,
    UnitGroupCreateHttpBodySchema,
    type UnitGroupPatchHttpBody,
    UnitGroupPatchHttpBodySchema
} from './accommodation-unit.http.schema.js';

/** The languages the numbers of the form can be written in. */
export type UnitGroupFormLocale = 'es' | 'en' | 'pt';

/** What is wrong with one field: the part of a Zod issue the forms read. */
export interface UnitGroupFormIssue {
    readonly path: readonly PropertyKey[];
    readonly message: string;
    readonly minimum?: number | bigint;
    readonly maximum?: number | bigint;
}

/** A row of beds, as typed. */
export interface UnitGroupBedValues {
    /** Tells the rows apart on the screen. It is never sent. */
    readonly key: string;
    readonly kind: BedKind;
    readonly count: string;
}

/**
 * The form, as typed. The numbers are text: a number input drops what it cannot read, and the owner
 * would save an empty price without knowing.
 */
export interface UnitGroupFormValues {
    readonly name: string;
    readonly description: string;
    readonly saleMode: OwnerUnitGroup['saleMode'];
    readonly bathroomKind: OwnerUnitGroup['bathroomKind'];
    readonly price: string;
    readonly capacity: string;
    readonly bedrooms: string;
    readonly bathrooms: string;
    readonly areaM2: string;
    readonly beds: readonly UnitGroupBedValues[];
    /** The amenities each unit has for itself. Their order means nothing. */
    readonly amenityIds: readonly string[];
    /** Only sent when the group is created. */
    readonly unitCount: string;
}

/** The data of a group that this form edits. `NaN` stands for text that is not a number. */
export type UnitGroupFormData = Pick<
    OwnerUnitGroup,
    | 'name'
    | 'description'
    | 'saleMode'
    | 'bathroomKind'
    | 'price'
    | 'capacity'
    | 'bedrooms'
    | 'bathrooms'
    | 'areaM2'
    | 'beds'
    | 'amenityIds'
>;

/** A request ready to be sent, or what is wrong with the form. */
export type UnitGroupRequest<T> =
    | { readonly ok: true; readonly body: T }
    | { readonly ok: false; readonly issues: readonly UnitGroupFormIssue[] };

/** The longest texts the API takes. */
export const UNIT_GROUP_TEXT_LIMITS = {
    name: UnitGroupCreateHttpBodySchema.shape.name.maxLength ?? undefined,
    description: UnitGroupCreateHttpBodySchema.shape.description.unwrap().maxLength ?? undefined
} as const;

/** The form of a group nobody loaded yet. */
export const NEW_UNIT_GROUP_VALUES: UnitGroupFormValues = {
    name: '',
    description: '',
    saleMode: 'UNIT',
    bathroomKind: 'PRIVATE',
    price: '',
    capacity: '',
    bedrooms: '',
    bathrooms: '',
    areaM2: '',
    beds: [],
    amenityIds: [],
    unitCount: '1'
};

/**
 * Reads a number the way it is written in each language: "15.000,50" in Spanish and Portuguese,
 * "15,000.50" in English. Without thousands, both decimal marks are understood.
 *
 * It never guesses. "15,000" in Spanish may be 15 or the fifteen thousand of another language, so a
 * mark followed by anything but one or two decimals is not read.
 *
 * @returns `null` for an empty text, `NaN` for one that cannot be read
 */
export function parseFormNumber({
    text,
    locale
}: {
    readonly text: string;
    readonly locale: UnitGroupFormLocale;
}): number | null {
    const compact = text.replace(/\s/g, '');
    if (compact === '') return null;
    const grouped =
        locale === 'en'
            ? /^-?[1-9]\d{0,2}(,\d{3})+(\.\d{1,2})?$/
            : /^-?[1-9]\d{0,2}(\.\d{3})+(,\d{1,2})?$/;
    if (grouped.test(compact)) {
        const thousands = locale === 'en' ? /,/g : /\./g;
        return Number(compact.replace(thousands, '').replace(',', '.'));
    }
    return /^-?\d+([.,]\d{1,2})?$/.test(compact) ? Number(compact.replace(',', '.')) : Number.NaN;
}

/** Whether the text is a number whose marks cannot be read, and not something else like letters. */
export function isUnclearFormNumber({
    text,
    locale
}: {
    readonly text: string;
    readonly locale: UnitGroupFormLocale;
}): boolean {
    return /^(?:[-.,\s]*\d)+[.,\s]*$/.test(text) && Number.isNaN(parseFormNumber({ text, locale }));
}

/**
 * The fields whose number cannot be read, by the name their error has.
 *
 * @param input.values - The form
 * @param input.locale - Page locale
 */
export function findUnclearFormNumbers({
    values,
    locale
}: {
    readonly values: UnitGroupFormValues;
    readonly locale: UnitGroupFormLocale;
}): readonly string[] {
    const { price, capacity, bedrooms, bathrooms, areaM2, unitCount } = values;
    return [
        ...Object.entries({ price, capacity, bedrooms, bathrooms, areaM2, unitCount }),
        ...values.beds.map(({ count }, index) => [`beds.${index}.count`, count] as const)
    ]
        .filter(([, text]) => isUnclearFormNumber({ text, locale }))
        .map(([field]) => field);
}

/** Writes a number so {@link parseFormNumber} reads the same one. */
function formatNumber({
    value,
    locale
}: {
    readonly value: number | null;
    readonly locale: UnitGroupFormLocale;
}): string {
    if (value === null) return '';
    return locale === 'en' ? String(value) : String(value).replace('.', ',');
}

/**
 * Fills the form with a saved group.
 *
 * @param input.group - The group, as the API answers it
 * @param input.locale - Page locale
 */
export function toUnitGroupFormValues({
    group,
    locale
}: {
    readonly group: UnitGroupFormData;
    readonly locale: UnitGroupFormLocale;
}): UnitGroupFormValues {
    const text = (value: number | null): string => formatNumber({ value, locale });
    return {
        ...NEW_UNIT_GROUP_VALUES,
        name: group.name,
        description: group.description ?? '',
        saleMode: group.saleMode,
        bathroomKind: group.bathroomKind,
        price: text(group.price),
        capacity: text(group.capacity),
        bedrooms: text(group.bedrooms),
        // The 0 of a shared bathroom is not something the owner typed: if it becomes private, the
        // number has to be asked.
        bathrooms: group.bathroomKind === 'SHARED' ? '' : text(group.bathrooms),
        areaM2: text(group.areaM2),
        beds: group.beds.map(({ kind, count }, index) => ({
            key: `saved-${index}`,
            kind,
            count: String(count)
        })),
        amenityIds: group.amenityIds
    };
}

/** The same set of ids always reads the same, whatever the order it was picked in. */
function sortedSet(ids: readonly string[]): string[] {
    return [...new Set(ids)].sort();
}

/**
 * Reads the form as the data of a group.
 *
 * @param input.values - The form
 * @param input.locale - Page locale
 */
export function toUnitGroupData({
    values,
    locale
}: {
    readonly values: UnitGroupFormValues;
    readonly locale: UnitGroupFormLocale;
}): UnitGroupFormData {
    const number = (text: string): number | null => parseFormNumber({ text, locale });
    return {
        name: values.name.trim(),
        description: values.description.trim() || null,
        saleMode: values.saleMode,
        bathroomKind: values.bathroomKind,
        price: number(values.price),
        capacity: number(values.capacity),
        bedrooms: number(values.bedrooms),
        bathrooms: values.bathroomKind === 'SHARED' ? 0 : number(values.bathrooms),
        areaM2: number(values.areaM2),
        beds: values.beds.map(({ kind, count }) => ({ kind, count: number(count) ?? Number.NaN })),
        amenityIds: sortedSet(values.amenityIds)
    };
}

/** Whether two values of a field are the same. Beds are compared one by one, in order. */
function isSame(a: unknown, b: unknown): boolean {
    return Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b);
}

/** The fields of `data` that are different in `saved`. */
export function changedUnitGroupFields({
    data,
    saved
}: {
    readonly data: UnitGroupFormData;
    readonly saved: UnitGroupFormData;
}): Partial<UnitGroupFormData> {
    return Object.fromEntries(
        Object.entries(data).filter(
            ([field, value]) =>
                // `JSON.stringify` writes `NaN` as `null`: unreadable text is always a change.
                Number.isNaN(value) || !isSame(value, saved[field as keyof UnitGroupFormData])
        )
    );
}

/** Whether a group of the API holds everything that was sent. */
export function holdsUnitGroupData({
    group,
    sent
}: {
    readonly group: UnitGroupFormData;
    readonly sent: Partial<UnitGroupFormData>;
}): boolean {
    const held = {
        ...group,
        beds: group.beds.map(({ kind, count }) => ({ kind, count })),
        amenityIds: sortedSet(group.amenityIds)
    };
    const asked = sent.amenityIds ? { ...sent, amenityIds: sortedSet(sent.amenityIds) } : sent;
    return Object.entries(asked).every(([field, value]) =>
        isSame(value, held[field as keyof UnitGroupFormData])
    );
}

/**
 * Finds the new group that holds what one of the requests asked for. It tells whether a creation
 * whose answer got lost was made, so nobody sends it twice.
 *
 * @param input.groups - The groups as the API has them now
 * @param input.knownGroupIds - The ones there were before
 * @param input.requests - The creations nobody answered
 */
export function findCreatedUnitGroup({
    groups,
    knownGroupIds,
    requests
}: {
    readonly groups: readonly OwnerListedUnitGroup[];
    readonly knownGroupIds: readonly string[];
    readonly requests: readonly UnitGroupCreateHttpBody[];
}): OwnerListedUnitGroup | undefined {
    return groups.find(
        (candidate) =>
            !knownGroupIds.includes(candidate.id) &&
            requests.some(
                ({ unitCount, currency: _currency, ...sent }) =>
                    candidate.units.length === unitCount &&
                    holdsUnitGroupData({ group: candidate, sent })
            )
    );
}

/** Whether the form still says what was saved. */
export function isSameUnitGroupForm({
    values,
    saved
}: {
    readonly values: UnitGroupFormValues;
    readonly saved: UnitGroupFormValues;
}): boolean {
    const comparable = ({ beds, amenityIds, ...rest }: UnitGroupFormValues) => ({
        ...rest,
        amenityIds: sortedSet(amenityIds),
        beds: beds.map(({ kind, count }) => [kind, count])
    });
    return isSame(comparable(values), comparable(saved));
}

/** The amenities that are only of the group, without the ones of the whole listing. */
function ownAmenityIds({
    amenityIds,
    sharedAmenityIds
}: {
    readonly amenityIds: readonly string[];
    readonly sharedAmenityIds: readonly string[];
}): string[] {
    return sortedSet(amenityIds.filter((id) => !sharedAmenityIds.includes(id)));
}

/**
 * The request that creates the group. What was left empty is not sent.
 *
 * @param input.values - The form
 * @param input.currency - The currency of the listing
 * @param input.locale - Page locale
 * @param input.sharedAmenityIds - The amenities of the whole listing, which a group cannot repeat
 */
export function buildUnitGroupCreateRequest({
    values,
    currency,
    locale,
    sharedAmenityIds = []
}: {
    readonly values: UnitGroupFormValues;
    readonly currency: OwnerUnitGroup['currency'];
    readonly locale: UnitGroupFormLocale;
    readonly sharedAmenityIds?: readonly string[];
}): UnitGroupRequest<UnitGroupCreateHttpBody> {
    const filled = Object.fromEntries(
        Object.entries(toUnitGroupData({ values, locale })).filter(([, value]) => value !== null)
    );
    const result = UnitGroupCreateHttpBodySchema.safeParse({
        ...filled,
        amenityIds: ownAmenityIds({ amenityIds: values.amenityIds, sharedAmenityIds }),
        currency,
        unitCount: parseFormNumber({ text: values.unitCount, locale }) ?? Number.NaN
    });
    return result.success
        ? { ok: true, body: result.data }
        : { ok: false, issues: result.error.issues };
}

/**
 * The request that edits the group: only what changed, `null` for what was emptied, over the
 * version the owner was looking at. Without changes it holds the version alone.
 *
 * @param input.values - The form
 * @param input.group - The group as it was read
 * @param input.locale - Page locale
 * @param input.sharedAmenityIds - The amenities of the whole listing. One the group already had
 *   stays with it until its owner changes another: the API takes the whole set, and refuses it
 *   with a shared one inside
 */
export function buildUnitGroupUpdateRequest({
    values,
    group,
    locale,
    sharedAmenityIds = []
}: {
    readonly values: UnitGroupFormValues;
    readonly group: OwnerUnitGroup;
    readonly locale: UnitGroupFormLocale;
    readonly sharedAmenityIds?: readonly string[];
}): UnitGroupRequest<UnitGroupPatchHttpBody> {
    const read = (form: UnitGroupFormValues): UnitGroupFormData => ({
        ...toUnitGroupData({ values: form, locale }),
        amenityIds: ownAmenityIds({ amenityIds: form.amenityIds, sharedAmenityIds })
    });
    // Both sides are read from a form, so nothing the owner did not touch counts as a change.
    const saved = read(toUnitGroupFormValues({ group, locale }));
    const result = UnitGroupPatchHttpBodySchema.safeParse({
        ...changedUnitGroupFields({ data: read(values), saved }),
        version: group.version
    });
    return result.success
        ? { ok: true, body: result.data }
        : { ok: false, issues: result.error.issues };
}

/** The numbers that mean something else by the bed. */
export const RESOLD_FIELDS = ['price', 'capacity'] as const;

/** One of {@link RESOLD_FIELDS}. */
export type ResoldField = (typeof RESOLD_FIELDS)[number];

/** The way of selling each number was typed for. */
export type ResoldFieldModes = Readonly<Record<ResoldField, OwnerUnitGroup['saleMode']>>;

/**
 * The numbers that were typed for the other way of selling. They stay in the form when it changes,
 * so it has to ask to look at them again.
 *
 * @param input.values - The form
 * @param input.typedFor - The way of selling each number was typed for
 */
export function findFieldsToReview({
    values,
    typedFor
}: {
    readonly values: UnitGroupFormValues;
    readonly typedFor: ResoldFieldModes;
}): readonly ResoldField[] {
    return RESOLD_FIELDS.filter(
        (field) => values[field].trim() !== '' && typedFor[field] !== values.saleMode
    );
}

/**
 * The word for the units of a listing. A hotel has rooms, whatever word it kept from before.
 *
 * @param input.family - What the listing is
 * @param input.unitNoun - The word it has saved
 */
export function resolveUnitNoun({
    family,
    unitNoun
}: {
    readonly family: AccommodationFamily;
    readonly unitNoun: UnitNoun;
}): UnitNoun {
    return family === 'HOTEL' ? 'ROOM' : unitNoun;
}
