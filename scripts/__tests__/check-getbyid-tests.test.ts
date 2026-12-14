/**
 * @fileoverview
 * Tests for `scripts/check-getbyid-tests.sh` (SPEC-083, HOS-2861).
 *
 * The script reads `packages/service-core/...` relative to its working
 * directory, so each case runs it from a throwaway fixture root holding a COPY
 * of the real service-core `src/`, CRUD contract and registry entries. The
 * baseline case proves the real tree passes; every other case applies one
 * mutation to the copy and asserts the guard turns red, so a rule that stops
 * firing is caught here before it lets a regression through in CI.
 *
 * Rule 6 is the one these cases exist for: getById coverage must not be
 * opt-out-able, neither by an entry declaring `notApplicable.getById` nor by
 * the contract gating its getById block on that key.
 */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../..');
const SCRIPT_PATH = path.join(REPO_ROOT, 'scripts/check-getbyid-tests.sh');
const SERVICE_CORE = 'packages/service-core';
const CONTRACTS = `${SERVICE_CORE}/test/contracts`;
const CONTRACT = `${CONTRACTS}/crud-contract.ts`;
const ENTRIES = `${CONTRACTS}/entries`;
const PEOPLE_ENTRIES = `${ENTRIES}/people.entries.ts`;

interface RunResult {
    readonly exitCode: number;
    readonly stdout: string;
}

let fixtureRoot = '';

/** Runs the real guard script from the fixture root. */
function runGuard(): RunResult {
    try {
        const stdout = execFileSync('bash', [SCRIPT_PATH], {
            cwd: fixtureRoot,
            encoding: 'utf8'
        });
        return { exitCode: 0, stdout };
    } catch (error) {
        const err = error as { status: number | null; stdout: string };
        return { exitCode: err.status ?? 1, stdout: err.stdout };
    }
}

/** Rewrites one fixture file, failing loudly if the anchor is gone. */
function mutate(input: { readonly file: string; readonly from: string; readonly to: string }) {
    const target = path.join(fixtureRoot, input.file);
    const before = readFileSync(target, 'utf8');
    expect(before).toContain(input.from);
    writeFileSync(target, before.replace(input.from, input.to));
}

/** The entry anchor every opt-out mutation attaches its `notApplicable` to. */
const USER_SERVICE_ANCHOR = "name: 'UserService',";

describe('check-getbyid-tests.sh (SPEC-083, HOS-2861)', () => {
    beforeAll(() => {
        fixtureRoot = mkdtempSync(path.join(tmpdir(), 'check-getbyid-'));
        mkdirSync(path.join(fixtureRoot, SERVICE_CORE), { recursive: true });
        cpSync(
            path.join(REPO_ROOT, SERVICE_CORE, 'src'),
            path.join(fixtureRoot, SERVICE_CORE, 'src'),
            { recursive: true }
        );
    });

    beforeEach(() => {
        // Restore the contract and entries to the real tree before each case.
        rmSync(path.join(fixtureRoot, CONTRACTS), { recursive: true, force: true });
        mkdirSync(path.join(fixtureRoot, CONTRACTS), { recursive: true });
        cpSync(path.join(REPO_ROOT, CONTRACT), path.join(fixtureRoot, CONTRACT));
        cpSync(path.join(REPO_ROOT, ENTRIES), path.join(fixtureRoot, ENTRIES), {
            recursive: true
        });
    });

    afterAll(() => {
        rmSync(fixtureRoot, { recursive: true, force: true });
    });

    it('passes on an unmodified copy of the real contract and registry', () => {
        // Act
        const result = runGuard();

        // Assert
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toContain('OK — getById assertions are exact');
    });

    it('fails when a registry entry opts out of getById', () => {
        // Arrange
        mutate({
            file: PEOPLE_ENTRIES,
            from: USER_SERVICE_ANCHOR,
            to: `${USER_SERVICE_ANCHOR}\n        notApplicable: { getById: 'skipped' },`
        });

        // Act
        const result = runGuard();

        // Assert
        expect(result.exitCode).toBe(1);
        expect(result.stdout).toContain('declares a getById opt-out in notApplicable');
    });

    it('fails when a registry entry opts out of one getById case with a quoted key', () => {
        // Arrange
        mutate({
            file: PEOPLE_ENTRIES,
            from: USER_SERVICE_ANCHOR,
            to: `${USER_SERVICE_ANCHOR}\n        notApplicable: {\n            'getById.success': 'skipped'\n        },`
        });

        // Act
        const result = runGuard();

        // Assert
        expect(result.exitCode).toBe(1);
        expect(result.stdout).toContain('declares a getById opt-out in notApplicable');
    });

    it('fails when the contract gates its getById cases on notApplicable.getById', () => {
        // Arrange
        mutate({
            file: CONTRACT,
            from: "describe('getById', () => {",
            to: "if (!notApplicable.getById) describe('getById', () => {"
        });

        // Act
        const result = runGuard();

        // Assert
        expect(result.exitCode).toBe(1);
        expect(result.stdout).toContain('gates the getById cases on notApplicable.getById');
    });

    it('fails when a BaseCrudService subclass has no registry entry', () => {
        // Arrange
        mutate({
            file: PEOPLE_ENTRIES,
            from: USER_SERVICE_ANCHOR,
            to: "name: 'UserServiceRenamed',"
        });

        // Act
        const result = runGuard();

        // Assert
        expect(result.exitCode).toBe(1);
        expect(result.stdout).toContain('BaseCrudService subclasses with no contract entry');
    });
});
