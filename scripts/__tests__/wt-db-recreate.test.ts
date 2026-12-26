/**
 * @fileoverview
 * HOS-3249: `wt-db.sh recreate`, which `hops db-fresh` runs, leaves the database
 * matching its checkout even when `hospeda_template` is stale, and never drops a
 * database that the checkout does not own.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
    createWorktreeDbSandbox,
    TEMPLATE,
    type WorktreeDbSandbox
} from './helpers/worktree-db-sandbox';

const DEV = 'hospeda_dev';
const WT_DB = 'worktree_linked';

let sbx: WorktreeDbSandbox;
beforeEach(() => {
    sbx = createWorktreeDbSandbox();
});
afterEach(() => sbx.dispose());

/** Calls that create or drop a database. */
const lifecycle = (): readonly string[] =>
    sbx.calls().filter((call) => /^(createdb|dropdb)/.test(call));

describe('wt-db.sh recreate in the main clone', () => {
    it('brings the dev database up to date when the template is stale', () => {
        sbx.seedDb({ name: TEMPLATE, migrations: [100, 200], fingerprint: 'old' });
        sbx.seedDb({ name: DEV, migrations: [100], marker: 'old data' });

        const { status } = sbx.run('wt-db.sh', 'recreate', DEV);

        expect(status).toBe(0);
        expect(sbx.hasMarker(DEV)).toBe(false);
        expect(sbx.migrations(DEV)).toEqual([100, 200, 300]);
        const calls = sbx.calls();
        const build = calls.indexOf('build packages');
        expect(build).toBeGreaterThan(-1);
        expect(build).toBeLessThan(calls.findIndex((call) => call.startsWith('dropdb')));
    });

    it('neither builds nor migrates when the template is current', () => {
        sbx.seedDb({
            name: TEMPLATE,
            migrations: [100, 200, 300],
            fingerprint: sbx.checkoutFingerprint()
        });
        sbx.seedDb({ name: DEV, migrations: [100] });

        const { status } = sbx.run('wt-db.sh', 'recreate', DEV);

        expect(status).toBe(0);
        expect(sbx.migrations(DEV)).toEqual([100, 200, 300]);
        expect(sbx.calls().filter((call) => /^(pnpm|build)/.test(call))).toEqual([]);
    });

    it('rebuilds from empty when the template diverged, with servers still running', () => {
        sbx.seedDb({ name: TEMPLATE, migrations: [100, 250], fingerprint: 'old' });
        sbx.seedDb({ name: DEV, migrations: [100] });
        sbx.connectClients();

        const { status } = sbx.run('wt-db.sh', 'recreate', DEV);

        expect(status).toBe(0);
        expect(sbx.migrations(DEV)).toEqual([100, 200, 300]);
        expect(sbx.migrations(TEMPLATE)).toEqual([100, 250]);
    });

    it('does not record the dev database as a worktree one, nor edit the env file', () => {
        sbx.seedDb({ name: TEMPLATE, migrations: [100], fingerprint: 'old' });

        const { status } = sbx.run('wt-db.sh', 'recreate', DEV);

        expect(status).toBe(0);
        const recorded = existsSync(path.join(sbx.repo, '.qz', 'worktree-state.local.json'))
            ? sbx.state().db
            : null;
        expect(recorded ?? null).toBeNull();
        expect(readFileSync(path.join(sbx.repo, '.env.local'), 'utf8')).toContain('=unset');
    });

    it('keeps the database when the packages do not build', () => {
        sbx.seedDb({ name: TEMPLATE, migrations: [100], fingerprint: 'old' });
        sbx.seedDb({ name: DEV, migrations: [100], marker: 'data' });
        const config = path.join(sbx.repo, '.qz', 'project.json');
        const project = JSON.parse(readFileSync(config, 'utf8'));
        project.worktree.build = 'false';
        writeFileSync(config, JSON.stringify(project));

        const { status } = sbx.run('wt-db.sh', 'recreate', DEV);

        expect(status).not.toBe(0);
        expect(sbx.hasMarker(DEV)).toBe(true);
    });

    it('fails when the database cannot be brought up to date', () => {
        sbx.seedDb({ name: TEMPLATE, migrations: [100], fingerprint: 'old' });
        sbx.failOn('db:migrate');

        const { status, output } = sbx.run('wt-db.sh', 'recreate', DEV);

        expect(status).not.toBe(0);
        expect(output).not.toContain('DB ready');
    });

    it.each(['', TEMPLATE, 'worktree_other'])('refuses to recreate "%s"', (name) => {
        sbx.seedDb({ name: TEMPLATE, migrations: [100], fingerprint: 'old' });
        sbx.seedDb({ name: 'worktree_other', migrations: [100] });

        const { status } = sbx.run('wt-db.sh', 'recreate', name);

        expect(status).not.toBe(0);
        expect(lifecycle()).toEqual([]);
    });
});

describe('wt-db.sh recreate in a linked worktree', () => {
    /** Runs the script from a linked worktree whose state records `db`. */
    const recreateLinked = (db: string) => {
        const linked = path.join(path.dirname(sbx.repo), 'linked');
        sbx.git('worktree', 'add', '-q', linked, '-b', 'feat/linked');
        mkdirSync(path.join(linked, '.qz'), { recursive: true });
        const state = path.join(linked, '.qz', 'worktree-state.local.json');
        writeFileSync(state, JSON.stringify({ db, servers: [], dbHealPending: null }));
        const result = sbx.runIn(linked, 'wt-db.sh', 'recreate', db);
        return { ...result, state: JSON.parse(readFileSync(state, 'utf8')) };
    };

    it('recreates its own database and records it', () => {
        sbx.seedDb({ name: TEMPLATE, migrations: [100, 200], fingerprint: 'old' });
        sbx.seedDb({ name: WT_DB, migrations: [100], marker: 'old data' });

        const { status, state } = recreateLinked(WT_DB);

        expect(status).toBe(0);
        expect(sbx.hasMarker(WT_DB)).toBe(false);
        expect(sbx.migrations(WT_DB)).toEqual([100, 200, 300]);
        expect(state).toMatchObject({ db: WT_DB, dbHealPending: null });
    });

    it('marks the database as unfinished when a step fails, so wt-up starts over', () => {
        sbx.seedDb({ name: TEMPLATE, migrations: [100], fingerprint: 'old' });
        sbx.failOn('db:migrate');

        const { status, state } = recreateLinked(WT_DB);

        expect(status).not.toBe(0);
        expect(state.dbHealPending).toBe(WT_DB);
    });

    it.each([DEV, TEMPLATE])('never touches %s, even when its state names it', (name) => {
        if (name !== TEMPLATE) sbx.seedDb({ name: TEMPLATE, migrations: [100] });
        sbx.seedDb({ name, migrations: [100], marker: 'data' });

        const { status } = recreateLinked(name);

        expect(status).not.toBe(0);
        expect(lifecycle()).toEqual([]);
        expect(sbx.hasMarker(name)).toBe(true);
    });
});
