/**
 * Registry completeness for the CRUD contract (HOS-2861).
 *
 * The contract only protects the services it is run against. This test reads
 * `src/` statically, finds every concrete class that extends `BaseCrudService`
 * directly or through another subclass, and fails when one is missing from
 * `CRUD_CONTRACT_REGISTRY` or when the registry names a class that no longer
 * exists. A new service therefore cannot ship without the generic CRUD cases.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CRUD_CONTRACT_REGISTRY } from './registry';

const SRC_DIR = join(__dirname, '..', '..', 'src');

/** Lower bound that keeps the scan honest: an empty scan must not pass. */
const MIN_EXPECTED_SUBCLASSES = 40;

interface ClassEdge {
    readonly name: string;
    readonly parent: string;
    readonly isAbstract: boolean;
}

function listSourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((entry) => {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) return listSourceFiles(path);
        return path.endsWith('.ts') ? [path] : [];
    });
}

/** Index just past a balanced `<...>` generic list that starts at `start`. */
function skipGenerics(source: string, start: number): number {
    let depth = 0;
    for (let i = start; i < source.length; i++) {
        const char = source[i];
        if (char === '<') depth++;
        else if (char === '>' && source[i - 1] !== '=') {
            depth--;
            if (depth === 0) return i + 1;
        }
    }
    return source.length;
}

/** Every `class X<...> extends Y` declaration in one source file. */
function readClassEdges(source: string): ClassEdge[] {
    const edges: ClassEdge[] = [];
    const head = /^\s*(?:export\s+)?(abstract\s+)?class\s+(\w+)/gm;
    for (const match of source.matchAll(head)) {
        const name = match[2];
        if (!name) continue;
        let cursor = match.index + match[0].length;
        while (/\s/.test(source[cursor] ?? '')) cursor++;
        if (source[cursor] === '<') cursor = skipGenerics(source, cursor);
        const parent = /^\s*extends\s+(\w+)/.exec(source.slice(cursor))?.[1];
        if (parent) edges.push({ name, parent, isAbstract: match[1] !== undefined });
    }
    return edges;
}

/** Concrete transitive subclasses of `BaseCrudService` declared under `src/`. */
function findConcreteCrudSubclasses(): string[] {
    const edges = listSourceFiles(SRC_DIR).flatMap((file) =>
        readClassEdges(readFileSync(file, 'utf8'))
    );
    const family = new Set(['BaseCrudService']);
    let grew = true;
    while (grew) {
        grew = false;
        for (const edge of edges) {
            if (family.has(edge.parent) && !family.has(edge.name)) {
                family.add(edge.name);
                grew = true;
            }
        }
    }
    return edges
        .filter((edge) => edge.name !== 'BaseCrudService' && family.has(edge.name))
        .filter((edge) => !edge.isAbstract)
        .map((edge) => edge.name)
        .sort();
}

describe('CRUD contract registry', () => {
    const discovered = findConcreteCrudSubclasses();
    const registered = CRUD_CONTRACT_REGISTRY.map((entry) => entry.name).sort();

    it('discovers a plausible number of concrete BaseCrudService subclasses', () => {
        expect(discovered.length).toBeGreaterThanOrEqual(MIN_EXPECTED_SUBCLASSES);
    });

    it('registers each service exactly once', () => {
        expect(new Set(registered).size).toBe(registered.length);
    });

    it('registers every concrete BaseCrudService subclass', () => {
        const missing = discovered.filter((name) => !registered.includes(name));
        expect(missing).toEqual([]);
    });

    it('registers no class that is not a concrete BaseCrudService subclass', () => {
        const stale = registered.filter((name) => !discovered.includes(name));
        expect(stale).toEqual([]);
    });
});
