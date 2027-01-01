import { z } from 'zod';
import { CalendarEventScopeEnum } from './calendar-event-scope.enum.js';

export const CalendarEventScopeEnumSchema = z.nativeEnum(CalendarEventScopeEnum, {
    error: () => ({ message: 'zodError.enums.calendarEventScope.invalid' })
});
export type CalendarEventScopeSchema = z.infer<typeof CalendarEventScopeEnumSchema>;
