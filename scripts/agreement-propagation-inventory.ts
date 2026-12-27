/**
 * @file agreement-propagation-inventory.ts
 * @description The checked-in decisions of `check-agreement-propagation-coverage` (HOS-3594):
 * their shape and their loader. The data is `scripts/guards/agreement-propagation-inventory.json`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

/** Where the inventory lives, relative to the repository root. */
export const INVENTORY_PATH = 'scripts/guards/agreement-propagation-inventory.json';

/** The closed decision list for a write of `status` or `service_ends_at`. */
export const WRITER_DECISIONS = [
    /** The children follow in the same act: the guard checks the call. */
    'PROPAGATES',
    /** An agreement row can reach the act and is turned away. */
    'REFUSES',
    /** The written row can never be a payer, or its propagation awaits a later phase. */
    'INVENTORIED',
    /** Writes children on purpose, outside a payer transition (repair acts and checks). */
    'REALIGNS_CHILDREN'
] as const;

/** The closed decision list for a class-filtered selector (spec, propagation rule 5). */
export const SELECTOR_DECISIONS = [
    'EXCLUDES_CHILDREN',
    'ADMITS_PAYER',
    'PER_USER_VERTICAL_READ',
    'EXCLUDES_PAYER_BY_VERTICAL',
    'UNREACHABLE_IN_V1'
] as const;

/** Code that must still be there for the reason to hold; `file` defaults to the site's own. */
const evidenceSchema = z.strictObject({
    file: z.string().min(1).optional(),
    symbol: z.string().min(1).optional(),
    code: z.string().min(1)
});

const siteShape = {
    file: z.string().min(1),
    symbol: z.string().min(1),
    /** How many sites the function holds: one more needs a new look at the decision. */
    sites: z.number().int().positive(),
    reason: z.string().trim().min(1),
    evidence: z.array(evidenceSchema).optional(),
    /** The later phase that writes the decided behaviour. Until then the code does not have it. */
    awaits: z.string().min(1).optional()
};

const inventorySchema = z.strictObject({
    /** Helpers that call the propagation for their caller, as `file` and `symbol`. */
    propagators: z.array(z.strictObject({ file: z.string().min(1), symbol: z.string().min(1) })),
    writers: z.array(
        z.strictObject({
            ...siteShape,
            decision: z.enum(WRITER_DECISIONS),
            /** A `REFUSES` writer whose own function turns the row away, whoever calls it. */
            refusesItself: z.literal(true).optional(),
            /**
             * The closed list of callers a writer relies on when the condition is theirs, each with
             * the code that proves it. A new caller fails until somebody looks at it.
             */
            callers: z
                .array(
                    z.strictObject({
                        file: z.string().min(1),
                        symbol: z.string().min(1),
                        code: z.string().min(1)
                    })
                )
                .min(1)
                .optional(),
            /** Callers of a writer that leaves the propagation to them, and do not propagate. */
            callersWithoutPayer: z
                .array(
                    z.strictObject({
                        file: z.string().min(1),
                        symbol: z.string().min(1),
                        reason: z.string().trim().min(1)
                    })
                )
                .optional()
        })
    ),
    selectors: z.array(z.strictObject({ ...siteShape, decision: z.enum(SELECTOR_DECISIONS) }))
});

/** The checked-in inventory. */
export type Inventory = z.infer<typeof inventorySchema>;
/** One declared write. */
export type WriterEntry = Inventory['writers'][number];
/** One declared selector. */
export type SelectorEntry = Inventory['selectors'][number];
/** A piece of code a reason rests on. */
export type Evidence = z.infer<typeof evidenceSchema>;

/**
 * Validates an inventory and the rules its shape cannot say: no repeated site, and evidence for
 * every decision whose reason is a condition written in code.
 *
 * @param input.value - The parsed JSON
 * @returns The inventory, or null, with what is wrong with it
 */
export function parseInventory({ value }: { readonly value: unknown }): {
    readonly inventory: Inventory | null;
    readonly errors: readonly string[];
} {
    const parsed = inventorySchema.safeParse(value);
    if (!parsed.success)
        return {
            inventory: null,
            errors: parsed.error.issues.map(
                (issue) => `${INVENTORY_PATH}: ${issue.path.join('.')}: ${issue.message}`
            )
        };
    const errors: string[] = [];
    const inventory = parsed.data;
    for (const entry of inventory.writers) {
        const key = `${entry.file}@${entry.symbol}`;
        if (entry.decision === 'REFUSES' && !entry.refusesItself === !entry.callers)
            errors.push(
                `${INVENTORY_PATH}: writers ${key}: REFUSES says who refuses, refusesItself or callers`
            );
        if (entry.decision !== 'REFUSES' && entry.refusesItself)
            errors.push(`${INVENTORY_PATH}: writers ${key}: only REFUSES has refusesItself`);
        if (entry.decision === 'PROPAGATES' && entry.callers)
            errors.push(
                `${INVENTORY_PATH}: writers ${key}: PROPAGATES checks every caller, not a list`
            );
    }
    for (const kind of ['writers', 'selectors'] as const) {
        const seen = new Set<string>();
        for (const entry of inventory[kind]) {
            const key = `${entry.file}@${entry.symbol}`;
            if (seen.has(key)) errors.push(`${INVENTORY_PATH}: ${kind} repeats ${key}`);
            seen.add(key);
            const provenElsewhere =
                entry.decision === 'PROPAGATES' ||
                entry.decision === 'REALIGNS_CHILDREN' ||
                entry.decision === 'PER_USER_VERTICAL_READ';
            if (!provenElsewhere && !entry.awaits && !entry.evidence?.length)
                errors.push(
                    `${INVENTORY_PATH}: ${kind} ${key}: ${entry.decision} needs evidence, or the phase it awaits`
                );
        }
    }
    return { inventory, errors };
}

/** Reads the checked-in inventory of a tree. */
export function loadInventory({ root }: { readonly root: string }): {
    readonly inventory: Inventory | null;
    readonly errors: readonly string[];
} {
    try {
        return parseInventory({
            value: JSON.parse(readFileSync(join(root, INVENTORY_PATH), 'utf8'))
        });
    } catch (error) {
        const why = error instanceof Error ? error.message : String(error);
        return { inventory: null, errors: [`${INVENTORY_PATH}: cannot read: ${why}`] };
    }
}
