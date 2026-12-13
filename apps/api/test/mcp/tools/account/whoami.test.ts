/**
 * HOS-2790 — `whoami`: the visible name, the environment and the verticals in
 * which the account has listings, and nothing else.
 *
 * @module test/mcp/tools/account/whoami
 */

import { PublicationStatusEnum, ServiceErrorCode, VerticalEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { findById, readRows, fakeEnv } = vi.hoisted(() => ({
    findById: vi.fn(),
    readRows: vi.fn(),
    fakeEnv: {
        HOSPEDA_DEPLOY_ENV: 'prod' as string | undefined,
        HOSPEDA_SITE_URL: 'http://localhost:4321'
    }
}));

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    UserModel: class {
        findById = findById;
    }
}));
vi.mock('../../../../src/utils/env', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../../src/utils/env')>()),
    env: fakeEnv
}));
vi.mock('../../../../src/mcp/tools/listing/list-my-listings', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('../../../../src/mcp/tools/listing/list-my-listings')
    >()),
    readMyListingRows: readRows
}));

import { whoamiTool } from '../../../../src/mcp/tools/account/whoami';
import { MCP_TOOL_DEFINITIONS } from '../../../../src/mcp/tools/registry';
import { runTool } from '../../../../src/mcp/tools/run-tool';

const USER_ID = '1f2e3d4c-5b6a-4789-8abc-def012345678';
const GUEST_ID = '00000000-0000-4000-8000-000000000000';
const context = { channel: 'mcp' } as const;

const actor = (overrides: Partial<Actor> = {}): Actor =>
    ({ id: USER_ID, roles: ['HOST'], permissions: [], emailVerified: true, ...overrides }) as Actor;

const listing = (id: string) => ({
    id,
    name: `Listing ${id}`,
    publicationStatus: PublicationStatusEnum.PUBLISHED
});

/** The rows `readMyListingRows` returns, with listings in the given verticals. */
function rows({ accommodation = 0, venue = 0, experience = 0 } = {}) {
    const make = (count: number) => ({
        rows: Array.from({ length: count }, (_, index) => listing(`l${index}`)),
        total: count
    });
    return {
        data: {
            [VerticalEnum.ACCOMMODATION]: make(accommodation),
            [VerticalEnum.VENUE]: make(venue),
            [VerticalEnum.EXPERIENCE]: make(experience)
        }
    };
}

const userRow = {
    id: USER_ID,
    displayName: 'Ana Host',
    firstName: 'Ana',
    lastName: 'Pérez',
    email: 'ana.perez@example.com',
    phone: '+5493442000000'
};

describe('whoami', () => {
    beforeEach(() => {
        fakeEnv.HOSPEDA_DEPLOY_ENV = 'prod';
        findById.mockResolvedValue(userRow);
        readRows.mockResolvedValue(rows({ accommodation: 2, experience: 1 }));
    });

    afterEach(() => {
        findById.mockReset();
        readRows.mockReset();
    });

    it('is registered', () => {
        expect(MCP_TOOL_DEFINITIONS.map((tool) => tool.name)).toContain('whoami');
    });

    it('returns the name, the environment and the verticals with listings', async () => {
        // Act
        const outcome = await runTool({
            definition: whoamiTool,
            actor: actor(),
            input: {},
            context
        });

        // Assert
        expect(outcome).toEqual({
            ok: true,
            data: {
                displayName: 'Ana Host',
                environment: 'prod',
                verticals: ['accommodation', 'experience']
            }
        });
    });

    it('does not expose the email, the phone or any id', async () => {
        // Act
        const outcome = await runTool({
            definition: whoamiTool,
            actor: actor(),
            input: {},
            context
        });

        // Assert
        const serialized = JSON.stringify(outcome);
        expect(serialized).not.toContain('ana.perez@example.com');
        expect(serialized).not.toContain('example.com');
        expect(serialized).not.toContain('+5493442000000');
        expect(serialized).not.toContain(USER_ID);
        expect(Object.keys((outcome as { data: object }).data).sort()).toEqual([
            'displayName',
            'environment',
            'verticals'
        ]);
    });

    it('falls back to first and last name, then to null', async () => {
        // Arrange
        findById.mockResolvedValueOnce({ ...userRow, displayName: null });
        const named = await runTool({ definition: whoamiTool, actor: actor(), input: {}, context });
        findById.mockResolvedValueOnce({ id: USER_ID, displayName: null });
        const nameless = await runTool({
            definition: whoamiTool,
            actor: actor(),
            input: {},
            context
        });

        // Assert
        expect(named).toMatchObject({ ok: true, data: { displayName: 'Ana Pérez' } });
        expect(nameless).toMatchObject({ ok: true, data: { displayName: null } });
    });

    it('returns no verticals for an account without listings', async () => {
        // Arrange
        readRows.mockResolvedValue(rows());

        // Act
        const outcome = await runTool({
            definition: whoamiTool,
            actor: actor(),
            input: {},
            context
        });

        // Assert
        expect(outcome).toMatchObject({ ok: true, data: { verticals: [] } });
    });

    it('leaves out a vertical whose only rows are in a state the summary does not count', async () => {
        // Arrange
        const base = rows({ accommodation: 1 });
        const purged = [{ ...listing('p1'), publicationStatus: PublicationStatusEnum.PURGED }];
        readRows.mockResolvedValue({
            data: { ...base.data, [VerticalEnum.VENUE]: { rows: purged, total: 1 } }
        });

        // Act
        const outcome = await runTool({
            definition: whoamiTool,
            actor: actor(),
            input: {},
            context
        });

        // Assert
        expect(outcome).toMatchObject({ ok: true, data: { verticals: ['accommodation'] } });
    });

    it.each([
        ['prod', 'prod'],
        ['preview', 'staging'],
        ['dev', 'dev'],
        ['test', 'dev'],
        [undefined, 'unknown']
    ])('reports HOSPEDA_DEPLOY_ENV=%s as %s', async (deployEnv, expected) => {
        // Arrange
        fakeEnv.HOSPEDA_DEPLOY_ENV = deployEnv;

        // Act
        const outcome = await runTool({
            definition: whoamiTool,
            actor: actor(),
            input: {},
            context
        });

        // Assert
        expect(outcome).toMatchObject({ ok: true, data: { environment: expected } });
    });

    it('refuses a guest actor without reading anything', async () => {
        // Act
        const outcome = await runTool({
            definition: whoamiTool,
            actor: actor({ id: GUEST_ID, roles: ['GUEST'] as Actor['roles'] }),
            input: {},
            context
        });

        // Assert
        expect(outcome.ok).toBe(false);
        expect(findById).not.toHaveBeenCalled();
        expect(readRows).not.toHaveBeenCalled();
    });

    it('rejects unknown input keys', async () => {
        // Act
        const outcome = await runTool({
            definition: whoamiTool,
            actor: actor(),
            input: { userId: USER_ID },
            context
        });

        // Assert
        expect(outcome.ok).toBe(false);
    });

    it('reports a listing read failure', async () => {
        // Arrange
        readRows.mockResolvedValue({
            error: { code: ServiceErrorCode.SERVICE_UNAVAILABLE, message: 'down' }
        });

        // Act
        const outcome = await runTool({
            definition: whoamiTool,
            actor: actor(),
            input: {},
            context
        });

        // Assert
        expect(outcome.ok).toBe(false);
    });
});
