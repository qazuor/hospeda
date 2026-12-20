import { z } from 'zod';
import { VenueReservationKindEnum } from './venue-reservation-kind.enum.js';

export const VenueReservationKindEnumSchema = z.nativeEnum(VenueReservationKindEnum, {
    error: () => ({ message: 'zodError.enums.venueReservationKind.invalid' })
});
