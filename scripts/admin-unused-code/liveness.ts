/**
 * @file admin-unused-code/liveness.ts
 * @description HOS-3705 (F3.80a) — walks the edges `module-edges.ts` reads and
 * decides which files are alive. The rules are in the header of
 * `check-admin-unused-code.ts`.
 */

import { readFileSync } from 'node:fs';
import {
    type ModuleEdges,
    type ModuleImport,
    matchGlob,
    parseModuleEdges,
    resolveSpecifier
} from './module-edges.js';

/** Marks files alive starting from the entry roots it is given. */
export class LivenessScanner {
    private readonly srcDir: string;
    private readonly universe: readonly string[];
    private readonly edges = new Map<string, ModuleEdges>();
    private readonly alive = new Set<string>();
    private readonly markedWhole = new Set<string>();
    private readonly markedNames = new Set<string>();
    private readonly external = new Set<string>();

    /**
     * @param input.srcDir - Absolute admin src directory
     * @param input.universe - Absolute paths `import.meta.glob` can match
     */
    constructor(input: { readonly srcDir: string; readonly universe: readonly string[] }) {
        this.srcDir = input.srcDir;
        this.universe = input.universe;
    }

    /** Whether something reached the file. */
    isAlive(file: string): boolean {
        return this.alive.has(file);
    }

    /** Unresolved specifiers seen on traversed edges, including external imports. */
    externalSpecifiers(): readonly string[] {
        return [...this.external];
    }

    /** Marks a file alive together with everything it exports. */
    markWhole(file: string): void {
        if (this.markedWhole.has(file)) return;
        this.markedWhole.add(file);
        this.load(file);
        const { reexports, exportStars } = this.edgesOf(file);
        for (const name of reexports.keys()) this.markReexport(file, name);
        for (const star of exportStars) this.markImport(file, { specifier: star, names: 'all' });
    }

    /** Marks a file alive together with whatever provides one of its names. */
    private markName(file: string, name: string): void {
        const key = `${file}::${name}`;
        if (this.markedWhole.has(file) || this.markedNames.has(key)) return;
        this.markedNames.add(key);
        this.load(file);
        const { localExports, exportStars } = this.edgesOf(file);
        if (localExports.has(name)) return;
        this.markReexport(file, name);
        for (const star of exportStars) {
            const target = this.resolveTarget(file, star);
            if (target && this.provides(target, name, new Set([file]))) {
                this.markName(target, name);
            }
        }
    }

    /** The file is alive, and so is everything its own code imports. */
    private load(file: string): void {
        if (this.alive.has(file)) return;
        this.alive.add(file);
        const { imports, globs } = this.edgesOf(file);
        for (const entry of imports) this.markImport(file, entry);
        for (const patterns of globs) {
            const hits = matchGlob({
                patterns,
                fromFile: file,
                srcDir: this.srcDir,
                files: this.universe
            });
            for (const hit of hits) this.markWhole(hit);
        }
    }

    private markImport(file: string, { specifier, names }: ModuleImport): void {
        const target = this.resolveTarget(file, specifier);
        if (!target) {
            this.external.add(specifier);
            return;
        }
        if (names === 'all') {
            this.markWhole(target);
            return;
        }
        // `import {} from './x'` asks for no name and still needs the file.
        this.load(target);
        for (const name of names) this.markName(target, name);
    }

    private markReexport(file: string, name: string): void {
        const reexport = this.edgesOf(file).reexports.get(name);
        if (!reexport) return;
        const { target, imported } = reexport;
        this.markImport(file, {
            specifier: target,
            names: imported === null ? 'all' : [imported]
        });
    }

    /**
     * Pure lookup: does `file` (or anything it re-exports) provide `name`?
     * Marks nothing — the caller marks the providers it finds.
     */
    private provides(file: string, name: string, visited: Set<string>): boolean {
        if (visited.has(file)) return false;
        visited.add(file);
        const { localExports, reexports, exportStars } = this.edgesOf(file);
        if (localExports.has(name) || reexports.has(name)) return true;
        return exportStars.some((star) => {
            const target = this.resolveTarget(file, star);
            return target !== null && this.provides(target, name, visited);
        });
    }

    private resolveTarget(fromFile: string, specifier: string): string | null {
        return resolveSpecifier({ specifier, fromFile, srcDir: this.srcDir });
    }

    private edgesOf(file: string): ModuleEdges {
        const cached = this.edges.get(file);
        if (cached) return cached;
        const parsed = parseModuleEdges({ file, source: readFileSync(file, 'utf8') });
        this.edges.set(file, parsed);
        return parsed;
    }
}
