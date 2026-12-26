/**
 * @fileoverview
 * Sandbox for the worktree database scripts (`scripts/worktree/*.sh`).
 *
 * It builds a scratch git repository and runs the REAL scripts in it, with
 * `psql`, `createdb`, `dropdb` and `pnpm` replaced by one fake executable on the
 * `PATH`. The fake keeps each database as a directory of small text files and
 * appends every call to a log, so a test can prove that something did NOT
 * happen by its absence from that log.
 *
 * The fake `db:migrate` copies the behaviour that matters here: like
 * drizzle-kit, it only applies migrations newer than the last applied one.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import {
    chmodSync,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPTS_DIR = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '..',
    '..',
    'worktree'
);

export const TEMPLATE = 'hospeda_template';

const FAKE = `#!/usr/bin/env bash
tool="$(basename "$0")"
echo "$tool $*" >> "$SBX/calls.log"
dbs="$SBX/dbs"
case "$tool" in
  createdb)
    [ ! -f "$SBX/createdb-fails" ] || { echo "template busy"; exit 1; }
    src=""; name=""
    while [ $# -gt 0 ]; do
      case "$1" in -U) shift ;; -T) src="$2"; shift ;; *) name="$1" ;; esac; shift
    done
    [ ! -e "$dbs/$name" ] || { echo "database $name already exists"; exit 1; }
    if [ -n "$src" ]; then
      [ -d "$dbs/$src" ] || { echo "template $src does not exist"; exit 1; }
      cp -r "$dbs/$src" "$dbs/$name"
    else mkdir "$dbs/$name"; fi ;;
  dropdb)
    if [ -f "$SBX/connected" ] && [[ "$*" != *--force* ]]; then
      echo "database is being accessed by other users"; exit 1
    fi
    rm -rf "$dbs/\${!#}" ;;
  psql)
    db=""; sql=""
    while [ $# -gt 0 ]; do
      case "$1" in -d) db="$2"; shift ;; -tAc|-c) sql="$2"; shift ;; -U|-v) shift ;; esac; shift
    done
    if [[ "$sql" == *pg_database* ]]; then
      name="$(printf '%s' "$sql" | sed -E "s/.*datname='([^']*)'.*/\\1/")"
      [ -d "$dbs/$name" ] && echo 1; exit 0
    fi
    if [[ "$sql" == "COMMENT ON DATABASE"* ]]; then printf '%s' "$sql" > "$SBX/comment"; exit 0; fi
    d="$dbs/$db"; [ -d "$d" ] || exit 1
    case "$sql" in
      *"public.users"*) [ -f "$d/users" ] && echo users || echo missing ;;
      *"@local.test"*) cat "$SBX/test-users" 2>/dev/null || echo 13 ;;
      *"SELECT created_at"*) cat "$d/migrations" ;;
      *"SELECT fingerprint"*) [ -f "$d/fingerprint" ] && cat "$d/fingerprint" || exit 1 ;;
      *"INSERT INTO hospeda_tooling"*) printf '%s' "$sql" | sed -E "s/.*true,'[^']*','[^']*','([^']*)'.*/\\1/" > "$d/fingerprint" ;;
      *json_build_object*) [ -f "$d/fingerprint" ] && printf '{"fingerprint":"%s"}\\n' "$(cat "$d/fingerprint")" ;;
      *populated*) if [ -s "$d/migrations" ]; then echo populated; else echo missing; fi ;;
      *__drizzle_migrations*) grep -c . "$d/migrations" ;;
      *information_schema*) [ -f "$d/users" ] && echo 1 || echo 0 ;;
    esac ;;
  pnpm)
    echo "cloudinary=[$HOSPEDA_CLOUDINARY_CLOUD_NAME$HOSPEDA_CLOUDINARY_API_KEY$HOSPEDA_CLOUDINARY_API_SECRET]" >> "$SBX/cloudinary.log"
    if [ -f "$SBX/fail" ] && [[ "$*" == *"$(cat "$SBX/fail")" ]]; then echo "boom: missing export"; exit 1; fi
    d="$dbs/\${HOSPEDA_DATABASE_URL##*/}"
    case "$*" in
      db:migrate)
        last="$(sort -n "$d/migrations" 2>/dev/null | tail -1)"
        jq -r '.entries[].when' packages/db/src/migrations/meta/_journal.json \\
          | while read -r w; do [ "$w" -gt "\${last:-0}" ] && echo "$w" >> "$d/migrations"; done
        touch "$d/users" ;;
    esac
    exit 0 ;;
esac
`;

export interface RunResult {
    readonly status: number | null;
    readonly output: string;
}

export interface WorktreeDbSandbox {
    /** Scratch repository the scripts act on. */
    readonly repo: string;
    /** Runs a real script from `scripts/worktree/` inside the repository. */
    readonly run: (script: string, ...args: string[]) => RunResult;
    /** Same as `run`, from another directory (a linked worktree). */
    readonly runIn: (cwd: string, script: string, ...args: string[]) => RunResult;
    /** Creates a fake database with the given applied migrations. */
    readonly seedDb: (input: {
        readonly name: string;
        readonly migrations: readonly number[];
        readonly fingerprint?: string;
        readonly marker?: string;
    }) => void;
    /** Fingerprint the scripts compute for the current checkout. */
    readonly checkoutFingerprint: () => string;
    /** Applied migrations of a fake database, in order. */
    readonly migrations: (name: string) => readonly number[];
    /** Names of the existing fake databases. */
    readonly databases: () => readonly string[];
    /** Whether a database still carries the marker file it was seeded with. */
    readonly hasMarker: (name: string) => boolean;
    /** Calls made to the fake executables so far. */
    readonly calls: () => readonly string[];
    /** Forgets the calls made so far. */
    readonly clearCalls: () => void;
    /** Makes the `pnpm` call that ends with `suffix` fail; `null` heals it. */
    readonly failOn: (suffix: string | null) => void;
    /** Number of dev test users every fake database reports (13 by default). */
    readonly setTestUsers: (count: number) => void;
    /** Makes every `createdb` fail, or work again. */
    readonly failCreatedb: (fails: boolean) => void;
    /** Keeps clients connected to every database, so only a forced drop works. */
    readonly connectClients: () => void;
    /** Parsed worktree state file. */
    readonly state: () => Record<string, unknown>;
    /** Overwrites the worktree state file. */
    readonly writeState: (state: Record<string, unknown>) => void;
    /** Comment left on a database, or `null`. */
    readonly comment: () => string | null;
    /** Distinct Cloudinary credential values seen by `pnpm`. */
    readonly cloudinarySeen: () => readonly string[];
    /** Runs git in the repository. */
    readonly git: (...args: string[]) => string;
    readonly dispose: () => void;
}

/** Creates a sandbox whose checkout has migrations 100, 200 and 300. */
export function createWorktreeDbSandbox(): WorktreeDbSandbox {
    const base = mkdtempSync(path.join(tmpdir(), 'wt-db-'));
    const repo = path.join(base, 'repo');
    const bin = path.join(base, 'bin');
    const dbs = path.join(base, 'dbs');
    for (const dir of [repo, bin, dbs]) mkdirSync(dir);

    const fake = path.join(bin, 'fake');
    writeFileSync(fake, FAKE);
    chmodSync(fake, 0o755);
    for (const tool of ['psql', 'createdb', 'dropdb', 'pnpm']) {
        symlinkSync(fake, path.join(bin, tool));
    }

    const noop = path.join(base, 'noop.sh');
    writeFileSync(noop, '#!/usr/bin/env bash\n');
    chmodSync(noop, 0o755);

    const write = (file: string, content: string): void => {
        const target = path.join(repo, file);
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, content);
    };
    write(
        '.qz/project.json',
        JSON.stringify({
            projectId: 'sandbox',
            branches: { base: 'staging', pattern: '{type}/{slug}' },
            worktree: {
                pathPattern: '../wt-{slug}',
                build: 'echo "build packages" >> "$SBX/calls.log"'
            },
            database: {
                strategy: 'postgres-template',
                templateDatabase: TEMPLATE,
                databaseNamePattern: 'worktree_{slug}',
                connectionEnvFile: '.env.local',
                connectionEnvVar: 'HOSPEDA_DATABASE_URL',
                schemaFingerprintPaths: ['packages/db/src/migrations'],
                templateFingerprintPaths: ['packages/db/src/migrations', 'packages/seed/src']
            }
        })
    );
    write(
        '.claude/project.config.json',
        JSON.stringify({
            baseBranch: 'staging',
            servers: [],
            db: {
                mode: 'template',
                docker: false,
                user: 'tester',
                devDb: 'hospeda_dev',
                templateDb: TEMPLATE,
                connStringTemplate: 'postgresql://tester@localhost:5432/{dbname}'
            }
        })
    );
    write('.gitignore', '*.local.json\n.env.local\n.qz/wt-logs/\n');
    write(
        'packages/db/src/migrations/meta/_journal.json',
        JSON.stringify({ entries: [{ when: 100 }, { when: 200 }, { when: 300 }] })
    );
    write('packages/seed/src/cli.ts', 'export const seed = 1;\n');
    write('.env.local', 'HOSPEDA_DATABASE_URL=unset\n');

    const git = (...args: string[]): string =>
        execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], {
            cwd: repo,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe']
        }).trim();
    const origin = path.join(base, 'origin.git');
    execFileSync('git', ['init', '-q', '--bare', origin]);
    git('init', '-q', '-b', 'staging');
    git('add', '.');
    git('commit', '-q', '--no-verify', '-m', 'init');
    git('remote', 'add', 'origin', origin);
    git('push', '-q', 'origin', 'staging');

    const env = {
        ...process.env,
        SBX: base,
        PATH: `${bin}:${process.env.PATH ?? ''}`,
        HOSPEDA_CLOUDINARY_CLOUD_NAME: 'real-cloud',
        HOSPEDA_CLOUDINARY_API_KEY: 'real-key',
        HOSPEDA_CLOUDINARY_API_SECRET: 'real-secret',
        HOPS_ENV_COPY_SCRIPT: noop
    };
    const runIn = (cwd: string, script: string, ...args: string[]): RunResult => {
        const result = spawnSync('bash', [path.join(SCRIPTS_DIR, script), ...args], {
            cwd,
            encoding: 'utf8',
            env
        });
        return { status: result.status, output: `${result.stdout}${result.stderr}` };
    };
    const run = (script: string, ...args: string[]): RunResult => runIn(repo, script, ...args);
    const lines = (file: string): string[] =>
        existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
    const callsLog = path.join(base, 'calls.log');
    const stateFile = path.join(repo, '.qz', 'worktree-state.local.json');

    return {
        repo,
        run,
        runIn,
        git,
        seedDb: ({ name, migrations, fingerprint, marker }) => {
            const dir = path.join(dbs, name);
            mkdirSync(dir);
            writeFileSync(path.join(dir, 'users'), '');
            writeFileSync(path.join(dir, 'migrations'), migrations.map((m) => `${m}\n`).join(''));
            if (fingerprint) writeFileSync(path.join(dir, 'fingerprint'), fingerprint);
            if (marker) writeFileSync(path.join(dir, 'marker'), marker);
        },
        checkoutFingerprint: () => run('template.sh', 'fingerprint').output.trim(),
        migrations: (name) => lines(path.join(dbs, name, 'migrations')).map(Number),
        databases: () => readdirSync(dbs).sort(),
        hasMarker: (name) => existsSync(path.join(dbs, name, 'marker')),
        calls: () => lines(callsLog),
        clearCalls: () => rmSync(callsLog, { force: true }),
        failOn: (suffix) => {
            const file = path.join(base, 'fail');
            if (suffix === null) rmSync(file, { force: true });
            else writeFileSync(file, suffix);
        },
        setTestUsers: (count) => writeFileSync(path.join(base, 'test-users'), `${count}\n`),
        failCreatedb: (fails) => {
            const file = path.join(base, 'createdb-fails');
            if (fails) writeFileSync(file, '');
            else rmSync(file, { force: true });
        },
        connectClients: () => writeFileSync(path.join(base, 'connected'), ''),
        state: () => JSON.parse(readFileSync(stateFile, 'utf8')) as Record<string, unknown>,
        writeState: (state) => writeFileSync(stateFile, JSON.stringify(state)),
        comment: () => {
            const file = path.join(base, 'comment');
            return existsSync(file) ? readFileSync(file, 'utf8') : null;
        },
        cloudinarySeen: () => [...new Set(lines(path.join(base, 'cloudinary.log')))],
        dispose: () => rmSync(base, { recursive: true, force: true })
    };
}
