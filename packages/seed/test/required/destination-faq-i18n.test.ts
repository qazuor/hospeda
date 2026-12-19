import { describe, expect, it, vi } from 'vitest';

const destinationFaqModels = vi.hoisted(() => {
    const rows: Record<string, unknown>[] = [];

    class FakeDestinationFaqModel {
        async create(row: Record<string, unknown>): Promise<Record<string, unknown>> {
            rows.push(row);
            return row;
        }
    }

    return { rows, FakeDestinationFaqModel };
});

// Mock the source module loaded by the seeder, not the dist resolved by this test.
vi.mock('../../../db/src/index.ts', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    DestinationFaqModel: destinationFaqModels.FakeDestinationFaqModel
}));

import ceibasFixture from '../../src/data/destination/022-destination-ceibas.json';
import {
    getDestinationFixtureId,
    postProcessDestinationFaqs
} from '../../src/required/destinations.seed.js';
import type { SeedContext } from '../../src/utils/seedContext.js';

describe('destination baseline FAQ i18n persistence (HOS-3097)', () => {
    it('passes fixture questionI18n and answerI18n to DestinationFaqModel.create', async () => {
        const firstFaq = ceibasFixture.faqs[0];
        if (!firstFaq?.questionI18n || !firstFaq.answerI18n) {
            throw new Error('Ceibas baseline FAQ must contain both i18n fields');
        }
        destinationFaqModels.rows.length = 0;

        await postProcessDestinationFaqs(
            { data: { id: getDestinationFixtureId(ceibasFixture) } },
            ceibasFixture,
            { continueOnError: false, actor: { id: 'actor-1' } } as SeedContext
        );

        expect(destinationFaqModels.rows).toHaveLength(ceibasFixture.faqs.length);
        expect(destinationFaqModels.rows[0]).toMatchObject({
            question: firstFaq.question,
            answer: firstFaq.answer,
            questionI18n: firstFaq.questionI18n,
            answerI18n: firstFaq.answerI18n
        });
    });
});
