/**
 * Undoes the Spanish source corrections that 0239 (HOS-3097, owner review R2) applies
 * on top of the destination baseline.
 *
 * Earlier migrations (0232, 0235, 0237, ...) assert parity between what THEY write and
 * the baseline fixtures. Since 0239 rewords some of that Spanish afterwards, their parity
 * is with the baseline as it stood before 0239, which this helper reconstructs from the
 * frozen correction list. A field is reverted only when it still holds 0239's text.
 */
import {
    sourceCorrections,
    translationPayload
} from '../../../src/data-migrations/0239-hos-3097-translations';

const correctedFields = new Map(
    sourceCorrections
        // HOS-3151 entries record the text before 0240, not a 0239 rewording of the baseline.
        .filter(({ kind, cause }) => kind === 'destination' && cause === 'owner-review-r2')
        .map(({ slug, field, previousEs }) => [`${slug}:${field}`, previousEs])
);

const currentEsByKey = new Map(
    translationPayload.destinations.flatMap((item) => [
        [`${item.slug}:summary`, item.summary.es] as const,
        [`${item.slug}:description`, item.description.es] as const,
        ...item.faqs.flatMap((faq) => [
            [`${item.slug}:faqs[${faq.index}].question`, faq.question.es] as const,
            [`${item.slug}:faqs[${faq.index}].answer`, faq.answer.es] as const
        ])
    ])
);

/**
 * Returns the Spanish a destination field held before 0239's R2 correction.
 *
 * @param input.slug - Destination slug.
 * @param input.field - `summary`, `description` or `faqs[N].question|answer`.
 * @param input.text - Current baseline text.
 * @returns The previous text when `text` is 0239's corrected text, otherwise `text`.
 */
export function beforeHos3097Correction({
    slug,
    field,
    text
}: {
    readonly slug: string;
    readonly field: string;
    readonly text: string;
}): string {
    const key = `${slug}:${field}`;
    const previous = correctedFields.get(key);
    return previous !== undefined && currentEsByKey.get(key) === text ? previous : text;
}

interface CorrectableFixture {
    readonly slug: string;
    readonly summary: string;
    readonly description: string;
    readonly faqs?: ReadonlyArray<{ readonly question: string; readonly answer: string }>;
}

/**
 * Returns a copy of a destination fixture with every 0239 R2 Spanish correction undone.
 *
 * @param fixture - Destination baseline fixture.
 * @returns The fixture text as it stood before 0239.
 */
export function fixtureBeforeHos3097<T extends CorrectableFixture>(fixture: T): T {
    const { slug } = fixture;
    return {
        ...fixture,
        summary: beforeHos3097Correction({ slug, field: 'summary', text: fixture.summary }),
        description: beforeHos3097Correction({
            slug,
            field: 'description',
            text: fixture.description
        }),
        ...(fixture.faqs
            ? {
                  faqs: fixture.faqs.map((faq, index) => ({
                      ...faq,
                      question: beforeHos3097Correction({
                          slug,
                          field: `faqs[${index}].question`,
                          text: faq.question
                      }),
                      answer: beforeHos3097Correction({
                          slug,
                          field: `faqs[${index}].answer`,
                          text: faq.answer
                      })
                  }))
              }
            : {})
    };
}
