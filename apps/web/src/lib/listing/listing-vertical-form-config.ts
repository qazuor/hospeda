/**
 * @file listing-vertical-form-config.ts
 * @description Per-vertical configuration for the owner create and edit forms
 * (HOS-1787 leaves 5.6 and 5.8).
 *
 * `ListingCreateForm`, `BasicInfoSection` and `ListingEditor` used to branch on
 * `vertical === 'venue'` for the type options, the form schema, the price
 * fields, the PATCH endpoint and the update schema. G-FAC-05 (leaf 5.8) scans
 * those files for comparisons against a vertical literal, so the decisions live
 * here instead: one record keyed by vertical, read as data by all three
 * components. Behaviour is unchanged.
 *
 * @module lib/listing/listing-vertical-form-config
 */

import type { ExperienceOwnerCreateInput, VenueOwnerCreateInput } from '@repo/schemas';
import {
    ExperienceOwnerCreateInputSchema,
    ExperienceOwnerUpdateInputSchema,
    ExperienceTypeEnum,
    resolveBusinessLineDefaults as resolveDefaults,
    VenueOwnerCreateInputSchema,
    VenueOwnerUpdateInputSchema,
    VenueTypeEnum
} from '@repo/schemas';
import type { ZodTypeAny } from 'zod';
import { resolveExperienceTypeLabel } from '@/lib/experience/type-labels';
import type { CreateOwnerListingPayload, VenueOrExperience } from '@/lib/listing/owner-listings';
import { resolveVenueTypeLabel } from '@/lib/venue/type-labels';

/** Translator shape used by the type-label resolvers. */
type Translate = (key: string, fallback?: string) => string;

/** Business-line defaults the create form applies when a type is chosen. */
export interface ListingBusinessLineDefaults {
    readonly preselect: readonly string[];
    /**
     * Field suggestions for the chosen type. The only one today is the
     * BOLICHE minimum age, which lives in `policies.minAge` since HOS-2060.
     */
    readonly fieldDefaults: {
        readonly policies?: {
            readonly minAge?: number | null;
        };
    };
}

/** Create-form copy that names the thing being created. */
export interface ListingVerticalFormLabels {
    readonly nameKey: string;
    readonly nameFallback: string;
    readonly submitKey: string;
    readonly submitFallback: string;
    readonly createErrorKey: string;
    readonly createErrorFallback: string;
}

/** One vertical's create/edit-form decision surface. */
export interface ListingVerticalFormConfig {
    /** Listing-type enum values, in display order. */
    readonly typeOptions: readonly string[];
    /** The subset of the real create schema this form collects. */
    readonly formSchema: ZodTypeAny;
    /** The real owner-update schema the section editor validates against. */
    readonly updateSchema: ZodTypeAny;
    /** PATCH endpoint of one existing listing of this vertical. */
    readonly patchPath: (listingId: string) => string;
    /** Whether this vertical has a business-line selector and sends the field. */
    readonly showsBusinessLines: boolean;
    /** Whether the owner can offer the listing in additional destinations (HOS-2640). */
    readonly showsAdditionalDestinations: boolean;
    /** Whether the selected type's description is rendered under the select. */
    readonly showsTypeDescription: boolean;
    /** Resolves the localized label of one listing type. */
    readonly resolveTypeLabel: (args: { readonly t: Translate; readonly type: string }) => string;
    /** The copy that names what is being created. */
    readonly labels: ListingVerticalFormLabels;
    /** Preselection and field suggestions for a listing type. */
    readonly resolveBusinessLineDefaults: (type: string) => ListingBusinessLineDefaults;
    /** Builds the typed owner-create payload for this vertical. */
    readonly buildCreatePayload: (data: unknown) => CreateOwnerListingPayload;
}

/** Fields the venue create form collects — a subset of the real create schema. */
const VENUE_FORM_SCHEMA = VenueOwnerCreateInputSchema.pick({
    name: true,
    type: true,
    summary: true,
    destinationId: true
}).required({ destinationId: true });

/**
 * Fields the experience create form collects.
 *
 * Pick from the refinement-free schema: Zod 4 rejects picks on refined objects.
 * Description and pricing are completed later in the full editor.
 */
const EXPERIENCE_FORM_SCHEMA = ExperienceOwnerCreateInputSchema.pick({
    name: true,
    type: true,
    summary: true,
    destinationId: true
}).required({ destinationId: true });

/** The per-vertical record both create-form consumers read. */
export const LISTING_VERTICAL_FORM_CONFIG: Readonly<
    Record<VenueOrExperience, ListingVerticalFormConfig>
> = {
    venue: {
        typeOptions: Object.values(VenueTypeEnum),
        formSchema: VENUE_FORM_SCHEMA,
        updateSchema: VenueOwnerUpdateInputSchema,
        patchPath: (listingId) => `/api/v1/protected/venues/${listingId}`,
        showsBusinessLines: true,
        showsAdditionalDestinations: false,
        showsTypeDescription: true,
        resolveTypeLabel: resolveVenueTypeLabel,
        labels: {
            nameKey: 'listing.owner.create.fields.name.venue',
            nameFallback: 'Nombre del comercio',
            submitKey: 'listing.owner.create.submit.venue',
            submitFallback: 'Crear comercio',
            createErrorKey: 'listing.owner.create.error.venue',
            createErrorFallback: 'No pudimos crear el comercio. Probá de nuevo.'
        },
        resolveBusinessLineDefaults: (type) => {
            const { preselect, fieldDefaults } = resolveDefaults({ vertical: 'venue', type });
            return {
                preselect,
                fieldDefaults: fieldDefaults as ListingBusinessLineDefaults['fieldDefaults']
            };
        },
        buildCreatePayload: (data) => ({
            vertical: 'venue',
            data: data as VenueOwnerCreateInput
        })
    },
    experience: {
        typeOptions: Object.values(ExperienceTypeEnum),
        formSchema: EXPERIENCE_FORM_SCHEMA,
        updateSchema: ExperienceOwnerUpdateInputSchema,
        patchPath: (listingId) => `/api/v1/protected/experiences/${listingId}`,
        showsBusinessLines: false,
        showsAdditionalDestinations: true,
        showsTypeDescription: false,
        resolveTypeLabel: resolveExperienceTypeLabel,
        labels: {
            nameKey: 'listing.owner.create.fields.name.experience',
            nameFallback: 'Nombre de la experiencia',
            submitKey: 'listing.owner.create.submit.experience',
            submitFallback: 'Crear experiencia',
            createErrorKey: 'listing.owner.create.error.experience',
            createErrorFallback: 'No pudimos crear la experiencia. Probá de nuevo.'
        },
        resolveBusinessLineDefaults: () => ({ preselect: [], fieldDefaults: {} }),
        buildCreatePayload: (data) => ({
            vertical: 'experience',
            data: data as ExperienceOwnerCreateInput
        })
    }
};
