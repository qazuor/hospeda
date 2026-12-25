/**
 * Undoes 0250 (HOS-3088) on a baseline destination fixture's `seo`, so the tests of earlier
 * migrations keep asserting the baseline they produced. 0250 rewrote Larroque's Spanish
 * override after 0239 and 0247 froze it; the value those migrations left is the last
 * `previous` entry of each correction.
 */
import { serpSeoCorrections } from '../../../src/data-migrations/0250-hos-3088-serp-curated';

/**
 * Returns the destination fixture's `seo` as it stood before 0250.
 *
 * @param input.seedKey - Destination fixture seed key.
 * @param input.seo - The fixture's current `seo` object.
 * @returns A copy with every 0250 rewrite reverted (the same values when 0250 did not touch it).
 */
export function seoBefore0250({
    seedKey,
    seo
}: {
    readonly seedKey: string;
    readonly seo: Readonly<Record<string, unknown>>;
}): Readonly<Record<string, unknown>> {
    const reverted: Record<string, unknown> = { ...seo };
    for (const correction of serpSeoCorrections) {
        if (correction.kind !== 'destination' || correction.key !== seedKey) continue;
        if (reverted[correction.field] !== correction.next) continue;
        reverted[correction.field] = correction.previous.at(-1);
    }
    return reverted;
}
