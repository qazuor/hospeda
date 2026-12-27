/**
 * Accommodation conversion (HOS-55, U13.5): requesting, preparing, sending,
 * accepting, declining and cancelling the conversion of listings into a complex
 * or hotel.
 */

export {
    AccommodationConversionService,
    type AccommodationConversionServiceDeps,
    accommodationConversionService,
    type RequestConversionResult
} from './accommodation-conversion.service';
export {
    CONVERSION_TRANSITION_ACTIONS,
    CONVERSION_TRANSITIONS,
    type ConversionTransition,
    type ConversionTransitionAction,
    canApplyConversionTransition,
    conversionTransitionRefusal
} from './transitions';
