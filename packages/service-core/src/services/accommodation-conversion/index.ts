/**
 * Accommodation conversion (HOS-55, U13.5 and U13.6): requesting, preparing,
 * previewing, sending, accepting, declining and cancelling the conversion of
 * listings into a complex or hotel.
 */

export {
    AccommodationConversionService,
    type AccommodationConversionServiceDeps,
    accommodationConversionService,
    type RequestConversionResult
} from './accommodation-conversion.service';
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
    type ConversionListing,
    type ConversionSource,
    readConversionSource
} from './conversion-source-reader';
export {
    CONVERSION_TRANSITION_ACTIONS,
    CONVERSION_TRANSITIONS,
    type ConversionTransition,
    type ConversionTransitionAction,
    canApplyConversionTransition,
    conversionTransitionRefusal
} from './transitions';
