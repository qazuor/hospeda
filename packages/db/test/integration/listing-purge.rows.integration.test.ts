import { type Accommodation, EntityTypeEnum, type Experience, type Venue } from '@repo/schemas';
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { AccommodationModel } from '../../src/models/accommodation/accommodation.model.ts';
import { ExperienceModel } from '../../src/models/experience/experience.model.ts';
import { listingPurgeModel } from '../../src/models/listing/listing-purge.model.ts';
import { VenueModel } from '../../src/models/venue/venue.model.ts';
import { amenities } from '../../src/schemas/accommodation/amenity.dbschema.ts';
import { features } from '../../src/schemas/accommodation/feature.dbschema.ts';
import { destinations } from '../../src/schemas/destination/destination.dbschema.ts';
import { tags } from '../../src/schemas/tag/tag.dbschema.ts';
import { trials } from '../../src/schemas/trial/trial.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

const verticalTables = {
    accommodation: [
        ['r_accommodation_amenity', 'accommodation_id'],
        ['r_accommodation_feature', 'accommodation_id'],
        ['r_entity_tag', 'entity_id'],
        ['qr_codes', 'entity_id'],
        ['owner_promotions', 'accommodation_id'],
        ['accommodation_external_listings', 'accommodation_id'],
        ['accommodation_external_reputation', 'accommodation_id'],
        ['accommodation_occupancy', 'accommodation_id'],
        ['accommodation_ia_data', 'accommodation_id']
    ],
    venue: [
        ['r_venue_amenity', 'venue_id'],
        ['r_venue_feature', 'venue_id'],
        ['r_entity_tag', 'entity_id'],
        ['qr_codes', 'entity_id'],
        ['entity_view_monthly_rollups', 'entity_id'],
        ['venue_menu_sections', 'venue_id'],
        ['venue_menu_items', 'venue_id'],
        ['venue_daily_specials', 'venue_id'],
        ['venue_events', 'venue_id'],
        ['venue_reservation', 'venue_id'],
        ['venue_reservation_setting', 'venue_id'],
        ['venue_birthday_benefit', 'venue_id'],
        // HOS-2270: no FK, deleted by (entity_type, entity_id).
        ['owner_promotions', 'entity_id']
    ],
    experience: [
        ['r_experience_amenity', 'experience_id'],
        ['r_experience_feature', 'experience_id'],
        ['r_experience_destination', 'experience_id'],
        ['r_entity_tag', 'entity_id'],
        ['qr_codes', 'entity_id'],
        ['entity_view_monthly_rollups', 'entity_id'],
        ['experience_certificates', 'experience_id'],
        // HOS-2705: no FK, deleted by (entity_type, entity_id).
        ['owner_promotions', 'entity_id']
    ]
} as const;

async function createListing(
    tx: DrizzleClient,
    vertical: keyof typeof verticalTables,
    ownerId: string,
    destinationId: string
) {
    const base = {
        name: `PB12 ${crypto.randomUUID()}`,
        slug: `pb12-${crypto.randomUUID()}`,
        summary: 'summary',
        description: 'description',
        ownerId,
        destinationId
    };
    if (vertical === 'accommodation')
        return new AccommodationModel().create(
            { ...base, type: 'CABIN' } as Partial<Accommodation>,
            tx
        );
    if (vertical === 'venue')
        return new VenueModel().create(
            { ...base, type: 'RESTAURANT', businessLines: ['food'] } as Partial<Venue>,
            tx
        );
    return new ExperienceModel().create({ ...base, type: 'EXCURSION' } as Partial<Experience>, tx);
}

async function insertRow(
    tx: DrizzleClient,
    table: string,
    vertical: keyof typeof verticalTables,
    listingId: string,
    ownerId: string,
    amenityId: string,
    featureId: string,
    tagId: string
) {
    const entityType = {
        accommodation: EntityTypeEnum.ACCOMMODATION,
        venue: EntityTypeEnum.VENUE,
        experience: EntityTypeEnum.EXPERIENCE
    }[vertical];
    const sqlByTable: Record<string, ReturnType<typeof sql>> = {
        r_accommodation_amenity: sql`INSERT INTO r_accommodation_amenity (accommodation_id, amenity_id) VALUES (${listingId}, ${amenityId}) RETURNING accommodation_id AS id`,
        r_venue_amenity: sql`INSERT INTO r_venue_amenity (venue_id, amenity_id) VALUES (${listingId}, ${amenityId}) RETURNING venue_id AS id`,
        r_experience_amenity: sql`INSERT INTO r_experience_amenity (experience_id, amenity_id) VALUES (${listingId}, ${amenityId}) RETURNING experience_id AS id`,
        r_accommodation_feature: sql`INSERT INTO r_accommodation_feature (accommodation_id, feature_id) VALUES (${listingId}, ${featureId}) RETURNING accommodation_id AS id`,
        r_venue_feature: sql`INSERT INTO r_venue_feature (venue_id, feature_id) VALUES (${listingId}, ${featureId}) RETURNING venue_id AS id`,
        r_experience_feature: sql`INSERT INTO r_experience_feature (experience_id, feature_id) VALUES (${listingId}, ${featureId}) RETURNING experience_id AS id`,
        // HOS-2640: the trigger already mirrors the primary row; the upsert makes the fixture
        // independent of whether the extras carril ran.
        r_experience_destination: sql`INSERT INTO r_experience_destination (experience_id, destination_id, is_primary) SELECT id, destination_id, true FROM experiences WHERE id = ${listingId} ON CONFLICT (experience_id, destination_id) DO UPDATE SET is_primary = true RETURNING experience_id AS id`,
        r_entity_tag: sql`INSERT INTO r_entity_tag (tag_id, entity_id, entity_type, assigned_by_id) VALUES (${tagId}, ${listingId}, ${entityType}, ${ownerId}) RETURNING entity_id AS id`,
        qr_codes: sql`INSERT INTO qr_codes (slug, target_url, label, source, entity_type, entity_id, render_options) VALUES (${`pb12-${crypto.randomUUID()}`}, 'https://example.test', 'fixture', 'GENERATED', ${entityType}, ${listingId}, '{}'::jsonb) RETURNING id`,
        entity_view_monthly_rollups: sql`INSERT INTO entity_view_monthly_rollups (entity_type, entity_id, month, total, unique_visitors) VALUES (${entityType}, ${listingId}, '2026-10-01', 1, 1) RETURNING id`,
        // HOS-2270, HOS-2705: a venue or experience promotion hangs from the polymorphic pair only; an
        // accommodation one keeps the legacy column too (release N dual write).
        owner_promotions:
            vertical === 'venue' || vertical === 'experience'
                ? sql`INSERT INTO owner_promotions (slug, owner_id, entity_type, entity_id, title, discount_type, discount_value, valid_from) VALUES (${`pb12-${crypto.randomUUID()}`}, ${ownerId}, ${vertical}, ${listingId}, 'fixture', 'percentage', 10, now()) RETURNING id`
                : sql`INSERT INTO owner_promotions (slug, owner_id, accommodation_id, entity_type, entity_id, title, discount_type, discount_value, valid_from) VALUES (${`pb12-${crypto.randomUUID()}`}, ${ownerId}, ${listingId}, 'accommodation', ${listingId}, 'fixture', 'percentage', 10, now()) RETURNING id`,
        accommodation_external_listings: sql`INSERT INTO accommodation_external_listings (accommodation_id, platform, url) VALUES (${listingId}, 'GOOGLE', 'https://example.test') RETURNING id`,
        accommodation_external_reputation: sql`WITH source AS (INSERT INTO accommodation_external_listings (accommodation_id, platform, url) VALUES (${listingId}, 'GOOGLE', 'https://example.test/reputation') ON CONFLICT (accommodation_id, platform) WHERE deleted_at IS NULL DO UPDATE SET url = EXCLUDED.url RETURNING id) INSERT INTO accommodation_external_reputation (accommodation_id, platform, listing_id) SELECT ${listingId}, 'GOOGLE', id FROM source RETURNING id`,
        accommodation_occupancy: sql`INSERT INTO accommodation_occupancy (accommodation_id, date, source, created_by_id) VALUES (${listingId}, '2026-10-13', 'MANUAL', ${ownerId}) RETURNING id`,
        accommodation_ia_data: sql`INSERT INTO accommodation_ia_data (accommodation_id, title, content) VALUES (${listingId}, 'fixture', 'fixture') RETURNING id`,
        venue_menu_sections: sql`INSERT INTO venue_menu_sections (venue_id, name, display_order) VALUES (${listingId}, 'fixture', 0) RETURNING id`,
        venue_menu_items: sql`WITH section AS (INSERT INTO venue_menu_sections (venue_id, name, display_order) VALUES (${listingId}, 'fixture item section', 0) RETURNING id) INSERT INTO venue_menu_items (section_id, venue_id, name, display_order) SELECT id, ${listingId}, 'fixture', 0 FROM section RETURNING id`,
        venue_daily_specials: sql`INSERT INTO venue_daily_specials (venue_id, title, valid_from, valid_until, display_order) VALUES (${listingId}, 'fixture', '2026-10-13', '2026-10-13', 0) RETURNING id`,
        venue_events: sql`INSERT INTO venue_events (venue_id, title, recurrence, date, start_time, display_order) VALUES (${listingId}, 'fixture', 'once', '2026-10-13', '12:00', 0) RETURNING id`,
        // HOS-2275: a reservation carries a guest's PII and goes with the content.
        venue_reservation: sql`INSERT INTO venue_reservation (venue_id, user_id, kind, reservation_date, reservation_time, party_size, contact_name, contact_phone, short_code, requested_at, expires_at) VALUES (${listingId}, ${ownerId}, 'TABLE', '2026-10-13', '21:00', 2, 'fixture', '+5493442123456', ${crypto.randomUUID().replaceAll('-', '').slice(0, 8)}, '2026-10-12T10:00:00Z', '2026-10-13T10:00:00Z') RETURNING id`,
        venue_reservation_setting: sql`INSERT INTO venue_reservation_setting (venue_id, total_capacity) VALUES (${listingId}, 40) RETURNING id`,
        // HOS-2278: the benefit hangs from the venue; the reservations above reference it, so it is deleted after them.
        venue_birthday_benefit: sql`INSERT INTO venue_birthday_benefit (venue_id, title_i18n, description_i18n) VALUES (${listingId}, '{"es":"fixture","en":"","pt":""}'::jsonb, '{"es":"fixture","en":"","pt":""}'::jsonb) RETURNING id`,
        experience_certificates: sql`INSERT INTO experience_certificates (experience_id, recipient_name, completed_at) VALUES (${listingId}, 'fixture', '2026-10-12') RETURNING id`
    };
    const result = await tx.execute(sqlByTable[table]!);
    return String(result.rows[0]?.id);
}

describe('TEST:V6:13 PB12 purge rows by vertical', () => {
    it('deletes every pending row for the purged listing, preserves same-owner witnesses and trial', async () => {
        await withTestTransaction(async (tx) => {
            const owner = testData.user();
            const destination = testData.destination();
            await tx.insert(users).values(owner);
            await tx.insert(destinations).values(destination);
            const [amenity] = await tx
                .insert(amenities)
                .values({ slug: `pb12-${crypto.randomUUID()}`, type: 'GENERAL_APPLIANCES' })
                .returning({ id: amenities.id });
            const [feature] = await tx
                .insert(features)
                .values({ slug: `pb12-${crypto.randomUUID()}`, category: 'LOCATION' })
                .returning({ id: features.id });
            const [tag] = await tx
                .insert(tags)
                .values({ name: `pb12-${crypto.randomUUID()}`, type: 'SYSTEM', color: 'BLUE' })
                .returning({ id: tags.id });
            const trialPseudonym = crypto
                .randomUUID()
                .replaceAll('-', '')
                .padEnd(64, '0')
                .slice(0, 64);
            const trialResult = await tx.execute(
                sql<{
                    id: string;
                    status: string;
                    started_at: Date | null;
                    ends_at: Date | null;
                }>`INSERT INTO trial (user_id, vertical, status, email_pseudonym) VALUES (${owner.id}, 'accommodation', 'TRIAL_CONVERTED', ${trialPseudonym}) RETURNING id, status, started_at, ends_at`
            );
            const trial = trialResult.rows[0]!;
            const trialCountBefore = await tx.execute(
                sql<{
                    count: number;
                }>`SELECT count(*)::int AS count FROM trial WHERE user_id = ${owner.id}`
            );
            expect(trialCountBefore.rows[0]?.count).toBe(1);
            for (const vertical of Object.keys(verticalTables) as (keyof typeof verticalTables)[]) {
                const listing = await createListing(tx, vertical, owner.id, destination.id);
                const witness = await createListing(tx, vertical, owner.id, destination.id);
                const rows = verticalTables[vertical];
                for (const [table] of rows) {
                    const ownId = await insertRow(
                        tx,
                        table,
                        vertical,
                        listing.id,
                        owner.id,
                        amenity!.id,
                        feature!.id,
                        tag!.id
                    );
                    const witnessId = await insertRow(
                        tx,
                        table,
                        vertical,
                        witness.id,
                        owner.id,
                        amenity!.id,
                        feature!.id,
                        tag!.id
                    );
                    await listingPurgeModel.purgeListingContent({
                        tx,
                        vertical,
                        listingId: listing.id,
                        at: new Date('2026-10-12T12:00:00.000Z')
                    });
                    const keyColumn = table.startsWith('r_')
                        ? rows.find(([name]) => name === table)?.[1]
                        : 'id';
                    const own = await tx.execute(
                        sql`SELECT 1 FROM ${sql.identifier(table)} WHERE ${sql.identifier(keyColumn!)} = ${ownId}`
                    );
                    const other = await tx.execute(
                        sql`SELECT 1 FROM ${sql.identifier(table)} WHERE ${sql.identifier(keyColumn!)} = ${witnessId}`
                    );
                    expect(own.rows, `${vertical}.${table} own row`).toHaveLength(0);
                    expect(other.rows, `${vertical}.${table} witness row`).toHaveLength(1);
                }
            }
            const after = await tx.execute(
                sql`SELECT id, status, started_at, ends_at FROM trial WHERE id = ${trial.id}`
            );
            expect(after.rows).toEqual([
                {
                    id: trial.id,
                    status: trial.status,
                    started_at: trial.started_at,
                    ends_at: trial.ends_at
                }
            ]);
            const trialCountAfter = await tx.execute(
                sql<{
                    count: number;
                }>`SELECT count(*)::int AS count FROM trial WHERE user_id = ${owner.id}`
            );
            expect(trialCountAfter.rows[0]?.count).toBe(trialCountBefore.rows[0]?.count);
            expect(await tx.select().from(trials).where(eq(trials.id, trial.id))).toHaveLength(1);
        });
    });
});
