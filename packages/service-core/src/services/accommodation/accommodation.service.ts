import type { DrizzleClient } from '@repo/db';
import {
    AccommodationFaqModel,
    AccommodationIaDataModel,
    AccommodationMediaModel,
    AccommodationModel,
    AmenityModel,
    accommodations,
    DestinationModel,
    FeatureModel,
    RAccommodationAmenityModel,
    RAccommodationFeatureModel,
    shareListingForCalendarWrite,
    sql,
    type UserModel,
    withTransaction
} from '@repo/db';
import type { ImageProvider } from '@repo/media/server';
import { resolveEnvironment } from '@repo/media/server';
import {
    type Accommodation,
    AccommodationAdminSearchSchema,
    type AccommodationByDestinationParams,
    AccommodationByDestinationParamsSchema,
    type AccommodationComparisonItem,
    AccommodationComparisonRequestSchema,
    type AccommodationComparisonResponse,
    type AccommodationCreateDraftHttp,
    AccommodationCreateDraftHttpSchema,
    type AccommodationCreateInput,
    AccommodationCreateInputSchema,
    type AccommodationFaq,
    type AccommodationFaqAddInput,
    AccommodationFaqAddInputSchema,
    type AccommodationFaqListInput,
    AccommodationFaqListInputSchema,
    type AccommodationFaqListOutput,
    type AccommodationFaqRemoveInput,
    AccommodationFaqRemoveInputSchema,
    type AccommodationFaqReorderInput,
    AccommodationFaqReorderInputSchema,
    type AccommodationFaqSingleOutput,
    type AccommodationFaqUpdateInput,
    AccommodationFaqUpdateInputSchema,
    type AccommodationFeaturedMediaAddInput,
    AccommodationFeaturedMediaAddInputSchema,
    type AccommodationFeaturedMediaAddOutput,
    type AccommodationIaDataAddInput,
    AccommodationIaDataAddInputSchema,
    type AccommodationIaDataListInput,
    AccommodationIaDataListInputSchema,
    type AccommodationIaDataListOutput,
    type AccommodationIaDataRemoveInput,
    AccommodationIaDataRemoveInputSchema,
    type AccommodationIaDataSingleOutput,
    type AccommodationIaDataUpdateInput,
    AccommodationIaDataUpdateInputSchema,
    type AccommodationIdType,
    type AccommodationListWrapper,
    type AccommodationMedia,
    type AccommodationMediaAddInput,
    AccommodationMediaAddInputSchema,
    type AccommodationMediaArchiveInput,
    AccommodationMediaArchiveInputSchema,
    type AccommodationMediaListInput,
    AccommodationMediaListInputSchema,
    type AccommodationMediaListOutput,
    type AccommodationMediaRemoveInput,
    AccommodationMediaRemoveInputSchema,
    type AccommodationMediaReorderInput,
    AccommodationMediaReorderInputSchema,
    type AccommodationMediaRestoreInput,
    AccommodationMediaRestoreInputSchema,
    type AccommodationMediaSetFeaturedInput,
    AccommodationMediaSetFeaturedInputSchema,
    type AccommodationMediaSingleOutput,
    type AccommodationMediaUpdateInput,
    AccommodationMediaUpdateInputSchema,
    type AccommodationOptionsItem,
    type AccommodationRatingInput,
    type AccommodationSearchInput,
    type AccommodationSearchResult,
    AccommodationSearchSchema,
    type AccommodationStats,
    type AccommodationStatsWrapper,
    type AccommodationSummary,
    type AccommodationSummaryParams,
    AccommodationSummaryParamsSchema,
    type AccommodationSummaryWrapper,
    type AccommodationTopRatedParams,
    AccommodationTopRatedParamsSchema,
    type AccommodationUpdateInput,
    AccommodationUpdateInputSchema,
    type ApproximateLocationType,
    // The one shared publish-requirement list (H-101) — the editor hub reads the
    // very same module, which is what stops the two lists from drifting again.
    buildPublishRequirementsReason,
    type CountResponse,
    DestinationTypeEnum,
    type EntityFilters,
    httpToDomainAccommodationCreateDraft,
    type IdOrSlugParams,
    IdOrSlugParamsSchema,
    LimitKeyEnum,
    type NearbyPoi,
    normalizeBusinessLines,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    RoleGrantReason,
    resolveMissingPublishRequirements,
    ServiceErrorCode,
    SlugRedirectEntityTypeEnum,
    type Success,
    VerticalEnum,
    validateBusinessLines,
    type WithOwnerIdParams,
    WithOwnerIdParamsSchema
} from '@repo/schemas';
import type { SQL } from 'drizzle-orm';
import { z } from 'zod';
import { BaseCrudService } from '../../base/base.crud.service';
import type { CrudNormalizersFromSchemas } from '../../base/base.crud.types';
import { getRevalidationService } from '../../revalidation/revalidation-init.js';
import { diffTranslatableFields } from '../../translation/diff-translatable-fields';
import { getTranslationService } from '../../translation/translation-init';
import type {
    Actor,
    AdminSearchExecuteParams,
    PaginatedListOutput,
    ServiceConfig,
    ServiceContext,
    ServiceOutput
} from '../../types';
import { ServiceError } from '../../types';
import { normalizeContactInfo, parseIdOrSlug } from '../../utils';
import { resolveDefaultMediaModerationState } from '../../utils/administrative-authorization';
import { assertListingSlugNotReserved } from '../../utils/listing-reserved-slug';
import { shouldRegenerateSlugOnListingChange } from '../../utils/listing-slug-policy';
import { liveParentOrNull } from '../../utils/live-parent';
import { entityNotFoundError } from '../../utils/not-found';
import { hasPermission } from '../../utils/permission';
import { withServiceTransaction } from '../../utils/transaction.js';
import { findAccommodationsWithReadyUnit } from '../accommodation-unit';
import { readAccommodationFamily } from '../accommodation-unit/accommodation-family';
import { readComparedUnitFields } from '../accommodation-unit/compared-unit-fields';
import { dropDerivedFields } from '../accommodation-unit/derived-fields-guard';
import {
    lockCommonArea,
    lockPhotoListing,
    readPhotoUnitGroupId
} from '../accommodation-unit/photo-owner';
import {
    deleteUnitGroupPhotoFile,
    isRemovedRowFirst,
    lockPhotoRemovedRowFirst,
    lockRemovableUnitGroupPhoto,
    markUnitGroupPhotoFile
} from '../accommodation-unit/unit-group-photo-removal';
import { lockRestorableUnitGroupPhoto } from '../accommodation-unit/unit-group-photo-restore';
import { ConversationService } from '../conversation/conversation.service.js';
import { DestinationService } from '../destination/destination.service';
import { ACCOMMODATION_ENTITY_NAME } from '../entity-names';
import { resolveBusinessLinesOnCreate } from '../listing/base-listing.service';
import {
    applyLocationRuleOnUpdate,
    type LocationRuleCurrent,
    resolveLocationKeyPatch
} from '../listing/listing-location-key';
import {
    buildListingOwnerActChanges,
    recordListingOwnerAct,
    recordListingSubEntityEdit
} from '../listing/listing-owner-act';
import { readStoredPoliciesForMerge } from '../listing/listing-policies-lock';
import { resolveCreatePolicies, resolveUpdatePolicies } from '../listing/listing-policies-write';
import {
    assertOutsideAction15Scope,
    assertSupportCreateIsDraft,
    assertSupportEditContentOnly
} from '../listing/listing-support-edit';
import { addFeaturedMediaRow } from '../media/add-featured-media';
import { assertPhotoRoom } from '../media/assert-photo-room';
import { deleteMediaAssetOrThrow, deleteUnusedMediaFolder } from '../media/delete-media-asset';
import { buildOwnedMediaFeaturedPort } from '../media/owned-media-featured-port';
import { validateCoverCandidate } from '../media/validate-cover-candidate';
import { NEARBY_POI_DEFAULT_LIMIT } from '../point-of-interest/point-of-interest.nearby-relevance';
import { PointOfInterestService } from '../point-of-interest/point-of-interest.service';
import { grantRole } from '../user-role/user-role.service.js';
import { cascadeCalendarConnectionsOnAccommodationDelete } from './accommodation.calendar-cascade';
import { checkCanEditContent } from './accommodation.content-permission';
import { lockListingForEdit } from './accommodation.edit-lock';
import { assertFamilyOnCreate, assertTypeOnUpdate } from './accommodation.family-rules';
import {
    flattenAccommodationJoinRelations,
    flattenAccommodationJoinRelationsList,
    generateSlug
} from './accommodation.helpers';
import { syncAmenityJunction, syncFeatureJunction } from './accommodation.junction-sync';
import { attachComposedMedia, attachComposedMediaList } from './accommodation.media-read';
import { syncAccommodationMedia } from './accommodation.media-sync';
import {
    normalizeAccommodationOutput,
    normalizeCreateInput,
    normalizeListInput,
    normalizeUpdateInput,
    normalizeViewInput
} from './accommodation.normalizers';
import { acquireOnboardingLockAndFindRecentDraftId } from './accommodation.onboarding-dedupe';
import {
    checkCanAdminList,
    checkCanAdminView,
    checkCanCreate,
    checkCanFindOptions,
    checkCanHardDelete,
    checkCanList,
    checkCanRestore,
    checkCanSoftDelete,
    checkCanUpdate,
    checkCanVerify,
    checkCanView
} from './accommodation.permissions';
import { resolvePoiToCoordinates } from './accommodation.poi-proximity.helper';
import {
    applyAccommodationLocationPrivacy,
    applyAccommodationLocationPrivacyList,
    projectAccommodationApproximateLocation,
    projectAccommodationCityDestination,
    projectAccommodationCityDestinationList,
    projectAccommodationOwnerAvatar,
    projectAccommodationOwnerAvatarList
} from './accommodation.projections';
import { buildAccommodationPublishReadinessInput } from './accommodation.publish-readiness';
import {
    type AccommodationHookState,
    type HostOnboardingResult,
    UNIT_ONLY_VALUES_REASON
} from './accommodation.types';

/** Entity-specific filter fields for accommodation admin search. */
type AccommodationEntityFilters = EntityFilters<typeof AccommodationAdminSearchSchema>;

/**
 * Upper bound for the owner-scoped full reads (HOS-3969). Owner sets grow
 * slowly; 2000 leaves room for pathological cases while `findAllRows` still
 * fails loud beyond it instead of cutting the list silently.
 */
const OWNER_ACCOMMODATIONS_MAX_ROWS = 2000;

/**
 * Input schema for {@link AccommodationService.getNearbyPois} (HOS-145 T-004).
 * Not published as a shared `@repo/schemas` schema: it is purely a
 * service-level RO-RO input, mirroring the local `GetNearbyPoisInputSchema`
 * pattern already used by `PointOfInterestService.getNearby`.
 */
const AccommodationGetNearbyPoisParamsSchema = z.object({
    slug: z.string().min(1),
    radiusKm: z.number().positive().max(20).optional(),
    limit: z.number().int().positive().max(50).optional()
});

/**
 * Provides accommodation-specific business logic, including creation, updates,
 * permissions, and other operations. It extends the generic `BaseCrudService` to
 * leverage a standardized service pipeline (validation, permissions, hooks, etc.).
 */
export class AccommodationService extends BaseCrudService<
    Accommodation,
    AccommodationModel,
    typeof AccommodationCreateInputSchema,
    typeof AccommodationUpdateInputSchema,
    typeof AccommodationSearchSchema
> {
    static readonly ENTITY_NAME = ACCOMMODATION_ENTITY_NAME;

    // HOS-296 G-6: `PRIVILEGED_ROLES` (`{HOST, ADMIN, CLIENT_MANAGER,
    // SUPER_ADMIN}`) used to live here as the write guard for the HOST
    // promotion in `createForOnboarding` and `_assignHostRoleIfNeeded`. It is
    // gone, not relocated: granting a hat is additive and idempotent, so there
    // is nothing for a guard to protect. Keeping it would also keep the bug —
    // the set omitted listing owner roles, `SPONSOR` and `EDITOR`, which is why
    // the old destructive write ate those hats.
    //
    // Do NOT reintroduce it as a "staff" set either: the canonical one is
    // `STAFF_BILLING_BYPASS_ROLES` (see spec §12), and `PRIVILEGED_ROLES`
    // disagreed with it by swapping `EDITOR` for `HOST`.

    protected readonly entityName = AccommodationService.ENTITY_NAME;
    /** HOS-3080: a slug change records the retired slug, so the old URL can 301. */
    protected override readonly slugHistoryEntityType = SlugRedirectEntityTypeEnum.ACCOMMODATION;
    /**
     * @inheritdoc
     */
    protected readonly model: AccommodationModel;
    /**
     * @inheritdoc
     */

    /**
     * @inheritdoc
     */
    protected readonly createSchema = AccommodationCreateInputSchema;
    /**
     * @inheritdoc
     */
    protected readonly updateSchema = AccommodationUpdateInputSchema;

    /**
     * @inheritdoc
     */
    protected readonly searchSchema = AccommodationSearchSchema;

    /**
     * @inheritdoc
     */
    protected getDefaultListRelations() {
        return {
            destination: true,
            owner: true
        };
    }

    /**
     * Returns relations for detail views (getById, getBySlug, getByName).
     * Loads more relations than list view for richer detail pages.
     * @see getDefaultListRelations — lighter relations for list operations
     */
    protected override getDefaultGetByIdRelations() {
        // NOTE: `tags` relation omitted — Drizzle can't infer r_entity_tag (polymorphic
        // entityId+entityType, no direct FK). Pending dedicated SPEC for a polymorphic
        // helper; load tags separately when needed.
        // NOTE: `amenities` and `features` are intentionally NOT loaded here (SPEC-117 A-6).
        // They go through r_accommodation_{amenity,feature} join tables and can be loaded
        // via Drizzle RQB with `{ amenities: { with: { amenity: true } } }` — see
        // `accommodation.model.findTopRated` and the `includeAmenities` / `includeFeatures`
        // branches in `searchWithRelations`. The detail page in the admin still loads them
        // via dedicated tab endpoints (`/accommodations/{id}/amenities`,
        // `/accommodations/{id}/features`) to keep the base detail response light.
        return {
            destination: true,
            owner: true,
            reviews: true,
            faqs: true
        };
    }

    /**
     * Returns the columns to search against when the `search` query param is provided.
     * Accommodations are searched by name and description.
     */
    protected override getSearchableColumns(): string[] {
        return ['name', 'description'];
    }

    /**
     * @inheritdoc
     */
    protected normalizers: CrudNormalizersFromSchemas<
        typeof AccommodationCreateInputSchema,
        typeof AccommodationUpdateInputSchema,
        typeof AccommodationSearchSchema
    > = {
        create: normalizeCreateInput,
        update: normalizeUpdateInput,
        list: normalizeListInput,
        view: normalizeViewInput,
        search: (params: AccommodationSearchInput) => params // identity by default, can be overridden in tests
    };

    private destinationService: DestinationService;
    private conversationService: ConversationService;
    private readonly _destinationModel: DestinationModel;

    /**
     * Optional Cloudinary media provider for asset cleanup on hard delete.
     * When null, media cleanup is skipped (Cloudinary not configured).
     */
    private readonly mediaProvider: ImageProvider | null;

    /**
     * Junction model for `r_accommodation_amenity`. Used by the SPEC-172 transactional
     * sync helpers to insert/delete amenity associations alongside create/update.
     */
    private readonly _rAmenityModel: RAccommodationAmenityModel;

    /**
     * Junction model for `r_accommodation_feature`. Used by the SPEC-172 transactional
     * sync helpers to insert/delete feature associations alongside create/update.
     */
    private readonly _rFeatureModel: RAccommodationFeatureModel;

    /**
     * Catalog model for `amenities`. Used to validate that all supplied amenity IDs
     * exist before any junction rows are written.
     */
    private readonly _amenityModel: AmenityModel;

    /**
     * Catalog model for `features`. Used to validate that all supplied feature IDs
     * exist before any junction rows are written.
     */
    private readonly _featureCatalogModel: FeatureModel;

    /**
     * Model for `accommodation_media`. Used by SPEC-204 T-007 write-both sync to
     * mirror the JSONB media value into the relational table inside the same transaction.
     * Initialized once at construction; the singleton is safe to reuse across requests.
     */
    private readonly _accommodationMediaModel: AccommodationMediaModel;

    /**
     * Service used to resolve a `poiId`/`poiSlug` accommodation-search
     * parameter to coordinates (HOS-113 §6.2, T-033). Composed the same way
     * as `destinationService`/`conversationService` — always constructed
     * (optionally injectable for unit tests), never lazily instantiated.
     */
    private readonly pointOfInterestService: PointOfInterestService;

    /**
     * Initializes a new instance of the AccommodationService.
     * @param ctx - The service context, containing the logger.
     * @param model - Optional AccommodationModel instance (for testing/mocking).
     * @param mediaProvider - Optional ImageProvider for Cloudinary cleanup on hard delete.
     * @param _userModel - Unused. The owner-suspension guard that read it was removed
     *   (HOS-1419); the positional slot is kept so existing callers do not shift.
     * @param _publishDeps - Unused. `publish()`, which read it, was retired with the
     *   legacy listing columns (V6.9b, HOS-1641); the positional slot is kept so
     *   existing callers do not shift.
     * @param rAmenityModel - Optional junction model for `r_accommodation_amenity` (for testing/mocking).
     * @param rFeatureModel - Optional junction model for `r_accommodation_feature` (for testing/mocking).
     * @param amenityModel - Optional catalog model for `amenities` (for testing/mocking).
     * @param featureCatalogModel - Optional catalog model for `features` (for testing/mocking).
     * @param accommodationMediaModel - Optional media model for `accommodation_media` (for testing/mocking).
     *   When omitted, a default `AccommodationMediaModel` is instantiated. Pass a mock in unit tests
     *   to avoid requiring a real database connection when the payload includes a `media` field.
     * @param pointOfInterestService - Optional `PointOfInterestService` instance (for testing/mocking).
     *   Used to resolve `poiId`/`poiSlug` accommodation-search params (HOS-113 T-033).
     */
    constructor(
        ctx: ServiceConfig,
        model?: AccommodationModel,
        mediaProvider?: ImageProvider | null,
        _userModel?: UserModel,
        _publishDeps?: null,
        rAmenityModel?: RAccommodationAmenityModel,
        rFeatureModel?: RAccommodationFeatureModel,
        amenityModel?: AmenityModel,
        featureCatalogModel?: FeatureModel,
        accommodationMediaModel?: AccommodationMediaModel,
        pointOfInterestService?: PointOfInterestService
    ) {
        super(ctx, AccommodationService.ENTITY_NAME);
        this.model = model ?? new AccommodationModel();
        this.adminSearchSchema = AccommodationAdminSearchSchema;
        this.destinationService = new DestinationService(ctx);
        this.conversationService = new ConversationService(ctx, {
            // Internal use only: closeAllForAccommodation does not need JWT signing
            // or mailer dispatch — it just runs an UPDATE + schedule cancellation.
            authSecret: 'internal-system-actor-no-jwt-signing-needed-here-32',
            siteUrl: ''
        });
        this._destinationModel = new DestinationModel();
        this.mediaProvider = mediaProvider ?? null;
        this._rAmenityModel = rAmenityModel ?? new RAccommodationAmenityModel();
        this._rFeatureModel = rFeatureModel ?? new RAccommodationFeatureModel();
        this._amenityModel = amenityModel ?? new AmenityModel();
        this._featureCatalogModel = featureCatalogModel ?? new FeatureModel();
        // SPEC-204 T-007: shadow-write to accommodation_media on every create/update.
        // Injectable for unit tests that need to mock DB operations (see FIX 1 note).
        this._accommodationMediaModel = accommodationMediaModel ?? new AccommodationMediaModel();
        this.pointOfInterestService = pointOfInterestService ?? new PointOfInterestService(ctx);
    }

    /**
     * Reads the location obfuscation salt from the environment. Returns `null`
     * when missing so callers can gracefully skip privacy projection in unit
     * tests that mock models without setting up env. Production validates the
     * salt at startup (see `apps/api/src/utils/env.ts`).
     */
    private getLocationSalt(): string | null {
        const salt = process.env.HOSPEDA_LOCATION_SALT;
        return salt && salt.length >= 32 ? salt : null;
    }

    // --- Read Projection Hooks (SPEC-095, SPEC-097) ---
    /**
     * Projects the eager-loaded destination relation into the lightweight
     * `cityDestination` field (SPEC-095) and applies privacy-aware location
     * obfuscation (SPEC-097): always computes `approximateLocation`, and
     * strips exact `coordinates`/`street`/`number`/`floor`/`apartment` from
     * `location` when the actor lacks `ACCOMMODATION_LOCATION_EXACT_VIEW`
     * and is not the owner.
     */
    protected override async _afterGetByField(
        entity: Accommodation | null,
        actor: Actor,
        ctx: ServiceContext
    ): Promise<Accommodation | null> {
        const flattened = flattenAccommodationJoinRelations(entity);
        const withCity = projectAccommodationCityDestination(flattened);
        const withOwnerAvatar = projectAccommodationOwnerAvatar(withCity);
        const salt = this.getLocationSalt();
        const withPrivacy = salt
            ? applyAccommodationLocationPrivacy(withOwnerAvatar, { actor, salt })
            : withOwnerAvatar;
        // SPEC-204 T-013: read `media` from the relational accommodation_media
        // table (shape-identical composition). Videos still come from JSONB.
        return attachComposedMedia({
            entity: withPrivacy,
            mediaModel: this._accommodationMediaModel,
            tx: ctx?.tx
        });
    }

    /**
     * Applies SPEC-095 + SPEC-097 projections to every item in a list result.
     *
     * Flattens `amenities`/`features` junction rows when the model populated them
     * via `includeAmenities`/`includeFeatures` — the public response schema picks
     * a merged shape (`amenityId` + entity fields) that the raw Drizzle output
     * does not satisfy. The flatten is a no-op when those relations weren't
     * requested.
     */
    protected override async _afterList(
        result: PaginatedListOutput<Accommodation>,
        actor: Actor,
        ctx: ServiceContext
    ): Promise<PaginatedListOutput<Accommodation>> {
        if (!result?.items) return result;
        const flattened = flattenAccommodationJoinRelationsList(result.items);
        const withCity = projectAccommodationCityDestinationList(flattened);
        const withOwnerAvatar = projectAccommodationOwnerAvatarList(withCity);
        const salt = this.getLocationSalt();
        const withPrivacy = salt
            ? applyAccommodationLocationPrivacyList(withOwnerAvatar, { actor, salt })
            : withOwnerAvatar;
        // SPEC-204 T-013: batch-read `media` from the relational table (no N+1).
        const items = await attachComposedMediaList({
            items: withPrivacy,
            mediaModel: this._accommodationMediaModel,
            tx: ctx?.tx
        });
        return { ...result, items };
    }

    /**
     * Applies SPEC-095 + SPEC-097 projections to every item in a search result.
     *
     * Flattens `amenities`/`features` junction rows when the model populated them
     * via `includeAmenities`/`includeFeatures` — the public response schema picks
     * a merged shape (`amenityId` + entity fields) that the raw Drizzle output
     * does not satisfy. The flatten is a no-op when those relations weren't
     * requested.
     */
    protected override async _afterSearch(
        result: PaginatedListOutput<Accommodation>,
        actor: Actor,
        ctx: ServiceContext
    ): Promise<PaginatedListOutput<Accommodation>> {
        if (!result?.items) return result;
        const flattened = flattenAccommodationJoinRelationsList(result.items);
        const withCity = projectAccommodationCityDestinationList(flattened);
        const withOwnerAvatar = projectAccommodationOwnerAvatarList(withCity);
        const salt = this.getLocationSalt();
        const withPrivacy = salt
            ? applyAccommodationLocationPrivacyList(withOwnerAvatar, { actor, salt })
            : withOwnerAvatar;
        // SPEC-204 T-013: batch-read `media` from the relational table (no N+1).
        const items = await attachComposedMediaList({
            items: withPrivacy,
            mediaModel: this._accommodationMediaModel,
            tx: ctx?.tx
        });
        return { ...result, items };
    }

    // --- Permissions Hooks ---
    /**
     * @inheritdoc
     */
    protected _canCreate(actor: Actor, data: AccommodationCreateInput): void {
        checkCanCreate(actor, data);
    }
    /**
     * Admin metadata is never listing content: inside an action-15 scope it is
     * refused before the base check, whose `_canUpdate` would otherwise accept
     * the scope (ACC:15, HOS-1493).
     *
     * @param actor - The actor setting the admin info.
     * @param entity - The accommodation whose admin info is set.
     * @throws {ServiceError} FORBIDDEN inside an ACC_15 scope, or per the base check.
     */
    protected override _canAdminSetInfo(actor: Actor, entity: Accommodation): Promise<void> | void {
        assertOutsideAction15Scope({ operation: 'adminInfo' });
        return super._canAdminSetInfo(actor, entity);
    }

    /**
     * Loads the parent accommodation for a child-entity WRITE, treating a
     * soft-deleted row (one in the trash) as missing (HOS-1919). The caller's
     * own `!accommodation` branch then answers 404 NOT_FOUND.
     *
     * Reads and the restore/hard-delete lifecycle hooks deliberately keep using
     * `this.model.findById` so the admin trash flows still reach trashed rows.
     *
     * @param accommodationId - Parent accommodation id.
     * @param tx - Optional transaction handle.
     * @returns The live accommodation row, or `null`.
     */
    private async _findLiveParent(
        accommodationId: string,
        tx?: ServiceContext['tx']
    ): Promise<Accommodation | null> {
        return liveParentOrNull({ entity: await this.model.findById(accommodationId, tx) });
    }

    /**
     * @inheritdoc
     */
    protected _canUpdate(actor: Actor, entity: Accommodation): void {
        // Every `_canUpdate` caller writes content, so an explicitly authorized
        // action 15 may pass. `_canUpdateVisibility` calls `checkCanUpdate`
        // directly, which action 15 never satisfies.
        checkCanEditContent(actor, entity);
    }
    /**
     * @inheritdoc
     */
    protected _canSoftDelete(actor: Actor, entity: Accommodation): void {
        checkCanSoftDelete(actor, entity);
    }
    /**
     * @inheritdoc
     */
    protected _canHardDelete(actor: Actor, entity: Accommodation): void {
        checkCanHardDelete(actor, entity);
    }
    /**
     * @inheritdoc
     */
    protected _canRestore(actor: Actor, entity: Accommodation): void {
        checkCanRestore(actor, entity);
    }
    /**
     * @inheritdoc
     */
    protected _canView(actor: Actor, entity: Accommodation): void {
        checkCanView(actor, entity);
    }
    /**
     * @inheritdoc
     */
    protected _canList(actor: Actor): void {
        checkCanList(actor);
    }
    /**
     * @inheritdoc
     * Verifies admin access via base class, then checks ACCOMMODATION_VIEW_ALL.
     */
    protected async _canAdminList(actor: Actor): Promise<void> {
        await super._canAdminList(actor);
        checkCanAdminList(actor);
    }
    /**
     * @inheritdoc
     * For accommodations, search permission is the same as list permission.
     * This could be evolved to a specific `ACCOMMODATION_SEARCH` permission if needed.
     */
    protected _canSearch(actor: Actor): void {
        checkCanList(actor);
    }
    /**
     * @inheritdoc
     * For accommodations, count permission is the same as list permission.
     */
    protected _canCount(actor: Actor): void {
        checkCanList(actor);
    }

    /**
     * @inheritdoc
     * Required by the base class. Accommodations have no `visibility` column since
     * V6.9b (HOS-1641): what the public sees is `publicationStatus`, written only by
     * the publication machine. The generic visibility write keeps the update
     * permission check so it can never be a looser door than `update`.
     */
    protected _canUpdateVisibility(
        actor: Actor,
        entity: Accommodation,
        _newVisibility: unknown
    ): void {
        checkCanUpdate(actor, entity);
    }

    // --- Admin Search Override ---

    /**
     * Overrides the default admin search to handle JSONB price filters.
     *
     * The accommodation `price` column is JSONB with a nested `price` key holding
     * the numeric nightly rate. Standard column filters cannot query inside JSONB,
     * so `minPrice` and `maxPrice` are extracted from `entityFilters` and converted
     * into raw SQL conditions that cast `(price->>'price')::numeric` for comparison.
     *
     * All other filters are passed through to the base implementation unchanged.
     *
     * @param params - The assembled admin search parameters from `adminList`.
     * @returns A paginated list of matching accommodations.
     */
    protected override async _executeAdminSearch(
        params: AdminSearchExecuteParams<AccommodationEntityFilters>
    ): Promise<PaginatedListOutput<Accommodation>> {
        // SPEC-169 §5.2: forced owner-scoping. An actor holding ONLY
        // ACCOMMODATION_VIEW_OWN (not VIEW_ALL) is physically unable to widen the query —
        // the server OVERWRITES any client-supplied ownerId with the actor's own id, closing
        // the "drop the filter and get everything" bypass. Staff (VIEW_ALL) list unscoped.
        // The owner column is 'ownerId' per the shared ownership descriptor (§5.6).
        const ownerScoped =
            !hasPermission(params.actor, PermissionEnum.ACCOMMODATION_VIEW_ALL) &&
            hasPermission(params.actor, PermissionEnum.ACCOMMODATION_VIEW_OWN);
        const scopedParams: AdminSearchExecuteParams<AccommodationEntityFilters> = ownerScoped
            ? {
                  ...params,
                  entityFilters: { ...params.entityFilters, ownerId: params.actor.id }
              }
            : params;

        const { entityFilters, ...rest } = scopedParams;
        const { minPrice, maxPrice, excludeInternalOwners, ...simpleFilters } = entityFilters;

        const extraConditions: SQL[] = [...(params.extraConditions ?? [])];

        // HOS-3026: aggregate counts leave out internal test accounts' listings.
        if (excludeInternalOwners === true) {
            extraConditions.push(
                sql`NOT EXISTS (SELECT 1 FROM users u WHERE u.id = ${accommodations.ownerId} AND u.is_internal_account)`
            );
        }

        if (minPrice !== undefined) {
            extraConditions.push(sql`(${accommodations.price}->>'price')::numeric >= ${minPrice}`);
        }
        if (maxPrice !== undefined) {
            extraConditions.push(sql`(${accommodations.price}->>'price')::numeric <= ${maxPrice}`);
        }

        return super._executeAdminSearch({
            ...rest,
            entityFilters: simpleFilters,
            extraConditions
        });
    }

    /**
     * Retrieves an accommodation by id for the ADMIN detail endpoint (SPEC-169 §2.1/§5.2).
     *
     * Unlike the generic {@link getById} (which applies `_canView`/`checkCanView` and therefore
     * grants access to ANY `PUBLIC` record), this uses {@link checkCanAdminView}: an actor with
     * `ACCOMMODATION_VIEW_ALL` sees any record; an actor with only `ACCOMMODATION_VIEW_OWN` sees
     * ONLY their own (others — including PUBLIC — resolve to `NOT_FOUND`, decision D2). The same
     * relation loading and read projections as `getById` are applied via `_afterGetByField`.
     *
     * @param actor - The actor performing the action.
     * @param id - The accommodation id.
     * @param ctx - Optional service context (transaction, hook state).
     * @returns A `ServiceOutput` with the accommodation, or a `ServiceError`.
     */
    public async adminGetById(
        actor: Actor,
        id: string,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<Accommodation | null>> {
        const resolvedCtx: ServiceContext = { hookState: {}, ...ctx };
        return this.runWithLoggingAndValidation({
            methodName: `adminGetById(id=${id})`,
            input: { actor, id },
            schema: z.object({ id: z.string() }),
            ctx: resolvedCtx,
            execute: async ({ id: validatedId }, validatedActor, execCtx) => {
                const relations = this.getDefaultGetByIdRelations();
                const where = { id: validatedId } as Record<string, unknown>;
                const entity = relations
                    ? await this.model.findOneWithRelations(where, relations, execCtx?.tx)
                    : await this.model.findOne(where, execCtx?.tx);

                if (!entity) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
                }

                checkCanAdminView(validatedActor, entity as Accommodation);

                return this._afterGetByField(entity as Accommodation, validatedActor, execCtx);
            }
        });
    }

    /**
     * Lightweight relation-selector lookup (SPEC-169 §5.5 / decision D4).
     *
     * Returns minimal `{ id, label, slug, type, destination }` items for populating admin
     * relation selectors WITHOUT requiring a broad `ACCOMMODATION_VIEW_ALL` grant. Gating is
     * admin-panel access only (see {@link checkCanFindOptions}); the route mirrors this with an
     * `ACCESS_PANEL_ADMIN`-only middleware gate. This deliberately bypasses the heavy
     * `checkCanAdminList` (VIEW_ALL/VIEW_OWN) used by {@link adminList}.
     *
     * Results are DRAFT-inclusive (the model's `searchWithRelations` only excludes soft-deleted
     * rows, never publication state) so relations can target unpublished accommodations.
     *
     * @param actor - The actor performing the lookup (must hold admin-panel access).
     * @param params - `{ q?: string, limit?: number }` — optional search term + result cap.
     * @param ctx - Optional service context (transaction).
     * @returns A `ServiceOutput` with `{ items }` of accommodation options.
     */
    public async findOptions(
        actor: Actor,
        params: { q?: string; limit?: number },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ items: AccommodationOptionsItem[] }>> {
        const resolvedCtx: ServiceContext = { hookState: {}, ...ctx };
        return this.runWithLoggingAndValidation({
            methodName: 'findOptions',
            input: { actor, ...params },
            schema: z.object({
                q: z.string().trim().min(1).optional(),
                limit: z.number().int().min(1).max(100).default(20)
            }),
            ctx: resolvedCtx,
            execute: async (validatedInput, validatedActor, execCtx) => {
                checkCanFindOptions(validatedActor);

                const { items } = await this.model.searchWithRelations(
                    {
                        q: validatedInput.q,
                        page: 1,
                        pageSize: validatedInput.limit
                    } as AccommodationSearchInput,
                    execCtx?.tx
                );

                const options: AccommodationOptionsItem[] = items.map((item) => ({
                    id: item.id,
                    label: item.name,
                    slug: item.slug,
                    type: item.type,
                    destination: item.destination
                        ? {
                              id: item.destination.id,
                              name: item.destination.name,
                              slug: item.destination.slug
                          }
                        : null
                }));

                return { items: options };
            }
        });
    }

    // --- Lifecycle Hooks ---
    /**
     * @inheritdoc
     * Generates a unique slug for the accommodation before it is created.
     * This hook ensures that every accommodation has a URL-friendly and unique identifier.
     *
     * SPEC-172: also strips `amenityIds`/`featureIds` from the payload (they are
     * write-only junction sync inputs, not columns in the `accommodations` table)
     * and stores them in `ctx.hookState` so `_afterCreate` can execute the
     * transactional sync after the accommodation row is inserted.
     */
    protected async _beforeCreate(
        data: AccommodationCreateInput,
        _actor: Actor,
        ctx: ServiceContext<AccommodationHookState>
    ): Promise<Partial<Accommodation>> {
        // ACC:15 (HOS-1493): an action-15 create is born an unpublished draft.
        assertSupportCreateIsDraft({ data: data as Record<string, unknown> });
        // An explicit slug never passes through the generator; reject a
        // reserved one before the destination lookup (400 before 404).
        if (typeof data.slug === 'string' && data.slug.length > 0) {
            assertListingSlugNotReserved({
                vertical: VerticalEnum.ACCOMMODATION,
                slug: data.slug
            });
        }
        await this._assertDestinationIsCity(data.destinationId);
        await assertFamilyOnCreate({ data });
        let businessLines = resolveBusinessLinesOnCreate({
            vertical: 'accommodation',
            type: String(data.type),
            businessLines: (data as AccommodationCreateInput & { businessLines?: string[] })
                .businessLines
        });
        if (businessLines) {
            const validation = validateBusinessLines({
                vertical: 'accommodation',
                type: String(data.type),
                businessLines
            });
            if (!validation.ok) {
                throw new ServiceError(
                    ServiceErrorCode.VALIDATION_ERROR,
                    'Invalid business lines',
                    {
                        field: 'businessLines',
                        reason: validation.reason
                    }
                );
            }
            businessLines = normalizeBusinessLines({
                vertical: 'accommodation',
                businessLines: businessLines as never
            });
        }

        // SPEC-172: capture junction sync inputs in hookState.
        // amenityIds / featureIds are write-only — they do not map to any column in
        // the `accommodations` table. Drizzle ignores unknown fields on insert,
        // so no DB error occurs, but the _afterCreate hook needs them from hookState.
        if (ctx.hookState) {
            // Store as-is so `_afterCreate` can distinguish undefined (no-op) from [] (clear all).
            ctx.hookState.pendingAmenityIds = data.amenityIds;
            ctx.hookState.pendingFeatureIds = data.featureIds;
            // SPEC-204 T-007: capture media value for shadow-write into accommodation_media.
            // undefined → field absent in payload → no-op; null/object → full replace.
            ctx.hookState.pendingMedia = (data as Record<string, unknown>).media as
                | import('@repo/schemas').Media
                | null
                | undefined;
            // HOS-1499: what the owner wrote, for the owner-act event.
            ctx.hookState.ownerActPayload = data as Record<string, unknown>;
        }

        // HOS-2060: every new listing stores at least `paymentMethods: ['cash']`.
        const createPolicies = resolveCreatePolicies({
            vertical: 'accommodation',
            payload: data as Record<string, unknown>
        }) as Partial<Accommodation>;

        // HOS-1810: the place key follows `location` + `destinationId`.
        const locationKey = resolveLocationKeyPatch({
            payload: data as Record<string, unknown>,
            current: null
        });

        // Only generate a slug if one is not already provided
        if (!data.slug) {
            const slug = await generateSlug(data.type as string, data.name as string);
            return {
                slug,
                businessLines,
                ...createPolicies,
                ...locationKey
            } as Partial<Accommodation>;
        }
        // If slug is provided, return only the catalog default when needed.
        return businessLines
            ? ({ businessLines, ...createPolicies, ...locationKey } as Partial<Accommodation>)
            : ({ ...createPolicies, ...locationKey } as Partial<Accommodation>);
    }

    /**
     * SPEC-095: enforce that an accommodation can only reference a destination
     * of type `CITY`. Province- or higher-level destinations are too coarse;
     * neighborhood- or town-level destinations should resolve up to their CITY
     * ancestor before being assigned.
     *
     * @throws ServiceError(VALIDATION_ERROR) if the destination is missing or
     * not a CITY.
     */
    private async _assertDestinationIsCity(destinationId: string | undefined): Promise<void> {
        if (!destinationId) return;
        const destination = await this._destinationModel.findById(destinationId);
        if (!destination) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                `Destination ${destinationId} does not exist`
            );
        }
        if (destination.destinationType !== DestinationTypeEnum.CITY) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                'destinationId must reference a destination of type CITY'
            );
        }
    }

    /**
     * Resolves the destination slug for a given destinationId using the model directly
     * to avoid service-layer permission checks in lifecycle hooks.
     */
    private async _resolveDestinationSlug(destinationId: string): Promise<string | undefined> {
        try {
            const destination = await this._destinationModel.findById(destinationId);
            return destination?.slug;
        } catch {
            // Destination lookup is best-effort for revalidation context enrichment.
            // Never let it break the main CRUD flow.
            return undefined;
        }
    }

    /**
     * Whether an accommodation is visible to the public — the only case in which
     * its change should trigger public-page (ISR/Cloudflare) revalidation.
     *
     * An accommodation is public iff its `publicationStatus` is `PUBLISHED`, the
     * only state another account can see (AC:V5:5). Every other state (`DRAFT`,
     * `UNPUBLISHED_BY_BILLING`, `ARCHIVED`, `MODERATED`, `PURGED`) never appears
     * on public pages, so purging public paths for it is wasted work (HOS-203).
     * V6.9b (HOS-1641) replaced the old `lifecycleState`/`visibility` pair.
     *
     * @param entity - Accommodation-like object carrying `publicationStatus`.
     * @returns `true` when the listing is publicly visible.
     */
    private _isPubliclyVisible(entity: {
        readonly publicationStatus?: Accommodation['publicationStatus'];
    }): boolean {
        return entity.publicationStatus === PublicationStatusEnum.PUBLISHED;
    }

    /**
     * Schedules public-page (ISR/Cloudflare) revalidation for one accommodation.
     *
     * This is the MECHANISM only — resolve the destination slug, hand the entity
     * to the revalidation service, and swallow any failure into a warning so a
     * purge problem can never roll back the write that triggered it.
     *
     * **The decision of WHETHER to revalidate stays at the call site.** The
     * callers do not share one condition: `_afterCreate` revalidates only when
     * the listing is public NOW, `_afterUpdate` also revalidates when it WAS
     * public before (an ACTIVE→DRAFT unpublish has to purge the page that just
     * disappeared), and the visibility/lifecycle hooks revalidate
     * unconditionally. Folding any of those into this helper would silently
     * change one of them.
     *
     * Extracted in HOS-389: this block was copy-pasted at nine call sites, and
     * the media methods needed six more. Fifteen copies of a best-effort side
     * effect is how the two halves drift — one gets a fix the other never sees.
     *
     * @param entity - The accommodation to purge (needs `id`, `slug`, `destinationId`).
     * @param logPrefix - Optional prefix for the warning, e.g. `'[accommodation.publish] '`.
     */
    private async _scheduleAccommodationRevalidation(
        entity: {
            readonly id: string;
            readonly slug: string;
            readonly destinationId?: string | null;
        },
        logPrefix = ''
    ): Promise<void> {
        const destinationSlug = entity.destinationId
            ? await this._resolveDestinationSlug(entity.destinationId)
            : undefined;
        try {
            getRevalidationService()?.scheduleRevalidation({
                entityType: 'accommodation',
                id: entity.id,
                slug: entity.slug,
                destinationSlug
            });
        } catch (error) {
            this.logger.warn(
                { error, entityType: 'accommodation' },
                `${logPrefix}Revalidation scheduling failed (non-blocking)`
            );
        }
    }

    protected async _afterCreate(
        entity: Accommodation,
        actor: Actor,
        ctx: ServiceContext<AccommodationHookState>
    ): Promise<Accommodation> {
        // SPEC-172: sync amenity/feature junctions transactionally.
        // pendingAmenityIds/pendingFeatureIds were captured by _beforeCreate.
        // undefined → skip (no-op contract); defined → sync inside the same ctx.tx.
        if (ctx.hookState?.pendingAmenityIds !== undefined) {
            if (!ctx.tx) {
                throw new ServiceError(
                    ServiceErrorCode.INTERNAL_ERROR,
                    'Junction sync requires an active transaction; call create() from within withServiceTransaction'
                );
            }
            await syncAmenityJunction({
                accommodationId: entity.id,
                amenityIds: ctx.hookState.pendingAmenityIds,
                junctionModel: this._rAmenityModel,
                amenityModel: this._amenityModel,
                tx: ctx.tx
            });
        }
        if (ctx.hookState?.pendingFeatureIds !== undefined) {
            if (!ctx.tx) {
                throw new ServiceError(
                    ServiceErrorCode.INTERNAL_ERROR,
                    'Junction sync requires an active transaction; call create() from within withServiceTransaction'
                );
            }
            await syncFeatureJunction({
                accommodationId: entity.id,
                featureIds: ctx.hookState.pendingFeatureIds,
                junctionModel: this._rFeatureModel,
                featureModel: this._featureCatalogModel,
                tx: ctx.tx
            });
        }
        // SPEC-204 T-007: shadow-write media into accommodation_media.
        // undefined → no-op (media field was absent in the create payload).
        if (ctx.hookState?.pendingMedia !== undefined) {
            if (!ctx.tx) {
                throw new ServiceError(
                    ServiceErrorCode.INTERNAL_ERROR,
                    'Media sync requires an active transaction; call create() from within withServiceTransaction'
                );
            }
            await syncAccommodationMedia({
                accommodationId: entity.id,
                media: ctx.hookState.pendingMedia as import('@repo/schemas').Media | null,
                mediaModel: this._accommodationMediaModel,
                uploadedById: actor.id,
                tx: ctx.tx
            });
        }

        // HOS-1499 (AC:V9a:1): the owner's create is "fact 1" of the retention
        // clock. Written in ctx.tx, so it commits or rolls back with the row.
        await recordListingOwnerAct({
            eventType: 'listing.created',
            entityType: 'accommodation',
            listing: entity,
            actor,
            ctx,
            changes: buildListingOwnerActChanges({
                payload: ctx.hookState?.ownerActPayload ?? {}
            }).changes
        });

        if (entity.destinationId) {
            await this.destinationService.updateAccommodationsCount(entity.destinationId, ctx);
        }
        // HOS-203: only revalidate public pages when the new accommodation is
        // actually publicly visible. A freshly-created DRAFT/PRIVATE listing has
        // no public footprint, so scheduling revalidation of the destination's
        // public paths is pure waste (and, in prod, produced spurious 404 logs).
        // A create can never have a prior public footprint, so `is public now`
        // is a sufficient and always-safe condition here.
        if (this._isPubliclyVisible(entity)) {
            await this._scheduleAccommodationRevalidation(entity);
        }

        // SPEC-212: fire-and-forget auto-translation
        const translationService = getTranslationService();
        if (translationService) {
            const fields: Record<string, string> = {};
            if (entity.name) fields.name = entity.name;
            if (entity.summary) fields.summary = entity.summary;
            if (entity.description) fields.description = entity.description;
            if (entity.richDescription) fields.richDescription = entity.richDescription;
            if (Object.keys(fields).length > 0) {
                void translationService
                    .translate({
                        entityType: 'accommodation',
                        entityId: entity.id,
                        fields,
                        // HOS-2658: gated + metered against the owner's plan.
                        billing: { vertical: 'accommodation', ownerId: entity.ownerId }
                    })
                    .catch(() => {});
            }
        }

        return entity;
    }

    /**
     * Captures the pre-update state an update needs (`ctx.hookState`): the row
     * before the edit, its translatable fields, a regenerated slug when the
     * slug policy asks for one, and whether the listing was public
     * (`publicationStatus === PUBLISHED`) before the update.
     *
     * SPEC-172: also strips `amenityIds`/`featureIds` from the returned payload (they are
     * write-only junction sync inputs, not columns in the `accommodations` table) and stores
     * them in `ctx.hookState` for `_afterUpdate` to execute the transactional sync.
     *
     * @param input - The normalized update payload.
     * @param _actor - The actor performing the update.
     * @param ctx - Service execution context carrying transaction and hookState.
     * @returns The update data with junction sync fields removed (this hook also writes to hookState as a side effect).
     */
    protected async _beforeUpdate(
        input: AccommodationUpdateInput,
        _actor: Actor,
        ctx: ServiceContext<AccommodationHookState>
    ): Promise<Partial<Accommodation>> {
        let data = input;
        // ACC:15 (HOS-1493): an action-15 update writes content and nothing else.
        assertSupportEditContentOnly({ data: data as Record<string, unknown> });
        const slugWasProvided = Object.hasOwn(data as Record<string, unknown>, 'slug');
        let current: Accommodation | null = null;

        // An explicit slug never passes through the generator; reject a
        // reserved one before the destination lookup (400 before 404).
        if (slugWasProvided && typeof data.slug === 'string' && data.slug.length > 0) {
            assertListingSlugNotReserved({
                vertical: VerticalEnum.ACCOMMODATION,
                slug: data.slug
            });
        }

        // SPEC-095: when destinationId is being changed, validate it is a CITY.
        if (data.destinationId) {
            await this._assertDestinationIsCity(data.destinationId);
        }

        // SPEC-212 AC-5: capture translatable field values from the entity BEFORE the update
        // so _afterUpdate can diff and re-translate ONLY fields that actually changed.
        // The entity ID is available via ctx.hookState.updateId (set by the update() override).
        if (ctx.hookState) {
            const entityId = ctx.hookState.updateId;
            if (entityId) {
                // HOS-55: the family and the derived values below are decided on this row.
                // A merge that retired it while this waited left nothing here to edit.
                if (ctx.tx && (await lockListingForEdit({ id: entityId, tx: ctx.tx }))) {
                    throw entityNotFoundError({ entityName: this.entityName });
                }
                current = await this.model.findById(entityId, ctx.tx);
                // HOS-1499: the row before the edit, for the owner-act event's old values.
                ctx.hookState.ownerActBefore = (current ?? null) as Record<string, unknown> | null;

                if (current) {
                    const family = readAccommodationFamily(current);
                    if (family === 'SINGLE' && ctx.hookState.hasUnitOnlyValues) {
                        throw new ServiceError(
                            ServiceErrorCode.VALIDATION_ERROR,
                            'A common listing cannot have that price or those rooms',
                            undefined,
                            UNIT_ONLY_VALUES_REASON
                        );
                    }

                    const { change, error } = dropDerivedFields({
                        stored: {
                            id: current.id,
                            family,
                            price: current.price,
                            extraInfo: current.extraInfo
                        },
                        change: data,
                        isCurrencyDefaulted: ctx.hookState.isPriceCurrencyDefaulted
                    });
                    if (error) throw error;
                    data = change;

                    assertTypeOnUpdate({ current, nextType: data.type });
                }

                if (
                    current &&
                    shouldRegenerateSlugOnListingChange({
                        currentPublicationStatus: current.publicationStatus,
                        currentName: current.name,
                        nextName: data.name,
                        currentType: current.type,
                        nextType: typeof data.type === 'string' ? data.type : undefined,
                        slugWasProvided,
                        refreshSlugFromName: data.refreshSlugFromName
                    })
                ) {
                    // HOS-879: compose the slug from whichever of name/type actually
                    // changed and the CURRENT value of the one that did not — a
                    // type-only change must not fall back to `data.name` (undefined
                    // on a partial update that never touched the name field).
                    const nextType = typeof data.type === 'string' ? data.type : current.type;
                    const nextName = typeof data.name === 'string' ? data.name : current.name;
                    ctx.hookState.regeneratedSlug = await generateSlug(
                        nextType,
                        nextName as string,
                        current.id
                    );
                }

                ctx.hookState.previousTranslatableFields = {
                    name: current?.name ?? undefined,
                    summary: current?.summary ?? undefined,
                    description: current?.description ?? undefined,
                    richDescription: current?.richDescription ?? undefined
                };
                // HOS-203: remember whether the listing was publicly visible BEFORE
                // the update, so _afterUpdate can still revalidate a listing that
                // left PUBLISHED (the public page that just disappeared must be purged),
                // while skipping revalidation for edits that stay private end-to-end.
                ctx.hookState.previousPubliclyVisible = current
                    ? this._isPubliclyVisible(current)
                    : undefined;
            }
        }

        const payload = data as Record<string, unknown>;
        if (Object.hasOwn(payload, 'businessLines') || Object.hasOwn(payload, 'type')) {
            const resultingType = String(payload.type ?? current?.type ?? '');
            // TYPE-WORKAROUND: the model hook exposes a generic entity without the catalog-owned businessLines field.
            const storedLines = (current as unknown as Record<string, unknown> | null)
                ?.businessLines;
            const resultingLines = (payload.businessLines ?? storedLines ?? []) as string[];
            const validation = validateBusinessLines({
                vertical: 'accommodation',
                type: resultingType,
                businessLines: resultingLines
            });
            if (!validation.ok) {
                throw new ServiceError(
                    ServiceErrorCode.VALIDATION_ERROR,
                    'Invalid business lines',
                    {
                        field: 'businessLines',
                        reason: validation.reason
                    }
                );
            }
            payload.businessLines = normalizeBusinessLines({
                vertical: 'accommodation',
                businessLines: resultingLines as never
            });
        }

        // SPEC-172: capture junction sync inputs in hookState.
        // amenityIds / featureIds are write-only — they do not map to any column in
        // the `accommodations` table. Drizzle ignores unknown fields on update,
        // so no DB error occurs, but the _afterUpdate hook needs them from hookState.
        if (ctx.hookState) {
            // Store as-is so `_afterUpdate` can distinguish undefined (no-op) from [] (clear all).
            ctx.hookState.pendingAmenityIds = data.amenityIds;
            ctx.hookState.pendingFeatureIds = data.featureIds;
            // HOS-2058: per-amenity scope/availability, write-only like amenityIds.
            ctx.hookState.pendingAmenityAttributes = data.amenityAttributes;
            // HOS-1499: what the owner wrote, for the owner-act event.
            ctx.hookState.ownerActPayload = data as Record<string, unknown>;
            // SPEC-204 DIRECT CUTOVER: pendingMedia is no longer captured for update.
            // The accommodation_media table is the sole source of truth for photos;
            // UPDATE only writes videos to the JSONB blob. Gallery management is done
            // via granular media endpoints, not via the bulk update path.
        }

        // SPEC-198.1: capture and strip aiAssistedFields (write-only, not a DB column).
        // The _afterUpdate hook persists them into extraInfo JSONB for audit/analytics.
        const cleanData = { ...data } as Record<string, unknown>;
        const aiAssistedFields = cleanData.aiAssistedFields as readonly string[] | undefined;
        cleanData.aiAssistedFields = undefined;
        cleanData.refreshSlugFromName = undefined;
        // HOS-2058: write-only junction input, never a column.
        cleanData.amenityAttributes = undefined;

        if (aiAssistedFields !== undefined && ctx.hookState) {
            ctx.hookState.pendingAiAssistedFields = aiAssistedFields;
            this.logger.info(
                { aiAssistedFields },
                '[accommodation] AI-assisted fields detected in update payload'
            );
        }

        if (ctx.hookState?.regeneratedSlug) {
            cleanData.slug = ctx.hookState.regeneratedSlug;
        }

        // HOS-2060: `policies` is a patch over the stored object, re-validated
        // whole, and read under a row lock so two concurrent saves keep both keys.
        const { stored: storedPolicies } = await readStoredPoliciesForMerge({
            vertical: 'accommodation',
            listingId: ctx.hookState?.updateId,
            payload,
            ctx,
            fallback: current?.policies as Record<string, unknown> | null | undefined
        });
        Object.assign(
            cleanData,
            resolveUpdatePolicies({ vertical: 'accommodation', payload, current: storedPolicies })
        );

        // HOS-1810: keep the place key in step and block moving a PUBLISHED
        // listing onto a place its owner already occupies (409 DUPLICATE_LOCATION).
        Object.assign(
            cleanData,
            await applyLocationRuleOnUpdate({
                vertical: VerticalEnum.ACCOMMODATION,
                payload,
                // TYPE-WORKAROUND: the model row type omits the location-rule columns the hook reads.
                current: current as unknown as LocationRuleCurrent | null,
                tx: ctx.tx
            })
        );

        return cleanData as Partial<Accommodation>;
    }

    /**
     * Schedules revalidation after an accommodation update, and auto-assigns the HOST
     * role to the owning user while the accommodation is `PUBLISHED`.
     *
     * Role assignment is idempotent: if the user already holds `HOST`, `ADMIN`,
     * `CLIENT_MANAGER`, or `SUPER_ADMIN`, no change is made. This ensures the hook is
     * safe to fire on any update of a published listing.
     *
     * Role assignment uses `UserModel` directly (bypassing `UserService` permission checks)
     * because this is a system-level side effect that should not depend on the actor's
     * permissions.
     *
     * SPEC-172: also syncs amenity/feature junctions when `pendingAmenityIds` or
     * `pendingFeatureIds` are present in `ctx.hookState` (set by `_beforeUpdate`).
     *
     * SPEC-204 DIRECT CUTOVER: does NOT sync `accommodation_media` on update.
     * The relational table is the sole source of truth for photos; gallery
     * management goes through dedicated media endpoints, not the bulk update path.
     *
     * @param entity - The updated accommodation entity.
     * @param actor - The actor; when it is the owner, the edit is recorded as an owner act (HOS-1499).
     * @param ctx - Service execution context carrying transaction and hookState.
     * @returns The updated entity unchanged.
     */
    protected async _afterUpdate(
        entity: Accommodation,
        actor: Actor,
        ctx: ServiceContext<AccommodationHookState>
    ): Promise<Accommodation> {
        // SPEC-172: sync amenity/feature junctions transactionally.
        // pendingAmenityIds/pendingFeatureIds were captured by _beforeUpdate.
        // undefined → skip (no-op contract); defined → sync inside the same ctx.tx.
        // HOS-2058: amenityAttributes alone (no amenityIds) also triggers the sync.
        if (
            ctx.hookState?.pendingAmenityIds !== undefined ||
            ctx.hookState?.pendingAmenityAttributes !== undefined
        ) {
            if (!ctx.tx) {
                throw new ServiceError(
                    ServiceErrorCode.INTERNAL_ERROR,
                    'Junction sync requires an active transaction; call update() from within withServiceTransaction'
                );
            }
            await syncAmenityJunction({
                accommodationId: entity.id,
                amenityIds: ctx.hookState.pendingAmenityIds,
                amenityAttributes: ctx.hookState.pendingAmenityAttributes,
                junctionModel: this._rAmenityModel,
                amenityModel: this._amenityModel,
                tx: ctx.tx
            });
        }
        if (ctx.hookState?.pendingFeatureIds !== undefined) {
            if (!ctx.tx) {
                throw new ServiceError(
                    ServiceErrorCode.INTERNAL_ERROR,
                    'Junction sync requires an active transaction; call update() from within withServiceTransaction'
                );
            }
            await syncFeatureJunction({
                accommodationId: entity.id,
                featureIds: ctx.hookState.pendingFeatureIds,
                junctionModel: this._rFeatureModel,
                featureModel: this._featureCatalogModel,
                tx: ctx.tx
            });
        }
        // SPEC-204 DIRECT CUTOVER: accommodation_media is NOT synced on update.
        // Photo gallery management is handled exclusively via granular media endpoints.
        // Videos remain in the JSONB blob and are written by the regular update path.

        // HOS-1499 (AC:V9a:1-3): the owner's edit is "fact 1" of the retention
        // clock. Content fields carry only their name. Ownership is read off the
        // row BEFORE the edit when there is one.
        const ownerActBefore = ctx.hookState?.ownerActBefore;
        await recordListingOwnerAct({
            eventType: 'listing.edited',
            entityType: 'accommodation',
            listing: {
                id: entity.id,
                ownerId: (ownerActBefore?.ownerId as string | null | undefined) ?? entity.ownerId,
                // The support-edit email names the listing (ACC:15, HOS-1493).
                name: entity.name
            },
            actor,
            ctx,
            changes: buildListingOwnerActChanges({
                before: ownerActBefore ?? null,
                payload: ctx.hookState?.ownerActPayload ?? {}
            }).changes
        });

        // HOS-203: skip public revalidation when the listing is not PUBLISHED BOTH
        // before and after the update. Editing an unpublished listing has no public
        // footprint, so purging public paths is wasted work (and logged 404s in prod).
        // We still revalidate when the listing is public now OR was public before
        // (the page that just disappeared must be purged). `previousPubliclyVisible` is captured in _beforeUpdate;
        // `undefined` (before-state unknown) falls through to revalidating — the safe default.
        const wasPubliclyVisible = ctx.hookState?.previousPubliclyVisible;
        if (this._isPubliclyVisible(entity) || wasPubliclyVisible !== false) {
            await this._scheduleAccommodationRevalidation(entity);
        }

        // Auto-assign HOST role while the accommodation is PUBLISHED (H8, HOS-1641).
        // Uses an idempotency guard so this is safe on any update of a published listing.
        if (entity.publicationStatus === PublicationStatusEnum.PUBLISHED && entity.ownerId) {
            await this._assignHostRoleIfNeeded(entity.ownerId, ctx);
        }

        // SPEC-198.1: persist AI-assisted fields into extraInfo JSONB for audit / analytics.
        // This runs as an additional targeted update because aiAssistedFields is a write-only
        // input field, not a column on the accommodations table. We merge into extraInfo
        // so existing keys (capacity, bedrooms, etc.) are preserved.
        const pendingAi = ctx.hookState?.pendingAiAssistedFields;
        if (pendingAi !== undefined && pendingAi.length > 0) {
            // TYPE-WORKAROUND: extraInfo DB column is jsonb $type<Record<string, unknown>>,
            // but the Zod schema types it as a specific shape. We merge at the DB level
            // via a raw cast since the schema's strict shape does not include aiAssistedFields.
            const currentExtra = (entity.extraInfo ?? {}) as Record<string, unknown>;
            const mergedExtra: Record<string, unknown> = {
                ...currentExtra,
                aiAssistedFields: [...pendingAi]
            };
            try {
                await this.model.update(
                    { id: entity.id },
                    { extraInfo: mergedExtra } as unknown as Partial<Accommodation>, // TYPE-WORKAROUND: extraInfo DB column is jsonb — merge result is Record<string,unknown> which doesn't match the Zod strict shape
                    ctx?.tx
                );
            } catch (error) {
                this.logger.warn(
                    { error, accommodationId: entity.id, aiAssistedFields: pendingAi },
                    '[accommodation] Failed to persist AI-assisted fields to extraInfo (non-blocking)'
                );
            }
        }

        // SPEC-212 AC-5: fire-and-forget auto-translation for changed fields only.
        // previousTranslatableFields was captured by _beforeUpdate; diff to skip
        // fields whose Spanish source text did not change in this update.
        const translationService = getTranslationService();
        if (translationService) {
            const fields = diffTranslatableFields({
                previous: ctx.hookState?.previousTranslatableFields ?? {},
                // TYPE-WORKAROUND: the entity's typed shape carries many non-string
                // fields; diffTranslatableFields only reads the listed string columns.
                current: entity as unknown as Record<string, string | null | undefined>,
                fieldNames: ['name', 'summary', 'description', 'richDescription']
            });
            if (Object.keys(fields).length > 0) {
                void translationService
                    .translate({
                        entityType: 'accommodation',
                        entityId: entity.id,
                        fields,
                        // HOS-2658: gated + metered against the owner's plan.
                        billing: { vertical: 'accommodation', ownerId: entity.ownerId }
                    })
                    .catch(() => {});
            }
        }

        return entity;
    }

    // --- Host Onboarding ---

    /**
     * Specialized create entry point for the public host-onboarding flow.
     *
     * Unlike the generic `create()` method, this one is callable by any authenticated
     * `USER` because it does NOT require the `ACCOMMODATION_CREATE` permission. It is
     * the single back-end seam used by `POST /api/v1/protected/host-onboarding/start`.
     *
     * As of BETA-197, this method ALWAYS creates a fresh DRAFT — it no longer looks
     * up or auto-resumes an existing active DRAFT for the owner. The web now calls
     * `GET /host-onboarding/precheck` before showing the form and decides whether to
     * create, resume, delete, or upgrade; by the time this endpoint is hit, the
     * caller has already committed to creating. Creating a DRAFT is not capped:
     * an owner may hold any number of drafts. The plan's listing limit applies at
     * publish, where the publication machine refuses a DRAFT -> ACTIVE over the cap
     * with `LIMIT_REACHED` (`publishListing` in `@repo/verticals`, answered to the
     * owner as `LISTING_LIMIT_REACHED`).
     *
     * A fresh DRAFT is inserted with `ownerId = actor.id`, `publicationStatus = DRAFT` (the model's birth state),
     * `lastWarnedAt = null`, and the owner is atomically promoted USER -> HOST in the
     * same transaction. The promotion is required so the owner gains the HOST role's
     * permissions (manage their own accommodations, upload media, etc.) — NOT for
     * admin panel access, which HOST does not have (`ACCESS_PANEL_ADMIN` is
     * staff-only; see HOS-152). When the actor is already HOST (or higher) the role
     * promotion is a no-op but a new DRAFT is still created so their input is not
     * lost. The trial subscription is NOT created here — it is deferred to the first
     * publish (PB1 of the listing publication machine).
     *
     * Slug generation and destination validation reuse the same `_beforeCreate` hook
     * as the generic create flow, so the resulting row is structurally identical to
     * one that would have been produced by `create()`.
     *
     * @param actor - The authenticated user starting onboarding.
     * @param input - Lean draft input (name, summary, type, destinationId, optional description).
     *   A complex or hotel (HOS-55) also carries `family` and `unitNoun`, and is born without units.
     * @param ctx - Optional service context. When provided with a transaction, the
     *   operation participates in the existing transaction.
     * @returns A `ServiceOutput` containing the `HostOnboardingResult`.
     */
    public async createForOnboarding(
        actor: Actor,
        input: AccommodationCreateDraftHttp,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<HostOnboardingResult>> {
        return this.runWithLoggingAndValidation({
            methodName: 'createForOnboarding',
            input: { actor, ...input },
            schema: AccommodationCreateDraftHttpSchema,
            ctx,
            // `execCtx` is deliberately unused: HOS-296 removed the pre-read of
            // the actor's user row (the old `role === USER` guard), and the
            // draft insert opens its own `withServiceTransaction` below.
            execute: async (validatedData, validatedActor, _execCtx) => {
                if (!validatedActor.id) {
                    throw new ServiceError(
                        ServiceErrorCode.UNAUTHORIZED,
                        'Actor must be authenticated to start host onboarding'
                    );
                }

                const mappedDomainInput = httpToDomainAccommodationCreateDraft(
                    validatedData,
                    validatedActor.id
                );
                const domainInput = mappedDomainInput.contactInfo
                    ? {
                          ...mappedDomainInput,
                          contactInfo: normalizeContactInfo(
                              mappedDomainInput.contactInfo
                          ) as typeof mappedDomainInput.contactInfo
                      }
                    : mappedDomainInput;

                // Wrap the draft insert, slug generation, amenity junction sync,
                // and USER -> HOST role promotion in a single short transaction.
                //
                // _beforeCreate is called INSIDE the transaction (not before it) so
                // that ctx.hookState.pendingAmenityIds is captured into the same
                // txCtx that _afterCreate reads from. Calling _beforeCreate outside
                // the transaction would write hookState into execCtx, but _afterCreate
                // is called with txCtx (a separate ServiceContext), so the junction
                // data would be silently lost — amenities would never be synced.
                // (SPEC-258 B-API fix)
                //
                // Promoting at draft creation (rather than at first publish) is
                // required so the owner gains the HOST role's permissions right
                // away (manage own accommodations, upload media, etc.) — NOT for
                // admin panel access, which HOST does not have. The trial
                // subscription is still deferred to the first publish (PB1).
                const outcome = await withServiceTransaction(
                    async (txCtx) => {
                        // HOS-2745: idempotency. Serialise this owner's onboarding
                        // creates and, when an identical DRAFT was created seconds
                        // ago (double click, client re-send), answer with it instead
                        // of inserting a duplicate.
                        if (txCtx.tx) {
                            const existingId = await acquireOnboardingLockAndFindRecentDraftId({
                                tx: txCtx.tx,
                                ownerId: validatedActor.id as string,
                                name: domainInput.name as string,
                                type: String(domainInput.type),
                                destinationId: domainInput.destinationId as string,
                                family: domainInput.family ?? 'SINGLE',
                                unitNoun: domainInput.unitNoun ?? null,
                                plannedUnitCount: domainInput.plannedUnitCount ?? null
                            });
                            if (existingId) {
                                const existing = await this.model.findOne(
                                    { id: existingId },
                                    txCtx.tx
                                );
                                if (existing) {
                                    return { accommodation: existing, deduplicated: true };
                                }
                            }
                        }
                        // Run _beforeCreate inside the tx so that hookState mutations
                        // (pendingAmenityIds, pendingFeatureIds, slug) are visible to
                        // _afterCreate which runs in the same txCtx.
                        const processedData = await this._beforeCreate(
                            domainInput,
                            validatedActor,
                            txCtx
                        );

                        const payload = {
                            ...domainInput,
                            ...processedData,
                            ownerId: validatedActor.id,
                            lastWarnedAt: null,
                            createdById: validatedActor.id,
                            updatedById: validatedActor.id
                        } as Partial<Accommodation>;

                        const next = await this.model.create(payload, txCtx.tx);
                        if (!next) {
                            throw new ServiceError(
                                ServiceErrorCode.INTERNAL_ERROR,
                                'Failed to create onboarding draft accommodation'
                            );
                        }
                        // Grant the HOST hat, unconditionally and idempotently
                        // (HOS-296 §6.8).
                        //
                        // The old `user.role === RoleEnum.USER` guard is gone,
                        // and its removal is the point rather than a cleanup:
                        // an exact-match on USER is precisely why a
                        // a listing owner starting host onboarding never
                        // received the host hat and stayed locked out of their
                        // own draft. Granting is additive, so the guard bought
                        // nothing that `grantRole`'s (user_id, role) primary key
                        // does not already give for free.
                        const granted = await grantRole({
                            userId: validatedActor.id,
                            role: RoleEnum.HOST,
                            grantedBy: null,
                            reason: RoleGrantReason.ACCOMMODATION_CREATED,
                            ctx: txCtx
                        });
                        if (granted.error) {
                            throw granted.error;
                        }
                        // Run _afterCreate INSIDE the transaction so that role
                        // promotion + amenity junction sync + media shadow-writes
                        // are all atomic. If any step throws, the whole tx rolls
                        // back (FIX 2, SPEC-204; extended by SPEC-258 B-API).
                        const after = await this._afterCreate(next, validatedActor, txCtx);
                        return { accommodation: after, deduplicated: false };
                    },
                    undefined,
                    { timeoutMs: 5000 }
                );

                return {
                    status: 'created',
                    accommodation: outcome.accommodation,
                    deduplicated: outcome.deduplicated
                };
            }
        });
    }

    /**
     * Creates a new accommodation, wrapping the operation in a database transaction
     * when `amenityIds`, `featureIds`, or `media` are present in the input
     * (SPEC-172 / SPEC-204).
     *
     * When none of those fields are present, delegates directly to `super.create()`
     * which behaves exactly as before — this override is a transparent pass-through
     * for callers that do not supply junction or media data.
     *
     * When junction sync fields OR a media payload ARE present, a
     * `withServiceTransaction` boundary is opened so that:
     * - The accommodation row insert
     * - The amenity junction inserts (via `_afterCreate` → `syncAmenityJunction`)
     * - The feature junction inserts (via `_afterCreate` → `syncFeatureJunction`)
     * - The accommodation_media shadow-writes (via `_afterCreate` → `syncAccommodationMedia`)
     *
     * all commit or roll back atomically. An unknown catalog ID in either list causes
     * the whole transaction to roll back with `VALIDATION_ERROR`.
     *
     * @param actor - The actor performing the action.
     * @param data - Create input, optionally including `amenityIds`, `featureIds`,
     *   and `media`.
     * @param ctx - Optional service context. When provided with a transaction, the
     *   operation participates in the existing transaction instead of opening a new one.
     */
    public override async create(
        actor: Actor,
        data: AccommodationCreateInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<Accommodation>> {
        // Every create runs in a single transaction: the junction/media sync and
        // the owner-act event (HOS-1499) must be atomic with the row. If the
        // caller already provides ctx.tx, use it (no new boundary needed).
        if (ctx?.tx) {
            return super.create(actor, data, ctx);
        }

        return this._runInWriteTransaction({
            ctx: ctx ?? {},
            run: (txCtx) => super.create(actor, data, txCtx)
        });
    }

    /**
     * Runs a create/update inside its own transaction boundary and converts a
     * thrown error back into the `ServiceOutput` envelope (HOS-1499).
     *
     * Every write opens one now, because the owner-act event written by
     * `_afterCreate` / `_afterUpdate` must commit or roll back with the change
     * it describes. The conversion keeps the method's contract: inside a
     * transaction `runWithLoggingAndValidation` RE-THROWS instead of returning
     * `{ error }`, and without catching it here a 400-class refusal would turn
     * into a rejected promise. Mirrors `BaseListingService._runInWriteTransaction`.
     *
     * @param params.ctx - Base context to merge into the transaction context.
     * @param params.run - The write to execute with the transactional context.
     * @returns The write's `ServiceOutput`, or the rolled-back error as an envelope.
     */
    private async _runInWriteTransaction({
        ctx,
        run
    }: {
        readonly ctx: ServiceContext<AccommodationHookState>;
        readonly run: (
            txCtx: ServiceContext<AccommodationHookState>
        ) => Promise<ServiceOutput<Accommodation>>;
    }): Promise<ServiceOutput<Accommodation>> {
        try {
            return await withServiceTransaction(
                async (txCtx) => run(txCtx as ServiceContext<AccommodationHookState>),
                ctx,
                { timeoutMs: 10_000 }
            );
        } catch (error) {
            if (error instanceof ServiceError) {
                return { error };
            }
            return {
                error: new ServiceError(
                    ServiceErrorCode.INTERNAL_ERROR,
                    `Failed to write ${this.entityName}: ${
                        error instanceof Error ? error.message : String(error)
                    }`,
                    error
                )
            };
        }
    }

    /**
     * Updates an accommodation inside a write transaction.
     *
     * SPEC-172 / HOS-1499: when no external transaction is supplied, opens one so
     * the update, the amenity/feature junction sync and the owner-act event are
     * fully atomic.
     *
     * Publication is NOT routed through here: `publicationStatus` is never part of
     * an update input (R3, HOS-1641) and only the PB transitions of the listing
     * publication machine write it. The old billing gate and the `lifecycleState:
     * ACTIVE` → `publish()` branch were retired with the legacy columns (V6.9b).
     */
    public override async update(
        actor: Actor,
        id: string,
        data: AccommodationUpdateInput,
        ctx?: ServiceContext<AccommodationHookState>
    ): Promise<ServiceOutput<Accommodation>> {
        // SPEC-212 AC-5: store the entity ID in hookState so _beforeUpdate can
        // fetch the pre-update entity and capture its translatable field values.
        const resolvedCtx: ServiceContext<AccommodationHookState> = { hookState: {}, ...ctx };
        if (resolvedCtx.hookState) {
            resolvedCtx.hookState.updateId = id;
        }

        // HOS-372 — `media` is READ-ONLY on this entity. The relational
        // `accommodation_media` table owns the photos and the `videos` column owns the
        // videos; the JSONB `media` column itself was dropped, and `media` on the way
        // OUT is composed from those two sources by `accommodation.media-read.ts`.
        //
        // `AccommodationUpdateInputSchema` omits `media`, so a validated payload can
        // never carry it. This strip is the second line of defence, for the callers
        // that reach the service with an unvalidated object (tests, internal callers,
        // any future route that forgets the schema): forwarding it would target a
        // column that no longer exists.
        //
        // Videos need no preservation logic anymore. `videos` is a plain top-level
        // column, so an absent key never reaches the SET clause and the stored array
        // survives on its own — the old B-2 carry-forward guard existed only because
        // the blob write was a wholesale replace.
        const { media: _legacyMedia, ...normalizedData } = data as AccommodationUpdateInput & {
            media?: unknown;
        };

        // SPEC-172 / HOS-1499: with no external tx, open one so the update, the
        // junction sync and the owner-act event are atomic.
        if (!resolvedCtx.tx) {
            return this._runInWriteTransaction({
                ctx: resolvedCtx,
                run: (txCtx) => super.update(actor, id, normalizedData, txCtx)
            });
        }

        return super.update(actor, id, normalizedData, resolvedCtx);
    }

    /** Enforces the accommodation's existing publish-completeness requirements. */
    public async assertPublishCompleteness(args: {
        readonly accommodation: Accommodation;
        readonly ctx?: ServiceContext;
    }): Promise<void> {
        const completeness = await this.readPublishCompleteness(args);
        if (completeness.missing.length > 0) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                `Cannot publish accommodation: missing ${completeness.missing.join(', ')}`,
                undefined,
                buildPublishRequirementsReason({ missing: completeness.missing })
            );
        }
    }

    /** Reads the existing accommodation publish requirements without changing their predicate. */
    public async readPublishCompleteness(args: {
        readonly accommodation: Accommodation;
        readonly ctx?: ServiceContext;
    }): Promise<{
        readonly complete: boolean;
        readonly missing: ReturnType<typeof resolveMissingPublishRequirements>;
    }> {
        const { accommodation, ctx } = args;
        const mediaRowsById = await this._accommodationMediaModel.findByAccommodations({
            accommodationIds: [accommodation.id],
            owner: 'listing',
            ...(ctx?.tx === undefined ? {} : { tx: ctx.tx })
        });
        const withReadyUnit = await findAccommodationsWithReadyUnit({
            accommodations: [accommodation],
            tx: ctx?.tx
        });
        const missingRequirements = resolveMissingPublishRequirements({
            input: buildAccommodationPublishReadinessInput({
                accommodation,
                mediaRows: mediaRowsById.get(accommodation.id) ?? [],
                hasReadyUnit: withReadyUnit.has(accommodation.id)
            })
        });
        return { complete: missingRequirements.length === 0, missing: missingRequirements };
    }

    /**
     * Grants the `HOST` hat to an accommodation owner (HOS-296 G-6).
     *
     * The method keeps its `IfNeeded` name because HOS-296 AC-2 pins the
     * regression test on it by name, but the "if needed" no longer lives here:
     * {@link grantRole} is idempotent on the `(user_id, role)` primary key, so
     * this is an unconditional call and repeated activations are free.
     *
     * ## What this used to be, and why it changed
     *
     * It was `update(users, { role: HOST })`, guarded by a `PRIVILEGED_ROLES`
     * set of `{HOST, ADMIN, CLIENT_MANAGER, SUPER_ADMIN}`. That set omits
     * listing owner roles, `SPONSOR` and `EDITOR`, so activating an accommodation
     * owned by any of them silently DESTROYED that hat — a live data-loss bug.
     * A grant is additive, so there is nothing left for a guard to protect.
     *
     * ## Why the error is no longer swallowed
     *
     * The old body wrapped everything in a `try/catch` that logged and
     * returned. That was defensible for a destructive write nobody wanted to
     * block an update on; it is not defensible now:
     *
     * - This hook is the ONLY thing that gives an owner their host hat on
     *   activation. Swallowing means a listing goes live while its owner
     *   silently never becomes a host — the second half of the "fails silently
     *   in both directions" behaviour G-6 exists to remove.
     * - {@link grantRole} deliberately RE-THROWS when it is enlisted in a
     *   caller's transaction, precisely so the caller cannot commit a
     *   half-applied unit of work. Catching that here would defeat the
     *   primitive's contract and, worse, let the caller keep issuing statements
     *   on a Postgres transaction Postgres has already aborted.
     * - `createForOnboarding` already treats the promotion as atomic with the
     *   accommodation write; the swallow made the two paths disagree.
     *
     * The realistic failure modes are "the database is unreachable" (in which
     * case the accommodation write failed too) and an FK violation on a
     * non-existent owner (impossible — `accommodations.owner_id` is an FK).
     *
     * @param ownerId - Owner receiving the `HOST` hat.
     * @param ctx - Service execution context; `ctx.tx` enlists the grant in the
     *   caller's transaction.
     * @throws {ServiceError} When the grant fails.
     */
    private async _assignHostRoleIfNeeded(ownerId: string, ctx: ServiceContext): Promise<void> {
        const granted = await grantRole({
            userId: ownerId,
            role: RoleEnum.HOST,
            grantedBy: null,
            reason: RoleGrantReason.ACCOMMODATION_ACTIVATED,
            ctx
        });

        if (granted.error) {
            throw granted.error;
        }
    }

    protected async _beforeRestore(
        id: string,
        _actor: Actor,
        ctx: ServiceContext<AccommodationHookState>
    ): Promise<string> {
        const entity = await this.model.findById(id, ctx?.tx);
        if (entity && ctx.hookState) {
            ctx.hookState.restoredAccommodation = {
                id: entity.id,
                slug: entity.slug,
                destinationId: entity.destinationId,
                type: entity.type
            };
        }
        return id;
    }

    protected async _afterRestore(
        result: { count: number },
        _actor: Actor,
        ctx: ServiceContext<AccommodationHookState>
    ): Promise<{ count: number }> {
        const restored = ctx.hookState?.restoredAccommodation;
        if (restored?.destinationId) {
            await this.destinationService.updateAccommodationsCount(restored.destinationId, ctx);
        }
        // HOS-389: restored comes out of `ctx.hookState`, which the matching
        // `_before*` hook may never have populated. The previous code scheduled
        // unconditionally, so in that case it queued a purge for
        // `{ id: undefined, slug: undefined }` — a purge of nothing, and a NULL
        // `revalidation_log.entity_id`, which is the exact symptom HOS-424 was
        // filed to eliminate.
        //
        // The HOS-424 guard did not catch it: it asserts that a call site
        // forwarding `slug` also forwards `id`, and both keys WERE present. What
        // nothing checked was that their VALUES are not undefined.
        //
        // With the entity proven present, these three sites can finally use the
        // canonical helper like the other six.
        if (restored?.id && restored.slug) {
            await this._scheduleAccommodationRevalidation({
                id: restored.id,
                slug: restored.slug,
                destinationId: restored.destinationId
            });
        }
        return result;
    }

    protected async _beforeSoftDelete(
        id: string,
        _actor: Actor,
        ctx: ServiceContext<AccommodationHookState>
    ): Promise<string> {
        const entity = await this.model.findById(id, ctx?.tx);
        if (entity && ctx.hookState) {
            ctx.hookState.deletedEntity = {
                id: entity.id,
                destinationId: entity.destinationId,
                slug: entity.slug,
                type: entity.type
            };
            ctx.hookState.deletedEntityId = id;
        }
        return id;
    }

    protected async _afterSoftDelete(
        result: { count: number },
        _actor: Actor,
        ctx: ServiceContext<AccommodationHookState>
    ): Promise<CountResponse> {
        const deleted = ctx.hookState?.deletedEntity;
        const deletedId = ctx.hookState?.deletedEntityId;

        // HOS-663: cascade the external calendar connections. Soft-deleting an
        // accommodation used to leave them `is_active = true`, so the 6-hourly
        // sync crons kept pulling the host's calendar and writing occupancy for
        // a listing nobody can see — with the host's encrypted OAuth tokens
        // still in active use after they deleted their publication.
        //
        // Runs on `result.count > 0` only: `softDelete` returns `{ count: 0 }`
        // for an already-deleted entity, and re-revoking on every repeat delete
        // would be pure noise.
        //
        // NOT gated on `ctx?.tx`: both delete routes call
        // `softDelete(actor, id)` with no context, so a tx-gated cascade never
        // runs from the application at all (HOS-1383). The
        // deactivation is a single UPDATE, atomic on its own, and joins the
        // caller's transaction when there is one — the provider round trips
        // inside the cascade deliberately do not (see its module doc).
        if (deletedId && result.count > 0) {
            await cascadeCalendarConnectionsOnAccommodationDelete({
                accommodationId: deletedId,
                tx: ctx?.tx,
                logger: this.logger
            });
        }

        // SPEC-085 AC-008-01: cascade close all conversations attached to the
        // soft-deleted accommodation so guests cannot reply on a stale thread.
        // Best-effort: a failure here logs but does not block the accommodation
        // soft-delete itself.
        //
        // HOS-1383: this used to be gated on `ctx?.tx`. Both delete routes call
        // `softDelete(actor, id)` with no context and nothing on that path opens
        // a transaction, so the cascade never ran from the application. Like
        // the calendar cascade above, it is now gated on what actually happened
        // (`result.count > 0`), not on how the caller invoked it.
        // `closeAllForAccommodation` does an UPDATE plus one schedule
        // cancellation per conversation, so it runs in its own transaction
        // when the caller did not pass one. When the caller DID pass one, it
        // runs inside a savepoint (`tx.transaction` on a transaction): after a
        // failed statement Postgres aborts the whole transaction, so without
        // the savepoint the catch below would swallow the error and leave the
        // caller holding a dead transaction — "non-blocking" in name only.
        if (deletedId && result.count > 0) {
            const closeConversations = (tx: DrizzleClient) =>
                this.conversationService.closeAllForAccommodation(deletedId, tx);
            try {
                if (ctx?.tx) {
                    await ctx.tx.transaction(closeConversations);
                } else {
                    await withTransaction(closeConversations);
                }
            } catch (error) {
                this.logger.warn(
                    { error, accommodationId: deletedId },
                    'closeAllForAccommodation failed (non-blocking)'
                );
            }
        }

        if (deleted?.destinationId) {
            await this.destinationService.updateAccommodationsCount(deleted.destinationId, ctx);
        }
        // HOS-389: deleted comes out of `ctx.hookState`, which the matching
        // `_before*` hook may never have populated. The previous code scheduled
        // unconditionally, so in that case it queued a purge for
        // `{ id: undefined, slug: undefined }` — a purge of nothing, and a NULL
        // `revalidation_log.entity_id`, which is the exact symptom HOS-424 was
        // filed to eliminate.
        //
        // The HOS-424 guard did not catch it: it asserts that a call site
        // forwarding `slug` also forwards `id`, and both keys WERE present. What
        // nothing checked was that their VALUES are not undefined.
        //
        // With the entity proven present, these three sites can finally use the
        // canonical helper like the other six.
        if (deleted?.id && deleted.slug) {
            await this._scheduleAccommodationRevalidation({
                id: deleted.id,
                slug: deleted.slug,
                destinationId: deleted.destinationId
            });
        }
        return result;
    }

    protected async _beforeHardDelete(
        id: string,
        _actor: Actor,
        ctx: ServiceContext<AccommodationHookState>
    ): Promise<string> {
        const entity = await this.model.findById(id, ctx?.tx);
        if (entity && ctx.hookState) {
            ctx.hookState.deletedEntity = {
                id: entity.id,
                destinationId: entity.destinationId,
                slug: entity.slug,
                type: entity.type
            };
            ctx.hookState.deletedEntityId = id;
        }

        // HOS-663: the calendar cascade runs BEFORE the hard delete, not after,
        // and that ordering is the whole point.
        //
        // `accommodation_calendar_sync.accommodation_id` declares
        // `onDelete: 'cascade'`, so the physical delete takes the connection
        // rows with it. That removes OUR copy of the token; it does nothing to
        // the grant, which stays live at Google. And once the ciphertext is
        // gone there is no token left to revoke — not by this code, not by a
        // later manual cleanup, not by anyone. Erasing a credential is the one
        // operation that makes the grant permanently unclosable, which would
        // leave the hard path worse off than the soft one it is supposed to
        // supersede.
        //
        // Running it here trades a small risk for that: if the delete itself
        // then fails, the connections are left deactivated and revoked. That is
        // a degraded state the host can recover by reconnecting, and it is
        // recorded — the reverse mistake is not recoverable by anybody.
        await cascadeCalendarConnectionsOnAccommodationDelete({
            accommodationId: id,
            tx: ctx?.tx,
            logger: this.logger,
            // Not a label. It moves the durable record of a failed revocation
            // off the connection row — which `model.hardDelete` destroys by FK
            // cascade three lines from here — and into `app_log_entries`, under
            // its own marker, because this is the path where the grant becomes
            // permanently unclosable.
            mode: 'hard-delete'
        });

        return id;
    }

    protected async _afterHardDelete(
        result: { count: number },
        _actor: Actor,
        ctx: ServiceContext<AccommodationHookState>
    ): Promise<CountResponse> {
        const deleted = ctx.hookState?.deletedEntity;
        if (deleted?.destinationId) {
            await this.destinationService.updateAccommodationsCount(deleted.destinationId, ctx);
        }
        // HOS-389: deleted comes out of `ctx.hookState`, which the matching
        // `_before*` hook may never have populated. The previous code scheduled
        // unconditionally, so in that case it queued a purge for
        // `{ id: undefined, slug: undefined }` — a purge of nothing, and a NULL
        // `revalidation_log.entity_id`, which is the exact symptom HOS-424 was
        // filed to eliminate.
        //
        // The HOS-424 guard did not catch it: it asserts that a call site
        // forwarding `slug` also forwards `id`, and both keys WERE present. What
        // nothing checked was that their VALUES are not undefined.
        //
        // With the entity proven present, these three sites can finally use the
        // canonical helper like the other six.
        if (deleted?.id && deleted.slug) {
            await this._scheduleAccommodationRevalidation({
                id: deleted.id,
                slug: deleted.slug,
                destinationId: deleted.destinationId
            });
        }
        // Best-effort Cloudinary cleanup after confirmed hard delete
        if (result.count > 0 && ctx.hookState?.deletedEntityId && this.mediaProvider) {
            const env = resolveEnvironment();
            const prefix = `hospeda/${env}/accommodations/${ctx.hookState.deletedEntityId}/`;
            try {
                await deleteUnusedMediaFolder({
                    provider: this.mediaProvider,
                    prefix,
                    logger: this.logger,
                    tx: ctx.tx
                });
            } catch (mediaError) {
                this.logger.warn(
                    { error: mediaError, prefix },
                    '[media] Failed to clean up Cloudinary assets for accommodation'
                );
            }
        }
        return result;
    }

    /**
     * @inheritdoc
     *
     * HOS-113 §6.2 — "near POI" proximity search (T-033/T-034). When the
     * caller supplies `poiId`/`poiSlug`, resolves it via
     * {@link resolvePoiToCoordinates} and feeds the result into the SAME
     * `latitude`/`longitude`/`radius`/`sorts` params the EXISTING geo-search
     * path already consumes (`AccommodationModel.search`/`searchWithRelations`,
     * backed by `@repo/db`'s `geo.ts` — NG-2, zero new distance SQL).
     *
     * Precedence rules (T-034):
     * - `poiId` AND `poiSlug` together is a 400 `VALIDATION_ERROR` — a single
     *   POI-reference entry point, not two that could disagree.
     * - A resolved POI is a MORE SPECIFIC intent signal than an explicit
     *   `latitude`/`longitude` also present in the same request, so its
     *   coordinates always WIN, silently overriding any conflicting explicit
     *   coordinates (not a validation error — documented behavior).
     * - An unresolvable `poiId`/`poiSlug` (no matching POI) is a 404
     *   `NOT_FOUND` — the search does NOT silently fall through to an
     *   unfiltered or empty result, so a typo'd slug is visible to the caller.
     *
     * When no explicit `sorts` was requested, defaults to ranking by
     * `distance` ascending (AC-4 — "near POI" results are ranked by
     * proximity by default); an explicit `sorts` from the caller is always
     * respected instead.
     *
     * @param params - The search parameters, potentially carrying `poiId`/`poiSlug`.
     * @param actor - The actor performing the search (forwarded to the POI read).
     * @param ctx - Service execution context (transaction propagation).
     * @returns The search parameters with `poiId`/`poiSlug` resolved into
     *   `latitude`/`longitude`/`radius` (and a default distance sort).
     */
    protected override async _beforeSearch(
        params: AccommodationSearchInput,
        actor: Actor,
        ctx: ServiceContext
    ): Promise<AccommodationSearchInput> {
        if (!params.poiId && !params.poiSlug) {
            return params;
        }
        if (params.poiId && params.poiSlug) {
            throw new ServiceError(
                ServiceErrorCode.VALIDATION_ERROR,
                'Provide either poiId or poiSlug for a "near POI" search, not both'
            );
        }

        const resolution = await resolvePoiToCoordinates(
            { poiId: params.poiId, poiSlug: params.poiSlug, radius: params.radius },
            actor,
            this.pointOfInterestService,
            ctx
        );

        if (!resolution.found) {
            throw new ServiceError(
                ServiceErrorCode.NOT_FOUND,
                'Point of interest not found for the given poiId/poiSlug'
            );
        }

        return {
            ...params,
            latitude: resolution.lat,
            longitude: resolution.long,
            radius: resolution.radiusKm,
            sorts:
                params.sorts && params.sorts.length > 0
                    ? params.sorts
                    : [{ field: 'distance', order: 'asc' as const }]
        };
    }

    // --- Core Logic ---
    /**
     * @inheritdoc
     * Executes the database search for accommodations with destination and owner relations.
     *
     * Uses `searchWithRelations` so that the destination and owner objects are always
     * included in the response, matching the behaviour of the `list` method.
     * All AccommodationSearchInput fields are forwarded to the model, including
     * price-range filters (JSONB), capacity ranges (JSONB extraInfo), minRating,
     * and amenity EXISTS subquery filters.
     *
     * @param params The validated and processed search parameters.
     * @param actor The actor performing the search.
     * @returns A paginated list of accommodations with destination and owner populated.
     */
    protected async _executeSearch(
        params: AccommodationSearchInput,
        actor: Actor,
        ctx: ServiceContext
    ) {
        // BaseCrudRead.search strips page/pageSize/sortBy/sortOrder from params
        // before reaching this hook (SPEC-088) and re-publishes them via
        // ctx.pagination. Forward them explicitly so the model uses the
        // caller-provided pageSize instead of falling back to its default of 10.
        //
        // Another account's listing exists only while PUBLISHED (AC:V5:5,
        // HOS-1641). An owner listing their OWN accommodations (ownerId === self)
        // still sees every state; everyone else sees PUBLISHED only.
        const isOwnScope = !!params.ownerId && params.ownerId === actor.id;

        return this.model.searchWithRelations({
            ...params,
            page: ctx.pagination?.page ?? 1,
            pageSize: ctx.pagination?.pageSize ?? 10,
            sortBy: ctx.pagination?.sortBy,
            sortOrder: ctx.pagination?.sortOrder,
            publishedOnly: !isOwnScope
        });
    }

    /**
     * @inheritdoc
     * Executes the database count for accommodations.
     * @param params The validated and processed search parameters.
     * @param actor The actor performing the count.
     * @returns An object containing the total count of accommodations matching the criteria.
     */
    protected async _executeCount(
        params: AccommodationSearchInput,
        actor: Actor,
        _ctx: ServiceContext
    ) {
        // Mirror _executeSearch so count and search agree on what is visible:
        // PUBLISHED only, except an owner counting their own listings.
        const isOwnScope = !!params.ownerId && params.ownerId === actor.id;

        return this.model.countByFilters({
            ...params,
            publishedOnly: !isOwnScope
        });
    }

    /**
     * Search accommodations with destination and owner relations for list display.
     * This method follows the complete service pipeline with validation, permissions,
     * normalization, and lifecycle hooks while providing enriched data for UI lists.
     *
     * @param actor - The actor performing the action
     * @param params - Search parameters including filters and pagination
     * @param _ctx - Optional service context (reserved for future transaction propagation)
     * @returns Accommodations with related destination and owner data
     */
    public async searchWithRelations(
        actor: Actor,
        params: AccommodationSearchInput,
        _ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationSearchResult>> {
        return this.runWithLoggingAndValidation({
            methodName: 'searchWithRelations',
            input: { actor, ...params },
            schema: this.searchSchema,
            execute: async (validatedParams, validatedActor) => {
                // 1. Permission Check
                await this._canSearch(validatedActor);

                // 2. Normalization
                const normalizedParams = this.normalizers?.search
                    ? await this.normalizers.search(validatedParams, validatedActor)
                    : validatedParams;

                // 3. Lifecycle Hook: Before Search
                const processedParams = await this._beforeSearch(
                    normalizedParams,
                    validatedActor,
                    {}
                );

                // 4. Execute search with relations
                const page = processedParams.page ?? 1;
                const pageSize = processedParams.pageSize ?? 10;

                // Forward every validated field to the model via spread so the
                // search path stays in lockstep with `_executeSearch`. The
                // previous manual literal silently dropped fields added later
                // (anyAmenityGroups, capacity/bedroom/bathroom ranges, minRating,
                // sorts) — spreading processedParams guarantees new optional
                // filters added to the schema reach the model automatically.
                const isOwnScope =
                    !!processedParams.ownerId && processedParams.ownerId === validatedActor.id;

                // PUBLISHED only, except an owner reading their own listings
                // (AC:V5:5, HOS-1641).
                const modelParams = {
                    ...processedParams,
                    page,
                    pageSize,
                    publishedOnly: !isOwnScope
                };

                const result = await this.model.searchWithRelations(modelParams);

                // 5. Lifecycle Hook: After Search (adapt the result format)
                const adaptedResult = {
                    items: result.items.map((item) => item as Accommodation),
                    total: result.total,
                    page,
                    pageSize
                };

                const projected = await this._afterSearch(adaptedResult, validatedActor, {});

                // 6. Return in AccommodationSearchResult format
                return {
                    data: projected.items,
                    pagination: {
                        page,
                        pageSize,
                        total: result.total,
                        totalPages: Math.ceil(result.total / pageSize),
                        hasNextPage: page * pageSize < result.total,
                        hasPreviousPage: page > 1
                    }
                };
            }
        });
    }

    /**
     * Returns top-rated accommodations, optionally filtered by destination, type, and featured flag.
     * The output is a compact summary tailored for cards/lists and includes joined amenities/features only when related.
     * @param actor - The actor performing the action
     * @param params - Input with optional pageSize, destinationId, type and onlyFeatured
     * @param ctx - Optional service context for transaction propagation
     * @returns List of summarized accommodations ordered by rating
     */
    public async getTopRated(
        actor: Actor,
        params: AccommodationTopRatedParams,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationListWrapper>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getTopRated',
            input: { ...params, actor },
            schema: AccommodationTopRatedParamsSchema,
            execute: async (validated, actor) => {
                await this._canList(actor);

                const items = await this.model.findTopRated({
                    limit: validated.pageSize,
                    destinationId: validated.destinationId,
                    // A top-rated list is always a public view (no own-scope).
                    publishedOnly: true
                    // type: validated.type, // Field not available in schema
                    // onlyFeatured: validated.onlyFeatured // Field not available in schema
                });

                const normalized =
                    items.map(
                        (item) => normalizeAccommodationOutput(item, actor) as Accommodation
                    ) ?? [];

                // SPEC-204 T-013: batch-read `media` from the relational table (no N+1).
                const accommodations = await attachComposedMediaList({
                    items: normalized,
                    mediaModel: this._accommodationMediaModel,
                    tx: ctx?.tx
                });

                // Return wrapped in AccommodationListWrapper format
                return { accommodations };
            }
        });
    }

    /**
     * Gets a summary for a specific accommodation.
     * @param actor - The actor performing the action
     * @param data - The input object containing id or slug
     * @param ctx - Optional service context for transaction propagation
     * @returns The accommodation summary wrapped in an object
     */
    public async getSummary(
        actor: Actor,
        data: AccommodationSummaryParams,
        _ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationSummaryWrapper>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getSummary',
            input: { ...data, actor },
            schema: AccommodationSummaryParamsSchema,
            execute: async (validated, actor, execCtx) => {
                const { id } = validated;
                // Use model.findOne() directly to avoid loading 7 detail relations
                // (destination, owner, amenities, features, reviews, faqs, tags)
                // that getSummary immediately discards.
                const entity = await this.model.findOne({ id }, execCtx?.tx);
                if (!entity) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
                }
                await this._canView(actor, entity as Accommodation);
                if (!entity.location) {
                    this.logger.warn(`Accommodation ${entity.id} has no location for summary.`);
                    return { accommodation: null };
                }
                // SPEC-204 T-013: compose `media` from the relational table so the
                // summary cover image matches the relational source of truth.
                const withMedia = await attachComposedMedia({
                    entity: entity as Accommodation,
                    mediaModel: this._accommodationMediaModel,
                    tx: execCtx?.tx
                });
                const accommodation = {
                    id: entity.id,
                    type: entity.type,
                    ownerId: entity.ownerId,
                    slug: entity.slug,
                    name: entity.name,
                    summary: entity.summary,
                    isFeatured: entity.featuredByEntitlement,
                    reviewsCount: 0,
                    averageRating: 0,
                    media: withMedia?.media ?? entity.media,
                    location: entity.location
                };
                return { accommodation };
            }
        });
    }

    /**
     * Returns the summary shape for each requested accommodation, respecting per-item
     * visibility rules. Items that the actor cannot view are silently excluded so a
     * single non-viewable accommodation does not block the entire comparison.
     *
     * The caller is responsible for the entitlement + plan-limit gate
     * (enforced by `gateComparator()` on the route before this method is reached).
     *
     * Projection pipeline (mirrors `_afterList`):
     * - City destination batch-read + projection via {@link projectAccommodationCityDestinationList}
     *   (adds `cityDestination` — HOS-85: needed by the comparison matrix's location row)
     * - Composed media batch-read via {@link attachComposedMediaList}
     * - Location privacy obfuscation via {@link applyAccommodationLocationPrivacyList}
     *   (adds `approximateLocation`, strips exact coordinates for non-owners/non-admin)
     *
     * The result is reordered to match the order of `data.ids`; absent/invisible IDs
     * are simply omitted from the output.
     *
     * @param actor - The actor performing the comparison
     * @param data - Object containing the list of accommodation UUIDs to compare
     * @param _ctx - Optional service context for transaction propagation
     * @returns Viewable accommodations in summary shape, ordered to match `data.ids`
     */
    public async compareByIds(
        actor: Actor,
        data: { ids: string[] },
        _ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationComparisonResponse>> {
        return this.runWithLoggingAndValidation({
            methodName: 'compareByIds',
            input: { ...data, actor },
            schema: AccommodationComparisonRequestSchema,
            execute: async (validated, _validatedActor, execCtx) => {
                // Fetch all rows in one DB round-trip; does NOT filter soft-deleted
                const rows = await this.model.findByIds(validated.ids, execCtx?.tx);

                // Filter to viewable items. _canView throws a ServiceError for
                // soft-deleted, inactive, plan-restricted, suspended, or RESTRICTED
                // visibility accommodations the actor cannot access. We catch and drop
                // those silently so a single invisible item does not 500 the request.
                const viewableRows: Accommodation[] = [];
                for (const row of rows) {
                    try {
                        this._canView(actor, row as Accommodation);
                        viewableRows.push(row as Accommodation);
                    } catch {
                        // Non-viewable accommodation — excluded from comparison result
                    }
                }

                // Batch-read destinations for the city projection (SPEC-095 parity
                // with the list/search path). `findByIds` is a flat SELECT with no
                // relations, so — unlike `_afterList`/`_afterSearch`, which get the
                // `destination` relation eager-loaded by the model — this method
                // must fetch destinations itself. HOS-85: without this, the
                // comparison matrix's "Ubicación" row was always blank because
                // `location` does not carry a city, only `cityDestination` does.
                const destinationIds = Array.from(
                    new Set(
                        viewableRows
                            .map((row) => row.destinationId)
                            .filter((id): id is string => Boolean(id))
                    )
                );
                const destinations =
                    destinationIds.length > 0
                        ? await this._destinationModel.findByIds(destinationIds, execCtx?.tx)
                        : [];
                const destinationById = new Map(
                    destinations.map((destination) => [destination.id, destination])
                );
                const rowsWithDestination = viewableRows.map((row) => ({
                    ...row,
                    destination: row.destinationId
                        ? destinationById.get(row.destinationId)
                        : undefined
                }));
                const withCity = projectAccommodationCityDestinationList(rowsWithDestination);

                // Batch-read composed media from the relational table (no N+1)
                const withMedia = await attachComposedMediaList({
                    items: withCity,
                    mediaModel: this._accommodationMediaModel,
                    tx: execCtx?.tx
                });

                // Apply privacy-aware location projection:
                // adds `approximateLocation`, strips exact fields for non-owners/non-admin
                const salt = this.getLocationSalt();
                const withPrivacy = salt
                    ? applyAccommodationLocationPrivacyList(withMedia, { actor, salt })
                    : withMedia;

                // Cast to expose the dynamically-added `approximateLocation` and
                // `cityDestination` fields that the projection helpers inject at
                // runtime but that the base `Accommodation` type does not declare.
                type WithApproxLocation = Accommodation & {
                    approximateLocation?: AccommodationSummary['approximateLocation'];
                    cityDestination?: AccommodationSummary['cityDestination'];
                };
                const projectedItems = withPrivacy as WithApproxLocation[];

                // Build an id-keyed map for O(n) reordering
                const summaryMap = new Map<string, AccommodationComparisonItem>();
                // Only what the actor sees counts: a hidden complex must not change the answer.
                const besideComplex = projectedItems.some(
                    (item) => readAccommodationFamily(item) !== 'SINGLE'
                );
                for (const item of projectedItems) {
                    const summary: AccommodationComparisonItem = {
                        id: item.id,
                        name: item.name,
                        slug: item.slug,
                        summary: item.summary,
                        type: item.type,
                        price: item.price,
                        location: item.location,
                        media: item.media,
                        isFeatured: item.featuredByEntitlement,
                        ownerId: item.ownerId,
                        // Denormalized rating columns on the accommodations table —
                        // surfaced so the comparison matrix can rank by quality.
                        reviewsCount: item.reviewsCount ?? 0,
                        averageRating: item.averageRating ?? 0,
                        ...(item.approximateLocation !== undefined && {
                            approximateLocation: item.approximateLocation
                        }),
                        ...(item.cityDestination !== undefined && {
                            cityDestination: item.cityDestination
                        }),
                        ...readComparedUnitFields({ accommodation: item, besideComplex })
                    };
                    summaryMap.set(item.id, summary);
                }

                // Reorder to match the original ids order (inArray/findByIds does NOT
                // preserve order). IDs missing from the viewable set are simply omitted.
                const items: AccommodationComparisonItem[] = [];
                for (const id of validated.ids) {
                    const summary = summaryMap.get(id);
                    if (summary) {
                        items.push(summary);
                    }
                }

                return { items };
            }
        });
    }

    /**
     * Gets aggregated statistics for a single accommodation
     * @param actor - The actor performing the action
     * @param data - The input object containing accommodation id or slug
     * @param ctx - Optional service context for transaction propagation
     * @returns The accommodation statistics wrapped in a stats object
     */
    public async getStats(
        actor: Actor,
        data: IdOrSlugParams,
        _ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationStatsWrapper>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getStats',
            input: { ...data, actor },
            schema: IdOrSlugParamsSchema,
            execute: async (validatedParams, validatedActor, execCtx) => {
                // Use utility to determine if it's ID or slug
                const { field } = parseIdOrSlug(validatedParams.idOrSlug);

                // Use model.findOne() directly to avoid loading 7 detail relations
                // that getStats immediately discards (only uses flat fields).
                const entity = await this.model.findOne(
                    { [field]: validatedParams.idOrSlug },
                    execCtx?.tx
                );

                if (!entity) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
                }

                await this._canView(validatedActor, entity as Accommodation);

                // Create the stats object following AccommodationStatsSchema format
                const stats: AccommodationStats = {
                    total: 1, // Single accommodation
                    totalFeatured: entity.featuredByEntitlement ? 1 : 0,
                    averagePrice: entity.price?.price,
                    averageRating: entity.averageRating ?? 0,
                    totalByType: {
                        [entity.type]: 1
                    }
                };

                // Return wrapped in AccommodationStatsWrapper format
                return { stats };
            }
        });
    }

    /**
     * Finds points of interest near a single accommodation's OBFUSCATED
     * (approximate) location (HOS-145 T-004, revised 2026-07-14 judgment-day
     * R-4). This is the privacy-preserving core of the "near POI"
     * accommodation feature: the proximity search is centered on
     * `approximateLocation` — never on the accommodation's real
     * coordinates, which are not even read by this method.
     *
     * ### Why `approximateLocation`, not the exact coordinate (trilateration, R-4)
     *
     * An earlier version centered the search on the real coordinate (read via
     * a raw `model.findOne`) on the reasoning that the coordinate itself was
     * never echoed back. That reasoning missed a side channel: each returned
     * POI already carries its own PUBLIC exact `lat`/`long`, and the POI
     * proximity ordering/distance is derived from the real accommodation
     * coordinate. Three or more POI distances from known POI coordinates are
     * enough to trilaterate the real accommodation coordinate to
     * near-exactness, silently defeating the SPEC-097 obfuscation the rest of
     * the API surface enforces. Centering on `approximateLocation` instead
     * means every distance returned already carries the same random
     * obfuscation offset as the public location circle, so no amount of POI
     * trilateration can recover a better fix than that circle already gives.
     *
     * ### Why a lightweight gated read, not `getBySlug` (R-5, performance)
     *
     * `getBySlug` (⇒ `getByField`) always loads `getDefaultGetByIdRelations()`
     * (destination/owner/reviews/faqs) and runs `attachComposedMedia` (another
     * DB read) — all just to obtain `approximateLocation`. Since the
     * accommodation detail page already calls `getBySlug` for its own render,
     * every page view would otherwise pay for that heavy read TWICE. This
     * method instead does a bare `this.model.findOne({ slug })` (no relations,
     * no media) and applies the SAME visibility gate as every other read via
     * `this._canView(actor, entity)` — the identical `checkCanView` logic
     * `getByField` calls internally — followed by
     * `projectAccommodationApproximateLocation` (the same projection
     * `_afterGetByField` uses under the hood via
     * {@link applyAccommodationLocationPrivacy}) to compute the obfuscated
     * circle. No relation or media data is ever loaded, and the real
     * coordinate never leaves this method.
     *
     * A gated read that resolves to NOT_FOUND / FORBIDDEN / GONE (not found,
     * not visible, soft-deleted) or that succeeds but has no
     * `approximateLocation` (accommodation has no coordinates yet) both
     * resolve to an empty array rather than propagating a 403/404 — the
     * public "near POI" surface stays a uniform 200 `{ items: [] }` for
     * anti-enumeration (AC-2, AC-8). Any OTHER error (e.g. `INTERNAL_ERROR`/
     * `DATABASE_ERROR` from a genuine backend failure, or a raw `DbError`
     * from the model layer) is deliberately NOT swallowed — it propagates as
     * an error result so it surfaces as a 5xx instead of masquerading as "no
     * POIs nearby" (judgment-day round 2 #4).
     *
     * ## Selection (HOS-327)
     *
     * POIs are selected by RELEVANCE, not by proximity alone: every POI is
     * eligible only within a radius derived from its own editorial weight,
     * and the survivors are ordered by a gravity-style score. See
     * `point-of-interest.nearby-relevance.ts` and
     * {@link PointOfInterestService.getNearbyRanked}.
     *
     * `radiusKm` therefore changed MEANING (not validity): it is now a
     * CEILING on each POI's elastic radius, never the radius itself. Passing
     * `radiusKm: 3` still narrows the section to POIs within 3km; omitting it
     * no longer means "5km", it means "let each POI's weight decide", bounded
     * by {@link NEARBY_POI_ABSOLUTE_MAX_RADIUS_KM}.
     *
     * @param params - `slug` (required), plus optional `radiusKm`/`limit`
     *   overrides. Defaults: `radiusKm` = no extra ceiling (each POI's own
     *   elastic radius applies), `limit` = {@link NEARBY_POI_DEFAULT_LIMIT} (8).
     * @param actor - The actor performing the search (forwarded to both the
     *   visibility gate and `PointOfInterestService.getNearbyRanked` for its
     *   own permission checks).
     * @param ctx - Optional service context for transaction propagation.
     * @returns The nearby points of interest, most relevant first. Never
     *   includes the accommodation's own coordinates (real or approximate) or
     *   any other accommodation field.
     */
    public async getNearbyPois(
        params: { slug: string; radiusKm?: number; limit?: number },
        actor: Actor,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<NearbyPoi[]>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getNearbyPois',
            input: { ...params, actor },
            schema: AccommodationGetNearbyPoisParamsSchema,
            ctx,
            execute: async (validatedParams, validatedActor, execCtx) => {
                let approximateLocation: ApproximateLocationType | undefined;

                try {
                    // Lightweight visibility-gated read (R-5): a bare
                    // `findOne` (no relations, no media) instead of
                    // `getBySlug`, since this method only needs the
                    // obfuscated coordinate. `_canView` enforces the exact
                    // same gate `getByField` would (DRAFT/PRIVATE/
                    // soft-deleted/suspended/plan-restricted/RESTRICTED-
                    // without-VIP are all excluded).
                    const entity = await this.model.findOne(
                        { slug: validatedParams.slug },
                        execCtx?.tx
                    );

                    if (!entity) {
                        throw new ServiceError(
                            ServiceErrorCode.NOT_FOUND,
                            `${this.entityName} not found`
                        );
                    }

                    await this._canView(validatedActor, entity as Accommodation);

                    const salt = this.getLocationSalt();
                    approximateLocation = salt
                        ? projectAccommodationApproximateLocation(entity as Accommodation, {
                              salt
                          }).approximateLocation
                        : undefined;
                } catch (error) {
                    if (
                        error instanceof ServiceError &&
                        (error.code === ServiceErrorCode.NOT_FOUND ||
                            error.code === ServiceErrorCode.FORBIDDEN ||
                            error.code === ServiceErrorCode.GONE)
                    ) {
                        // Not found / not visible — uniform empty result, no leak.
                        return [];
                    }
                    // Any other failure (INTERNAL_ERROR, DATABASE_ERROR, a raw
                    // DbError from the model, ...) is a genuine backend
                    // failure, not an intended "not visible" outcome —
                    // propagate it (judgment-day round 2 #4) instead of
                    // silently swallowing it into `{ items: [] }`.
                    throw error;
                }

                if (!approximateLocation) {
                    // No coordinates on this accommodation yet — valid empty state.
                    return [];
                }

                const limit = validatedParams.limit ?? NEARBY_POI_DEFAULT_LIMIT;

                const result = await this.pointOfInterestService.getNearbyRanked(
                    {
                        lat: approximateLocation.lat,
                        long: approximateLocation.lng,
                        limit,
                        // HOS-327: `radiusKm` is a CEILING now, not the search
                        // radius. Omitted means "let each POI's own elastic
                        // radius decide"; supplied, it can only narrow.
                        radiusCapKm: validatedParams.radiusKm
                    },
                    validatedActor,
                    execCtx
                );

                if (result.error) {
                    throw new ServiceError(
                        result.error.code,
                        result.error.message,
                        result.error.details
                    );
                }

                return result.data;
            }
        });
    }

    /**
     * Gets accommodations by destination.
     *
     * Uses `searchWithRelations` (not the raw `findAll`) so the public visibility
     * predicate is enforced at the DB query level: only `PUBLISHED` listings are
     * returned (AC:V5:5, HOS-1641).
     *
     * SPEC-167 T-026: this is a public-only path — there is no `ownerId` in the
     * params, so there is no own-scope exemption and no bypass; it mirrors the
     * predicate applied by `getTopRatedByDestination`.
     *
     * @param actor - The actor performing the action
     * @param data - The input object containing destinationId
     * @param ctx - Optional service context for transaction propagation
     * @returns The list of accommodations wrapped in accommodations array
     */
    public async getByDestination(
        actor: Actor,
        data: AccommodationByDestinationParams,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationListWrapper>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getByDestination',
            input: { ...data, actor },
            schema: AccommodationByDestinationParamsSchema,
            execute: async (validated, validatedActor) => {
                await this._canList(validatedActor);

                const result = await this.model.searchWithRelations(
                    {
                        destinationId: validated.destinationId,
                        page: validated.page ?? 1,
                        pageSize: validated.pageSize ?? 10,
                        // SPEC-167 T-026: destination list is always a public view.
                        publishedOnly: true,
                        // HOS-55: same family filter the public list accepts.
                        ...(validated.family === undefined ? {} : { family: validated.family })
                    },
                    ctx?.tx
                );

                // The city projection (SPEC-095), printed by the pin on public
                // cards, needs the full relation: normalizing keeps only name and slug.
                const normalized = Array.isArray(result.items)
                    ? projectAccommodationCityDestinationList(result.items as Accommodation[]).map(
                          (item) =>
                              normalizeAccommodationOutput(item, validatedActor) as Accommodation
                      )
                    : [];

                // SPEC-204 T-013: batch-read `media` from the relational table (no N+1).
                const accommodations = await attachComposedMediaList({
                    items: normalized,
                    mediaModel: this._accommodationMediaModel,
                    tx: ctx?.tx
                });

                // Return wrapped in AccommodationListWrapper format
                return { accommodations };
            }
        });
    }

    /**
     * Gets top-rated accommodations by destination.
     * @param actor - The actor performing the action
     * @param data - The input object containing destinationId (required)
     * @param ctx - Optional service context for transaction propagation
     * @returns The list of top-rated accommodations for the destination
     */
    public async getTopRatedByDestination(
        actor: Actor,
        data: AccommodationTopRatedParams,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationListWrapper>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getTopRatedByDestination',
            input: { ...data, actor },
            schema: AccommodationTopRatedParamsSchema,
            execute: async (validated, actor) => {
                await this._canList(actor);

                // For this method, destinationId is required
                if (!validated.destinationId) {
                    throw new ServiceError(
                        ServiceErrorCode.VALIDATION_ERROR,
                        'destinationId is required for getTopRatedByDestination'
                    );
                }

                const items = await this.model.findTopRated({
                    limit: validated.pageSize,
                    destinationId: validated.destinationId,
                    // SPEC-167 T-004: destination top-rated is always a public view.
                    publishedOnly: true
                });

                const normalized =
                    items.map(
                        (item) => normalizeAccommodationOutput(item, actor) as Accommodation
                    ) ?? [];

                // SPEC-204 T-013: batch-read `media` from the relational table (no N+1).
                const accommodations = await attachComposedMediaList({
                    items: normalized,
                    mediaModel: this._accommodationMediaModel,
                    tx: ctx?.tx
                });

                // Return wrapped in AccommodationListWrapper format
                return { accommodations };
            }
        });
    }

    /**
     * Adds a FAQ to an accommodation.
     *
     * Assigns `displayOrder = max(current displayOrder) + 1` so new FAQs always
     * appear at the end of the ordered list. When no FAQs exist yet, starts at 0.
     *
     * @param actor - The actor performing the action
     * @param data - The input object containing accommodationId and faq
     * @param ctx - Optional service context for transaction propagation
     * @returns The created FAQ
     */
    public async addFaq(
        actor: Actor,
        data: AccommodationFaqAddInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationFaqSingleOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'addFaq',
            input: { ...data, actor },
            schema: AccommodationFaqAddInputSchema,
            execute: async (validated) => {
                // HOS-1642 (AC:V9a:6): the write and its owner-act event share
                // one transaction — an FAQ edit without its event (or the
                // reverse) would feed the retention clock a false fact.
                const run = async (tx: DrizzleClient) => {
                    const accommodation = await this._findLiveParent(validated.accommodationId, tx);
                    if (!accommodation) {
                        throw new ServiceError(
                            ServiceErrorCode.NOT_FOUND,
                            'Accommodation not found'
                        );
                    }
                    await this._canUpdate(actor, accommodation);
                    const faqModel = new AccommodationFaqModel();
                    // Compute next displayOrder: max(existing) + 1, or 0 if none yet.
                    const existing = await faqModel.findAll(
                        { accommodationId: validated.accommodationId, deletedAt: null },
                        { pageSize: 1, sortBy: 'displayOrder', sortOrder: 'desc' },
                        undefined,
                        tx
                    );
                    const topOrder = existing.items[0]?.displayOrder ?? -1;
                    const nextOrder =
                        typeof topOrder === 'number' && topOrder >= 0 ? topOrder + 1 : 0;
                    const faqToCreate = {
                        ...validated.faq,
                        accommodationId: validated.accommodationId as AccommodationIdType,
                        displayOrder: nextOrder
                    };
                    const createdFaq = await faqModel.create(faqToCreate, tx);
                    // Post-write, inside the tx: the event commits or rolls back
                    // WITH the FAQ row it describes (HOS-1642, AC:V9a:6).
                    await recordListingSubEntityEdit({
                        entityType: 'accommodation',
                        listing: {
                            id: accommodation.id,
                            ownerId: accommodation.ownerId,
                            name: accommodation.name
                        },
                        actor,
                        field: 'faqs',
                        ctx: { ...ctx, tx }
                    });
                    return { faq: createdFaq };
                };
                if (ctx?.tx) {
                    return run(ctx.tx);
                }
                return withTransaction(run);
            }
        });
    }

    /**
     * Removes a FAQ from an accommodation.
     * @param actor - The actor performing the action
     * @param data - The input object containing accommodationId and faqId
     * @param ctx - Optional service context for transaction propagation
     * @returns Success boolean
     */
    public async removeFaq(
        actor: Actor,
        data: AccommodationFaqRemoveInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<Success>> {
        return this.runWithLoggingAndValidation({
            methodName: 'removeFaq',
            input: { ...data, actor },
            schema: AccommodationFaqRemoveInputSchema,
            execute: async (validated) => {
                // HOS-1642 (AC:V9a:6): write + owner-act event in one transaction.
                const run = async (tx: DrizzleClient) => {
                    // HOS-55: read behind the lock. A merge that this waits for moves the question,
                    // or leaves it because the listing that remains asks the same one.
                    await shareListingForCalendarWrite({
                        tx,
                        accommodationId: validated.accommodationId
                    });
                    const accommodation = await this._findLiveParent(validated.accommodationId, tx);
                    if (!accommodation) {
                        throw new ServiceError(
                            ServiceErrorCode.NOT_FOUND,
                            'Accommodation not found'
                        );
                    }
                    await this._canUpdate(actor, accommodation);
                    const faqModel = new AccommodationFaqModel();
                    const faq = await faqModel.findById(validated.faqId, tx);
                    if (
                        !faq ||
                        faq.accommodationId !== validated.accommodationId ||
                        faq.deletedAt
                    ) {
                        throw new ServiceError(
                            ServiceErrorCode.NOT_FOUND,
                            'FAQ not found for this accommodation'
                        );
                    }
                    await faqModel.softDelete({ id: validated.faqId }, actor.id, tx);
                    // Post-write, inside the tx (HOS-1642, AC:V9a:6).
                    await recordListingSubEntityEdit({
                        entityType: 'accommodation',
                        listing: {
                            id: accommodation.id,
                            ownerId: accommodation.ownerId,
                            name: accommodation.name
                        },
                        actor,
                        field: 'faqs',
                        ctx: { ...ctx, tx }
                    });
                    return { success: true };
                };
                if (ctx?.tx) {
                    return run(ctx.tx);
                }
                return withTransaction(run);
            }
        });
    }

    /**
     * Updates a FAQ for an accommodation.
     * @param actor - The actor performing the action
     * @param data - The input object containing accommodationId, faqId, and faq
     * @param ctx - Optional service context for transaction propagation
     * @returns The updated FAQ
     */
    public async updateFaq(
        actor: Actor,
        data: AccommodationFaqUpdateInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationFaqSingleOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'updateFaq',
            input: { ...data, actor },
            schema: AccommodationFaqUpdateInputSchema,
            execute: async (validated) => {
                // HOS-1642 (AC:V9a:6): write + owner-act event in one transaction.
                const run = async (tx: DrizzleClient) => {
                    const accommodation = await this._findLiveParent(validated.accommodationId, tx);
                    if (!accommodation) {
                        throw new ServiceError(
                            ServiceErrorCode.NOT_FOUND,
                            'Accommodation not found'
                        );
                    }
                    await this._canUpdate(actor, accommodation);
                    const faqModel = new AccommodationFaqModel();
                    const faq = await faqModel.findById(validated.faqId, tx);
                    if (
                        !faq ||
                        faq.accommodationId !== validated.accommodationId ||
                        faq.deletedAt
                    ) {
                        throw new ServiceError(
                            ServiceErrorCode.NOT_FOUND,
                            'FAQ not found for this accommodation'
                        );
                    }
                    // HOS-55: the listing too, so an edit that waited for a merge to pass the
                    // question to another listing does not bring it back.
                    const updatedFaq = await faqModel.update(
                        { id: validated.faqId, accommodationId: validated.accommodationId },
                        {
                            ...validated.faq,
                            accommodationId: validated.accommodationId as AccommodationIdType
                        },
                        tx
                    );
                    if (!updatedFaq) {
                        throw new ServiceError(
                            ServiceErrorCode.NOT_FOUND,
                            'FAQ not found for this accommodation'
                        );
                    }
                    // Post-write, inside the tx (HOS-1642, AC:V9a:6).
                    await recordListingSubEntityEdit({
                        entityType: 'accommodation',
                        listing: {
                            id: accommodation.id,
                            ownerId: accommodation.ownerId,
                            name: accommodation.name
                        },
                        actor,
                        field: 'faqs',
                        ctx: { ...ctx, tx }
                    });
                    return { faq: updatedFaq };
                };
                if (ctx?.tx) {
                    return run(ctx.tx);
                }
                return withTransaction(run);
            }
        });
    }

    /**
     * Gets all FAQs for an accommodation.
     * Optimized to use a single query with relations.
     * @param actor - The actor performing the action
     * @param data - The input object containing accommodationId
     * @param ctx - Optional service context for transaction propagation
     * @returns The list of FAQs
     */
    public async getFaqs(
        actor: Actor,
        data: AccommodationFaqListInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationFaqListOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getFaqs',
            input: { ...data, actor },
            schema: AccommodationFaqListInputSchema,
            execute: async (validated, actor) => {
                // Single query to load accommodation with FAQs
                const accommodation = await this.model.findWithRelations(
                    { id: validated.accommodationId },
                    { faqs: true },
                    ctx?.tx
                );
                if (!accommodation) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
                }
                await this._canView(actor, accommodation);
                // FAQs are already loaded via the relation
                // TYPE-WORKAROUND: Drizzle relation result widens entity type to include the joined `faqs` array which is not part of the base Accommodation type.
                const faqs = (accommodation as unknown as { faqs?: unknown[] }).faqs ?? [];
                return { faqs: faqs as AccommodationFaq[] };
            }
        });
    }

    /**
     * Retrieves an accommodation's FAQs for the ADMIN sub-tab (SPEC-169 §2.1).
     *
     * Same data as {@link getFaqs} but gated with {@link checkCanAdminView} instead of the
     * generic `_canView`: a `VIEW_OWN`-only HOST sees the FAQs of THEIR OWN accommodation, and
     * an accommodation owned by someone else (even PUBLIC) resolves to `NOT_FOUND` (decision D2).
     * `getFaqs` is kept unchanged for the protected/public-facing path, which legitimately
     * exposes FAQs of any viewable accommodation.
     *
     * @param actor - The actor performing the action.
     * @param data - The FAQ list input (accommodationId).
     * @param ctx - Optional service context.
     * @returns A `ServiceOutput` with the FAQ list, or a `ServiceError`.
     */
    public async adminGetFaqs(
        actor: Actor,
        data: AccommodationFaqListInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationFaqListOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'adminGetFaqs',
            input: { ...data, actor },
            schema: AccommodationFaqListInputSchema,
            execute: async (validated, validatedActor) => {
                const accommodation = await this.model.findWithRelations(
                    { id: validated.accommodationId },
                    { faqs: true },
                    ctx?.tx
                );
                if (!accommodation) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
                }
                checkCanAdminView(validatedActor, accommodation as Accommodation);
                // TYPE-WORKAROUND: Drizzle relation result widens entity type to include the joined `faqs` array which is not part of the base Accommodation type.
                const faqs = (accommodation as unknown as { faqs?: unknown[] }).faqs ?? [];
                return { faqs: faqs as AccommodationFaq[] };
            }
        });
    }

    /**
     * Reorders FAQs on an accommodation (SPEC-177 T-010).
     *
     * Steps:
     * 1. Gate on `_canUpdate` (ANY or OWN + ownership — same as addFaq/updateFaq).
     * 2. Load all active FAQs for the accommodation.
     * 3. Validate that every `faqId` in `order` belongs to this accommodation
     *    (unknown / foreign IDs are rejected with `VALIDATION_ERROR`).
     * 4. Apply each `displayOrder` in a single transaction.
     *
     * @param actor - The actor performing the action
     * @param data - Input containing accommodationId and the ordered array of { faqId, displayOrder }
     * @param ctx - Optional service context for transaction propagation
     * @returns Success boolean
     */
    public async reorderFaqs(
        actor: Actor,
        data: AccommodationFaqReorderInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<Success>> {
        return this.runWithLoggingAndValidation({
            methodName: 'reorderFaqs',
            input: { ...data, actor },
            schema: AccommodationFaqReorderInputSchema,
            execute: async (validated) => {
                const accommodation = await this._findLiveParent(
                    validated.accommodationId,
                    ctx?.tx
                );
                if (!accommodation) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
                }
                await this._canUpdate(actor, accommodation);

                const faqModel = new AccommodationFaqModel();
                // Load all active FAQs for this accommodation to validate ownership.
                const { items: existingFaqs } = await faqModel.findAll(
                    { accommodationId: validated.accommodationId, deletedAt: null },
                    { pageSize: 200 },
                    undefined,
                    ctx?.tx
                );
                const existingIds = new Set(existingFaqs.map((f) => f.id));

                // Reject any faqId that doesn't belong to this accommodation.
                const unknownIds = validated.order
                    .map((item) => item.faqId)
                    .filter((id) => !existingIds.has(id));
                if (unknownIds.length > 0) {
                    throw new ServiceError(
                        ServiceErrorCode.VALIDATION_ERROR,
                        `Unknown or foreign faqId(s) for this accommodation: ${unknownIds.join(', ')}`
                    );
                }

                // Apply all displayOrder updates in a single transaction.
                const doReorder = async (tx: DrizzleClient): Promise<void> => {
                    for (const item of validated.order) {
                        await faqModel.update(
                            { id: item.faqId },
                            { displayOrder: item.displayOrder },
                            tx
                        );
                    }
                    // Post-write, inside the tx: one event for the whole
                    // reorder, field name only (HOS-1642, AC:V9a:6).
                    await recordListingSubEntityEdit({
                        entityType: 'accommodation',
                        listing: {
                            id: accommodation.id,
                            ownerId: accommodation.ownerId,
                            name: accommodation.name
                        },
                        actor,
                        field: 'faqs',
                        ctx: { ...ctx, tx }
                    });
                };

                if (ctx?.tx) {
                    await doReorder(ctx.tx);
                } else {
                    await withTransaction(doReorder);
                }

                return { success: true };
            }
        });
    }

    /**
     * Adds IA data to an accommodation.
     * @param input - Input object for adding IA data.
     * @param actor - The actor performing the action.
     * @param ctx - Optional service context for transaction propagation
     * @returns Output object with the created IA data
     */
    public async addIAData(
        input: AccommodationIaDataAddInput,
        actor: Actor,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationIaDataSingleOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'addIAData',
            input: { actor: actor, ...input },
            schema: AccommodationIaDataAddInputSchema,
            execute: async (validated) => {
                const accommodation = await this._findLiveParent(
                    validated.accommodationId,
                    ctx?.tx
                );
                if (!accommodation) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
                }
                await this._canUpdate(actor, accommodation);
                const iaDataModel = new AccommodationIaDataModel();
                const iaDataToCreate = {
                    ...validated.iaData,
                    accommodationId: validated.accommodationId as AccommodationIdType
                };
                const createdIaData = await iaDataModel.create(iaDataToCreate, ctx?.tx);
                return { iaData: createdIaData };
            }
        });
    }

    /**
     * Removes IA data from an accommodation.
     * @param input - Input object for removing IA data.
     * @param actor - The actor performing the action.
     * @param ctx - Optional service context for transaction propagation
     * @returns Output object with success status
     */
    public async removeIAData(
        input: AccommodationIaDataRemoveInput,
        actor: Actor,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<Success>> {
        return this.runWithLoggingAndValidation({
            methodName: 'removeIAData',
            input: { actor: actor, ...input },
            schema: AccommodationIaDataRemoveInputSchema,
            execute: async (validated) => {
                const accommodation = await this._findLiveParent(
                    validated.accommodationId,
                    ctx?.tx
                );
                if (!accommodation) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
                }
                await this._canUpdate(actor, accommodation);
                const iaDataModel = new AccommodationIaDataModel();
                const iaData = await iaDataModel.findById(validated.iaDataId, ctx?.tx);
                if (!iaData || iaData.accommodationId !== validated.accommodationId) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        'IA data not found for this accommodation'
                    );
                }
                await iaDataModel.hardDelete({ id: validated.iaDataId }, ctx?.tx);
                return { success: true };
            }
        });
    }

    /**
     * Updates IA data for an accommodation.
     * @param input - Input object for updating IA data.
     * @param actor - The actor performing the action.
     * @param ctx - Optional service context for transaction propagation
     * @returns Output object with the updated IA data
     */
    public async updateIAData(
        input: AccommodationIaDataUpdateInput,
        actor: Actor,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationIaDataSingleOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'updateIAData',
            input: { actor: actor, ...input },
            schema: AccommodationIaDataUpdateInputSchema,
            execute: async (validated) => {
                const accommodation = await this._findLiveParent(
                    validated.accommodationId,
                    ctx?.tx
                );
                if (!accommodation) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
                }
                await this._canUpdate(actor, accommodation);
                const iaDataModel = new AccommodationIaDataModel();
                const iaData = await iaDataModel.findById(validated.iaDataId, ctx?.tx);
                if (!iaData || iaData.accommodationId !== validated.accommodationId) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        'IA data not found for this accommodation'
                    );
                }
                const updatedIaData = await iaDataModel.update(
                    { id: validated.iaDataId },
                    {
                        ...validated.iaData,
                        accommodationId: validated.accommodationId as AccommodationIdType
                    },
                    ctx?.tx
                );
                if (!updatedIaData) {
                    throw new ServiceError(
                        ServiceErrorCode.INTERNAL_ERROR,
                        'Failed to update IA data'
                    );
                }
                return { iaData: updatedIaData };
            }
        });
    }

    /**
     * Gets all IA data for an accommodation.
     * @param input - Input object for getting all IA data.
     * @param actor - The actor performing the action.
     * @param ctx - Optional service context for transaction propagation
     * @returns Output object with the list of IA data
     */
    public async getAllIAData(
        input: AccommodationIaDataListInput,
        actor: Actor,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationIaDataListOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getAllIAData',
            input: { actor: actor, ...input },
            schema: AccommodationIaDataListInputSchema,
            execute: async (validated, actor) => {
                const accommodation = await this.model.findById(validated.accommodationId, ctx?.tx);
                if (!accommodation) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
                }
                await this._canView(actor, accommodation);
                const iaDataModel = new AccommodationIaDataModel();
                const { items: iaData } = await iaDataModel.findAll(
                    { accommodationId: validated.accommodationId },
                    undefined,
                    undefined,
                    ctx?.tx
                );
                return { iaData };
            }
        });
    }

    /**
     * Gets accommodations by owner.
     * @param input - Input object for owner query.
     * @param actor - The actor performing the action.
     * @param ctx - Optional service context for transaction propagation
     * @returns List of accommodations owned by the specified user
     */
    public async getByOwner(
        input: WithOwnerIdParams,
        actor: Actor,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationListWrapper>> {
        return this.runWithLoggingAndValidation({
            methodName: 'getByOwner',
            input: { actor: actor, ...input },
            schema: WithOwnerIdParamsSchema,
            execute: async (validated, actor) => {
                await this._canList(actor);

                // The owner's set is bounded (an owner cannot grow it without
                // limit), so read it whole instead of cutting it at the default
                // page size (HOS-3969). `findAllRows` does not hide soft-deleted
                // rows the way `findAll` does here, so the condition is explicit.
                const rows = await this.model.findAllRows({
                    where: { ownerId: validated.ownerId, deletedAt: null },
                    maxRows: OWNER_ACCOMMODATIONS_MAX_ROWS,
                    tx: ctx?.tx
                });

                const normalized = rows.map(
                    (item) => normalizeAccommodationOutput(item, actor) as Accommodation
                );

                // SPEC-204 T-013: batch-read `media` from the relational table (no N+1).
                const accommodations = await attachComposedMediaList({
                    items: normalized,
                    mediaModel: this._accommodationMediaModel,
                    tx: ctx?.tx
                });

                // Return wrapped in AccommodationListWrapper format
                return { accommodations };
            }
        });
    }

    /**
     * Updates the stats (reviewsCount, averageRating, rating) for the accommodation from a review service.
     * @param accommodationId - The ID of the accommodation to update
     * @param stats - The computed review stats to persist
     * @param ctx - Optional service context for transaction propagation
     * @internal
     */
    async updateStatsFromReview(
        accommodationId: string,
        stats: { reviewsCount: number; averageRating: number; rating: AccommodationRatingInput },
        ctx?: ServiceContext
    ): Promise<void> {
        await this.model.updateById(
            accommodationId,
            {
                reviewsCount: stats.reviewsCount,
                averageRating: stats.averageRating,
                rating: stats.rating
            },
            ctx?.tx
        );
    }

    /**
     * Per-accommodation market comparison for the HOST card J redesign.
     *
     * Delegates to {@link AccommodationModel.getMarketComparisonByOwnerId} —
     * the SQL builds the destination averages on the fly so the dashboard
     * does not need a materialised aggregate table.
     *
     * Permission gating: requires `ACCOMMODATION_VIEW_OWN` (the same right
     * the host's own accommodation list uses). `ownerId` is always derived
     * from `actor.id` so the host cannot peek at another host's market data.
     */
    public async getHostMarketComparison(
        actor: Actor,
        ctx?: ServiceContext
    ): Promise<
        ServiceOutput<
            ReadonlyArray<{
                readonly accommodationId: string;
                readonly accommodationName: string;
                readonly accommodationType: string;
                readonly destinationId: string;
                readonly destinationName: string | null;
                readonly yourRating: number | null;
                readonly yourReviews: number;
                readonly destinationAvgRating: number | null;
                readonly destinationReviewsTotal: number;
                readonly yourPrice: number | null;
                readonly destinationAvgPrice: number | null;
            }>
        >
    > {
        return this.runWithLoggingAndValidation({
            methodName: 'getHostMarketComparison',
            input: { actor },
            schema: z.object({}),
            ctx,
            execute: async (_validated, validatedActor, execCtx) => {
                // ACCOMMODATION_VIEW_OWN is the permission HOSTs hold on their
                // own listing surface since SPEC-169 (which removed the broad
                // ACCOMMODATION_VIEW_ALL from HOST). The endpoint scopes results
                // to ownerId = actor.id and the destination averages it returns
                // are server-side aggregates (no other host's listing data is
                // exposed), so VIEW_OWN is the correct gate — matching the other
                // host analytics endpoints (views, favorites). Using VIEW_ALL
                // here made the widget 403 for every real host.
                if (!validatedActor.permissions.includes(PermissionEnum.ACCOMMODATION_VIEW_OWN)) {
                    throw new ServiceError(
                        ServiceErrorCode.FORBIDDEN,
                        'Permission denied: ACCOMMODATION_VIEW_OWN required for market comparison'
                    );
                }
                return this.model.getMarketComparisonByOwnerId(validatedActor.id, execCtx?.tx);
            }
        });
    }

    /**
     * Adds a photo to an accommodation gallery (SPEC-204 granular gallery endpoint).
     *
     * This is a URL-receiver method: the upload to Cloudinary has already happened
     * via `POST /api/v1/admin/media/upload`. This method registers the already-uploaded
     * URL as a new `accommodation_media` row.
     *
     * Permission model: delegates to `_canUpdate` (same as `addFaq` / `addIaData`).
     * This enforces `ACCOMMODATION_UPDATE_ANY` OR (`ACCOMMODATION_UPDATE_OWN`
     * + ownership), allowing HOSTs to add photos to their own accommodations.
     *
     * Plan cap enforcement is NOT done here — it is done in the route handler
     * because `checkLimit` requires the Hono `Context` object (populated by
     * the retired `entitlementMiddleware`, HOS-1416). The service receives a pre-screened request.
     *
     * `sortOrder` is computed as max(visible sortOrder) + 1 (append to end).
     * When no visible rows exist yet, starts at 0.
     *
     * Server-controlled fields set here:
     * - `state`      → `'visible'` (newly added photos are always visible)
     * - `isFeatured` → `false` (featured is managed by a dedicated endpoint)
     * - `sortOrder`  → max(current visible sortOrder) + 1
     * - `moderationState` → defaults to APPROVED when not supplied (PENDING inside an ACC_15 scope)
     *
     * @param actor - The actor performing the action.
     * @param data  - Input containing accommodationId and the photo payload.
     * @param ctx   - Optional service context for transaction propagation.
     * @param limits - `maxPhotos`: the owner's gallery cap, judged again under the lock in a
     *   complex or hotel (HOS-55). Without it, only the route judges it.
     * @returns The created `AccommodationMedia` row, wrapped in a `{ media }` envelope.
     */
    public async addMedia(
        actor: Actor,
        data: AccommodationMediaAddInput,
        ctx?: ServiceContext,
        limits?: { readonly maxPhotos: number }
    ): Promise<ServiceOutput<AccommodationMediaSingleOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'addMedia',
            input: { ...data, actor },
            schema: AccommodationMediaAddInputSchema,
            execute: async (validated) => {
                // HOS-1642 (AC:V9a:6): the write and its owner-act event share
                // one transaction — a photo edit without its event (or the
                // reverse) would feed the retention clock a false fact.
                const run = async (tx: DrizzleClient) => {
                    const accommodation = await this._findLiveParent(validated.accommodationId, tx);
                    if (!accommodation) {
                        throw new ServiceError(
                            ServiceErrorCode.NOT_FOUND,
                            'Accommodation not found'
                        );
                    }
                    await this._canUpdate(actor, accommodation);
                    // ACC:15 (HOS-1493): a photo written by action 15 never carries a
                    // moderation verdict; a no-op outside its authorized scope.
                    assertSupportEditContentOnly({ data: { media: validated.media } });

                    const mediaModel = new AccommodationMediaModel();

                    // HOS-55: in a complex or hotel the photos change under the lock of the
                    // listing, and the cap step 7 judged is judged again, so two uploads at
                    // once never share the last place. A common listing works as it did.
                    const { commonAreaId } = validated.media;
                    const hasUnits = readAccommodationFamily(accommodation) !== 'SINGLE';
                    if (hasUnits || commonAreaId) {
                        const { accommodationId } = validated;
                        await lockPhotoListing({ accommodationId, tx });
                        if (commonAreaId)
                            await lockCommonArea({ accommodationId, areaId: commonAreaId, tx });
                    }
                    if (hasUnits && limits) {
                        const { total } = await mediaModel.findByAccommodation({
                            accommodationId: validated.accommodationId,
                            owner: 'listing',
                            state: 'visible',
                            isFeatured: false,
                            pageSize: 1,
                            tx
                        });
                        assertPhotoRoom({
                            limitKey: LimitKeyEnum.MAX_PHOTOS_PER_ACCOMMODATION,
                            used: total,
                            max: limits.maxPhotos
                        });
                    }

                    // Compute next sortOrder: max(visible sortOrder) + 1, or 0 if none yet.
                    // Using the base findAll with descending sort on sortOrder picks the
                    // highest current sortOrder in a single-row page — same pattern as addFaq.
                    const existing = await mediaModel.findAll(
                        {
                            accommodationId: validated.accommodationId,
                            unitGroupId: null,
                            state: 'visible',
                            deletedAt: null
                        },
                        { pageSize: 1, sortBy: 'sortOrder', sortOrder: 'desc' },
                        undefined,
                        tx
                    );
                    const topOrder = existing.items[0]?.sortOrder ?? -1;
                    const nextSortOrder =
                        typeof topOrder === 'number' && topOrder >= 0 ? topOrder + 1 : 0;

                    // HOS-2495: no literal gallery cap here. The accommodation
                    // gallery is capped by step 7 of the listing-access chain on
                    // every route that reaches this method, against the owner's
                    // EFFECTIVE `max_photos_per_accommodation` (plan + packs +
                    // grants); a literal 50 here cut a paid 70 at 50.

                    const rowToCreate = {
                        ...validated.media,
                        accommodationId: validated.accommodationId as AccommodationIdType,
                        moderationState:
                            validated.media.moderationState ?? resolveDefaultMediaModerationState(),
                        state: 'visible' as const,
                        isFeatured: false,
                        sortOrder: nextSortOrder,
                        // HOS-4144: always the server's actor, after the spread of the payload.
                        uploadedById: actor.id
                    };

                    const createdMedia = await mediaModel.create(rowToCreate, tx);

                    // Post-write, inside the tx (HOS-1642, AC:V9a:6): the event
                    // commits or rolls back WITH the media row it describes.
                    await recordListingSubEntityEdit({
                        entityType: 'accommodation',
                        listing: {
                            id: accommodation.id,
                            ownerId: accommodation.ownerId,
                            name: accommodation.name
                        },
                        actor,
                        field: 'media',
                        ctx: { ...ctx, tx }
                    });

                    return { media: createdMedia, accommodation };
                };
                const { media, accommodation } = ctx?.tx
                    ? await run(ctx.tx)
                    : await withTransaction(run);

                // HOS-389 §4: the gallery IS the public page's content, so a
                // photo change has to purge it. Before this, none of the seven
                // media methods scheduled anything — a host replaced the cover
                // and the listing kept serving the old one from cache until some
                // unrelated edit happened to purge it.
                //
                // Guarded on public visibility for the same reason `_afterCreate`
                // is (HOS-203): a DRAFT/PRIVATE listing has no public footprint,
                // so purging its paths is wasted work and logged 404s in prod.
                //
                // After the commit: before it, a reader could cache the old page again
                // (HOS-4476). Whoever passes its own `ctx.tx` commits later.
                if (this._isPubliclyVisible(accommodation)) {
                    await this._scheduleAccommodationRevalidation(accommodation);
                }
                return { media };
            }
        });
    }

    /**
     * Registers a photo that is the accommodation's cover from the moment it
     * exists, replacing the previous cover in the same transaction (HOS-803).
     *
     * ## Why this is not `addMedia` plus `setFeaturedMedia`
     *
     * That is exactly what it used to be, and it could not run when it was most
     * needed. `addMedia` enforces the gallery cap, and since HOS-791 that cap
     * counts the gallery ALONE because a cover is not a gallery item — so a host
     * sitting exactly at the cap was refused at step 1 and never reached the
     * promotion in step 2. The one action declared free of gallery quota was the
     * only one they could not perform.
     *
     * ## Why the cap can safely be waived here
     *
     * Because the outcome is guaranteed rather than promised. A client-supplied
     * "treat this upload as the cover" flag on `addMedia` would be unverifiable —
     * nothing obliges the caller to send the follow-up promotion — so a caller
     * that set it on every upload would have no gallery cap at all. Here the row
     * is created featured inside a transaction, and
     * `uq_accommodation_media_single_featured` permits exactly one such row, so
     * quota-exempt rows cannot accumulate.
     *
     * No cap is waived either, because none is spent: the previous cover is
     * SOFT-DELETED in the same transaction, so one row enters the featured slot,
     * one leaves the table, and the visible gallery is untouched. The swap is
     * quota-neutral by construction rather than by exception. See
     * `services/media/add-featured-media.ts` for the rule in full, including why
     * promotion of an existing gallery photo still demotes instead of deleting.
     *
     * Steps:
     * 1. Gate on `_canUpdate` (ANY or OWN + ownership — same as `addMedia`).
     * 2. Soft-delete the previous cover and insert the new one, in ONE transaction.
     * 3. Schedule ISR revalidation — the cover is the first image a visitor and
     *    every social preview sees, so a stale one is the loudest kind.
     *
     * @param actor - The actor performing the action.
     * @param data  - Accommodation id, photo payload, and the SERVER-RESOLVED
     *   plan cap. `planGalleryCap` must come from the route's entitlement
     *   context and never from a request body.
     * @param ctx   - Optional service context for transaction propagation.
     * @returns The created row plus what became of the cover it replaced.
     */
    public async addFeaturedMedia(
        actor: Actor,
        data: AccommodationFeaturedMediaAddInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationFeaturedMediaAddOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'addFeaturedMedia',
            input: { ...data, actor },
            schema: AccommodationFeaturedMediaAddInputSchema,
            execute: async (validated) => {
                const accommodation = await this._findLiveParent(
                    validated.accommodationId,
                    ctx?.tx
                );
                if (!accommodation) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
                }
                await this._canUpdate(actor, accommodation);
                // ACC:15 (HOS-1493): a photo written by action 15 never carries a
                // moderation verdict; a no-op outside its authorized scope.
                assertSupportEditContentOnly({ data: { media: validated.media } });

                const mediaModel = new AccommodationMediaModel();

                // HOS-1642 (AC:V9a:6): the swap and its owner-act event share one
                // boundary. The tx is opened HERE (when the caller brought none)
                // and passed down to the shared primitive — modifying
                // `addFeaturedMediaRow` itself would move the record call out of
                // every other caller's reach.
                const run = async (tx: DrizzleClient) => {
                    const { media, previousFeatured } = await addFeaturedMediaRow({
                        port: buildOwnedMediaFeaturedPort({
                            mediaModel,
                            ownerKey: 'accommodationId',
                            // The cover goes after the last general photo (HOS-55).
                            galleryScope: { unitGroupId: null },
                            ownerId: validated.accommodationId,
                            media: validated.media,
                            findFeatured: (tx2) =>
                                mediaModel.findFeatured({
                                    accommodationId: validated.accommodationId,
                                    owner: 'listing',
                                    tx: tx2
                                }),
                            deletedById: actor.id
                        }),
                        planGalleryCap: validated.planGalleryCap,
                        tx
                    });
                    // Post-write, inside the tx (HOS-1642, AC:V9a:6).
                    await recordListingSubEntityEdit({
                        entityType: 'accommodation',
                        listing: {
                            id: accommodation.id,
                            ownerId: accommodation.ownerId,
                            name: accommodation.name
                        },
                        actor,
                        field: 'media',
                        ctx: { ...ctx, tx }
                    });
                    return { media, previousFeatured };
                };

                const { media, previousFeatured } = ctx?.tx
                    ? await run(ctx.tx)
                    : await withTransaction(run);

                // HOS-389 §4 — see `addMedia` for the guard's rationale. Loudest
                // case: the cover is what every social preview renders.
                if (this._isPubliclyVisible(accommodation)) {
                    await this._scheduleAccommodationRevalidation(accommodation);
                }

                return { media, previousFeatured };
            }
        });
    }

    /**
     * Removes a single photo from an accommodation gallery (SPEC-204 T-018).
     *
     * Steps:
     * 1. Gate on `_canUpdate` (ANY or OWN + ownership — same as `addMedia`).
     * 2. Verify the media row exists AND belongs to this accommodation.
     * 3. Soft-delete the row (sets `deletedAt`).
     * 4. Resequence the remaining visible rows to a dense 0-based `sortOrder`
     *    (preserves their relative order). Both steps run in a single transaction.
     *
     * Deletes the Cloudinary binary too, when the service was constructed with a
     * `mediaProvider` (HOS-372). That step runs after authorization and row
     * resolution but BEFORE the DB transaction: a storage failure aborts the
     * removal with the row intact, so the user can retry and an orphaned asset
     * becomes impossible rather than merely unlikely. See
     * `services/media/delete-media-asset.ts` for the full ordering rationale.
     *
     * The photo of a unit group (HOS-55) goes the other way round: the locks, the check and the
     * row first, and the file once that is committed. A group with a published unit keeps its last
     * visible photo (409 `PUBLISHED_UNIT_REQUIREMENT`), and a refusal never reaches the storage.
     * So does any photo of a listing in an open conversion, which may give it to a group. See `accommodation-unit/unit-group-photo-removal.ts`.
     *
     * @param actor - The actor performing the action.
     * @param data  - Input containing accommodationId and mediaId.
     * @param ctx   - Optional service context for transaction propagation.
     * @returns `{ success: true }` on success.
     */
    public async removeMedia(
        actor: Actor,
        data: AccommodationMediaRemoveInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<Success>> {
        return this.runWithLoggingAndValidation({
            methodName: 'removeMedia',
            input: { ...data, actor },
            schema: AccommodationMediaRemoveInputSchema,
            execute: async (validated) => {
                const accommodation = await this._findLiveParent(
                    validated.accommodationId,
                    ctx?.tx
                );
                if (!accommodation) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
                }
                await this._canUpdate(actor, accommodation);

                const mediaModel = new AccommodationMediaModel();
                const mediaRow = await mediaModel.findById(validated.mediaId, ctx?.tx);
                if (
                    !mediaRow ||
                    mediaRow.accommodationId !== validated.accommodationId ||
                    mediaRow.deletedAt
                ) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        'Media not found for this accommodation'
                    );
                }

                const provider = this.mediaProvider;
                const isRowFirst = await isRemovedRowFirst({ photo: mediaRow, tx: ctx?.tx });
                // Binary first, row second. Runs outside the transaction on
                // purpose — an external call cannot be rolled back, so it must
                // fail before the DB is touched rather than after (see
                // services/media/delete-media-asset.ts). The photo of a unit
                // group goes the other way round (unit-group-photo-removal.ts).
                if (!isRowFirst) {
                    await deleteMediaAssetOrThrow({
                        provider,
                        row: mediaRow,
                        logger: this.logger,
                        tx: ctx?.tx
                    });
                }

                // Soft-delete + resequence in a single transaction.
                const doRemove = async (tx: DrizzleClient): Promise<void> => {
                    let photo = mediaRow;
                    // The photos of a unit group are added and ordered under this lock (HOS-55).
                    if (isRowFirst) {
                        photo = await lockPhotoRemovedRowFirst({ photo: mediaRow, tx });
                        await markUnitGroupPhotoFile({ photo, provider, tx });
                    }
                    const unitGroupId = readPhotoUnitGroupId({ photo });
                    await mediaModel.softDelete({ id: validated.mediaId }, actor.id, tx);

                    // Reload the remaining visible rows to resequence them: the ones of the
                    // same gallery, which is the listing's or the unit group's (HOS-55).
                    const { items: remaining } = await mediaModel.findByAccommodation({
                        accommodationId: photo.accommodationId,
                        owner: unitGroupId ? { unitGroupId } : 'listing',
                        state: 'visible',
                        pageSize: 200,
                        tx
                    });

                    // Apply dense 0-based sortOrder in the existing visual order.
                    for (let i = 0; i < remaining.length; i++) {
                        const row = remaining[i];
                        if (row && row.sortOrder !== i) {
                            await mediaModel.update({ id: row.id }, { sortOrder: i }, tx);
                        }
                    }

                    // Post-write, inside the tx (HOS-1642, AC:V9a:6).
                    await recordListingSubEntityEdit({
                        entityType: 'accommodation',
                        listing: {
                            id: photo.accommodationId,
                            ownerId: accommodation.ownerId,
                            name: accommodation.name
                        },
                        actor,
                        field: 'media',
                        ctx: { ...ctx, tx }
                    });
                };

                if (ctx?.tx) {
                    await doRemove(ctx.tx);
                } else {
                    await withTransaction(doRemove);
                }

                // HOS-389 §4 — see `addMedia` for the guard's rationale.
                if (this._isPubliclyVisible(accommodation)) {
                    await this._scheduleAccommodationRevalidation(accommodation);
                }

                // Inside somebody else's transaction nothing is committed yet: the mark stays and
                // the daily retry deletes the file.
                if (isRowFirst && !ctx?.tx) {
                    await deleteUnitGroupPhotoFile({
                        photo: mediaRow,
                        provider,
                        logger: this.logger
                    });
                }

                return { success: true };
            }
        });
    }

    /**
     * Reorders an accommodation's gallery photos (SPEC-204 T-019).
     *
     * Steps:
     * 1. Gate on `_canUpdate` (ANY or OWN + ownership — same as `addMedia`).
     * 2. Load all current VISIBLE rows for the accommodation.
     * 3. Validate that `orderedIds` includes every visible non-proposal row
     *    — no missing entries, no extras, no foreign ids. Rejects with
     *    `VALIDATION_ERROR` on any mismatch.
     * 4. Batch-update each row's `sortOrder` to its index in `orderedIds`.
     *    All updates run in a single transaction.
     *
     * @param actor - The actor performing the action.
     * @param data  - Input containing accommodationId and the ordered array of mediaId UUIDs.
     * @param ctx   - Optional service context for transaction propagation.
     * @returns The reordered list wrapped in a `{ media: [...] }` envelope.
     */
    public async reorderMedia(
        actor: Actor,
        data: AccommodationMediaReorderInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationMediaListOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'reorderMedia',
            input: { ...data, actor },
            schema: AccommodationMediaReorderInputSchema,
            execute: async (validated) => {
                const accommodation = await this._findLiveParent(
                    validated.accommodationId,
                    ctx?.tx
                );
                if (!accommodation) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
                }
                await this._canUpdate(actor, accommodation);

                const mediaModel = new AccommodationMediaModel();

                // Load all visible rows to validate and resequence.
                const { items: visibleRows } = await mediaModel.findByAccommodation({
                    accommodationId: validated.accommodationId,
                    owner: 'listing',
                    state: 'visible',
                    pageSize: 200,
                    tx: ctx?.tx
                });

                const existingIds = new Set(visibleRows.map((r) => r.id));

                // Every visible non-proposal row is required; proposal IDs are optional.
                const inputIds = new Set(validated.orderedIds);

                // Duplicates first: comparing SETS cannot see them. [A, A, B] against
                // {A, B} dedupes to {A, B}, so nothing is missing and nothing is extra
                // and the checks below pass — then the loop writes A at index 0 and
                // again at index 1, leaving no row at sortOrder 0, and the response maps
                // over orderedIds so the same photo comes back twice. The payload schema
                // does not guard this either (orderedIds is array(uuid).min(1)).
                // Duplicates first: comparing SETS cannot see them. [A, A, B] against
                // {A, B} dedupes to {A, B}, so nothing is missing and nothing is extra
                // and the checks below pass — then the loop writes A at index 0 and
                // again at index 1, leaving no row at sortOrder 0, and the response maps
                // over orderedIds so the same photo comes back twice. The payload schema
                // does not guard this either (orderedIds is array(uuid).min(1)).
                if (validated.orderedIds.length !== inputIds.size) {
                    throw new ServiceError(
                        ServiceErrorCode.VALIDATION_ERROR,
                        'orderedIds contains duplicate media ids'
                    );
                }

                const missingIds = visibleRows
                    .filter((row) => !row.isCoverProposal && !inputIds.has(row.id))
                    .map((row) => row.id);
                const extraIds = [...inputIds].filter((id) => !existingIds.has(id));

                if (missingIds.length > 0 || extraIds.length > 0) {
                    const details: string[] = [];
                    if (missingIds.length > 0) details.push(`missing: ${missingIds.join(', ')}`);
                    if (extraIds.length > 0)
                        details.push(`unknown/foreign: ${extraIds.join(', ')}`);
                    throw new ServiceError(
                        ServiceErrorCode.VALIDATION_ERROR,
                        `orderedIds does not match visible media for this accommodation — ${details.join('; ')}`
                    );
                }

                // Build a map for fast row lookup so we can return the updated list.
                const rowById = new Map(visibleRows.map((r) => [r.id, r]));

                // Apply all sortOrder updates in a single transaction.
                const doReorder = async (tx: DrizzleClient): Promise<void> => {
                    for (let i = 0; i < validated.orderedIds.length; i++) {
                        const id = validated.orderedIds[i];
                        if (id !== undefined) {
                            await mediaModel.update({ id }, { sortOrder: i }, tx);
                        }
                    }
                    // Post-write, inside the tx: one event for the whole
                    // reorder, field name only (HOS-1642, AC:V9a:6).
                    await recordListingSubEntityEdit({
                        entityType: 'accommodation',
                        listing: {
                            id: accommodation.id,
                            ownerId: accommodation.ownerId,
                            name: accommodation.name
                        },
                        actor,
                        field: 'media',
                        ctx: { ...ctx, tx }
                    });
                };

                if (ctx?.tx) {
                    await doReorder(ctx.tx);
                } else {
                    await withTransaction(doReorder);
                }

                // Return the reordered rows with their updated sortOrder values.
                const reordered = validated.orderedIds
                    .map((id, idx) => {
                        const row = rowById.get(id);
                        return row ? { ...row, sortOrder: idx } : null;
                    })
                    .filter((r): r is NonNullable<typeof r> => r !== null);

                // HOS-389 §4 — see `addMedia` for the guard's rationale.
                if (this._isPubliclyVisible(accommodation)) {
                    await this._scheduleAccommodationRevalidation(accommodation);
                }

                return { media: reordered };
            }
        });
    }

    /**
     * Lists the media rows for an accommodation gallery (SPEC-204).
     *
     * Returns all non-deleted rows ordered by `sortOrder ASC`. Supports an optional
     * `state` filter (defaults to `'visible'`). Admin equivalent of
     * `adminGetFaqs` — gated with `_canUpdate` so a VIEW_OWN HOST sees only their
     * own accommodation's gallery.
     *
     * @param actor - The actor performing the action.
     * @param data  - Input containing accommodationId and optional state filter.
     * @param ctx   - Optional service context for transaction propagation.
     * @returns The media list wrapped in a `{ media: [...] }` envelope.
     */
    public async adminGetMedia(
        actor: Actor,
        data: AccommodationMediaListInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationMediaListOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'adminGetMedia',
            input: { ...data, actor },
            schema: AccommodationMediaListInputSchema,
            execute: async (validated) => {
                const accommodation = await this.model.findById(validated.accommodationId, ctx?.tx);
                if (!accommodation) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
                }
                await this._canUpdate(actor, accommodation);

                const mediaModel = new AccommodationMediaModel();
                const { items } = await mediaModel.findByAccommodation({
                    accommodationId: validated.accommodationId,
                    owner: 'listing',
                    state: validated.state ?? 'visible',
                    pageSize: 200,
                    tx: ctx?.tx
                });

                return { media: items };
            }
        });
    }

    /**
     * Promotes a single photo to the featured image of an accommodation (SPEC-204 T-020).
     *
     * Steps:
     * 1. Gate on `_canUpdate` (ANY or OWN + ownership).
     * 2. Verify the target media row exists AND belongs to this accommodation.
     * 3. Guard: target row must be `state = 'visible'` — a DB CHECK constraint
     *    forbids `is_featured = true AND state = 'archived'`, so we reject early
     *    with a clear ServiceError rather than letting the DB raise.
     * 4. In a TRANSACTION: clear the previous featured row (`is_featured = false`),
     *    then set the target row `is_featured = true`. Clear-then-set order is
     *    mandatory — setting the new one first would briefly violate the partial
     *    unique index on (accommodation_id) WHERE is_featured.
     *
     * @param actor - The actor performing the action.
     * @param data  - Input containing accommodationId and mediaId.
     * @param ctx   - Optional service context for transaction propagation.
     * @returns The updated media row wrapped in a `{ media }` envelope.
     */
    public async setFeaturedMedia(
        actor: Actor,
        data: AccommodationMediaSetFeaturedInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationMediaSingleOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'setFeaturedMedia',
            input: { ...data, actor },
            schema: AccommodationMediaSetFeaturedInputSchema,
            execute: async (validated) => {
                const accommodation = await this._findLiveParent(
                    validated.accommodationId,
                    ctx?.tx
                );
                if (!accommodation) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Accommodation not found');
                }
                await this._canUpdate(actor, accommodation);

                const mediaModel = new AccommodationMediaModel();
                // Transaction: clear-then-set to avoid briefly having two featured rows
                // which would violate the partial unique index on
                // (accommodation_id) WHERE is_featured = true AND deleted_at IS NULL.
                const doSetFeatured = async (tx: DrizzleClient): Promise<void> => {
                    await validateCoverCandidate({
                        tx,
                        listingId: validated.accommodationId,
                        findOwnedPhoto: async (client) => {
                            const row = await mediaModel.findById(validated.mediaId, client);
                            if (row?.accommodationId !== validated.accommodationId) return null;
                            // A photo of a unit group never represents the whole complex or
                            // hotel (HOS-55). The table has a CHECK for it, which would answer 500.
                            if (!row.deletedAt && readPhotoUnitGroupId({ photo: row })) {
                                throw new ServiceError(
                                    ServiceErrorCode.UNIT_PHOTO_CANNOT_BE_COVER,
                                    'The photo of a unit cannot be the cover of the listing',
                                    undefined,
                                    ServiceErrorCode.UNIT_PHOTO_CANNOT_BE_COVER
                                );
                            }
                            return row;
                        },
                        notFoundMessage: 'Media not found for this accommodation'
                    });
                    // 1. Clear any existing featured row for this accommodation.
                    const existing = await mediaModel.findFeatured({
                        accommodationId: validated.accommodationId,
                        owner: 'listing',
                        tx
                    });
                    if (existing && existing.id !== validated.mediaId) {
                        await mediaModel.update({ id: existing.id }, { isFeatured: false }, tx);
                    }
                    // 2. Promote the target row.
                    await mediaModel.update({ id: validated.mediaId }, { isFeatured: true }, tx);
                    // Post-write, inside the tx (HOS-1642, AC:V9a:6).
                    await recordListingSubEntityEdit({
                        entityType: 'accommodation',
                        listing: {
                            id: accommodation.id,
                            ownerId: accommodation.ownerId,
                            name: accommodation.name
                        },
                        actor,
                        field: 'media',
                        ctx: { ...ctx, tx }
                    });
                };

                if (ctx?.tx) {
                    await doSetFeatured(ctx.tx);
                } else {
                    await withTransaction(doSetFeatured);
                }

                // Re-fetch the updated row to return the current DB state.
                const updated = await mediaModel.findById(validated.mediaId, ctx?.tx);
                if (!updated) {
                    throw new ServiceError(
                        ServiceErrorCode.INTERNAL_ERROR,
                        'Failed to retrieve updated media row after set-featured'
                    );
                }

                // HOS-389 §4 — see `addMedia` for the guard's rationale. This is
                // the loudest case: changing the cover changes the first image a
                // visitor and every social preview sees.
                if (this._isPubliclyVisible(accommodation)) {
                    await this._scheduleAccommodationRevalidation(accommodation);
                }

                return { media: updated };
            }
        });
    }

    /**
     * Updates the text metadata (caption/description/alt/attribution) of a
     * single accommodation photo (HOS-388).
     *
     * Before this endpoint the only way to fix a typo in an `alt` text was to
     * delete the photo and re-upload it — burning a second Cloudinary asset and
     * losing the photo's position in the gallery. This is a pure text-metadata
     * PATCH: it never touches `url`, `publicId`, `moderationState`, `state`,
     * `isFeatured`, `sortOrder`, or `accommodationId` — those columns are not
     * even reachable from `AccommodationMediaUpdateInputSchema`.
     *
     * Steps:
     * 1. Gate on `_canUpdate` (ANY or OWN + ownership — same as the other media commands).
     * 2. Verify the target media row exists, belongs to this accommodation, AND is
     *    not soft-deleted. Any mismatch answers `NOT_FOUND` — never `FORBIDDEN` —
     *    so a foreign or deleted id does not confirm its own existence.
     * 3. Build the patch from ONLY the fields present in the payload: `undefined`
     *    leaves the column untouched, `null` clears it, a value replaces it. The
     *    schema-level refine already guarantees at least one field is present.
     * 4. Apply a single-row `UPDATE` and return the resulting row.
     *
     * @param actor - The actor performing the action.
     * @param data  - Input containing accommodationId, mediaId, and the text fields to patch.
     * @param ctx   - Optional service context for transaction propagation.
     * @returns The updated media row wrapped in a `{ media }` envelope.
     */
    public async updateMedia(
        actor: Actor,
        data: AccommodationMediaUpdateInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationMediaSingleOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'updateMedia',
            input: { ...data, actor },
            schema: AccommodationMediaUpdateInputSchema,
            execute: async (validated) => {
                // HOS-1642 (AC:V9a:6): the write and its owner-act event share
                // one transaction.
                const run = async (tx: DrizzleClient) => {
                    const accommodation = await this._findLiveParent(validated.accommodationId, tx);
                    if (!accommodation) {
                        throw new ServiceError(
                            ServiceErrorCode.NOT_FOUND,
                            'Accommodation not found'
                        );
                    }
                    await this._canUpdate(actor, accommodation);

                    const { accommodationId, commonAreaId } = validated;
                    if (commonAreaId !== undefined) await lockPhotoListing({ accommodationId, tx });

                    const mediaModel = new AccommodationMediaModel();
                    const mediaRow = await mediaModel.findById(validated.mediaId, tx);
                    if (
                        !mediaRow ||
                        mediaRow.accommodationId !== validated.accommodationId ||
                        mediaRow.deletedAt
                    ) {
                        throw new ServiceError(
                            ServiceErrorCode.NOT_FOUND,
                            'Media not found for this accommodation'
                        );
                    }

                    if (commonAreaId) {
                        await lockCommonArea({ accommodationId, areaId: commonAreaId, tx });
                        // The table has a CHECK for it, which would answer 500.
                        if (readPhotoUnitGroupId({ photo: mediaRow })) {
                            throw new ServiceError(
                                ServiceErrorCode.VALIDATION_ERROR,
                                'commonAreaId: the photo of a unit cannot be of a common area'
                            );
                        }
                    }

                    // Only include keys the caller actually supplied. `undefined` is
                    // excluded on purpose — passing it through would SET the column to
                    // undefined instead of leaving it alone. `null` IS included — it is
                    // the caller's explicit "clear this field" signal.
                    const patch: Partial<
                        Pick<AccommodationMedia, 'caption' | 'description' | 'alt' | 'attribution'>
                    > & { commonAreaId?: string | null } = {};
                    if (validated.caption !== undefined) patch.caption = validated.caption;
                    if (validated.description !== undefined)
                        patch.description = validated.description;
                    if (validated.alt !== undefined) patch.alt = validated.alt;
                    if (validated.attribution !== undefined)
                        patch.attribution = validated.attribution;
                    if (commonAreaId !== undefined) patch.commonAreaId = commonAreaId;

                    const updated = await mediaModel.update({ id: validated.mediaId }, patch, tx);
                    if (!updated) {
                        throw new ServiceError(
                            ServiceErrorCode.INTERNAL_ERROR,
                            'Failed to retrieve updated media row after update'
                        );
                    }

                    // Post-write, inside the tx (HOS-1642, AC:V9a:6).
                    await recordListingSubEntityEdit({
                        entityType: 'accommodation',
                        listing: {
                            id: accommodation.id,
                            ownerId: accommodation.ownerId,
                            name: accommodation.name
                        },
                        actor,
                        field: 'media',
                        ctx: { ...ctx, tx }
                    });

                    return { media: updated, accommodation };
                };
                const { media, accommodation } = ctx?.tx
                    ? await run(ctx.tx)
                    : await withTransaction(run);

                // HOS-389 §4 — see `addMedia` for the guard's rationale. `alt`
                // is rendered into the public page, so correcting it has to
                // reach the cache.
                if (this._isPubliclyVisible(accommodation)) {
                    await this._scheduleAccommodationRevalidation(accommodation);
                }
                return { media };
            }
        });
    }

    /**
     * Archives a single accommodation photo (SPEC-204 T-021a).
     *
     * Steps:
     * 1. Gate on `_canUpdate` (ANY or OWN + ownership).
     * 2. Verify the target media row exists AND belongs to this accommodation.
     * 3. Guard: only `state = 'visible'` rows can be archived (idempotency guard
     *    — already-archived rows are rejected).
     * 4. Guard: featured photos cannot be archived — the DB CHECK constraint
     *    enforces `NOT (is_featured AND state = 'archived')`. We reject early with
     *    an actionable message telling the caller to unfeature first.
     * 5. Flip `state = 'archived'` and `archivedAt = NOW()`.
     *
     * NOTE: this is the per-photo admin archive endpoint — distinct from the
     * billing downgrade archive in plan-photo-restriction logic (which works by
     * URL/count on the full gallery). Do NOT confuse the two.
     *
     * @param actor - The actor performing the action.
     * @param data  - Input containing accommodationId and mediaId.
     * @param ctx   - Optional service context for transaction propagation.
     * @returns The archived media row wrapped in a `{ media }` envelope.
     */
    public async archiveMedia(
        actor: Actor,
        data: AccommodationMediaArchiveInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationMediaSingleOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'archiveMedia',
            input: { ...data, actor },
            schema: AccommodationMediaArchiveInputSchema,
            execute: async (validated) => {
                // HOS-1642 (AC:V9a:6): an archive is a change to the listing's
                // photos ("cambia" in the spec), so it records too — and shares
                // the write's transaction.
                const run = async (tx: DrizzleClient) => {
                    // Before anything is read: a merge may be giving the photo to a group (HOS-55).
                    await lockPhotoListing({ accommodationId: validated.accommodationId, tx });
                    const accommodation = await this._findLiveParent(validated.accommodationId, tx);
                    if (!accommodation) {
                        throw new ServiceError(
                            ServiceErrorCode.NOT_FOUND,
                            'Accommodation not found'
                        );
                    }
                    await this._canUpdate(actor, accommodation);

                    const mediaModel = new AccommodationMediaModel();
                    const mediaRow = await mediaModel.findById(validated.mediaId, tx);
                    if (
                        !mediaRow ||
                        mediaRow.accommodationId !== validated.accommodationId ||
                        mediaRow.deletedAt
                    ) {
                        throw new ServiceError(
                            ServiceErrorCode.NOT_FOUND,
                            'Media not found for this accommodation'
                        );
                    }

                    // Guard: only visible rows can be archived.
                    if (mediaRow.state !== 'visible') {
                        throw new ServiceError(
                            ServiceErrorCode.VALIDATION_ERROR,
                            'Photo is already archived'
                        );
                    }

                    // Guard: featured photos cannot be archived — the CHECK constraint
                    // `NOT (is_featured AND state = 'archived')` would fire at the DB.
                    // Reject early with an actionable message.
                    if (mediaRow.isFeatured) {
                        throw new ServiceError(
                            ServiceErrorCode.VALIDATION_ERROR,
                            'Cannot archive the featured photo — unfeature it first'
                        );
                    }
                    const unitGroupId = readPhotoUnitGroupId({ photo: mediaRow });
                    if (unitGroupId) {
                        await lockRemovableUnitGroupPhoto({ photo: mediaRow, unitGroupId, tx });
                    }

                    if (mediaRow.isCoverProposal) {
                        throw new ServiceError(
                            ServiceErrorCode.VALIDATION_ERROR,
                            'Cannot archive a cover proposal'
                        );
                    }

                    const archived = await mediaModel.update(
                        { id: validated.mediaId },
                        { state: 'archived', archivedAt: new Date() },
                        tx
                    );
                    if (!archived) {
                        throw new ServiceError(
                            ServiceErrorCode.INTERNAL_ERROR,
                            'Failed to retrieve updated media row after archive'
                        );
                    }

                    // Post-write, inside the tx (HOS-1642, AC:V9a:6).
                    await recordListingSubEntityEdit({
                        entityType: 'accommodation',
                        listing: {
                            id: accommodation.id,
                            ownerId: accommodation.ownerId,
                            name: accommodation.name
                        },
                        actor,
                        field: 'media',
                        ctx: { ...ctx, tx }
                    });

                    return { media: archived, accommodation };
                };
                const { media, accommodation } = ctx?.tx
                    ? await run(ctx.tx)
                    : await withTransaction(run);

                // HOS-389 §4 — see `addMedia` for the guard's rationale.
                if (this._isPubliclyVisible(accommodation)) {
                    await this._scheduleAccommodationRevalidation(accommodation);
                }
                return { media };
            }
        });
    }

    /**
     * Restores an archived accommodation photo (SPEC-204 T-021b).
     *
     * Steps:
     * 1. Gate on `_canUpdate` (ANY or OWN + ownership).
     * 2. Verify the target media row exists AND belongs to this accommodation.
     * 3. Guard: only `state = 'archived'` rows can be restored.
     * 4. Flip `state = 'visible'`, clear `archivedAt = NULL`, and assign
     *    `sortOrder = max(current visible sortOrder) + 1` (append at end).
     *
     * Plan cap on restore of a photo of the gallery: intentionally NOT enforced. The plan cap is a
     * billing-layer concern enforced at the upload/add routes (where new binary
     * assets are registered). Restoring a previously-visible photo that already
     * exists in the DB is treated as a management action, not a new addition.
     * This mirrors how addFaq/restore works elsewhere in this service. If product
     * decides to enforce the cap on restore in the future, it must be added
     * explicitly — the handler was intentionally left without an inline cap check.
     *
     * The photo of a unit group is the exception (HOS-55): it comes back only when its group has
     * room under `max_photos_per_unit`, judged under the lock of the listing and the group.
     *
     * @param actor - The actor performing the action.
     * @param data  - Input containing accommodationId and mediaId.
     * @param ctx   - Optional service context for transaction propagation.
     * @param options - `maxUnitPhotos`: the owner's `max_photos_per_unit`, required to restore
     *   the photo of a unit group. `unitGroupId`: the group the photo has to be of.
     * @returns The restored media row wrapped in a `{ media }` envelope.
     */
    public async restoreMedia(
        actor: Actor,
        data: AccommodationMediaRestoreInput,
        ctx?: ServiceContext,
        options?: { readonly maxUnitPhotos?: number; readonly unitGroupId?: string }
    ): Promise<ServiceOutput<AccommodationMediaSingleOutput>> {
        return this.runWithLoggingAndValidation({
            methodName: 'restoreMedia',
            input: { ...data, actor },
            schema: AccommodationMediaRestoreInputSchema,
            execute: async (validated) => {
                // HOS-1642 (AC:V9a:6): a restore is a change to the listing's
                // photos ("cambia" in the spec), so it records too — and shares
                // the write's transaction.
                const run = async (tx: DrizzleClient) => {
                    const accommodation = await this._findLiveParent(validated.accommodationId, tx);
                    if (!accommodation) {
                        throw new ServiceError(
                            ServiceErrorCode.NOT_FOUND,
                            'Accommodation not found'
                        );
                    }
                    await this._canUpdate(actor, accommodation);

                    const mediaModel = new AccommodationMediaModel();
                    const mediaRow = await mediaModel.findById(validated.mediaId, tx);
                    if (
                        !mediaRow ||
                        mediaRow.accommodationId !== validated.accommodationId ||
                        mediaRow.deletedAt
                    ) {
                        throw new ServiceError(
                            ServiceErrorCode.NOT_FOUND,
                            'Media not found for this accommodation'
                        );
                    }

                    const photoGroupId = readPhotoUnitGroupId({ photo: mediaRow });
                    if (options?.unitGroupId && photoGroupId !== options.unitGroupId) {
                        throw new ServiceError(
                            ServiceErrorCode.NOT_FOUND,
                            'Media not found for this accommodation'
                        );
                    }

                    // Guard: only archived rows can be restored.
                    if (mediaRow.state !== 'archived') {
                        throw new ServiceError(
                            ServiceErrorCode.VALIDATION_ERROR,
                            'Photo is not archived'
                        );
                    }

                    if (photoGroupId) {
                        if (options?.maxUnitPhotos === undefined) {
                            throw new ServiceError(
                                ServiceErrorCode.INTERNAL_ERROR,
                                'Restoring a unit group photo needs its cap'
                            );
                        }
                        await lockRestorableUnitGroupPhoto({
                            accommodationId: validated.accommodationId,
                            mediaId: validated.mediaId,
                            unitGroupId: photoGroupId,
                            maxPhotos: options.maxUnitPhotos,
                            tx
                        });
                    }

                    // Compute next sortOrder: append at end of the visible gallery the photo
                    // belongs to, the listing's or its unit group's (HOS-55).
                    const existing = await mediaModel.findAll(
                        {
                            accommodationId: validated.accommodationId,
                            unitGroupId: photoGroupId,
                            state: 'visible',
                            deletedAt: null
                        },
                        { pageSize: 1, sortBy: 'sortOrder', sortOrder: 'desc' },
                        undefined,
                        tx
                    );
                    const topOrder = existing.items[0]?.sortOrder ?? -1;
                    const nextSortOrder =
                        typeof topOrder === 'number' && topOrder >= 0 ? topOrder + 1 : 0;

                    const restored = await mediaModel.update(
                        { id: validated.mediaId },
                        { state: 'visible', archivedAt: null, sortOrder: nextSortOrder },
                        tx
                    );
                    if (!restored) {
                        throw new ServiceError(
                            ServiceErrorCode.INTERNAL_ERROR,
                            'Failed to retrieve updated media row after restore'
                        );
                    }

                    // Post-write, inside the tx (HOS-1642, AC:V9a:6).
                    await recordListingSubEntityEdit({
                        entityType: 'accommodation',
                        listing: {
                            id: accommodation.id,
                            ownerId: accommodation.ownerId,
                            name: accommodation.name
                        },
                        actor,
                        field: 'media',
                        ctx: { ...ctx, tx }
                    });

                    return { media: restored, accommodation };
                };
                const { media, accommodation } = ctx?.tx
                    ? await run(ctx.tx)
                    : await withTransaction(run);

                // HOS-389 §4 — see `addMedia` for the guard's rationale.
                // Restoring an archived photo puts it back in the public
                // gallery, so it purges exactly like archiving does.
                if (this._isPubliclyVisible(accommodation)) {
                    await this._scheduleAccommodationRevalidation(accommodation);
                }
                return { media };
            }
        });
    }

    /**
     * Verifies or unverifies an accommodation (SPEC-291).
     *
     * Sets the admin-trust verification badge on the accommodation. This is an
     * admin-only action gated by `ACCOMMODATION_VERIFY` — owners cannot self-verify.
     *
     * Behaviour:
     * - `isVerified === true`  → stamps `isVerified=true`, `verifiedAt=<now>`,
     *   `verifiedById=actor.id`.
     * - `isVerified === false` → clears `isVerified=false`, `verifiedAt=null`,
     *   `verifiedById=null`.
     *
     * Cache revalidation is scheduled as a best-effort side-effect (non-blocking)
     * so the public detail page reflects the badge change promptly.
     *
     * @param actor     - The actor performing the action (must hold `ACCOMMODATION_VERIFY`).
     * @param id        - The UUID of the accommodation to verify/unverify.
     * @param isVerified - `true` to verify, `false` to unverify.
     * @param ctx       - Optional service context (transaction propagation).
     * @returns A `ServiceOutput` containing the updated accommodation.
     *
     * @throws {ServiceError} FORBIDDEN    — actor lacks `ACCOMMODATION_VERIFY`.
     * @throws {ServiceError} NOT_FOUND    — no accommodation with the given id exists.
     * @throws {ServiceError} INTERNAL_ERROR — DB update returned nothing.
     */
    public async verifyAccommodation(
        actor: Actor,
        id: string,
        isVerified: boolean,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<Accommodation>> {
        return this.runWithLoggingAndValidation({
            methodName: `verifyAccommodation(id=${id}, isVerified=${String(isVerified)})`,
            input: { actor },
            schema: z.object({}),
            ctx,
            execute: async (_, validatedActor, execCtx) => {
                checkCanVerify(validatedActor);

                const accommodation = await this.model.findById(id, execCtx?.tx);
                if (!accommodation) {
                    throw new ServiceError(
                        ServiceErrorCode.NOT_FOUND,
                        `Accommodation ${id} not found`
                    );
                }

                const verificationPatch: Partial<Accommodation> = isVerified
                    ? {
                          isVerified: true,
                          verifiedAt: new Date(),
                          verifiedById: validatedActor.id
                      }
                    : {
                          isVerified: false,
                          verifiedAt: null,
                          verifiedById: null
                      };

                const updated = await this.model.update(
                    { id },
                    { ...verificationPatch, updatedById: validatedActor.id },
                    execCtx?.tx
                );

                if (!updated) {
                    throw new ServiceError(
                        ServiceErrorCode.INTERNAL_ERROR,
                        'Failed to update accommodation verification status'
                    );
                }

                await this._scheduleAccommodationRevalidation(
                    updated,
                    '[accommodation.verifyAccommodation] '
                );

                return updated;
            }
        });
    }
}
