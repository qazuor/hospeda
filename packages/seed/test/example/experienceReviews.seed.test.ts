/**
 * HOS-3053: the demo experience reviews. Pure checks over the fixtures: every
 * review points at a seeded experience and a seeded reviewer, ids are stable,
 * the averages are the mean of the dimensions, and the set includes both a
 * public review (an owner can answer it) and one waiting for moderation.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
    EXPERIENCE_REVIEW_FIXTURES,
    getExperienceReviewFixtureId
} from '../../src/example/experienceReviews.seed.js';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '../../src');
const experiencesSource = readFileSync(join(SRC, 'example/experiences.seed.ts'), 'utf8');
const manifest = JSON.parse(readFileSync(join(SRC, 'manifest-example.json'), 'utf8')) as {
    users: string[];
};

describe('experience review fixtures', () => {
    it('review only experiences the example seed creates', () => {
        for (const review of EXPERIENCE_REVIEW_FIXTURES) {
            expect(experiencesSource).toContain(`slug: '${review.experienceSlug}'`);
        }
    });

    it('are written by users the example seed creates', () => {
        for (const review of EXPERIENCE_REVIEW_FIXTURES) {
            expect(manifest.users).toContain(`${review.userSeedId}.json`);
        }
    });

    it('have an average equal to the mean of their dimensions', () => {
        for (const { rating, averageRating } of EXPERIENCE_REVIEW_FIXTURES) {
            const values = Object.values(rating);
            const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
            expect(averageRating).toBeCloseTo(mean, 2);
        }
    });

    it('keep one review per (reviewer, experience) pair, the table UNIQUE constraint', () => {
        const pairs = EXPERIENCE_REVIEW_FIXTURES.map((r) => `${r.experienceSlug}|${r.userSeedId}`);
        expect(new Set(pairs).size).toBe(pairs.length);
    });

    it('offer both an answerable (APPROVED) and a pending review', () => {
        const states = new Set(EXPERIENCE_REVIEW_FIXTURES.map((r) => r.moderationState));
        expect(states).toEqual(new Set(['APPROVED', 'PENDING']));
    });

    it('derive the same UUID on every call and a different one per review', () => {
        const [first, second] = EXPERIENCE_REVIEW_FIXTURES;
        const idOf = (r: NonNullable<typeof first>) =>
            getExperienceReviewFixtureId({
                experienceSlug: r.experienceSlug,
                reviewerSeedId: r.userSeedId
            });
        expect(idOf(first as NonNullable<typeof first>)).toBe(
            idOf(first as NonNullable<typeof first>)
        );
        expect(idOf(first as NonNullable<typeof first>)).not.toBe(
            idOf(second as NonNullable<typeof second>)
        );
        expect(idOf(first as NonNullable<typeof first>)).toMatch(/^[0-9a-f-]{36}$/);
    });
});
