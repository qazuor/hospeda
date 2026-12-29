/**
 * HOS-4519: an ADMIN translates a record with AI through a permission of its own, while the
 * AI configuration stays with SUPER_ADMIN. The grants come from data-migration 0262 and are read
 * back from `role_permission` in a real PostgreSQL; only the AI provider is stubbed.
 */
import { destinations, eq, getDb, rolePermission, users } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { generateText } = vi.hoisted(() => ({ generateText: vi.fn() }));
vi.mock('../../../src/services/ai-service.factory', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/services/ai-service.factory')>()),
    createConfiguredAiService: vi.fn(async () => ({ generateText, streamText: vi.fn() }))
}));

import { up as grantTranslation } from '../../../../../packages/seed/src/data-migrations/0262-hos-4519-ai-translation-permission';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import {
    invalidateRolePermissionsCache,
    readPermissionsForRolesUncached
} from '../../../src/utils/role-permissions-cache';
import { testDb } from '../../e2e/setup/test-database';
import { seededPermissionsFor } from '../helpers/seeded-role-permissions';

const ACTOR_ID = crypto.randomUUID();
const RECORD_ID = crypto.randomUUID();
const TRANSLATE = '/api/v1/admin/ai/translate';

/** Every address of the AI configuration, with its method. */
const CONFIGURATION = [
    ['GET', '/credentials'],
    ['POST', '/credentials'],
    ['PATCH', '/credentials/openai'],
    ['DELETE', '/credentials/openai'],
    ['POST', '/credentials/openai/rotate'],
    ['POST', '/credentials/openai/sync-models'],
    ['POST', '/credentials/sync-models/preview'],
    ['GET', '/settings'],
    ['PUT', '/settings'],
    ['GET', '/prompts'],
    ['POST', '/prompts'],
    ['PUT', `/prompts/${RECORD_ID}/activate`],
    ['GET', '/usage/monthly'],
    ['GET', '/usage/daily'],
    ['GET', '/usage/by-user'],
    ['GET', '/usage/by-feature'],
    ['GET', '/usage/by-feature-model'],
    ['GET', '/usage/by-model'],
    ['GET', '/usage/by-provider']
] as const;

describe('HOS-4519 AI translation permission', () => {
    let app: ReturnType<typeof initApp>;
    const held = new Map<RoleEnum, PermissionEnum[]>();

    const send = (input: {
        readonly method: string;
        readonly path: string;
        readonly role: RoleEnum;
        readonly permissions?: readonly PermissionEnum[];
        readonly body?: Record<string, unknown>;
    }) =>
        app.request(input.path, {
            method: input.method,
            headers: {
                'content-type': 'application/json',
                'user-agent': 'vitest',
                'x-mock-actor-id': ACTOR_ID,
                'x-mock-actor-role': input.role,
                'x-mock-actor-permissions': JSON.stringify(
                    input.permissions ?? held.get(input.role) ?? []
                )
            },
            ...(input.method !== 'GET' && { body: JSON.stringify(input.body ?? {}) })
        });

    const record = { entityType: 'destination', entityId: RECORD_ID } as const;
    const readRecord = async () => {
        const [row] = await getDb()
            .select({ nameI18n: destinations.nameI18n })
            .from(destinations)
            .where(eq(destinations.id, RECORD_ID));
        return row?.nameI18n;
    };

    beforeAll(async () => {
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        await testDb.setup();
        await testDb.clean();
        validateApiEnv();
        app = initApp();

        await getDb()
            .insert(users)
            .values({
                id: ACTOR_ID,
                email: `hos4519-${ACTOR_ID}@example.com`,
                displayName: 'HOS-4519 fixture'
            });
        // An environment seeded before the change: every grant but the new one, then the migration.
        const roles = [RoleEnum.ADMIN, RoleEnum.EDITOR] as const;
        const rows = roles.flatMap((role) =>
            seededPermissionsFor({ role })
                .filter((permission) => permission !== PermissionEnum.AI_TRANSLATION_MANAGE)
                .map((permission) => ({ role, permission }))
        );
        await getDb().insert(rolePermission).values(rows).onConflictDoNothing();
        await grantTranslation({ db: getDb() } as unknown as Parameters<
            typeof grantTranslation
        >[0]);

        invalidateRolePermissionsCache();
        for (const role of roles) {
            held.set(role, await readPermissionsForRolesUncached({ roles: [role] }));
        }
    });

    beforeEach(async () => {
        generateText.mockReset();
        generateText.mockResolvedValue({
            text: 'Hill',
            usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
            provider: 'stub',
            model: 'stub-model',
            finishReason: 'stop'
        });
        await getDb().delete(destinations).where(eq(destinations.id, RECORD_ID));
        await getDb()
            .insert(destinations)
            .values({
                id: RECORD_ID,
                slug: `hos4519-${RECORD_ID}`,
                name: 'Colón',
                summary: '',
                description: '',
                destinationType: 'CITY',
                path: `/test/hos4519-${RECORD_ID}`,
                pathIds: '',
                level: 4,
                visibility: 'PUBLIC',
                lifecycleState: 'ACTIVE',
                moderationState: 'APPROVED',
                location: { coordinates: { lat: '-32.22', long: '-58.14' } },
                nameI18n: { es: 'Colón', en: '', pt: '' }
            });
    });

    afterAll(async () => {
        await testDb.clean();
        invalidateRolePermissionsCache();
        await testDb.teardown();
    });

    it('the migration grants it to SUPER_ADMIN and ADMIN, and to nobody else', async () => {
        const rows = await getDb()
            .select({ role: rolePermission.role })
            .from(rolePermission)
            .where(eq(rolePermission.permission, PermissionEnum.AI_TRANSLATION_MANAGE));
        expect(rows.map(({ role }) => role).sort()).toEqual([RoleEnum.ADMIN, RoleEnum.SUPER_ADMIN]);
        expect(held.get(RoleEnum.ADMIN)).not.toContain(PermissionEnum.AI_SETTINGS_MANAGE);
    });

    it('an ADMIN translates a record and the translation is stored', async () => {
        const res = await send({
            method: 'POST',
            path: TRANSLATE,
            role: RoleEnum.ADMIN,
            body: { ...record, sourceLocale: 'es' }
        });
        expect(res.status).toBe(200);
        expect(await readRecord()).toMatchObject({ es: 'Colón', en: 'Hill', pt: 'Hill' });
    });

    it('an ADMIN corrects a translation by hand', async () => {
        const res = await send({
            method: 'PUT',
            path: `${TRANSLATE}/override`,
            role: RoleEnum.ADMIN,
            body: { ...record, locale: 'en', fieldType: 'name', value: 'Colon city' }
        });
        expect(res.status).toBe(200);
        expect(await readRecord()).toMatchObject({ en: 'Colon city' });
    });

    it('the batch asks for the AI configuration permission: 403 for an ADMIN', async () => {
        const batch = {
            method: 'POST',
            path: `${TRANSLATE}/batch`,
            body: { entityType: 'destination', batchSize: 1 }
        } as const;
        expect((await send({ ...batch, role: RoleEnum.ADMIN })).status).toBe(403);
        expect(generateText).not.toHaveBeenCalled();
        expect(await readRecord()).toEqual({ es: 'Colón', en: '', pt: '' });

        const everyOther = Object.values(PermissionEnum).filter(
            (permission) => permission !== PermissionEnum.AI_SETTINGS_MANAGE
        );
        const refused = await send({ ...batch, role: RoleEnum.ADMIN, permissions: everyOther });
        expect(refused.status).toBe(403);

        const permissions = [
            ...(held.get(RoleEnum.ADMIN) ?? []),
            PermissionEnum.AI_SETTINGS_MANAGE
        ];
        const allowed = await send({ ...batch, role: RoleEnum.ADMIN, permissions });
        expect(allowed.status).toBe(200);
    });

    it.each(CONFIGURATION)('an ADMIN gets 403 from %s %s', async (method, path) => {
        const res = await send({ method, path: `/api/v1/admin/ai${path}`, role: RoleEnum.ADMIN });
        expect(res.status).toBe(403);
    });

    it.each([
        ['an EDITOR', RoleEnum.EDITOR],
        ['an ADMIN left without the permission', RoleEnum.ADMIN]
    ] as const)('%s gets 403 and nothing is translated', async (_name, role) => {
        const permissions = (held.get(role) ?? []).filter(
            (permission) => permission !== PermissionEnum.AI_TRANSLATION_MANAGE
        );
        expect(permissions.length).toBeGreaterThan(0);
        for (const [method, path] of [
            ['POST', TRANSLATE],
            ['POST', `${TRANSLATE}/batch`],
            ['PUT', `${TRANSLATE}/override`]
        ] as const) {
            const res = await send({
                method,
                path,
                role,
                permissions,
                body: { ...record, locale: 'en', fieldType: 'name', value: 'x' }
            });
            expect(res.status, path).toBe(403);
        }
        expect(generateText).not.toHaveBeenCalled();
        expect(await readRecord()).toEqual({ es: 'Colón', en: '', pt: '' });
    });
});
