/**
 * Unit tests for `fetchApi` with a `schema` (HOS-4318, AC-F5-2.1).
 *
 * Every body is invented. `SECRET` stands for a value of the answer or of the address: it must
 * not appear anywhere in the error.
 */

import es from '@repo/i18n/locales/es/admin-common.json';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { z } from 'zod';
import { fetchApi, noContent, paginatedSchema } from '@/lib/api/client';
import { type ApiContractError, ApiError, isApiContractError } from '@/lib/errors';

const SECRET = 'marked-secret@example.test';
const PATH = '/api/v1/admin/things';
const ThingSchema = z.object({ id: z.string(), size: z.number() });

const fetchMock = vi.fn();
const answer = (body: string | null, status = 200): void => {
    fetchMock.mockResolvedValueOnce(new Response(body, { status }));
};
const ok = (data: unknown): string => JSON.stringify({ success: true, data });

/** Runs a call that has to be refused and returns its error. */
async function refusalOf(call: Promise<unknown>): Promise<ApiContractError> {
    const error: unknown = await call.then(
        () => undefined,
        (cause: unknown) => cause
    );
    if (!isApiContractError(error)) throw new Error(`Not a contract error: ${String(error)}`);
    return error;
}

/** Everything a log or a report could take from an error. */
const everythingIn = (error: ApiContractError): string =>
    [
        JSON.stringify(error, Object.getOwnPropertyNames(error)),
        JSON.stringify(error.issues),
        String(error),
        String(error.cause)
    ].join('\n');

describe('fetchApi with a schema', () => {
    beforeEach(() => {
        fetchMock.mockReset();
        vi.stubGlobal('fetch', fetchMock);
        vi.stubEnv('VITE_API_URL', 'http://api.test/');
        vi.stubEnv('VITE_DEBUG_ACTOR_ID', '');
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    });

    it('should take the data out of the envelope and drop what the schema does not name', async () => {
        answer(ok({ id: 'a', size: 2, extra: true }), 201);
        const result = await fetchApi({ path: PATH, schema: ThingSchema });
        expect(result).toEqual({ data: { id: 'a', size: 2 }, status: 201 });
        expectTypeOf(result.data).toEqualTypeOf<{ id: string; size: number }>();
    });

    it.each([
        ['EMPTY', ''],
        ['EMPTY', ' \n'],
        ['MALFORMED', '{"success":true,'],
        ['UNSUCCESSFUL', '{"success":false,"data":{"id":"a","size":2}}'],
        ['UNSUCCESSFUL', '{"success":false,"error":{"code":"NOT_FOUND"}}'],
        ['INVALID', ok({ id: 'a', size: 'big' })],
        ['INVALID', 'null'],
        ['INVALID', '{"id":"a","size":2}'],
        ['INVALID', '{"success":true}']
    ])('should refuse with %s the body %j', async (reason, body) => {
        answer(body);
        const error = await refusalOf(
            fetchApi({ path: PATH, method: 'POST', schema: ThingSchema })
        );
        expect(error).toMatchObject({ reason, method: 'POST', status: 200, path: PATH });
        expect(error.message).toBe(es.toastErrors.api.unexpectedFormat);
        expect(error.message).toBe('La respuesta del servidor no tiene el formato esperado.');
    });

    it('should name the fields that failed', async () => {
        answer(ok({ items: [{ id: 'a', size: 1 }, { id: 5 }], pagination: null }));
        const schema = paginatedSchema(ThingSchema);
        const error = await refusalOf(fetchApi({ path: PATH, schema }));
        expect(error.issues).toEqual([
            { path: 'items.1.id', code: 'invalid_type' },
            { path: 'items.1.size', code: 'invalid_type' },
            { path: 'pagination', code: 'invalid_type' }
        ]);
    });

    it('should accept an empty body only when the route declares it', async () => {
        answer(null, 204);
        const result = await fetchApi({ path: PATH, method: 'DELETE', schema: noContent });
        expect(result).toEqual({ data: undefined, status: 204 });

        answer(null, 204);
        const optional = fetchApi({ path: PATH, schema: ThingSchema.optional() });
        expect((await refusalOf(optional)).reason).toBe('EMPTY');
    });

    it('should refuse broken JSON and unexpected data on a route without content', async () => {
        answer('<html>');
        expect((await refusalOf(fetchApi({ path: PATH, schema: noContent }))).reason).toBe(
            'MALFORMED'
        );
        answer(ok({ id: 'a' }));
        expect((await refusalOf(fetchApi({ path: PATH, schema: noContent }))).reason).toBe(
            'INVALID'
        );
    });

    it('should still answer an error status with ApiError', async () => {
        answer(JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: 'x' } }), 404);
        const call = fetchApi({ path: PATH, schema: ThingSchema });
        await expect(call).rejects.toBeInstanceOf(ApiError);
    });

    describe('what the error must not carry', () => {
        const values = z.object({
            kind: z.enum(['a']),
            byKey: z.record(z.string(), z.object({ size: z.number() })).optional(),
            either: z.union([ThingSchema, z.record(z.string(), z.number())]).optional()
        });

        it.each([
            ['a value of the body', ok({ kind: SECRET })],
            ['a body that is not JSON', `<p>${SECRET}</p>`],
            ['a refused envelope', JSON.stringify({ success: false, error: { message: SECRET } })],
            ['an envelope without its shape', JSON.stringify({ [SECRET]: SECRET })],
            ['a dynamic key', ok({ kind: 'a', byKey: { [SECRET]: { size: SECRET } } })],
            ['a dynamic key of a union', ok({ kind: 'a', either: { [SECRET]: SECRET } })],
            ['a key that a strict schema refuses', ok({ kind: 'a', [SECRET]: 1 })]
        ])('should leave out %s', async (_name, body) => {
            answer(body);
            const error = await refusalOf(fetchApi({ path: PATH, schema: values.strict() }));
            expect(everythingIn(error)).not.toContain(SECRET);
            expect(everythingIn(error)).not.toContain('marked');
        });

        it('should write a dynamic key as * and keep the names of the schema', async () => {
            answer(ok({ kind: 'a', byKey: { [SECRET]: { size: SECRET } } }));
            const error = await refusalOf(fetchApi({ path: PATH, schema: values }));
            expect(error.issues).toEqual([{ path: 'byKey.*.size', code: 'invalid_type' }]);
        });

        it.each([
            `${PATH}/${SECRET}/overview?q=${SECRET}`,
            `http://api.test${PATH}/${SECRET}/overview?q=${SECRET}#${SECRET}`
        ])('should leave out the ids and the query of %s', async (path) => {
            answer('');
            const error = await refusalOf(fetchApi({ path, schema: ThingSchema }));
            expect(error.path).toBe(`${PATH}/*/*`);
            expect(everythingIn(error)).not.toContain(SECRET);
        });

        it('should leave out a slug that looks like a fixed segment', async () => {
            const slug = 'persona-de-prueba';
            const refusedPath = async (path: string, route?: string): Promise<string> => {
                answer('');
                const error = await refusalOf(fetchApi({ path, route, schema: ThingSchema }));
                expect(everythingIn(error)).not.toContain(slug);
                return error.path;
            };
            expect(await refusedPath(`${PATH}/${slug}/overview`)).toBe(`${PATH}/*/*`);
            expect(await refusedPath(`/api/v1/public/${slug}`)).toBe('/*/*/*/*');
            const route = `${PATH}/:slug/overview`;
            expect(await refusedPath(`${PATH}/${slug}/overview?q=${slug}`, route)).toBe(route);
        });
    });
});

describe('fetchApi without a schema', () => {
    beforeEach(() => {
        fetchMock.mockReset();
        vi.stubGlobal('fetch', fetchMock);
        vi.stubEnv('VITE_API_URL', 'http://api.test/');
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    });

    it('should return the whole body as before, envelope included', async () => {
        answer(ok({ id: 'a', size: 'big' }));
        const result = await fetchApi<{ data: { id: string } }>({ path: PATH });
        expect(result).toEqual({
            data: { success: true, data: { id: 'a', size: 'big' } },
            status: 200
        });
    });

    it.each(['', '{"success":'])('should return an empty object for the body %j', async (body) => {
        answer(body);
        expect(await fetchApi({ path: PATH })).toEqual({ data: {}, status: 200 });
    });
});
