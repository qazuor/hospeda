/**
 * Builds a small app with ONE admin route made by the real factory, mounted like the real
 * ones, for the suites of the admin audit register (HOS-3792, HOS-3785, HOS-3797).
 *
 * TEST-ONLY. The suite mocks `AuditLogEntryService`; this file only builds the app.
 */
import { PermissionEnum } from '@repo/schemas';
import { Hono } from 'hono';
import type { AdminRouteOptions } from '../../src/utils/route-factory';
import { createAdminRoute } from '../../src/utils/route-factory';
import { z } from '../../src/utils/zod';

/** The operator behind every request. */
export const OPERATOR_ID = '33333333-3333-4333-8333-333333333333';

/** The record the requests touch. */
export const CLIENT_ID = '44444444-4444-4444-8444-444444444444';

/** Values that must never reach the register, the log or Sentry. */
export const SECRET_BODY = { email: 'ana@example.com', password: 'hunter2-hunter2' } as const;

/** Everything recorded, reported or logged, as one text, to look for values in. */
export const asText = (...values: readonly unknown[]): string =>
    values
        .map((value) =>
            value instanceof Error
                ? `${value.message} ${value.stack ?? ''} ${asText(value.cause ?? '')}`
                : (JSON.stringify(value) ?? '')
        )
        .join(' ');

/**
 * Builds the app.
 *
 * @param input.route - Overrides of the route; by default `PATCH /{id}` that echoes the body.
 * @param input.permissions - Permissions of the operator besides the panel's.
 * @returns The app and a sender of JSON requests.
 */
export const buildAuditedApp = ({
    route = {},
    permissions = [PermissionEnum.USER_UPDATE],
    mountAt = '/api/v1/admin/clients'
}: {
    readonly route?: Partial<AdminRouteOptions>;
    readonly permissions?: readonly PermissionEnum[];
    readonly mountAt?: string;
} = {}) => {
    // biome-ignore lint/suspicious/noExplicitAny: minimal context for a middleware test
    const app = new Hono<any>();
    app.use(async (c, next) => {
        c.set('actor', {
            id: OPERATOR_ID,
            roles: [],
            permissions: [
                PermissionEnum.ACCESS_PANEL_ADMIN,
                PermissionEnum.ACCESS_API_ADMIN,
                ...permissions
            ]
        });
        await next();
    });
    app.route(
        mountAt,
        createAdminRoute({
            method: 'patch',
            path: '/{id}',
            summary: 'Update',
            description: 'Update',
            tags: ['Clients'],
            requiredPermissions: [PermissionEnum.USER_UPDATE],
            requestParams: { id: z.string() },
            requestBody: z.object({
                email: z.string().optional(),
                password: z.string().optional(),
                name: z.string().optional()
            }),
            responseSchema: z.object({ got: z.array(z.string()) }),
            handler: async (_c, _params, body) => ({ got: Object.values(body) }),
            ...route
        })
    );
    const send = (input: { method?: string; path?: string; body?: unknown } = {}) =>
        app.request(input.path ?? `${mountAt}/${CLIENT_ID}`, {
            method: input.method ?? 'PATCH',
            ...(input.body === undefined
                ? {}
                : {
                      headers: { 'content-type': 'application/json' },
                      body: JSON.stringify(input.body)
                  })
        });
    return { app, send };
};
