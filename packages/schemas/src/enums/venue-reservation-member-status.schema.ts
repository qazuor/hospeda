import { z } from 'zod';
import { VenueReservationMemberStatusEnum } from './venue-reservation-member-status.enum.js';

export const VenueReservationMemberStatusEnumSchema = z.nativeEnum(
    VenueReservationMemberStatusEnum,
    {
        error: () => ({ message: 'zodError.enums.venueReservationMemberStatus.invalid' })
    }
);
