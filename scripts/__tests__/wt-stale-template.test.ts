/**
 * @fileoverview
 * HOS-3240: a stale `hospeda_template` neither blocks `wt-create.sh` nor leaves a
 * freshly cloned worktree database silently outdated, and `template.sh
 * build-candidate` refuses the inputs that used to produce useless candidates.
 *
 * The real scripts run against a scratch repository with fake database tools
 * (see `helpers/worktree-db-sandbox.ts`).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    createWorktreeDbSandbox,
    TEMPLATE,
    type WorktreeDbSandbox
} from './helpers/worktree-db-sandbox';

const DB = 'worktree_repo';
const CANDIDATE = `${TEMPLATE}_candidate_20261225`;
const MUTATIONS = /^(createdb|dropdb|pnpm db:|pnpm .*seed --(required|data-migrate))/;

let sbx: WorktreeDbSandbox;
/** Calls that create, drop or write to a database. */
const mutations = (): readonly string[] => sbx.calls().filter((call) => MUTATIONS.test(call));

beforeEach(() => {
    sbx = createWorktreeDbSandbox();
});
afterEach(() => sbx.dispose());

describe('wt-db.sh ensure-ready on a freshly cloned database', () => {
    it('applies what a stale template lacks, in order and without the baseline stamp', () => {
        // Arrange
        sbx.seedDb({ name: TEMPLATE, migrations: [100, 200], fingerprint: 'old' });

        // Act
        const { status, output } = sbx.run('wt-db.sh', 'ensure-ready');

        // Assert
        expect(output).toContain('template is stale');
        expect(status).toBe(0);
        expect(sbx.migrations(DB)).toEqual([100, 200, 300]);
        expect(mutations()).toEqual([
            `createdb -U tester -T ${TEMPLATE} ${DB}`,
            'pnpm db:migrate',
            'pnpm db:apply-extras',
            'pnpm --filter @repo/seed seed --data-migrate'
        ]);
        expect(sbx.state()).toMatchObject({ db: DB, dbHealPending: null });
        expect(sbx.state().schemaFingerprint).toMatch(/^[0-9a-f]{64}$/);
    });

    it('brings the clone up to date when the template has no manifest', () => {
        sbx.seedDb({ name: TEMPLATE, migrations: [100] });

        const { status } = sbx.run('wt-db.sh', 'ensure-ready');

        expect(status).toBe(0);
        expect(sbx.migrations(DB)).toEqual([100, 200, 300]);
    });

    it('runs no migration when the template is current', () => {
        sbx.seedDb({
            name: TEMPLATE,
            migrations: [100, 200, 300],
            fingerprint: sbx.checkoutFingerprint()
        });

        const { status } = sbx.run('wt-db.sh', 'ensure-ready');

        expect(status).toBe(0);
        expect(mutations()).toEqual([`createdb -U tester -T ${TEMPLATE} ${DB}`]);
    });

    it.each([
        'db:migrate',
        'db:apply-extras'
    ])('fails without recording the fingerprint when %s fails, and the next run retries', (step) => {
        // Arrange
        sbx.seedDb({ name: TEMPLATE, migrations: [100, 200], fingerprint: 'old' });
        sbx.failOn(step);

        // Act
        const first = sbx.run('wt-db.sh', 'ensure-ready');
        const afterFailure = sbx.state();
        sbx.failOn(null);
        const second = sbx.run('wt-db.sh', 'ensure-ready');

        // Assert
        expect(first.status).not.toBe(0);
        expect(first.output).toContain(`${step} failed`);
        expect(afterFailure).toMatchObject({ dbHealPending: DB, schemaFingerprint: null });
        expect(second.status).toBe(0);
        expect(sbx.migrations(DB)).toEqual([100, 200, 300]);
        expect(sbx.state().dbHealPending).toBeNull();
    });

    it('rebuilds from empty when a data-migration cannot run on the old template', () => {
        sbx.seedDb({ name: TEMPLATE, migrations: [100], fingerprint: 'old', marker: 'old data' });
        sbx.failOn('seed --data-migrate');

        const { status, output } = sbx.run('wt-db.sh', 'ensure-ready');

        expect(output).toContain('seed --data-migrate failed');
        expect(status).toBe(0);
        expect(sbx.hasMarker(DB)).toBe(false);
        expect(mutations().join('\n')).toContain('--baseline-stamp');
    });

    it('does not mark a database as unfinished when createdb itself fails', () => {
        sbx.seedDb({ name: TEMPLATE, migrations: [100], fingerprint: 'old' });
        sbx.failCreatedb(true);

        const { status } = sbx.run('wt-db.sh', 'ensure-ready');

        expect(status).not.toBe(0);
        expect(sbx.state().dbHealPending ?? null).toBeNull();
    });

    it('refuses to copy an unfinished database over the shared template', () => {
        sbx.seedDb({ name: TEMPLATE, migrations: [100], marker: 'shared' });
        sbx.seedDb({ name: DB, migrations: [100] });
        sbx.writeState({ db: DB, servers: [], dbHealPending: DB });

        const { status } = sbx.run('wt-db.sh', 'refresh-template');

        expect(status).toBe(1);
        expect(sbx.hasMarker(TEMPLATE)).toBe(true);
    });

    it('starts over from the template when a build from empty was cut short', () => {
        sbx.failOn('--poi-catalog');
        const first = sbx.run('wt-db.sh', 'ensure-ready');
        sbx.failOn(null);
        sbx.clearCalls();

        const second = sbx.run('wt-db.sh', 'ensure-ready');

        expect(first.status).not.toBe(0);
        expect(second.status).toBe(0);
        expect(mutations().slice(0, 2)).toEqual([
            `dropdb -U tester --force ${DB}`,
            `createdb -U tester ${DB}`
        ]);
        expect(mutations().join('\n')).toContain('seed --required --example --poi-catalog');
    });

    it.each([
        { name: 'has migrations the checkout lacks', migrations: [100, 200, 250, 300] },
        { name: 'skipped a migration older than its last one', migrations: [100, 300] }
    ])('rebuilds from empty when the template $name', ({ migrations }) => {
        sbx.seedDb({ name: TEMPLATE, migrations, fingerprint: 'other', marker: 'template data' });

        const { status, output } = sbx.run('wt-db.sh', 'ensure-ready');

        expect(status).toBe(0);
        expect(output).toContain('building');
        expect(sbx.migrations(DB)).toEqual([100, 200, 300]);
        expect(sbx.hasMarker(DB)).toBe(false);
        expect(sbx.hasMarker(TEMPLATE)).toBe(true);
        expect(mutations().join('\n')).not.toContain('--reset');
    });

    it('builds from empty when the template does not exist', () => {
        const { status, output } = sbx.run('wt-db.sh', 'ensure-ready');

        expect(status).toBe(0);
        expect(output).toContain('does not exist');
        expect(sbx.migrations(DB)).toEqual([100, 200, 300]);
    });

    it.each([
        { count: 13, seeds: true },
        { count: 16, seeds: false }
    ])('with $count test users, seeds again: $seeds', ({ count, seeds }) => {
        sbx.seedDb({
            name: TEMPLATE,
            migrations: [100, 200, 300],
            fingerprint: sbx.checkoutFingerprint()
        });
        sbx.setTestUsers(count);

        sbx.run('wt-db.sh', 'ensure-ready');

        expect(sbx.calls().includes('pnpm db:seed:test-users')).toBe(seeds);
    });

    it('counts every user of the test-users seed, and none of the example seed', () => {
        const root = path.resolve(import.meta.dirname, '../..');
        const read = (file: string) => readFileSync(path.join(root, file), 'utf8');
        const script = read('scripts/worktree/wt-db.sh');
        const ignored = new RegExp(script.match(/email !~ '([^']+)'/)?.[1] ?? 'missing');
        const emails = [
            ...read('packages/seed/src/test-users/testUsers.seed.ts').matchAll(
                /\bemail: '([^']+@local\.test)'/g
            )
        ].map(([, email]) => email as string);

        expect(script).toContain(`\nTEST_USERS=${emails.length}\n`);
        expect(emails.filter((email) => ignored.test(email))).toEqual([]);
        expect(ignored.test('venue-owner-julieta@local.test')).toBe(true);
        expect(ignored.test('e2e-tourist@local.test')).toBe(true);
    });

    it('never sends Cloudinary credentials to any step', () => {
        sbx.seedDb({ name: TEMPLATE, migrations: [100, 300], fingerprint: 'old' });
        sbx.setTestUsers(0);

        sbx.run('wt-db.sh', 'ensure-ready');

        expect(sbx.calls()).toContain('pnpm db:seed:test-users');
        expect(sbx.cloudinarySeen()).toEqual(['cloudinary=[]']);
    });
});

describe('wt-db.sh ensure-ready on a pre-existing database', () => {
    it.each([
        { name: 'no pending mark', pending: null },
        { name: 'a pending mark for another database', pending: 'worktree_other' }
    ])('never drops it, even when it diverges, with $name', ({ pending }) => {
        sbx.seedDb({ name: TEMPLATE, migrations: [100], fingerprint: 'old' });
        sbx.seedDb({ name: DB, migrations: [100, 250], marker: 'work in progress' });
        sbx.writeState({ db: DB, servers: [], dbHealPending: pending });

        sbx.run('wt-db.sh', 'ensure-ready');

        expect(sbx.hasMarker(DB)).toBe(true);
        expect(sbx.calls().filter((call) => /^(dropdb|createdb)/.test(call))).toEqual([]);
    });

    it.each([
        TEMPLATE,
        'hospeda_dev'
    ])('refuses to drop %s even when the state marks it as unfinished', (name) => {
        sbx.seedDb({ name, migrations: [100], marker: 'shared' });
        sbx.writeState({ db: name, servers: [], dbHealPending: name });

        const { status } = sbx.run('wt-db.sh', 'ensure-ready');

        expect(status).not.toBe(0);
        expect(sbx.hasMarker(name)).toBe(true);
    });
});

describe('wt-create.sh with an unusable template', () => {
    it.each([
        { name: 'stale', seed: { migrations: [100], fingerprint: 'old' } },
        { name: 'without a manifest', seed: { migrations: [100] } },
        { name: 'missing', seed: null }
    ])('warns and still creates the worktree when it is $name', ({ seed }) => {
        if (seed) sbx.seedDb({ name: TEMPLATE, ...seed });

        const { status, output } = sbx.run('wt-create.sh', 'feat', 'demo');

        expect(output).toContain('WARN: DB template');
        expect(status).toBe(0);
        expect(existsSync(path.join(sbx.repo, '..', 'wt-demo', '.qz', 'project.json'))).toBe(true);
    });

    it('does not warn when the template is current', () => {
        sbx.seedDb({
            name: TEMPLATE,
            migrations: [100, 200, 300],
            fingerprint: sbx.checkoutFingerprint()
        });

        const { status, output } = sbx.run('wt-create.sh', 'feat', 'demo');

        expect(status).toBe(0);
        expect(output).not.toContain('WARN: DB template');
    });
});

describe('wt-up.sh', () => {
    it('builds the packages before it touches any database', () => {
        sbx.seedDb({ name: TEMPLATE, migrations: [100], fingerprint: 'old' });

        sbx.run('wt-up.sh', '--refresh');

        const calls = sbx.calls();
        const build = calls.indexOf('build packages');
        const firstDbCall = calls.findIndex((call) => /^(psql|createdb|pnpm db:)/.test(call));
        expect(build).toBeGreaterThanOrEqual(0);
        expect(firstDbCall).toBeGreaterThan(build);
    });
});

describe('template.sh build-candidate', () => {
    it('builds and stamps a candidate from a current, built checkout', () => {
        const { status, output } = sbx.run('template.sh', 'build-candidate', CANDIDATE);

        expect(output).toContain('template manifest written');
        expect(status).toBe(0);
        expect(sbx.databases()).toEqual([CANDIDATE]);
        expect(sbx.migrations(CANDIDATE)).toEqual([100, 200, 300]);
        expect(sbx.cloudinarySeen()).toContain('cloudinary=[]');
        expect(sbx.comment()).toBeNull();
    });

    it.each([
        TEMPLATE,
        'hospeda_dev',
        DB,
        `${TEMPLATE}_backup_20261224t053702z`,
        `${TEMPLATE}_candidate_`,
        `${TEMPLATE}_candidate_Upper`,
        `x${CANDIDATE}`,
        `${CANDIDATE};drop`,
        `${TEMPLATE}_candidate_${'x'.repeat(60)}`
    ])('refuses the name %s without touching any database', (name) => {
        const { status, output } = sbx.run('template.sh', 'build-candidate', name);

        expect(status).toBe(2);
        expect(output).toContain('is not a candidate name');
        expect(sbx.calls()).toEqual([]);
    });

    it('refuses a checkout that is behind origin', () => {
        // Arrange: origin moves on, and this checkout stays where it was.
        const seedFile = path.join(sbx.repo, 'packages/seed/src/cli.ts');
        writeFileSync(seedFile, 'export const seed = 2;\n');
        sbx.git('commit', '-q', '--no-verify', '-am', 'newer seed');
        sbx.git('push', '-q', 'origin', 'staging');
        sbx.git('reset', '-q', '--hard', 'HEAD~1');
        sbx.git('update-ref', 'refs/remotes/origin/staging', 'HEAD');

        // Act
        const { status, output } = sbx.run('template.sh', 'build-candidate', CANDIDATE);

        // Assert
        expect(status).toBe(2);
        expect(output).toContain('differ from origin/staging');
        expect(sbx.calls()).toEqual([]);
    });

    it('refuses when origin cannot be reached', () => {
        sbx.git('remote', 'set-url', 'origin', path.join(sbx.repo, 'nowhere.git'));

        const { status, output } = sbx.run('template.sh', 'build-candidate', CANDIDATE);

        expect(status).toBe(2);
        expect(output).toContain('cannot fetch');
        expect(sbx.calls()).toEqual([]);
    });

    it('refuses when the seed CLI does not load, and shows the original error', () => {
        sbx.failOn('--help');

        const { status, output } = sbx.run('template.sh', 'build-candidate', CANDIDATE);

        expect(status).toBe(2);
        expect(output).toContain('boom: missing export');
        expect(output).toContain('build packages');
        expect(mutations()).toEqual([]);
    });

    it('leaves the failed step, its log and a comment on the database', () => {
        sbx.failOn('--poi-catalog');

        const { status, output } = sbx.run('template.sh', 'build-candidate', CANDIDATE);

        const log = path.join(sbx.repo, '.qz', 'wt-logs', `template-${CANDIDATE}.log`);
        expect(status).toBe(1);
        expect(output).toContain('ERROR: seed failed');
        expect(output).toContain(log);
        expect(readFileSync(log, 'utf8')).toContain('boom: missing export');
        expect(sbx.comment()).toContain(`COMMENT ON DATABASE ${CANDIDATE}`);
        expect(sbx.comment()).toContain('seed failed');
        expect(sbx.comment()).toContain(log);
    });
});
