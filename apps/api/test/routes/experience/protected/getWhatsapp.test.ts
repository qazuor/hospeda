/**
 * Tests for GET /api/v1/protected/experiences/:id/whatsapp (HOS-2709).
 *
 * A guest gets 401 and no number; any signed-in account, free or VIP (no plan is
 * consulted), gets the configured number of a published experience; an unknown,
 * deleted or unpublished experience answers the same 404; a published one with
 * no number answers `{ number: null }`; every answer is `private, no-store`.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const { findOne } = vi.hoisted(() => ({ findOne: vi.fn() }));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
        ...actual,
        ExperienceService: Object.assign(
            vi.fn().mockImplementation(function () {
                return { model: { findOne } };
            }),
            { ENTITY_NAME: 'experience' }
        )
    };
});

import { initApp } from '../../../../src/app';
import { handleGetExperienceWhatsapp } from '../../../../src/routes/experience/protected/getWhatsapp';
import { validateApiEnv } from '../../../../src/utils/env';

const ID = 'aaaaaaaa-0000-4000-8000-000000002709';
const NUMBER = '+54 9 343 7654321';
const published = {
    id: ID,
    deletedAt: null,
    publicationStatus: 'PUBLISHED',
    contactInfo: { whatsapp: NUMBER }
};

describe('GET /protected/experiences/:id/whatsapp', () => {
    it('answers 401 to a guest and never reaches the model', async () => {
        validateApiEnv();
        const app = await initApp();

        const res = await app.request(`/api/v1/protected/experiences/${ID}/whatsapp`, {
            headers: { 'user-agent': 'vitest', accept: 'application/json' }
        });

        expect(res.status).toBe(401);
        expect(await res.text()).not.toContain('7654321');
        expect(findOne).not.toHaveBeenCalled();
    });

    it('returns the configured number of a published experience with no plan check', async () => {
        findOne.mockResolvedValueOnce(published);

        const result = await handleGetExperienceWhatsapp({} as never, { id: ID });

        expect(result).toEqual({ number: NUMBER });
        expect(findOne).toHaveBeenCalledWith({ id: ID });
    });

    it('returns a null number when the owner configured none', async () => {
        findOne.mockResolvedValueOnce({ ...published, contactInfo: { workEmail: 'a@b.co' } });

        await expect(handleGetExperienceWhatsapp({} as never, { id: ID })).resolves.toEqual({
            number: null
        });
    });

    it.each([
        ['unknown', null],
        ['deleted', { ...published, deletedAt: new Date() }],
        ['unpublished', { ...published, publicationStatus: 'DRAFT' }]
    ])('throws the same NOT_FOUND for an %s experience', async (_name, row) => {
        findOne.mockResolvedValueOnce(row);

        await expect(handleGetExperienceWhatsapp({} as never, { id: ID })).rejects.toMatchObject({
            code: 'NOT_FOUND'
        });
    });

    it('is rate limited and private, no-store on every answer', () => {
        const source = readFileSync(
            resolve(__dirname, '../../../../src/routes/experience/protected/getWhatsapp.ts'),
            'utf8'
        );

        expect(source).toMatch(/customRateLimit:\s*\{\s*requests:\s*20,\s*windowMs:\s*60_000\s*\}/);
        expect(source).toMatch(/middlewares:\s*\[privateNoStoreMiddleware\(\)\]/);
    });
});
