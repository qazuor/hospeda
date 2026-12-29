/**
 * Entry point of `@repo/verticals`, the verticals half of the HOS-1352
 * program. It talks to billing only through `@repo/billing-verticals-contract`
 * (GUARD:G14 lists `packages/verticals` as the verticals half).
 */

export {
    type AddonEligibilityBusinessLinesPort,
    createAddonEligibility
} from './addon-eligibility';
export {
    type DecideAddonEligibilityArgs,
    decideAddonEligibility
} from './addon-eligibility/decide-addon-eligibility';
export {
    type DecideRedundantAddonsArgs,
    decideRedundantAddons,
    type RedundantAddon,
    type RedundantAddonCandidate
} from './addon-eligibility/decide-redundant-addons';
export { resolveAdministrativeActionStep } from './authorization/administrative-action-step';
export {
    ADMINISTRATIVE_ACTION_PERMISSION_SET,
    ADMINISTRATIVE_ACTION_PERMISSIONS,
    ADMINISTRATIVE_ACTIONS,
    type AdministrativeAction,
    isAdministrativeActionPermitted,
    RETIRING_ADMINISTRATIVE_PERMISSIONS,
    SYSTEM_ACTOR_FORBIDDEN_PERMISSION_SET
} from './authorization/administrative-actions';
export {
    type EffectiveSetPort,
    isGranted,
    resolveEntitlementStep,
    UnknownStepKeyError
} from './authorization/entitlement-step';
export { type ListingLimitDeltaPort, resolveLimitStep } from './authorization/limit-step';
export { readListingAccessFacts } from './authorization/listing-facts';
export {
    FOREIGN_ADMITTING_STATES,
    LISTING_OPERATIONS,
    type ListingOperation,
    type ListingVertical,
    OPERATION_PASSES_STEP5,
    OPERATION_STEP6_KEY,
    OWNER_ADMITTING_STATES,
    RECOVER_OWN_LISTING_KEY,
    type Step6Requirement
} from './authorization/listing-operation';
export {
    EMAIL_UNVERIFIED_ALLOWED_OPERATIONS,
    type EmailUnverifiedAllowedOperation,
    resolvePersonStateStep
} from './authorization/person-state-step';
export {
    isPreTrialCoverage,
    isPreTrialDraftLimitKey,
    PRE_TRIAL_DRAFT_LIMIT_KEYS_BY_VERTICAL,
    type PreTrialDraftLimitsPort,
    resolvePreTrialDraftLimits,
    resolvePreTrialEffectiveSet
} from './authorization/pre-trial-draft-limit';
export {
    type ListingAccessResult,
    resolveListingAccess
} from './authorization/resolve-listing-access';
export {
    type ListingAccessFacts,
    resolveResourceStep,
    type StepOutcome
} from './authorization/resource-step';
export { resolveResourceVertical } from './authorization/resource-vertical';
export {
    ROLE_ASSIGNMENT_ACTION,
    resolveRoleAssignmentAction
} from './authorization/role-assignment-action';
export {
    type BootstrapBillingForVerticals,
    createBootstrapBillingForVerticals
} from './coverage/bootstrap-billing-for-verticals';
export {
    type BootstrapCoverageReader,
    type BootstrapTrialRow,
    resolveTrialAndBaseSources
} from './coverage/trial-and-base-sources';
export {
    ContradictoryStrategyError,
    GrantFloorPlanMismatchError,
    GrantReferenceVerticalMismatchError,
    GrantWithoutFloorError,
    MeteredKeyGlobalScopeError,
    MissingVerticalForVerticalKeyError,
    TrialPlanEntitlementOverrideError
} from './effective-set/errors';
export { foldListingDelta, foldPlegableSet } from './effective-set/fold';
export {
    type GrantSet,
    resolveGrantSet,
    resolveGrantValues,
    selectGrantForVertical
} from './effective-set/grant-ratchet';
export {
    type LimitAfterPlanChange,
    resolveLimitAfterPlanChange
} from './effective-set/limit-after-plan-change';
export {
    type EffectiveLimitBreakdown,
    resolveEffectiveLimitBreakdown
} from './effective-set/limit-breakdown';
export { type LimitSource, resolveLimitSources } from './effective-set/limit-sources';
export {
    resolveListingLimitDelta,
    resolveOwnerListingLimitDeltas
} from './effective-set/listing-limit-delta';
export { resolveDurablePlanSet, resolvePlanOnlySet } from './effective-set/plan-only-set';
export { hasLiveNonTrialTitle, selectPlegableSources } from './effective-set/plegable';
export {
    type ResolvedEffectiveSet,
    type ResolveEffectiveSetArgs,
    resolveEffectiveSet,
    UnresolvedCoverageSourceError
} from './effective-set/resolve-effective-set';
export {
    assertMeteredKeyIsVertical,
    isMeteredEntitlement,
    type KeyResolution,
    resolveKeyScope,
    type ScopedKeyValues,
    scopeKeyValues
} from './effective-set/scope';
export {
    resolveTouristVipInheritance,
    type TouristVipInheritance
} from './effective-set/tourist-vip-inheritance';
export {
    resolveTrialSet,
    resolveTrialValues,
    type TrialFloorReferences,
    type TrialInProgress,
    type TrialSet
} from './effective-set/trial-ratchet';
export type { FoldableSource, SourceGrant } from './effective-set/types';
export { createEffectiveSetCache } from './effective-set-cache/cache';
export { subscribeCoverageInvalidation } from './effective-set-cache/coverage-invalidation';
export { decodeFiniteOrInfinite, encodeFiniteOrInfinite } from './effective-set-cache/number-codec';
export {
    type EffectiveSetSnapshot,
    effectiveSetSnapshotCodec,
    type RehydratedEffectiveSet,
    readEffectiveSet,
    rehydrateEffectiveSet
} from './effective-set-cache/snapshot';
export type {
    EffectiveSetCacheLogger,
    EffectiveSetCodec,
    RedisLike
} from './effective-set-cache/types';
export * from './featured/index';
export { resolveBusinessLinesChange } from './listing-sections/business-lines-change';
export {
    type ResolvedListingSection,
    type ResolveListingSectionsResult,
    resolveListingSectionPresence,
    resolveListingSections,
    resolvePublicBusinessLines,
    UnknownBusinessLineError,
    UnknownListingSectionIdError,
    UnknownListingSectionKeyError
} from './listing-sections/resolve-listing-sections';
export type {
    AddonVersionPolicyRow,
    PlanCatalogReader,
    PlanVersionEffectsRow,
    PlanVersionEntitlementRow,
    PlanVersionLimitRow,
    PlanVersionPolicyRow,
    PlanVersionSummaryRow
} from './plan-catalog/catalog-reader';
export { decideChangeDirection } from './plan-catalog/change-direction';
export {
    AddonEffectsUnavailableError,
    type CatalogVersionKind,
    CatalogVersionNotFoundError,
    UndecidableKeyError
} from './plan-catalog/errors';
export {
    deriveOwnValues,
    foldPrivatePlanComplements,
    maxComplementQuantity,
    type PrivatePlanComplementInput,
    type PrivatePlanFoldResult,
    type PrivatePlanValuesInput
} from './plan-catalog/fold-private-plan-complements';
export {
    createPlanCatalogInverse,
    type PlanCatalogInverse
} from './plan-catalog/plan-catalog-inverse';
export * from './publication/index';
export { consumeQuota } from './quota/consume-quota';
export { MARKET_TIME_ZONE, marketCalendarDay, marketMidnight } from './quota/market-time';
export { selectQuotaGrant } from './quota/quota-grant';
export type { ConsumeQuotaResult, QuotaWindow, QuotaWindowStore } from './quota/types';
export { computeWindowClose } from './quota/window-close';
export {
    consumeTrialInTransaction,
    evaluateTrialConsume,
    type TrialConsumeDeniedReason
} from './trial/trial-consume';
export {
    convertTrialOnTitle,
    findConvertingTitle,
    type TrialConversionResult
} from './trial/trial-conversion';
export {
    computePreExpiryMilestones,
    computeRecoveryMilestones,
    PRE_EXPIRY_CAMPAIGN_OFFSETS_DAYS,
    RECOVERY_CAMPAIGN_OFFSETS_DAYS,
    TRIAL_DEADLINES_VERSION
} from './trial/trial-deadlines';
export { expireDueTrials, expireTrial, type TrialExpiryResult } from './trial/trial-expiry';
export {
    type AdminTrialExtensionResult,
    createExtendTrial,
    extendTrialByAdmin,
    TRIAL_EXTENSION_REJECTIONS
} from './trial/trial-extension';
export {
    consumeTrialOnFirstPayment,
    type TrialFirstPaymentResult
} from './trial/trial-first-payment';
export { trialMachineLockKey } from './trial/trial-lock-key';
export {
    InvalidTrialMachineInputError,
    type TrialAfterCommit,
    type TrialCampaignCancelReason,
    type TrialCampaignKind,
    type TrialExpiryScanner,
    type TrialMachineRow,
    type TrialMachineTransaction,
    type TrialMachineUnitOfWork,
    type TrialPostCommitNotices
} from './trial/trial-machine-types';
export {
    type AdminTrialReopenInput,
    type AdminTrialReopenResult,
    reopenTrialByAdmin,
    TRIAL_REOPEN_MAX_DAYS
} from './trial/trial-reopen';
export {
    evaluateTrialStart,
    type InsertTrialResult,
    InvalidTrialStartInputError,
    type NewTrialRow,
    type StartTrialResult,
    startTrial,
    type TrialStartDecision,
    type TrialStartDeniedReason,
    type TrialStartInput,
    type TrialStartReader,
    type TrialStartTransaction,
    type TrialStartUnitOfWork
} from './trial/trial-start';
export type { NewConsumedTrialRow, TrialConsumeTransaction } from './trial/trial-start-types';
export {
    computeUncoveredDays,
    reopenGapsFromEvents,
    type TrialReopenGap
} from './trial/trial-uncovered-days';
