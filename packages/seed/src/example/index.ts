import { describeError } from '../utils/errorSerialization.js';
import { STATUS_ICONS } from '../utils/icons.js';
import { logger } from '../utils/logger.js';
import type { SeedContext } from '../utils/seedContext.js';
import { summaryTracker } from '../utils/summaryTracker.js';
import { seedAccommodationExternalListings } from './accommodationExternalListings.seed.js';
import { seedAccommodationExternalReputation } from './accommodationExternalReputation.seed.js';
import { seedAccommodationReviews } from './accommodationReviews.seed.js';
import { seedAccommodations } from './accommodations.seed.js';
import { seedBillingCatalog } from './billingCatalog.seed.js';
import { seedBookmarks } from './bookmarks.seed.js';
import { seedDestinationReviews } from './destinationReviews.seed.js';
import { seedEntityTagAssignments } from './entityTagAssignments.seed.js';
import { seedEventLocations } from './eventLocations.seed.js';
import { seedEventOrganizers } from './eventOrganizers.seed.js';
import { seedEvents } from './events.seed.js';
import { seedExperienceReviews } from './experienceReviews.seed.js';
import { seedExperiences } from './experiences.seed.js';
import { seedHostTrades } from './hostTrades.seed.js';
import { seedPartners } from './partners.seed.js';
import { seedPostSponsors } from './postSponsors.seed.js';
import { seedPostSponsorships } from './postSponsorships.seed.js';
import { seedPosts } from './posts.seed.js';
import { seedPostTagAssignments } from './postTagAssignments.seed.js';
import { seedTagRelations } from './tagRelations.seed.js';
import { seedTags } from './tags.seed.js';
// NOTE: SPEC-143 test users moved to a separate `--test-users` seed group
// (packages/seed/src/test-users/) so they never run against staging/prod
// when only `--example` is requested.
import { seedUserBookmarkCollections } from './userBookmarkCollections.seed.js';
import { seedUsers } from './users.seed.js';
import { seedUserTags } from './userTags.seed.js';
import { seedVenues } from './venues.seed.js';

/**
 * Executes all example seeds in the correct order.
 *
 * Example seeds contain sample data that demonstrates the application's
 * functionality and provides realistic test data. This includes:
 * - Users (additional to required users)
 * - Accommodations with amenities and features
 * - Events with organizers and locations
 * - Posts with sponsors and sponsorships
 * - Partners (brand/business directory — SPEC-271)
 * - Reviews for accommodations and destinations
 * - Bookmarks and tags
 *
 * The seeds are executed in a specific order to ensure that:
 * - Dependencies are available before they're needed
 * - Actor context is properly managed for different entity types
 * - ID mappings are established for relationship building
 * - Tag relations are created after all entities exist
 *
 * @param context - Seed context with configuration and utilities
 * @returns Promise that resolves when all example seeds are complete
 *
 * @example
 * ```typescript
 * await runExampleSeeds(seedContext);
 * // Executes in order:
 * // 1. Users
 * // 2. Accommodations (with amenities/features)
 * // 3. Event organizers and locations
 * // 4. Events
 * // 5. Posts (with sponsors/sponsorships)
 * // 6. Partners (brand/business directory)
 * // 7. Reviews
 * // 8. Host trades
 * // 9. Experiences (experience listings — SPEC-240)
 * // 10. Bookmarks and tags
 * // 11. Tag relations (connecting tags to entities)
 * ```
 *
 * @throws {Error} When seeding fails and continueOnError is false
 */
export async function runExampleSeeds(context: SeedContext): Promise<void> {
    logger.info(`${STATUS_ICONS.Seed} Initializing example data load...\n`);

    try {
        await seedBillingCatalog();
        // Accommodations modified the actor to set the owner id as actor,
        // so we save the old actor and restore it after the seed
        const oldContextActor = context.actor;

        await seedUsers(context);
        await seedAccommodations(context);
        context.actor = oldContextActor;
        await seedEventOrganizers(context);
        await seedEventLocations(context);
        await seedEvents(context);
        context.actor = oldContextActor;
        await seedPosts(context);
        context.actor = oldContextActor;
        await seedPostSponsors(context);
        await seedPostSponsorships(context);
        // SPEC-271 — partner brand/business directory (public /partners landing)
        await seedPartners(context);
        await seedDestinationReviews(context);
        await seedAccommodationReviews(context);
        await seedAccommodationExternalListings();
        await seedAccommodationExternalReputation();
        await seedHostTrades(context);
        context.actor = oldContextActor;
        // SPEC-239 — venue listings
        await seedVenues(context);
        // SPEC-240 T-014 — experience listing seed data
        await seedExperiences(context);
        // HOS-3053 — demo reviews of the example experiences
        await seedExperienceReviews(context);
        context.actor = oldContextActor;
        await seedUserBookmarkCollections(context);
        await seedBookmarks(context);
        context.actor = oldContextActor;
        await seedTags(context);
        await seedTagRelations(context);

        // E-1: USER tags for HOST / EDITOR / ADMIN test users
        await seedUserTags();

        // E-2: PostTag assignments for test posts
        await seedPostTagAssignments();

        // E-3: Entity-tag assignments per actor (HOST, EDITOR, ADMIN)
        await seedEntityTagAssignments();

        logger.success({ msg: `${STATUS_ICONS.Success} Example data load completed.` });
    } catch (error) {
        logger.error(`${STATUS_ICONS.Error} Example data load interrupted`);
        logger.error(`   Error: ${describeError(error).message}`);

        // If we shouldn't continue on error, re-throw the exception
        if (!context.continueOnError) {
            throw error;
        }
    } finally {
        // Always show summary, regardless of errors
        summaryTracker.print();
    }
}
