import { BaseFaqPublicSchema } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import argentina from '../../src/data/destination/100-destination-argentina.json';
import litoral from '../../src/data/destination/101-destination-litoral.json';
import entreRios from '../../src/data/destination/102-destination-entre-rios.json';
import departamentoUruguay from '../../src/data/destination/103-destination-departamento-uruguay.json';
import { destinationFaqBackfill } from '../../src/data-migrations/0227-hos-3087-destination-faqs';
import manifest from '../../src/manifest-required.json';

describe('HOS-3087 destination FAQ baseline and backfill', () => {
    it.each([
        argentina,
        litoral,
        entreRios,
        departamentoUruguay
    ])('seeds the same four valid FAQs in both paths for $slug', (fixture) => {
        const entry = destinationFaqBackfill.find(({ seedKey }) => seedKey === fixture.id);
        const backfillFaqs = entry?.faqs.map(([question, answer, category]) => ({
            question,
            answer,
            category
        }));

        expect(manifest.destinations).toContain(`${fixture.id}.json`);
        expect(entry?.slug).toBe(fixture.slug);
        expect(fixture.faqs).toHaveLength(4);
        expect(new Set(fixture.faqs.map(({ question }) => question)).size).toBe(4);
        expect(backfillFaqs).toEqual(fixture.faqs);
        for (const faq of fixture.faqs) {
            expect(
                BaseFaqPublicSchema.pick({ question: true, answer: true }).safeParse(faq).success
            ).toBe(true);
        }
    });
});
