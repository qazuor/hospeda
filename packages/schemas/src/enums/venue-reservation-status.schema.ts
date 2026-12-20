import { z } from 'zod';
import { VenueReservationStatusEnum } from './venue-reservation-status.enum.js';

export const VenueReservationStatusEnumSchema = z.nativeEnum(VenueReservationStatusEnum, {
    error: () => ({ message: 'zodError.enums.venueReservationStatus.invalid' })
});
