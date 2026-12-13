/**
 * @fileoverview Overlay builders for the `check:package-scanners` fixture tests (HOS-2808
 * T-7.4). Every edit is applied to a copy of the REAL file, and a replacement whose `from`
 * text is not in that file throws, so a fixture can never pass because it edited nothing.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createTreeCache, type TreeCache } from '../../package-scanners/core.js';

/** The repository root. */
export const REPO_ROOT = resolve(import.meta.dirname, '..', '..', '..');

/** One edit of the overlaid tree. */
export type OverlayEdit =
    /** Replace `from` (first occurrence, or every one with `all`) in the real file. */
    | { readonly path: string; readonly from: string; readonly to: string; readonly all?: boolean }
    /** Add a file that does not exist on disk. */
    | { readonly path: string; readonly add: string }
    /** Hide a file or a directory. */
    | { readonly path: string; readonly remove: true }
    /** Parse the real JSON file, mutate it, write it back. */
    | { readonly path: string; readonly json: (doc: Record<string, unknown>) => void };

/** Reads a real repository file. */
export function readReal(path: string): string {
    return readFileSync(join(REPO_ROOT, path), 'utf8');
}

/** The names in a real repository directory, sorted. */
export function listReal(dir: string): string[] {
    return readdirSync(join(REPO_ROOT, dir)).sort();
}

/**
 * Builds the overrides map of a set of edits.
 *
 * @param edits - The edits, applied in order (two edits of one path compose)
 * @returns The overrides for `run({ overrides })`
 * @throws {Error} When a replacement's `from` is not in the file, or an added file exists
 */
export function overlay(edits: readonly OverlayEdit[]): Map<string, string | null> {
    const map = new Map<string, string | null>();
    const current = (path: string): string => {
        const value = map.get(path);
        return typeof value === 'string' ? value : readReal(path);
    };
    for (const edit of edits) {
        if ('remove' in edit) {
            map.set(edit.path, null);
        } else if ('add' in edit) {
            if (map.has(edit.path)) throw new Error(`${edit.path}: added twice`);
            let onDisk = true;
            try {
                readReal(edit.path);
            } catch {
                onDisk = false;
            }
            if (onDisk) throw new Error(`${edit.path}: exists on disk, use a replacement`);
            map.set(edit.path, edit.add);
        } else if ('json' in edit) {
            const doc = JSON.parse(current(edit.path)) as Record<string, unknown>;
            edit.json(doc);
            map.set(edit.path, `${JSON.stringify(doc, null, 4)}\n`);
        } else {
            const text = current(edit.path);
            if (!text.includes(edit.from))
                throw new Error(`${edit.path}: does not contain ${JSON.stringify(edit.from)}`);
            map.set(
                edit.path,
                edit.all
                    ? text.split(edit.from).join(edit.to)
                    : text.replace(edit.from, () => edit.to)
            );
        }
    }
    return map;
}

/** Sets a dotted path of a parsed JSON document. */
export function setPath(doc: Record<string, unknown>, path: string, value: unknown): void {
    const keys = path.split('.');
    let node: Record<string, unknown> = doc;
    for (const key of keys.slice(0, -1)) {
        const next = node[key];
        if (next === null || typeof next !== 'object')
            throw new Error(`${path}: ${key} is not an object`);
        node = next as Record<string, unknown>;
    }
    const last = keys[keys.length - 1] ?? '';
    if (value === undefined) delete node[last];
    else node[last] = value;
}

/** A JSON edit that sets one dotted path. */
export function jsonSet(path: string, key: string, value: unknown): OverlayEdit {
    return { path, json: (doc) => setPath(doc, key, value) };
}

/** Hides every file of a real directory (recursively) while the directory itself stays. */
export function emptied(dir: string): OverlayEdit[] {
    const out: OverlayEdit[] = [];
    const visit = (rel: string): void => {
        for (const entry of readdirSync(join(REPO_ROOT, rel), { withFileTypes: true })) {
            const path = `${rel}/${entry.name}`;
            if (entry.isDirectory()) visit(path);
            else out.push({ path, remove: true });
        }
    };
    visit(dir);
    return out;
}

/** One cache for every run of a test file: the real tree is read once. */
export const SHARED_CACHE: TreeCache = createTreeCache();
