/**
 * @file update-listing-basic.ts
 * @description Tool `update_listing_basic` (HOS-2184 T-016/T-017, spec §6.5, AC-5,
 * AC-6, AC-12): the owner changes the basic data of one of their listings —
 * description, opening hours, contact data, amenities and features.
 *
 * It is a thin adapter over the owner PATCH route of each vertical
 * (`routes/{accommodation,venue,experience}/protected/patch.ts`) and runs the
 * same steps:
 * 1. **Allowlist.** Per vertical, a `.pick()` of the route's own body schema,
 *    `.strict()`: any other field is a `VALIDATION_ERROR` (AC-5).
 *    - accommodation: `AccommodationUpdateHttpSchema` → `summary`,
 *      `description`, `phone`, `website`, `amenityIds`, `featureIds`.
 *      Accommodations have no opening hours.
 *    - venue / experience: `VenueOwnerUpdateInputSchema` /
 *      `ExperienceOwnerUpdateInputSchema` → `description`, `openingHours`,
 *      `contactInfo`, `amenityIds`, `featureIds`; venues also `priceRange`
 *      (HOS-2910).
 * 2. **Listing access.** `decideListingAccess` with the route's declaration
 *    (operation `EDIT`; venue/experience also the sections the patch writes,
 *    shared through `utils/listing-access/owner-edit-listing-access.ts`),
 *    owner-only: a foreign or missing listing is not found (AC-6), never a
 *    staff edit.
 * 3. **The service call** the route makes. Accommodation:
 *    `httpToDomainAccommodationUpdate` then `AccommodationService.update`;
 *    venue/experience: `updateOwn`. Edge revalidation, junction sync of
 *    amenities/features and auto-translation live in the services' update
 *    hooks, so they run exactly as for the route.
 * 4. **Public API cache eviction (accommodation, HOS-2323).** The route gets it
 *    from `accommodationCacheInvalidationMiddleware`, which wraps the HTTP
 *    router and so never runs for a tool call. The tool evicts the same path
 *    prefixes itself after a successful write; otherwise the public detail
 *    keeps serving the pre-edit body from this process's response cache.
 *
 * The answer is the listing as `get_listing` returns it, re-read after the
 * write, so the model can confirm what was stored.
 *
 * ## Published input schema
 * MCP clients (Claude, ChatGPT) require a top-level `type: "object"` input
 * schema with no `oneOf`, so the input is ONE flat object: `vertical`, `id`
 * and every editable field, all optional. A refinement applies the
 * per-vertical allowlist and its validation, and requires at least one field.
 */

import {
    type AccommodationUpdateHttp,
    AccommodationUpdateHttpSchema,
    type ExperienceOwnerUpdateInput,
    ExperienceOwnerUpdateInputSchema,
    ServiceErrorCode,
    type VenueOwnerUpdateInput,
    VenueOwnerUpdateInputSchema,
    VerticalEnum
} from '@repo/schemas';
import { z } from 'zod';
import { SPANISH_PARSE_PARAMS } from '../run-tool';
import {
    defineTool,
    type ToolErrorPayload,
    type ToolHandlerResult,
    type ToolRefusalLink
} from '../tool-definition';
import { carryIssueParams } from '../tool-errors';
import { type ListingDetail, readOwnListingDetail } from './get-listing';
import {
    authorizeOwnerEdit,
    writeAccommodationPatch,
    writeScheduledPatch
} from './listing-owner-write';
import {
    editorLink,
    type ListingRef,
    listingRefusalLink,
    readListingRef,
    sectionForField
} from './listing-refusal-actions';
import { LISTING_TOOL_VERTICALS, type ListingToolVertical } from './listing-services';

/** The fields venues and experiences accept, in the order they are documented. */
const SCHEDULED_BASIC_FIELDS = {
    description: true,
    openingHours: true,
    contactInfo: true,
    amenityIds: true,
    featureIds: true
} as const;

/**
 * Venue allowlist: a `.pick()` of the venue owner PATCH body, strict. It also
 * accepts `priceRange` (HOS-2910): the venue's price tier, which experiences
 * and accommodations do not have (they price through a section the owner fills
 * in the panel, see `explain_restriction`).
 */
export const VenueBasicPatchSchema = VenueOwnerUpdateInputSchema.pick({
    ...SCHEDULED_BASIC_FIELDS,
    priceRange: true
}).strict();

/** Experience allowlist: a `.pick()` of the experience owner PATCH body, strict. */
export const ExperienceBasicPatchSchema =
    ExperienceOwnerUpdateInputSchema.pick(SCHEDULED_BASIC_FIELDS).strict();

/**
 * Accommodation allowlist: a `.pick()` of the accommodation owner PATCH body,
 * strict. `phone` is `contactInfo.mobilePhone` and `website`
 * `contactInfo.website` once converted; there are no opening hours.
 */
export const AccommodationBasicPatchSchema = AccommodationUpdateHttpSchema.pick({
    summary: true,
    description: true,
    phone: true,
    website: true,
    amenityIds: true,
    featureIds: true
}).strict();

/** The verticals this tool edits: every vertical with owner listings. */
const UPDATE_LISTING_BASIC_VERTICALS = LISTING_TOOL_VERTICALS;

/** One of {@link UPDATE_LISTING_BASIC_VERTICALS}. */
type UpdateListingBasicVertical = ListingToolVertical;

/** Per vertical: its allowlist schema and the Spanish name used in messages. */
const VERTICAL_PATCH: Readonly<
    Record<UpdateListingBasicVertical, { readonly schema: z.ZodObject; readonly label: string }>
> = {
    [VerticalEnum.ACCOMMODATION]: { schema: AccommodationBasicPatchSchema, label: 'alojamientos' },
    [VerticalEnum.VENUE]: { schema: VenueBasicPatchSchema, label: 'locales' },
    [VerticalEnum.EXPERIENCE]: { schema: ExperienceBasicPatchSchema, label: 'experiencias' }
};

/**
 * The editable fields as published. Each comes from an allowlist schema;
 * `description` is a plain string here because its length limits differ per
 * vertical — the refinement checks them with the vertical's own schema.
 */
const EDITABLE_FIELDS_SHAPE = {
    summary: AccommodationBasicPatchSchema.shape.summary.describe(
        'Accommodations only. New short summary, written by the user (10 to 300 characters).'
    ),
    description: z
        .string()
        .optional()
        .describe(
            'New long description, written by the user. Accommodations: 30 to 5000 characters; venues and experiences: 20 to 2000.'
        ),
    openingHours: VenueBasicPatchSchema.shape.openingHours.describe(
        'Venues and experiences only. Weekly schedule; replaces the stored one.'
    ),
    contactInfo: VenueBasicPatchSchema.shape.contactInfo.describe(
        'Venues and experiences only. Contact details (phones, email, website).'
    ),
    priceRange: VenueBasicPatchSchema.shape.priceRange.describe(
        'Venues only. Price tier shown on the listing: BUDGET (Económico), MID (Moderado), HIGH (Elevado) or PREMIUM (Premium).'
    ),
    phone: AccommodationBasicPatchSchema.shape.phone.describe(
        'Accommodations only. Mobile phone shown on the listing (Argentine number); "" clears it.'
    ),
    website: AccommodationBasicPatchSchema.shape.website.describe(
        'Accommodations only. Website URL shown on the listing.'
    ),
    amenityIds: VenueBasicPatchSchema.shape.amenityIds.describe(
        'Amenity ids the listing must end up with: the full set, not a delta ([] clears all). Current ids come from get_listing.'
    ),
    featureIds: VenueBasicPatchSchema.shape.featureIds.describe(
        'Feature ids the listing must end up with: the full set, not a delta ([] clears all). Current ids come from get_listing.'
    )
} as const;

/** Names of the editable fields. */
type EditableField = keyof typeof EDITABLE_FIELDS_SHAPE;

/** Every editable field name. */
const EDITABLE_FIELDS: readonly EditableField[] = [
    'summary',
    'description',
    'openingHours',
    'contactInfo',
    'priceRange',
    'phone',
    'website',
    'amenityIds',
    'featureIds'
];

/** Narrows an issue path segment to an editable field name. */
function isEditableField(value: unknown): value is EditableField {
    return EDITABLE_FIELDS.some((field) => field === value);
}

/** The editable fields present (not `undefined`) in an input. */
function presentFields(input: Readonly<Record<string, unknown>>): EditableField[] {
    return EDITABLE_FIELDS.filter((field) => input[field] !== undefined);
}

/** Copies the present fields of an input into a patch object. */
function pickPresent(
    input: Readonly<Record<string, unknown>>,
    fields: readonly string[]
): Record<string, unknown> {
    return Object.fromEntries(fields.map((field) => [field, input[field]]));
}

/**
 * Applies the vertical's allowlist to a parsed input: fields that vertical
 * does not edit, an empty patch, and the vertical's own validation of each
 * value. An issue on a value the published field already refused is not
 * repeated.
 */
function refineForVertical(
    input: Readonly<Record<string, unknown>> & { readonly vertical?: unknown },
    ctx: z.RefinementCtx
): void {
    const vertical = UPDATE_LISTING_BASIC_VERTICALS.find((v) => v === input.vertical);
    if (vertical === undefined) {
        return; // the `vertical` field reports its own issue
    }
    const { schema, label } = VERTICAL_PATCH[vertical];
    const editableKeys = Object.keys(schema.shape);
    const present = presentFields(input);
    const foreign = present.filter((field) => !editableKeys.includes(field));
    for (const field of foreign) {
        ctx.addIssue({
            code: 'custom',
            path: [field],
            message: `no se puede modificar en ${label}`
        });
    }
    const editable = present.filter((field) => editableKeys.includes(field));
    if (editable.length === 0) {
        ctx.addIssue({
            code: 'custom',
            path: [],
            message: `indicá al menos un campo a modificar (${editableKeys.join(', ')})`
        });
        return;
    }
    const patch = pickPresent(input, editable);
    const parsed = schema.safeParse(patch, SPANISH_PARSE_PARAMS);
    if (parsed.success) {
        return;
    }
    for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (
            isEditableField(field) &&
            !EDITABLE_FIELDS_SHAPE[field].safeParse(patch[field]).success
        ) {
            continue; // already reported by the published field
        }
        ctx.addIssue({
            code: 'custom',
            path: [...issue.path],
            message: issue.message,
            ...carryIssueParams({ issue })
        });
    }
}

/** Input schema of `update_listing_basic`. One flat object (see file header). */
export const UpdateListingBasicInputSchema = z
    .object({
        vertical: z
            .enum(UPDATE_LISTING_BASIC_VERTICALS)
            .describe('The vertical returned by list_my_listings for this listing.'),
        id: z.uuid().describe('The listing id returned by list_my_listings.'),
        ...EDITABLE_FIELDS_SHAPE
    })
    .strict()
    .superRefine(refineForVertical);

/** Validated input of `update_listing_basic`. */
export type UpdateListingBasicInput = z.output<typeof UpdateListingBasicInputSchema>;

/** Spanish messages for refusal reasons the route can return. */
const UPDATE_LISTING_BASIC_REASON_MESSAGES: Readonly<Record<string, string>> = {
    SECTION_ABSENT:
        'Esa sección no existe para el tipo de publicación. Revisá los campos que querés cambiar.'
};

/** Keys every call carries that are never a field to edit. */
const NON_FIELD_KEYS: ReadonlySet<string> = new Set(['vertical', 'id']);

/**
 * The first key of a call's RAW input that the vertical's allowlist refuses:
 * an unknown key (`name`, `images`, `price`) or a known field of another
 * vertical. Read from the input rather than from the zod issues, which spell
 * the two cases differently (`unrecognized_keys` vs a custom issue).
 */
function firstForeignField(input: {
    readonly vertical: string;
    readonly raw: unknown;
}): string | undefined {
    const vertical = UPDATE_LISTING_BASIC_VERTICALS.find((v) => v === input.vertical);
    if (vertical === undefined || typeof input.raw !== 'object' || input.raw === null) {
        return undefined;
    }
    const editable = Object.keys(VERTICAL_PATCH[vertical].schema.shape);
    return Object.keys(input.raw).find(
        (key) => !NON_FIELD_KEYS.has(key) && !editable.includes(key)
    );
}

/**
 * Where a refusal points (HOS-2326, AC-C1). A field the tool does not edit goes
 * to the editor section that does (`name` → `datos`, a photo field → `fotos`, a
 * price → `precio`/`capacidad-precio`, a location field → `ubicacion`), and a
 * field with no section to the editor hub. The link is built from the call's own
 * input before any lookup, so it is the same whether or not the listing exists.
 * Anything else falls back to the shared listing links.
 */
function refusalActionFor(args: {
    readonly error: ToolErrorPayload;
    readonly input: unknown;
}): ToolRefusalLink | undefined {
    const ref: ListingRef | undefined = readListingRef({ input: args.input });
    if (ref === undefined) {
        return undefined;
    }
    if (args.error.code === ServiceErrorCode.VALIDATION_ERROR) {
        const field = firstForeignField({ vertical: ref.vertical, raw: args.input });
        return field === undefined
            ? undefined
            : {
                  destination: editorLink({
                      ref,
                      section: sectionForField({ vertical: ref.vertical, field })
                  })
              };
    }
    return listingRefusalLink({ error: args.error, ref });
}

/**
 * `update_listing_basic`: a write that changes only what the owner PATCH
 * changes; repeating it with the same input changes nothing more.
 * Destructive: it overwrites stored values, and `[]` clears a whole set.
 */
export const updateListingBasicTool = defineTool({
    name: 'update_listing_basic',
    title: 'Editar datos básicos de una publicación',
    description:
        'Changes the basic data of one listing the connected Hospeda user owns. Accommodations accept summary, description, phone, website, amenityIds and featureIds (they have no opening hours). Venues accept description, openingHours, contactInfo, priceRange (BUDGET, MID, HIGH or PREMIUM), amenityIds and featureIds; experiences the same without priceRange (an experience or accommodation price is loaded from the panel: use explain_restriction with edit_listing_price). Send only the fields to change, with at least one; any other field is rejected. amenityIds and featureIds REPLACE the whole set (not a delta; [] clears it) and are for replacing it as a whole: to add or remove items of one category use update_listing_amenities, which leaves the rest alone. If you do replace the set, send the listing current ids plus the changes, taken from get_listing, and look up valid ids with list_amenities_and_features. A listing that does not exist or belongs to someone else is reported as not found. Take vertical and id from list_my_listings, and read the current values with get_listing first. Answers with the listing as stored after the change.',
    inputSchema: UpdateListingBasicInputSchema,
    isWrite: true,
    hints: { destructiveHint: true, idempotentHint: true },
    reasonMessages: UPDATE_LISTING_BASIC_REASON_MESSAGES,
    refusalAction: refusalActionFor,
    auditTarget: ({ input }) => ({ type: input.vertical, id: input.id }),
    auditContentLength: ({ input }) => input.description?.length,
    handler: async ({ actor, input }): Promise<ToolHandlerResult<ListingDetail>> => {
        const { vertical, id } = input;
        // The refinement already refused any field outside the vertical's
        // allowlist, so each patch carries only what its route accepts.
        if (vertical === VerticalEnum.ACCOMMODATION) {
            const patch: AccommodationUpdateHttp = {
                ...(input.summary === undefined ? {} : { summary: input.summary }),
                ...(input.description === undefined ? {} : { description: input.description }),
                ...(input.phone === undefined ? {} : { phone: input.phone }),
                ...(input.website === undefined ? {} : { website: input.website }),
                ...(input.amenityIds === undefined ? {} : { amenityIds: input.amenityIds }),
                ...(input.featureIds === undefined ? {} : { featureIds: input.featureIds })
            };
            const refused = await authorizeOwnerEdit({ actor, vertical, id, patch });
            if (refused) {
                return refused;
            }
            const failed = await writeAccommodationPatch({ actor, id, patch });
            if (failed) {
                return failed;
            }
            return readOwnListingDetail({ actor, vertical, id });
        }

        // Absent, never "present but undefined": the section detection of the
        // listing-access step reads the keys.
        const patch: VenueOwnerUpdateInput & ExperienceOwnerUpdateInput = {
            ...(input.description === undefined ? {} : { description: input.description }),
            ...(input.openingHours === undefined ? {} : { openingHours: input.openingHours }),
            ...(input.contactInfo === undefined ? {} : { contactInfo: input.contactInfo }),
            ...(input.priceRange === undefined ? {} : { priceRange: input.priceRange }),
            ...(input.amenityIds === undefined ? {} : { amenityIds: input.amenityIds }),
            ...(input.featureIds === undefined ? {} : { featureIds: input.featureIds })
        };
        const refused = await authorizeOwnerEdit({ actor, vertical, id, patch });
        if (refused) {
            return refused;
        }
        const failed = await writeScheduledPatch({ actor, vertical, id, patch });
        if (failed) {
            return failed;
        }
        return readOwnListingDetail({ actor, vertical, id });
    }
});
