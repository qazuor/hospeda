import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const LIST = 'scripts/guards/admin-unused-code.json';
const STEP = 'run: pnpm check:admin-unused-code';

/** Permanent exceptions tracked by identity, with a reason for each. */
export interface Exceptions {
    readonly permanent: readonly { readonly path: string; readonly reason: string }[];
    readonly dependencies: readonly { readonly name: string; readonly reason: string }[];
}

function entries(value: unknown, field: 'path' | 'name') {
    if (!Array.isArray(value)) throw new Error(`Invalid ${field} exceptions in ${LIST}`);
    const seen = new Set<string>();
    return value.map((entry: unknown) => {
        if (!entry || typeof entry !== 'object') throw new Error(`Invalid exception in ${LIST}`);
        const record = entry as Record<string, unknown>;
        const identity = record[field];
        const reason = record.reason;
        if (
            Object.keys(record).length !== 2 ||
            typeof identity !== 'string' ||
            !identity.trim() ||
            typeof reason !== 'string' ||
            !reason.trim() ||
            seen.has(identity)
        ) {
            throw new Error(`Invalid or duplicate ${field} exception in ${LIST}`);
        }
        seen.add(identity);
        return { identity, reason };
    });
}

function parse(source: string): Exceptions {
    const value: unknown = JSON.parse(source);
    if (
        !value ||
        typeof value !== 'object' ||
        !('permanent' in value) ||
        !('dependencies' in value) ||
        Object.keys(value).length !== 2
    ) {
        throw new Error(`Invalid exception list: ${LIST}`);
    }
    return {
        permanent: entries(value.permanent, 'path').map(({ identity: path, reason }) => ({
            path,
            reason
        })),
        dependencies: entries(value.dependencies, 'name').map(({ identity: name, reason }) => ({
            name,
            reason
        }))
    };
}

/** Checks expiration against today's scan and forbids identities absent from the base. */
export function evaluateExceptions({
    current,
    base,
    files,
    dependencies
}: {
    readonly current: Exceptions;
    readonly base: Exceptions;
    readonly files: readonly string[];
    readonly dependencies: readonly string[];
}) {
    const currentFiles = current.permanent.map(({ path }) => path);
    const currentDependencies = current.dependencies.map(({ name }) => name);
    const problems: string[] = [];
    const check = (
        kind: string,
        identities: readonly string[],
        previous: readonly string[],
        unused: readonly string[]
    ) => {
        for (const id of identities) {
            if (!unused.includes(id)) problems.push(`Expired ${kind} exception: ${id}`);
            if (!previous.includes(id)) problems.push(`New ${kind} exception: ${id}`);
        }
    };
    check(
        'file',
        currentFiles,
        base.permanent.map(({ path }) => path),
        files
    );
    check(
        'dependency',
        currentDependencies,
        base.dependencies.map(({ name }) => name),
        dependencies
    );
    return {
        problems,
        files: files.filter((path) => !currentFiles.includes(path)),
        dependencies: dependencies.filter((name) => !currentDependencies.includes(name))
    };
}

/** Reads the baseline fail-closed, allowing only the initial, empty list on activation. */
export function readExceptions({
    repoRoot,
    baselineSha
}: {
    readonly repoRoot: string;
    readonly baselineSha?: string;
}) {
    const git = (args: string[]) =>
        execFileSync('git', args, {
            cwd: repoRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe']
        }).trim();
    const current = parse(readFileSync(join(repoRoot, LIST), 'utf8'));
    try {
        const ref = baselineSha || git(['merge-base', 'HEAD', 'origin/staging']);
        const sha = git(['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`]);
        if (git(['ls-tree', sha, '--', LIST]))
            return { current, base: parse(git(['show', `${sha}:${LIST}`])) };
        if (git(['show', `${sha}:.github/workflows/ci.yml`]).includes(STEP))
            throw new Error('Active guard has no baseline list');
        return { current, base: { permanent: [], dependencies: [] } };
    } catch (error) {
        throw new Error(`Cannot read baseline ${LIST}`, { cause: error });
    }
}
