import { describe, expect, it } from 'vitest';
import {
    GoogleCalendarListResponseSchema,
    SelectGoogleCalendarBodySchema
} from '../accommodation-calendar-google-picker.http.schema.js';

describe('SelectGoogleCalendarBodySchema (HOS-3112)', () => {
    it('accepts a calendar id', () => {
        expect(SelectGoogleCalendarBodySchema.safeParse({ calendarId: 'a@b.com' }).success).toBe(
            true
        );
    });

    it.each([[''], [undefined]])('rejects a missing or empty id (%s)', (calendarId) => {
        expect(SelectGoogleCalendarBodySchema.safeParse({ calendarId }).success).toBe(false);
    });
});

describe('GoogleCalendarListResponseSchema (HOS-3112)', () => {
    it('accepts calendars with a null colour and a null selection', () => {
        const result = GoogleCalendarListResponseSchema.safeParse({
            calendars: [{ id: 'a@b.com', name: 'A', color: null, primary: true }],
            selectedCalendarId: null
        });
        expect(result.success).toBe(true);
    });
});
