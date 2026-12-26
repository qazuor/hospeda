/**
 * experienceReviews.seed.ts — demo reviews of the example experience listings
 * (HOS-3053).
 *
 * Experiences have no JSON fixture folder (their listings are inline in
 * `experiences.seed.ts`), so their demo reviews are inline too. Each entry is
 * inserted with a deterministic UUIDv5 id derived from the experience slug and
 * the reviewer's seed id (same keying as `getVenueReviewFixtureId`; the
 * `(userId, experienceId)` pair is the table's UNIQUE constraint), so a
 * re-run is idempotent (`ON CONFLICT DO NOTHING`).
 *
 * Demo-only synthetic `example` data: exempt from the seed dual-write rule. It
 * exists so the review averages, the owner reply flow (HOS-2707) and the
 * moderation queue can be exercised locally: most reviews are APPROVED (an
 * owner can answer them), one is PENDING (waits for a moderator). No reply is
 * seeded, so the reply flow starts from nothing.
 *
 * Like the venue reviews, this inserts directly and does not recompute the
 * listing's denormalized rating.
 */

import { experienceReviews, getDb } from '@repo/db';
import { deterministicFixtureId } from '../utils/deterministicFixtureId.js';
import { STATUS_ICONS } from '../utils/icons.js';
import { logger } from '../utils/logger.js';
import type { SeedContext } from '../utils/seedContext.js';

/** One demo review of an example experience. */
interface ExperienceReviewFixture {
    /** Slug of the reviewed experience (key into the `experiences` id mapper). */
    readonly experienceSlug: string;
    /** Seed id of the reviewer, as listed in `manifest-example.json`. */
    readonly userSeedId: string;
    readonly title: string;
    readonly content: string;
    readonly rating: {
        readonly guide: number;
        readonly organization: number;
        readonly safety: number;
        readonly value: number;
    };
    readonly averageRating: number;
    readonly overallRating: number;
    readonly moderationState: 'APPROVED' | 'PENDING';
}

/**
 * Derives the deterministic UUIDv5 id of an example experience review.
 *
 * @param input - RO-RO input with the experience slug and the reviewer's seed id
 * @returns Stable UUIDv5 derived from the review's composite seed-key
 */
export const getExperienceReviewFixtureId = (input: {
    experienceSlug: string;
    reviewerSeedId: string;
}): string =>
    deterministicFixtureId({
        seedKey: `experienceReview:${input.experienceSlug}:${input.reviewerSeedId}`
    });

/** The demo reviews. Only PUBLISHED example experiences carry them. */
export const EXPERIENCE_REVIEW_FIXTURES: readonly ExperienceReviewFixture[] = [
    {
        experienceSlug: 'excursion-rio-uruguay-concepcion',
        userSeedId: '004-user-ana-rodríguez',
        title: 'Una salida por el río inolvidable',
        content:
            'El guía conocía cada rincón de la costa y nos contó la historia de la zona. Salimos puntuales, el grupo era chico y pudimos sacar muchas fotos. Se la recomiendo a toda la familia.',
        rating: { guide: 5, organization: 5, safety: 4, value: 5 },
        averageRating: 4.75,
        overallRating: 4.75,
        moderationState: 'APPROVED'
    },
    {
        experienceSlug: 'excursion-rio-uruguay-concepcion',
        userSeedId: '005-user-miguel-torres',
        title: 'Muy buena, pero llevá abrigo',
        content:
            'La excursión es excelente y el precio es justo. A la mañana temprano hace frío arriba del bote, así que conviene llevar campera. El equipo fue muy amable con los chicos.',
        rating: { guide: 5, organization: 4, safety: 4, value: 4 },
        averageRating: 4.25,
        overallRating: 4.25,
        moderationState: 'APPROVED'
    },
    {
        experienceSlug: 'alquiler-kayak-colon-termas',
        userSeedId: '006-user-laura-vega',
        title: 'Remar al atardecer, un plan perfecto',
        content:
            'Nos explicaron todo antes de salir y el equipo estaba en muy buen estado. El atardecer desde el agua es una maravilla. Volveríamos sin dudarlo.',
        rating: { guide: 5, organization: 5, safety: 4, value: 4 },
        averageRating: 4.5,
        overallRating: 4.5,
        moderationState: 'APPROVED'
    },
    {
        experienceSlug: 'alquiler-kayak-colon-termas',
        userSeedId: '008-user-lucas-fernandez',
        title: 'Reseña pendiente de moderación',
        content:
            'Reseña de ejemplo que todavía espera la revisión de un moderador, para probar el flujo de moderación desde el panel de administración.',
        rating: { guide: 4, organization: 4, safety: 4, value: 4 },
        averageRating: 4,
        overallRating: 4,
        moderationState: 'PENDING'
    },
    {
        experienceSlug: 'guia-turistica-gualeguaychu-carnaval',
        userSeedId: '009-user-sofia-morales',
        title: 'El carnaval contado por quien lo vive',
        content:
            'Recorrimos los talleres y escuchamos anécdotas que no están en ninguna guía. Una experiencia muy completa para entender la cultura del carnaval.',
        rating: { guide: 5, organization: 5, safety: 4, value: 4 },
        averageRating: 4.5,
        overallRating: 4.5,
        moderationState: 'APPROVED'
    }
];

/**
 * Inserts the demo experience reviews. Must run after `seedExperiences` (it
 * resolves each listing through the `experiences` id mapper) and after the
 * users seed. A fixture whose listing or reviewer cannot be resolved is skipped
 * with a warning, never a failure.
 *
 * @param context - Seed context (id mapper and actor)
 */
export async function seedExperienceReviews(context: SeedContext): Promise<void> {
    const db = getDb();
    let inserted = 0;

    for (const review of EXPERIENCE_REVIEW_FIXTURES) {
        const experienceId = context.idMapper.getRealId('experiences', review.experienceSlug);
        const userId = context.idMapper.getMappedUserId(review.userSeedId);
        if (!experienceId || !userId) {
            logger.warn(
                `  ${STATUS_ICONS.Warning} Experience review "${review.title}": could not resolve ${experienceId ? 'user' : 'experience'} — skipping`
            );
            continue;
        }

        await db
            .insert(experienceReviews)
            .values({
                id: getExperienceReviewFixtureId({
                    experienceSlug: review.experienceSlug,
                    reviewerSeedId: review.userSeedId
                }),
                experienceId,
                userId,
                title: review.title,
                content: review.content,
                rating: review.rating,
                averageRating: review.averageRating,
                overallRating: review.overallRating,
                lifecycleState: 'ACTIVE',
                moderationState: review.moderationState,
                createdById: context.actor?.id ?? null,
                updatedById: context.actor?.id ?? null
            })
            .onConflictDoNothing();
        inserted++;
    }

    logger.success({
        msg: `[experience-reviews] Done — processed=${inserted} of ${EXPERIENCE_REVIEW_FIXTURES.length}`
    });
}
