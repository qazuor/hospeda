import { describe, expect, it } from 'vitest';
import {
    UnitCalendarDisconnectQuerySchema,
    UnitCalendarSyncStatusListResponseSchema
} from '../../../src/entities/accommodation-calendar-sync/index.js';

describe('UnitCalendarDisconnectQuerySchema (HOS-4088)', () => {
    it('keeps the dates unless it is told otherwise', () => {
        expect(UnitCalendarDisconnectQuerySchema.parse({})).toEqual({ purgeFuture: false });
        expect(UnitCalendarDisconnectQuerySchema.parse({ purgeFuture: 'false' })).toEqual({
            purgeFuture: false
        });
        expect(UnitCalendarDisconnectQuerySchema.parse({ purgeFuture: 'true' })).toEqual({
            purgeFuture: true
        });
    });

    it.each(['', '1', 'yes', 'TRUE'])('refuses "%s" instead of guessing', (purgeFuture) => {
        expect(UnitCalendarDisconnectQuerySchema.safeParse({ purgeFuture }).success).toBe(false);
    });
});

describe('UnitCalendarSyncStatusListResponseSchema (HOS-4088)', () => {
    it('drops every field that is not the health of the connection', () => {
        const health = {
            provider: 'AIRBNB',
            connected: true,
            lastSyncAt: null,
            lastSyncStatus: 'PENDING',
            lastErrorMessage: null
        };
        const unitId = '55555555-5555-4555-8555-555555555555';

        const parsed = UnitCalendarSyncStatusListResponseSchema.parse({
            units: [
                {
                    unitId,
                    connections: [
                        {
                            ...health,
                            feedUrl: 'https://calendars.example.test/1.ics?s=x',
                            accessTokenCiphertext: 'x',
                            feedDigest: 'x',
                            externalCalendarId: 'juana@example.test'
                        }
                    ]
                }
            ]
        });

        expect(parsed).toEqual({ units: [{ unitId, connections: [health] }] });
    });
});
