/**
 * Accommodation conversion (HOS-55, U13.5 to U13.8): requesting, preparing,
 * previewing, sending, accepting, declining, cancelling and applying the conversion of
 * listings into a complex or hotel.
 */

export {
    AccommodationConversionService,
    type AccommodationConversionServiceDeps,
    accommodationConversionService,
    type RequestConversionResult
} from './accommodation-conversion.service';
export {
    APPLY_CONVERSION_STEPS,
    applyConversion
} from './apply-conversion.service';
export type {
    ApplyConversionContext,
    ApplyConversionPorts,
    ApplyConversionStep,
    ApplyConversionStepName,
    LockedConversionTransaction
} from './apply-conversion-types';
export { computeConversionFingerprint, computeConversionPlanHash } from './conversion-fingerprint';
export {
    assertNoImpediments,
    CONVERSION_IMPEDIMENT_CODES,
    type ConversionImpediment,
    type ConversionImpedimentCode,
    type ConversionImpedimentsInput,
    effectivePlanGroups,
    findConversionImpediments,
    findIncompletePlanGroups
} from './conversion-impediments';
export { type ConversionPlanProblem, findConversionPlanProblems } from './conversion-plan-check';
export {
    assertStoredPlanCanAdvance,
    type ConversionPreviewResult,
    type ReadUnitLimit
} from './conversion-planning';
export {
    type BuildConversionPreviewInput,
    buildConversionPreview,
    CONVERSION_LOST_ITEMS,
    type ConversionLostItem,
    type ConversionNotice,
    type ConversionPreview,
    type ConversionPreviewGroup,
    type ConversionPreviewUnit
} from './conversion-preview';
export { type BuildConversionProposalInput, buildConversionProposal } from './conversion-proposal';
export {
    assertOwnConversion,
    findOwnOpenConversion,
    type OwnListing,
    readConversionForStaff,
    readOwnListing
} from './conversion-reader';
export type { ConversionSnapshot } from './conversion-snapshot';
export {
    type ConversionListing,
    type ConversionSource,
    readConversionSource
} from './conversion-source-reader';
export {
    CONVERSION_TABLE_MAP,
    type ConversionTableEntry,
    type ConversionTableFate
} from './conversion-table-map';
export type { ConversionPhotoCaps, ReadConversionPhotoCaps } from './photo-placement';
export { type SettledConversionUnits, settleConversionUnits } from './settle-units';
export {
    CONVERSION_TRANSITION_ACTIONS,
    CONVERSION_TRANSITIONS,
    type ConversionTransition,
    type ConversionTransitionAction,
    canApplyConversionTransition,
    conversionTransitionRefusal
} from './transitions';
