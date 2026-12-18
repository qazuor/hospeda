/**
 * HOS-3150 -- every destination fixture fits the schema the public API parses it with.
 *
 * The API drops a destination from `/public/destinations` when a field breaks a
 * `@repo/schemas` bound (a 161-character `seo.description` did exactly that and broke
 * the dynamic sitemap). The bounds are read from the real schemas, never restated here.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DestinationFaqSchema, DestinationSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';

const DESTINATION_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../src/data/destination');

/** The fixture text fields the API validates on a destination. */
const DestinationTextSchema = DestinationSchema.pick({
    summary: true,
    description: true,
    seo: true
});

/** The fixture text fields the API validates on a destination FAQ. */
const DestinationFaqTextSchema = DestinationFaqSchema.pick({ question: true, answer: true });

interface DestinationFixture {
    readonly summary: unknown;
    readonly description: unknown;
    readonly seo?: unknown;
    readonly faqs?: ReadonlyArray<{ readonly question: unknown; readonly answer: unknown }>;
}

const fixtures = readdirSync(DESTINATION_DIR)
    .filter((file) => file.endsWith('.json'))
    .map(
        (file) =>
            [
                file,
                JSON.parse(readFileSync(join(DESTINATION_DIR, file), 'utf-8')) as DestinationFixture
            ] as const
    );

describe('destination fixtures respect the @repo/schemas limits', () => {
    it('reads every destination fixture', () => {
        // Assert
        expect(fixtures.length).toBeGreaterThan(0);
    });

    it.each(
        fixtures
    )('%s: summary, description and seo pass DestinationSchema', (_file, fixture) => {
        // Act
        const result = DestinationTextSchema.safeParse({
            summary: fixture.summary,
            description: fixture.description,
            seo: fixture.seo
        });

        // Assert
        expect(result.error?.issues ?? []).toEqual([]);
    });

    it.each(fixtures)('%s: every FAQ passes DestinationFaqSchema', (_file, fixture) => {
        // Act
        const issues = (fixture.faqs ?? []).flatMap((faq, index) =>
            (
                DestinationFaqTextSchema.safeParse({ question: faq.question, answer: faq.answer })
                    .error?.issues ?? []
            ).map((issue) => ({ index, ...issue }))
        );

        // Assert
        expect(issues).toEqual([]);
    });
});
