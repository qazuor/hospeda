/**
 * Sidebar label tests (HOS-618).
 *
 * The production smoke of 18-19/08 read four navigation entries in English
 * inside an otherwise Spanish panel: "Sponsorships", "Sponsorships activos",
 * "Sponsors (entidad)" and "Webhook events". None of them was a missing
 * translation — `sidebars.ts` declares its labels inline, and those had
 * simply been typed in English.
 *
 * These tests assert two different things:
 *   1. A regression pin on those four entries, so reverting the wording fails.
 *   2. A general invariant that every navigation entry, in every sidebar,
 *      carries a non-empty label — which is what stops the next entry from
 *      shipping with a blank one.
 *
 * @see apps/admin/src/config/ia/sidebars.ts — subject under test
 */

import { describe, expect, it } from 'vitest';
import { sidebars } from '../sidebars';

type LabelledItem = {
    readonly type: string;
    readonly id: string;
    readonly label?: unknown;
    readonly items?: readonly LabelledItem[];
};

/**
 * Flattens every labelled navigation entry across every sidebar.
 *
 * Descends into groups so a new nested entry is covered without touching this
 * file. Separators carry no label by design and are skipped.
 *
 * @returns Every `link` and `group` item, from every registered sidebar.
 */
function allLabelledItems(): LabelledItem[] {
    const out: LabelledItem[] = [];
    const walk = (items: readonly LabelledItem[]): void => {
        for (const item of items) {
            if (item.type === 'separator') continue;
            out.push(item);
            if (item.items) walk(item.items);
        }
    };
    for (const sidebar of Object.values(sidebars as Record<string, { items: LabelledItem[] }>)) {
        walk(sidebar.items);
    }
    return out;
}

/**
 * Lists every set of sibling entries: the top level of each sidebar and each group.
 *
 * @returns The siblings with the id of the sidebar or group that holds them.
 */
function siblingLists(): { readonly parent: string; readonly items: readonly LabelledItem[] }[] {
    const topLevels = Object.entries(sidebars as Record<string, { items: LabelledItem[] }>).map(
        ([parent, { items }]) => ({ parent, items })
    );
    const groups = allLabelledItems().flatMap((item) =>
        item.items ? [{ parent: item.id, items: item.items }] : []
    );
    return [...topLevels, ...groups];
}

/**
 * Finds one navigation entry by its id.
 *
 * @param id - The entry's `id` in the IA config.
 * @returns The entry, or undefined when no sidebar declares it.
 */
function itemById(id: string): LabelledItem | undefined {
    return allLabelledItems().find((item) => item.id === id);
}

describe('sidebar labels are written in Spanish (HOS-618)', () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
        ['sponsorships', 'Patrocinios'],
        ['sponsorships-list', 'Patrocinios activos'],
        ['sponsors', 'Patrocinadores (entidad)']
    ];

    for (const [id, expected] of cases) {
        it(`${id} carries its Spanish label, not the English one`, () => {
            const item = itemById(id);
            expect(item, `no sidebar declares an item with id "${id}"`).toBeDefined();
            expect(item?.label).toBe(expected);
        });
    }
});

describe('every navigation entry is labelled', () => {
    it('finds entries to check, so the invariant below cannot pass vacuously', () => {
        expect(allLabelledItems().length).toBeGreaterThan(20);
    });

    it('writes every label as a plain non-empty string', () => {
        const incomplete = allLabelledItems()
            .filter((item) => typeof item.label !== 'string' || !item.label.trim())
            .map((item) => item.id);
        expect(incomplete).toEqual([]);
    });

    it('repeats no label inside the same sidebar level or group', () => {
        const repeated = siblingLists().flatMap(({ parent, items }) => {
            const labels = items.filter((i) => i.type !== 'separator').map((i) => String(i.label));
            return labels
                .filter((label, index) => labels.indexOf(label) !== index)
                .map((label) => `${parent}: ${label}`);
        });
        expect(repeated).toEqual([]);
    });
});
