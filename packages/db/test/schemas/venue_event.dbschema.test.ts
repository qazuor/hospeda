/**
 * @file venue_event.dbschema.test.ts
 * @description HOS-2255: `venue_events` carries a nullable `ticket_url` text
 * column, and the migration that adds it is the only SQL touching it.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { venueEvents } from '../../src/schemas/venue/venue_event.dbschema.ts';

describe('venue_events.ticket_url (HOS-2255)', () => {
    it('is a nullable text column without default', () => {
        const column = getTableConfig(venueEvents).columns.find((c) => c.name === 'ticket_url');

        expect(column).toBeDefined();
        expect(column?.dataType).toBe('string');
        expect(column?.notNull).toBe(false);
        expect(column?.hasDefault).toBe(false);
    });

    it('is added by a single ADD COLUMN migration', () => {
        const sql = readFileSync(
            resolve(__dirname, '../../src/migrations/0238_hos2255_venue_event_ticket_url.sql'),
            'utf8'
        );

        expect(sql.trim()).toBe('ALTER TABLE "venue_events" ADD COLUMN "ticket_url" text;');
    });
});

describe('venue_events notice columns (HOS-2268 / HOS-2269)', () => {
    const columns = getTableConfig(venueEvents).columns;
    const nullable = [
        ['new_notice_at', 'newNoticeAt'],
        ['new_notice_recipients', 'newNoticeRecipients'],
        ['suspended_for_date', 'suspendedForDate'],
        ['notified_snapshot', 'notifiedSnapshot'],
        ['change_touched_at', 'changeTouchedAt'],
        ['last_change_notice_at', 'lastChangeNoticeAt']
    ] as const;

    it.each(nullable)('%s is a nullable column without default exposed as %s', (name, prop) => {
        const column = columns.find((c) => c.name === name);

        expect(column?.notNull).toBe(false);
        expect(column?.hasDefault).toBe(false);
        expect(venueEvents[prop]).toBeDefined();
    });

    it('declares the two partial indexes', () => {
        const indexes = getTableConfig(venueEvents).indexes.map((i) => i.config.name);

        expect(indexes).toContain('venueEvents_newNoticePending_idx');
        expect(indexes).toContain('venueEvents_changeTouched_idx');
    });

    it('the migration stamps existing events as already announced, last', () => {
        const sql = readFileSync(
            resolve(__dirname, '../../src/migrations/0322_funny_madripoor.sql'),
            'utf8'
        );
        const lastStatement = sql.trim().split('--> statement-breakpoint').pop()?.trim();

        expect(lastStatement).toBe(
            'UPDATE "venue_events" SET "new_notice_at" = now() WHERE "new_notice_at" IS NULL;'
        );
    });
});
