import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const roots: string[] = [];

/** Writes a throwaway git tree with the given files and returns its root. */
export function plantTree(files: Readonly<Record<string, string>>): string {
    const root = mkdtempSync(path.join(tmpdir(), 'guard-tree-'));
    roots.push(root);
    execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'pipe' });
    for (const [file, source] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), source);
    }
    return root;
}

/** Removes every tree {@link plantTree} wrote; call it from `afterEach`. */
export function removePlantedTrees(): void {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
}
