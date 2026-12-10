/**
 * @fileoverview Exact-status HTTP contract table for the post, event and destination routes.
 *
 * One table, one `it.each`, one app built once. Every row names the status and the
 * `error.code` the API answers, following the order in `apps/api/docs/error-contract.md`
 * (401 authentication, 403 permission, 400 input shape, 404 existence). It replaces the
 * permissive mirror files in `test/integration/{post,event,destination}` that accepted
 * several statuses (`expect([200, 400, 404]).toContain(res.status)`) and so passed on
 * the behaviour they claimed to check and on its opposite.
 *
 * Scope rules for a row:
 * - It must be answerable WITHOUT a database: this file runs in the unit suite, where
 *   `test/setup.ts` replaces `@repo/db` globally. Existence cases (404 for an unknown id)
 *   are therefore not here: through the mocked db a lookup answers 500, and a 500 is
 *   never encoded.
 * - The status and code are what the route and middleware really answer, read from the
 *   source, not copied from the old permissive assertions.
 * - A row never encodes a behaviour that breaks the error contract. Such cases are
 *   reported separately and fixed in their own PR.
 *
 * Actors are mocked through the `x-mock-actor-*` headers (`HOSPEDA_ALLOW_MOCK_ACTOR` is
 * set in `test/setup.ts`):
 * - `guest`: no mock headers.
 * - `user`: role USER holding only `access.apiPrivate`.
 * - `admin-without-perm`: role ADMIN holding only `access.panelAdmin`, so it passes the
 *   admin-panel gate but holds none of the entity permissions.
 *
 * @module test/routes/http-contract.table
 */

import { beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../src/app';
import type { AppOpenAPI } from '../../src/types';

const ID = '123e4567-e89b-12d3-a456-426614174000';
const MOCK_ACTOR_ID = '11111111-1111-4111-8111-111111111111';

/** Who sends the request. */
type ContractActor = 'guest' | 'user' | 'admin-without-perm' | 'admin-with-perm';

/** One row of the contract table. */
interface ContractRow {
    /** Stable id, safe to cite from a deletion ledger. */
    readonly id: string;
    readonly method: 'GET' | 'POST' | 'PUT' | 'DELETE';
    readonly path: string;
    readonly actor: ContractActor;
    /** JSON-serialised unless it is already a string (then it is sent as is). */
    readonly body?: unknown;
    /** Extra request headers. An empty string removes the default header. */
    readonly headers?: Readonly<Record<string, string>>;
    /** Permission the `admin-with-perm` actor holds (besides `access.panelAdmin`). */
    readonly permission?: string;
    readonly expectedStatus: number;
    readonly expectedCode: string;
    /** `error.message` must equal this. */
    readonly expectedMessage?: string;
    /** `error.details` must hold an entry with this field (and code when given). */
    readonly expectedDetail?: { readonly field: string; readonly code?: string };
}

const ACTOR_HEADERS: Readonly<
    Record<Exclude<ContractActor, 'admin-with-perm'>, Readonly<Record<string, string>>>
> = {
    guest: {},
    user: {
        'x-mock-actor-id': MOCK_ACTOR_ID,
        'x-mock-actor-role': 'USER',
        'x-mock-actor-permissions': JSON.stringify(['access.apiPrivate'])
    },
    'admin-without-perm': {
        'x-mock-actor-id': MOCK_ACTOR_ID,
        'x-mock-actor-role': 'ADMIN',
        'x-mock-actor-permissions': JSON.stringify(['access.panelAdmin'])
    }
};

const CONTRACT_ROWS: readonly ContractRow[] = [
    // ---- post: public tier
    {
        id: 'post-public-get-invalid-uuid',
        method: 'GET',
        path: '/api/v1/public/posts/not-a-uuid',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'id', code: 'INVALID_FORMAT' }
    },
    {
        id: 'post-public-list-invalid-sort-order',
        method: 'GET',
        path: '/api/v1/public/posts?sortOrder=INVALID',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'sortOrder', code: 'INVALID_VALUE' }
    },
    {
        id: 'post-public-list-page-zero',
        method: 'GET',
        path: '/api/v1/public/posts?page=0',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'page' }
    },
    {
        id: 'post-public-list-page-size-too-high',
        method: 'GET',
        path: '/api/v1/public/posts?pageSize=1000',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'pageSize' }
    },
    {
        id: 'post-public-list-missing-user-agent',
        method: 'GET',
        path: '/api/v1/public/posts',
        actor: 'guest',
        headers: { 'user-agent': '' },
        expectedStatus: 400,
        expectedCode: 'MISSING_REQUIRED_HEADER'
    },
    {
        id: 'post-public-list-unsupported-accept',
        method: 'GET',
        path: '/api/v1/public/posts',
        actor: 'guest',
        headers: { accept: 'text/plain' },
        expectedStatus: 400,
        expectedCode: 'INVALID_ACCEPT_HEADER'
    },
    {
        id: 'post-public-create-not-mounted',
        method: 'POST',
        path: '/api/v1/public/posts',
        actor: 'guest',
        body: {},
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND'
    },
    {
        id: 'post-public-update-not-mounted',
        method: 'PUT',
        path: `/api/v1/public/posts/${ID}`,
        actor: 'guest',
        body: {},
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND'
    },
    {
        id: 'post-public-delete-not-mounted',
        method: 'DELETE',
        path: `/api/v1/public/posts/${ID}`,
        actor: 'guest',
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND'
    },
    {
        id: 'post-public-restore-not-mounted',
        method: 'POST',
        path: `/api/v1/public/posts/${ID}/restore`,
        actor: 'guest',
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND'
    },
    {
        id: 'post-public-hard-delete-not-mounted',
        method: 'DELETE',
        path: `/api/v1/public/posts/${ID}/hard`,
        actor: 'guest',
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND'
    },
    // ---- post: admin tier
    {
        id: 'post-admin-list-guest',
        method: 'GET',
        path: '/api/v1/admin/posts',
        actor: 'guest',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'post-admin-create-guest',
        method: 'POST',
        path: '/api/v1/admin/posts',
        actor: 'guest',
        body: {},
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'post-admin-create-malformed-body-guest',
        method: 'POST',
        path: '/api/v1/admin/posts',
        actor: 'guest',
        body: '{ not json',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'post-admin-get-guest',
        method: 'GET',
        path: `/api/v1/admin/posts/${ID}`,
        actor: 'guest',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'post-admin-update-guest',
        method: 'PUT',
        path: `/api/v1/admin/posts/${ID}`,
        actor: 'guest',
        body: {},
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'post-admin-delete-guest',
        method: 'DELETE',
        path: `/api/v1/admin/posts/${ID}`,
        actor: 'guest',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'post-admin-restore-guest',
        method: 'POST',
        path: `/api/v1/admin/posts/${ID}/restore`,
        actor: 'guest',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'post-admin-hard-delete-guest',
        method: 'DELETE',
        path: `/api/v1/admin/posts/${ID}/hard`,
        actor: 'guest',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'post-admin-list-user',
        method: 'GET',
        path: '/api/v1/admin/posts',
        actor: 'user',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'post-admin-list-without-perm',
        method: 'GET',
        path: '/api/v1/admin/posts',
        actor: 'admin-without-perm',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'post-admin-create-without-perm',
        method: 'POST',
        path: '/api/v1/admin/posts',
        actor: 'admin-without-perm',
        body: {},
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'post-admin-create-malformed-body-without-perm',
        method: 'POST',
        path: '/api/v1/admin/posts',
        actor: 'admin-without-perm',
        body: '{ not json',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'post-admin-get-without-perm',
        method: 'GET',
        path: `/api/v1/admin/posts/${ID}`,
        actor: 'admin-without-perm',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'post-admin-get-invalid-uuid-without-perm',
        method: 'GET',
        path: '/api/v1/admin/posts/not-a-uuid',
        actor: 'admin-without-perm',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'post-admin-update-without-perm',
        method: 'PUT',
        path: `/api/v1/admin/posts/${ID}`,
        actor: 'admin-without-perm',
        body: {},
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'post-admin-delete-without-perm',
        method: 'DELETE',
        path: `/api/v1/admin/posts/${ID}`,
        actor: 'admin-without-perm',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'post-admin-restore-without-perm',
        method: 'POST',
        path: `/api/v1/admin/posts/${ID}/restore`,
        actor: 'admin-without-perm',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'post-admin-hard-delete-without-perm',
        method: 'DELETE',
        path: `/api/v1/admin/posts/${ID}/hard`,
        actor: 'admin-without-perm',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    // ---- event: public tier
    {
        id: 'event-public-get-invalid-uuid',
        method: 'GET',
        path: '/api/v1/public/events/not-a-uuid',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'id', code: 'INVALID_FORMAT' }
    },
    {
        id: 'event-public-list-invalid-sort-order',
        method: 'GET',
        path: '/api/v1/public/events?sortOrder=INVALID',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'sortOrder', code: 'INVALID_VALUE' }
    },
    {
        id: 'event-public-list-page-zero',
        method: 'GET',
        path: '/api/v1/public/events?page=0',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'page' }
    },
    {
        id: 'event-public-list-page-size-too-high',
        method: 'GET',
        path: '/api/v1/public/events?pageSize=1000',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'pageSize' }
    },
    {
        id: 'event-public-list-missing-user-agent',
        method: 'GET',
        path: '/api/v1/public/events',
        actor: 'guest',
        headers: { 'user-agent': '' },
        expectedStatus: 400,
        expectedCode: 'MISSING_REQUIRED_HEADER'
    },
    {
        id: 'event-public-list-unsupported-accept',
        method: 'GET',
        path: '/api/v1/public/events',
        actor: 'guest',
        headers: { accept: 'text/plain' },
        expectedStatus: 400,
        expectedCode: 'INVALID_ACCEPT_HEADER'
    },
    {
        id: 'event-public-create-not-mounted',
        method: 'POST',
        path: '/api/v1/public/events',
        actor: 'guest',
        body: {},
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND'
    },
    {
        id: 'event-public-update-not-mounted',
        method: 'PUT',
        path: `/api/v1/public/events/${ID}`,
        actor: 'guest',
        body: {},
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND'
    },
    {
        id: 'event-public-delete-not-mounted',
        method: 'DELETE',
        path: `/api/v1/public/events/${ID}`,
        actor: 'guest',
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND'
    },
    {
        id: 'event-public-restore-not-mounted',
        method: 'POST',
        path: `/api/v1/public/events/${ID}/restore`,
        actor: 'guest',
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND'
    },
    {
        id: 'event-public-hard-delete-not-mounted',
        method: 'DELETE',
        path: `/api/v1/public/events/${ID}/hard`,
        actor: 'guest',
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND'
    },
    // ---- event: admin tier
    {
        id: 'event-admin-list-guest',
        method: 'GET',
        path: '/api/v1/admin/events',
        actor: 'guest',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'event-admin-create-guest',
        method: 'POST',
        path: '/api/v1/admin/events',
        actor: 'guest',
        body: {},
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'event-admin-create-malformed-body-guest',
        method: 'POST',
        path: '/api/v1/admin/events',
        actor: 'guest',
        body: '{ not json',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'event-admin-get-guest',
        method: 'GET',
        path: `/api/v1/admin/events/${ID}`,
        actor: 'guest',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'event-admin-update-guest',
        method: 'PUT',
        path: `/api/v1/admin/events/${ID}`,
        actor: 'guest',
        body: {},
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'event-admin-delete-guest',
        method: 'DELETE',
        path: `/api/v1/admin/events/${ID}`,
        actor: 'guest',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'event-admin-restore-guest',
        method: 'POST',
        path: `/api/v1/admin/events/${ID}/restore`,
        actor: 'guest',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'event-admin-hard-delete-guest',
        method: 'DELETE',
        path: `/api/v1/admin/events/${ID}/hard`,
        actor: 'guest',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'event-admin-list-user',
        method: 'GET',
        path: '/api/v1/admin/events',
        actor: 'user',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'event-admin-list-without-perm',
        method: 'GET',
        path: '/api/v1/admin/events',
        actor: 'admin-without-perm',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'event-admin-create-without-perm',
        method: 'POST',
        path: '/api/v1/admin/events',
        actor: 'admin-without-perm',
        body: {},
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'event-admin-create-malformed-body-without-perm',
        method: 'POST',
        path: '/api/v1/admin/events',
        actor: 'admin-without-perm',
        body: '{ not json',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'event-admin-get-without-perm',
        method: 'GET',
        path: `/api/v1/admin/events/${ID}`,
        actor: 'admin-without-perm',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'event-admin-get-invalid-uuid-without-perm',
        method: 'GET',
        path: '/api/v1/admin/events/not-a-uuid',
        actor: 'admin-without-perm',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'event-admin-update-without-perm',
        method: 'PUT',
        path: `/api/v1/admin/events/${ID}`,
        actor: 'admin-without-perm',
        body: {},
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'event-admin-delete-without-perm',
        method: 'DELETE',
        path: `/api/v1/admin/events/${ID}`,
        actor: 'admin-without-perm',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'event-admin-restore-without-perm',
        method: 'POST',
        path: `/api/v1/admin/events/${ID}/restore`,
        actor: 'admin-without-perm',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'event-admin-hard-delete-without-perm',
        method: 'DELETE',
        path: `/api/v1/admin/events/${ID}/hard`,
        actor: 'admin-without-perm',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    // ---- destination: public tier
    {
        id: 'destination-public-get-invalid-uuid',
        method: 'GET',
        path: '/api/v1/public/destinations/not-a-uuid',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'id', code: 'INVALID_FORMAT' }
    },
    {
        id: 'destination-public-list-invalid-sort-order',
        method: 'GET',
        path: '/api/v1/public/destinations?sortOrder=INVALID',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'sortOrder', code: 'INVALID_VALUE' }
    },
    {
        id: 'destination-public-list-page-zero',
        method: 'GET',
        path: '/api/v1/public/destinations?page=0',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'page' }
    },
    {
        id: 'destination-public-list-page-size-too-high',
        method: 'GET',
        path: '/api/v1/public/destinations?pageSize=1000',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'pageSize' }
    },
    {
        id: 'destination-public-list-missing-user-agent',
        method: 'GET',
        path: '/api/v1/public/destinations',
        actor: 'guest',
        headers: { 'user-agent': '' },
        expectedStatus: 400,
        expectedCode: 'MISSING_REQUIRED_HEADER'
    },
    {
        id: 'destination-public-list-unsupported-accept',
        method: 'GET',
        path: '/api/v1/public/destinations',
        actor: 'guest',
        headers: { accept: 'text/plain' },
        expectedStatus: 400,
        expectedCode: 'INVALID_ACCEPT_HEADER'
    },
    {
        id: 'destination-public-create-not-mounted',
        method: 'POST',
        path: '/api/v1/public/destinations',
        actor: 'guest',
        body: {},
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND'
    },
    {
        id: 'destination-public-update-not-mounted',
        method: 'PUT',
        path: `/api/v1/public/destinations/${ID}`,
        actor: 'guest',
        body: {},
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND'
    },
    {
        id: 'destination-public-delete-not-mounted',
        method: 'DELETE',
        path: `/api/v1/public/destinations/${ID}`,
        actor: 'guest',
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND'
    },
    {
        id: 'destination-public-restore-not-mounted',
        method: 'POST',
        path: `/api/v1/public/destinations/${ID}/restore`,
        actor: 'guest',
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND'
    },
    {
        id: 'destination-public-hard-delete-not-mounted',
        method: 'DELETE',
        path: `/api/v1/public/destinations/${ID}/hard`,
        actor: 'guest',
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND'
    },
    {
        id: 'destination-public-stats-invalid-uuid',
        method: 'GET',
        path: '/api/v1/public/destinations/not-a-uuid/stats',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'id', code: 'INVALID_FORMAT' }
    },
    {
        id: 'destination-public-summary-invalid-uuid',
        method: 'GET',
        path: '/api/v1/public/destinations/not-a-uuid/summary',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'id', code: 'INVALID_FORMAT' }
    },
    // ---- destination: admin tier
    {
        id: 'destination-admin-list-guest',
        method: 'GET',
        path: '/api/v1/admin/destinations',
        actor: 'guest',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'destination-admin-create-guest',
        method: 'POST',
        path: '/api/v1/admin/destinations',
        actor: 'guest',
        body: {},
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        // Step 0 of error-contract.md: the transport-header gate answers before
        // authentication, so a guest with a disallowed content-type gets 400, not 401.
        id: 'destination-admin-create-wrong-content-type-guest',
        method: 'POST',
        path: '/api/v1/admin/destinations',
        actor: 'guest',
        headers: { 'content-type': 'text/plain' },
        body: 'name=x',
        expectedStatus: 400,
        expectedCode: 'INVALID_CONTENT_TYPE'
    },
    {
        id: 'destination-admin-create-wrong-content-type-without-perm',
        method: 'POST',
        path: '/api/v1/admin/destinations',
        actor: 'admin-without-perm',
        headers: { 'content-type': 'text/plain' },
        body: 'name=x',
        expectedStatus: 400,
        expectedCode: 'INVALID_CONTENT_TYPE'
    },
    {
        id: 'destination-admin-create-malformed-body-guest',
        method: 'POST',
        path: '/api/v1/admin/destinations',
        actor: 'guest',
        body: '{ not json',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'destination-admin-get-guest',
        method: 'GET',
        path: `/api/v1/admin/destinations/${ID}`,
        actor: 'guest',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'destination-admin-update-guest',
        method: 'PUT',
        path: `/api/v1/admin/destinations/${ID}`,
        actor: 'guest',
        body: {},
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'destination-admin-delete-guest',
        method: 'DELETE',
        path: `/api/v1/admin/destinations/${ID}`,
        actor: 'guest',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'destination-admin-restore-guest',
        method: 'POST',
        path: `/api/v1/admin/destinations/${ID}/restore`,
        actor: 'guest',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'destination-admin-hard-delete-guest',
        method: 'DELETE',
        path: `/api/v1/admin/destinations/${ID}/hard`,
        actor: 'guest',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'destination-admin-list-user',
        method: 'GET',
        path: '/api/v1/admin/destinations',
        actor: 'user',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'destination-admin-list-without-perm',
        method: 'GET',
        path: '/api/v1/admin/destinations',
        actor: 'admin-without-perm',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'destination-admin-create-without-perm',
        method: 'POST',
        path: '/api/v1/admin/destinations',
        actor: 'admin-without-perm',
        body: {},
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'destination-admin-create-malformed-body-without-perm',
        method: 'POST',
        path: '/api/v1/admin/destinations',
        actor: 'admin-without-perm',
        body: '{ not json',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'destination-admin-get-without-perm',
        method: 'GET',
        path: `/api/v1/admin/destinations/${ID}`,
        actor: 'admin-without-perm',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'destination-admin-get-invalid-uuid-without-perm',
        method: 'GET',
        path: '/api/v1/admin/destinations/not-a-uuid',
        actor: 'admin-without-perm',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'destination-admin-update-without-perm',
        method: 'PUT',
        path: `/api/v1/admin/destinations/${ID}`,
        actor: 'admin-without-perm',
        body: {},
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'destination-admin-delete-without-perm',
        method: 'DELETE',
        path: `/api/v1/admin/destinations/${ID}`,
        actor: 'admin-without-perm',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        id: 'destination-admin-hard-delete-without-perm',
        method: 'DELETE',
        path: `/api/v1/admin/destinations/${ID}/hard`,
        actor: 'admin-without-perm',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    {
        // Regression (HOS-2805, V2): the route declared no requiredPermissions, so
        // the request reached the service before any permission check.
        id: 'destination-admin-restore-without-perm',
        method: 'POST',
        path: `/api/v1/admin/destinations/${ID}/restore`,
        actor: 'admin-without-perm',
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN'
    },
    // ---- extras
    {
        id: 'post-public-like-not-mounted',
        method: 'POST',
        path: `/api/v1/public/posts/${ID}/like`,
        actor: 'guest',
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND'
    },
    {
        id: 'post-public-unlike-not-mounted',
        method: 'POST',
        path: `/api/v1/public/posts/${ID}/unlike`,
        actor: 'guest',
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND'
    },
    {
        id: 'post-public-list-page-size-negative',
        method: 'GET',
        path: '/api/v1/public/posts?pageSize=-5',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'pageSize', code: 'TOO_SMALL' }
    },
    {
        id: 'event-public-list-page-not-a-number',
        method: 'GET',
        path: '/api/v1/public/events?page=abc',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'page', code: 'INVALID_TYPE' }
    },
    {
        id: 'post-protected-list-guest',
        method: 'GET',
        path: '/api/v1/protected/posts',
        actor: 'guest',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'post-protected-create-guest',
        method: 'POST',
        path: '/api/v1/protected/posts',
        actor: 'guest',
        body: {},
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'post-protected-like-guest',
        method: 'POST',
        path: `/api/v1/protected/posts/${ID}/like`,
        actor: 'guest',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'event-protected-list-guest',
        method: 'GET',
        path: '/api/v1/protected/events',
        actor: 'guest',
        expectedStatus: 401,
        expectedCode: 'UNAUTHORIZED'
    },
    {
        id: 'public-unknown-path',
        method: 'GET',
        path: '/api/v1/public/does-not-exist',
        actor: 'guest',
        expectedStatus: 404,
        expectedCode: 'NOT_FOUND'
    },
    // ---- authorized actor, invalid input (step 4 runs before any handler, no db needed)
    {
        id: 'post-public-featured-unknown-visibility-param',
        method: 'GET',
        path: '/api/v1/public/posts/featured?visibility=INVALID',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedMessage: 'Unknown query parameters: visibility'
    },
    {
        id: 'event-public-upcoming-unknown-from-date-param',
        method: 'GET',
        path: '/api/v1/public/events/upcoming?fromDate=not-a-date',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedMessage: 'Unknown query parameters: fromDate'
    },
    {
        id: 'event-public-upcoming-unknown-to-date-param',
        method: 'GET',
        path: '/api/v1/public/events/upcoming?toDate=invalid',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedMessage: 'Unknown query parameters: toDate'
    },
    {
        id: 'event-public-list-page-size-negative',
        method: 'GET',
        path: '/api/v1/public/events?pageSize=-5',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'pageSize', code: 'TOO_SMALL' }
    },
    {
        id: 'destination-public-list-page-size-negative',
        method: 'GET',
        path: '/api/v1/public/destinations?pageSize=-5',
        actor: 'guest',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'pageSize', code: 'TOO_SMALL' }
    },
    {
        id: 'post-admin-create-empty-body-with-perm',
        method: 'POST',
        path: '/api/v1/admin/posts',
        actor: 'admin-with-perm',
        permission: 'post.create',
        body: {},
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'title', code: 'INVALID_TYPE' }
    },
    {
        id: 'post-admin-create-title-too-short-with-perm',
        method: 'POST',
        path: '/api/v1/admin/posts',
        actor: 'admin-with-perm',
        permission: 'post.create',
        body: { title: '', category: 'NEWS' },
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'title', code: 'TOO_SMALL' }
    },
    {
        id: 'post-admin-create-invalid-category-with-perm',
        method: 'POST',
        path: '/api/v1/admin/posts',
        actor: 'admin-with-perm',
        permission: 'post.create',
        body: { title: 'Valid title here', category: 'INVALID' },
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'category' }
    },
    {
        id: 'post-admin-create-invalid-featured-image-with-perm',
        method: 'POST',
        path: '/api/v1/admin/posts',
        actor: 'admin-with-perm',
        permission: 'post.create',
        body: { title: 'Valid title here', category: 'NEWS', media: { featuredImage: {} } },
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'media.featuredImage.url' }
    },
    {
        id: 'post-admin-create-malformed-body-with-perm',
        method: 'POST',
        path: '/api/v1/admin/posts',
        actor: 'admin-with-perm',
        permission: 'post.create',
        body: '{ not json',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedMessage: 'Malformed JSON in request body'
    },
    {
        id: 'post-admin-update-title-not-a-string-with-perm',
        method: 'PUT',
        path: `/api/v1/admin/posts/${ID}`,
        actor: 'admin-with-perm',
        permission: 'post.update',
        body: { title: 123 },
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'title', code: 'INVALID_TYPE' }
    },
    {
        id: 'post-admin-update-invalid-media-with-perm',
        method: 'PUT',
        path: `/api/v1/admin/posts/${ID}`,
        actor: 'admin-with-perm',
        permission: 'post.update',
        body: { media: { featuredImage: { url: 'x' }, gallery: [{}] } },
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'media.featuredImage.url', code: 'INVALID_FORMAT' }
    },
    {
        id: 'event-admin-create-empty-body-with-perm',
        method: 'POST',
        path: '/api/v1/admin/events',
        actor: 'admin-with-perm',
        permission: 'event.create',
        body: {},
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'name', code: 'INVALID_TYPE' }
    },
    {
        id: 'event-admin-create-malformed-body-with-perm',
        method: 'POST',
        path: '/api/v1/admin/events',
        actor: 'admin-with-perm',
        permission: 'event.create',
        body: '{ not json',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedMessage: 'Malformed JSON in request body'
    },
    {
        id: 'event-admin-update-name-not-a-string-with-perm',
        method: 'PUT',
        path: `/api/v1/admin/events/${ID}`,
        actor: 'admin-with-perm',
        permission: 'event.update',
        body: { name: 123 },
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'name', code: 'INVALID_TYPE' }
    },
    {
        id: 'event-admin-update-invalid-uuid-with-perm',
        method: 'PUT',
        path: '/api/v1/admin/events/not-a-uuid',
        actor: 'admin-with-perm',
        permission: 'event.update',
        body: { name: 'Valid name' },
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'id', code: 'INVALID_FORMAT' }
    },
    {
        id: 'destination-admin-create-empty-body-with-perm',
        method: 'POST',
        path: '/api/v1/admin/destinations',
        actor: 'admin-with-perm',
        permission: 'destination.create',
        body: {},
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'name' }
    },
    {
        id: 'destination-admin-create-name-too-short-with-perm',
        method: 'POST',
        path: '/api/v1/admin/destinations',
        actor: 'admin-with-perm',
        permission: 'destination.create',
        body: { name: 'ab', summary: 'short summary', description: 'short description' },
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'name', code: 'TOO_SMALL' }
    },
    {
        id: 'destination-admin-create-name-too-long-with-perm',
        method: 'POST',
        path: '/api/v1/admin/destinations',
        actor: 'admin-with-perm',
        permission: 'destination.create',
        body: { name: 'n'.repeat(101), summary: 's'.repeat(50), description: 'd'.repeat(50) },
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'name', code: 'TOO_BIG' }
    },
    {
        id: 'destination-admin-create-malformed-body-with-perm',
        method: 'POST',
        path: '/api/v1/admin/destinations',
        actor: 'admin-with-perm',
        permission: 'destination.create',
        body: '{ not json',
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedMessage: 'Malformed JSON in request body'
    },
    {
        id: 'destination-admin-update-name-empty-with-perm',
        method: 'PUT',
        path: `/api/v1/admin/destinations/${ID}`,
        actor: 'admin-with-perm',
        permission: 'destination.update',
        body: { name: '' },
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'name', code: 'TOO_SMALL' }
    },
    {
        id: 'destination-admin-update-name-too-long-with-perm',
        method: 'PUT',
        path: `/api/v1/admin/destinations/${ID}`,
        actor: 'admin-with-perm',
        permission: 'destination.update',
        body: { name: 'n'.repeat(101) },
        expectedStatus: 400,
        expectedCode: 'VALIDATION_ERROR',
        expectedDetail: { field: 'name', code: 'TOO_BIG' }
    }
];

/** Headers of the mocked actor of a row. */
const actorHeaders = ({ row }: { readonly row: ContractRow }): Readonly<Record<string, string>> => {
    if (row.actor !== 'admin-with-perm') return ACTOR_HEADERS[row.actor];
    return {
        'x-mock-actor-id': MOCK_ACTOR_ID,
        'x-mock-actor-role': 'ADMIN',
        'x-mock-actor-permissions': JSON.stringify(['access.panelAdmin', row.permission])
    };
};

/** Builds the request init for a row. */
const toRequestInit = ({ row }: { readonly row: ContractRow }): RequestInit => {
    const headers: Record<string, string> = {
        'user-agent': 'vitest',
        ...actorHeaders({ row }),
        ...row.headers
    };
    for (const [name, value] of Object.entries(headers)) {
        if (value === '') delete headers[name];
    }
    const init: RequestInit = { method: row.method, headers };
    if (row.body !== undefined) {
        headers['content-type'] = row.headers?.['content-type'] ?? 'application/json';
        init.body = typeof row.body === 'string' ? row.body : JSON.stringify(row.body);
    }
    return init;
};

describe('HTTP contract table (post, event, destination)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    it('has unique row ids', () => {
        const ids = CONTRACT_ROWS.map((row) => row.id);
        expect(new Set(ids).size).toBe(ids.length);
    });

    it.each(CONTRACT_ROWS.map((row) => [row.id, row] as const))('%s', async (_id, row) => {
        const res = await app.request(row.path, toRequestInit({ row }));
        const body = (await res.json()) as {
            success?: boolean;
            error?: {
                code?: string;
                message?: string;
                details?: readonly { field?: string; code?: string }[];
            };
        };

        expect(res.status).toBe(row.expectedStatus);
        expect(body.success).toBe(false);
        expect(body.error?.code).toBe(row.expectedCode);
    });
});
