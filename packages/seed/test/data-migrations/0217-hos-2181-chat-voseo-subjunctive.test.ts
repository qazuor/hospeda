/**
 * @fileoverview
 * Unit tests for the `0217-hos-2181-chat-voseo-subjunctive` data migration,
 * with a fully mocked `ctx.db` — the same "mock the drizzle chain" style as
 * `0165-hos-2102-chat-residual-rules.test.ts`.
 *
 * Contract:
 * 1. **Scope.** Every update filters on the feature AND the exact `rules`
 *    string the previous migration wrote, so an operator-edited row is never overwritten.
 * 2. **Rules only.** Only the `rules` column is written; `content` is untouched.
 * 3. **Idempotency.** Zero matches reports "no change" without throwing.
 * 4. **Data coherence.** The `after` side carries the HOS-2181 clause and the
 *    `before` side does not (guards against swapped halves).
 * 5. **Chain.** `before` is byte-identical to the previous frozen `after`:
 *    0169-hos-2113 for all three chat features.
 * 6. **No drift.** `after` equals `DEFAULT_RULES` read from source for all
 *    three features — a future rules edit without a new migration fails here.
 *
 * @module test/data-migrations/0217-hos-2181-chat-voseo-subjunctive
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RoleEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
// Read from SOURCE, never from the built package that `@repo/ai-core` resolves
// to: a stale build would make this sync check compare old strings.
import { DEFAULT_RULES } from '../../../ai-core/src/engine/default-prompts.js';
import * as migration from '../../src/data-migrations/0217-hos-2181-chat-voseo-subjunctive.js';
import type { SeedMigrationCtx } from '../../src/data-migrations/types.js';

const STUB_ACTOR: Actor = {
    id: 'actor-stub-hos-2102-chat-residual-rules-test',
    role: RoleEnum.SUPER_ADMIN,
    permissions: []
};

type Feature = (typeof migration.CHAT_FEATURES)[number];

interface FrozenBaseline {
    readonly before: { readonly rules: Readonly<Record<Feature, string>> };
    readonly after: { readonly rules: Readonly<Record<Feature, string>> };
}

const HERE = path.dirname(fileURLToPath(import.meta.url));
const readFrozen = (file: string): FrozenBaseline =>
    JSON.parse(
        readFileSync(path.resolve(HERE, '../../src/data-migrations', file), 'utf-8')
    ) as FrozenBaseline;

const { before, after } = readFrozen('0217-hos-2181-chat-voseo-subjunctive.data.json');

/** 0169's frozen snapshot: its `after` is this migration's predecessor for all features. */
const previous = readFrozen('0169-hos-2113-chat-rules-no-quoted-spanish.data.json');

/** The HOS-2181 clause: present subjunctive in voseo, with positive examples only. */
const HOS_2181_CLAUSE =
    'The present subjunctive is voseo too, with the stress on the last syllable ("consultés" / "tengás" / "podás"); never use its tuteo form.';

/** Flattens a drizzle condition tree into one string for shape assertions. */
function flattenSql(node: unknown, depth = 0): string {
    if (node === null || node === undefined || depth > 12) return '';
    if (typeof node === 'string') return node;
    if (Array.isArray(node)) return node.map((child) => flattenSql(child, depth + 1)).join(' ');
    if (typeof node === 'object') {
        const record = node as Record<string, unknown>;
        const parts: string[] = [];
        for (const key of ['queryChunks', 'value', 'name', 'left', 'right', 'conditions']) {
            if (key in record) parts.push(flattenSql(record[key], depth + 1));
        }
        return parts.join(' ');
    }
    return '';
}

interface UpdateCapture {
    readonly setArgs: unknown[];
    readonly whereArgs: unknown[];
}

function buildCtx(rows: readonly unknown[]): { ctx: SeedMigrationCtx; captures: UpdateCapture[] } {
    const captures: UpdateCapture[] = [];
    const update = vi.fn().mockImplementation(() => {
        const capture: UpdateCapture = { setArgs: [], whereArgs: [] };
        captures.push(capture);
        const returning = vi.fn().mockResolvedValue(rows);
        const where = vi.fn().mockImplementation((arg: unknown) => {
            capture.whereArgs.push(arg);
            return { returning };
        });
        const set = vi.fn().mockImplementation((arg: unknown) => {
            capture.setArgs.push(arg);
            return { where };
        });
        return { set };
    });
    const ctx = {
        db: { update },
        actor: STUB_ACTOR,
        models: {},
        services: {},
        helpers: {}
    } as unknown as SeedMigrationCtx;
    return { ctx, captures };
}

const changedFeatures = migration.CHAT_FEATURES.filter((f) => before.rules[f] !== after.rules[f]);

describe('0217-hos-2181-chat-voseo-subjunctive', () => {
    it('sanity: all three chat features changed their rules', () => {
        expect(changedFeatures).toEqual(['chat', 'chat_venue', 'chat_experience']);
    });

    it('AC-1: scopes each update to the feature AND the exact rules the previous migration wrote', async () => {
        // Arrange
        const { ctx, captures } = buildCtx([{ id: 'row-id' }]);

        // Act
        const result = await migration.up(ctx);

        // Assert
        expect(captures).toHaveLength(changedFeatures.length);
        captures.forEach((capture, index) => {
            const feature = changedFeatures[index] as Feature;
            const where = flattenSql(capture.whereArgs[0]);
            expect(where).toContain(feature);
            expect(where).toContain(before.rules[feature]);
            expect(capture.setArgs[0]).toEqual({ rules: after.rules[feature] });
        });
        expect(result.counts).toEqual({ chat: 1, chat_venue: 1, chat_experience: 1 });
    });

    it('AC-2: writes only the rules column', async () => {
        const { ctx, captures } = buildCtx([{ id: 'row-id' }]);
        await migration.up(ctx);
        for (const capture of captures) {
            expect(Object.keys(capture.setArgs[0] as Record<string, unknown>)).toEqual(['rules']);
        }
    });

    it('AC-3: is idempotent — reports no change when nothing matches', async () => {
        const { ctx } = buildCtx([]);
        const result = await migration.up(ctx);
        expect(result.counts).toEqual({ chat: 0, chat_venue: 0, chat_experience: 0 });
        expect(result.summary?.toLowerCase()).toContain('no change');
    });

    it('AC-4: "after" carries the HOS-2181 clause and quotes no tuteo subjunctive; "before" lacks it', () => {
        for (const feature of migration.CHAT_FEATURES) {
            expect(before.rules[feature]).not.toContain(HOS_2181_CLAUSE);
            expect(after.rules[feature]).toContain(HOS_2181_CLAUSE);
            for (const tuteo of ['consultes', 'tengas', 'podas']) {
                expect(after.rules[feature]).not.toContain(tuteo);
            }
            // Nothing else in the rules moved: removing the clause gives "before" back.
            expect(after.rules[feature].replace(` ${HOS_2181_CLAUSE}`, '')).toBe(
                before.rules[feature]
            );
        }
    });

    it('AC-4b: "before" is exactly what the previous migrations wrote (chain without a gap)', () => {
        for (const feature of migration.CHAT_FEATURES) {
            expect(before.rules[feature]).toBe(previous.after.rules[feature]);
        }
    });

    it('AC-5: the frozen "after" rules equal DEFAULT_RULES read from source (no drift)', () => {
        expect(after.rules.chat).toBe(DEFAULT_RULES.chat);
        expect(after.rules.chat_venue).toBe(DEFAULT_RULES.chat_venue);
        expect(after.rules.chat_experience).toBe(DEFAULT_RULES.chat_experience);
    });
});
