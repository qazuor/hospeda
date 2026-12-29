/** Every mounted proposal endpoint must respect erasure (HOS-3324). */
import { randomUUID } from 'node:crypto';
import { CommercialProposalErasureModel, withTransaction } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { getRouteManifest } from '../../helpers/route-manifest';
import {
    createProposalApp,
    draftBody,
    PROPOSAL_PERMISSIONS,
    proposalHeaders,
    proposalsPath,
    seedCatalog,
    seedStaff
} from './fixtures';

describe('erased proposals (AC-7.2, AC-7.3)', () => {
    let app: ReturnType<typeof createProposalApp>;
    let staffId: string;
    let catalog: Awaited<ReturnType<typeof seedCatalog>>;
    const privateValues = [
        'Zulema Quiroga',
        'zulema@example.test',
        'Quiroga Holdings',
        'Private customer note'
    ];
    const [, , company, note] = privateValues;

    beforeAll(async () => {
        vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
        await testDb.setup();
        validateApiEnv();
        app = createProposalApp();
        staffId = await seedStaff();
        catalog = await seedCatalog();
    });
    afterAll(async () => {
        await catalog?.retire();
        vi.unstubAllEnvs();
        await testDb.teardown();
    });

    const request = (method: string, path: string, body?: unknown) =>
        app.request(path, {
            method,
            headers: proposalHeaders({
                id: staffId,
                permissions: [...PROPOSAL_PERMISSIONS, PermissionEnum.BILLING_MANAGE_AGREEMENTS]
            }),
            ...(body === undefined ? {} : { body: JSON.stringify(body) })
        });

    it.each([
        'draft',
        'issued',
        'answered'
    ])('keeps only the readable detail and refuses every id route for an erased %s', async (state) => {
        const created = await request(
            'POST',
            proposalsPath,
            draftBody(catalog.planVersionId, {
                recipientCompany: company,
                items: [note]
            })
        );
        expect(created.status).toBe(201);
        const { data } = await created.json();
        if (state !== 'draft') {
            const issued = await request('POST', `${proposalsPath}/${data.id}/issue`, {
                expectedUpdatedAt: data.updatedAt
            });
            expect(issued.status).toBe(200);
        }
        if (state === 'answered') {
            const answered = await request('POST', `${proposalsPath}/${data.id}/outcome`, {
                versionNumber: 1,
                outcome: 'ACCEPTED',
                note
            });
            expect(answered.status).toBe(200);
        }
        // Erase just this fixture with the real retention operation, including its text.
        expect(
            await withTransaction((tx) =>
                new CommercialProposalErasureModel().eraseProposal({
                    id: data.id,
                    cutoff: new Date('2099-01-01'),
                    now: new Date('2099-02-01'),
                    tx
                })
            )
        ).toBe(true);

        const email = {
            subject: 'Proposal',
            bodyJson: {
                type: 'doc',
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }]
            }
        };
        // Bodies are fixtures, not the inventory: a new body route must add a valid fixture.
        const bodies: Record<string, unknown> = {
            'PUT /:id/draft': {
                ...draftBody(catalog.planVersionId),
                expectedUpdatedAt: data.updatedAt
            },
            'PUT /:id/linked-user': { userId: staffId },
            'POST /:id/issue': { expectedUpdatedAt: data.updatedAt },
            'POST /:id/versions': undefined,
            'POST /:id/outcome': { versionNumber: 1, outcome: 'ACCEPTED' },
            'POST /:id/versions/:number/email-preview': email,
            'POST /:id/versions/:number/send': {
                ...email,
                to: 'recipient@example.test',
                idempotencyKey: randomUUID()
            }
        };
        // Every route below the collection that takes a parameter, whatever its name:
        // the options route is the only static one and names no proposal.
        const routes = getRouteManifest({ app }).rows.filter(
            ({ path }) => path.startsWith(`${proposalsPath}/`) && path.includes(':')
        );
        // An empty or truncated manifest must not pass as "every route refuses".
        expect(routes.map(({ method, path }) => `${method} ${path}`)).toEqual(
            expect.arrayContaining([
                `GET ${proposalsPath}/:id`,
                `PUT ${proposalsPath}/:id/draft`,
                `GET ${proposalsPath}/:id/versions/:number/pdf`,
                `GET ${proposalsPath}/:id/conversion`
            ])
        );
        // Version 1 exists and version 99 does not: erasure wins over both.
        const requests = routes.flatMap((route) =>
            route.path.includes(':number')
                ? ['1', '99'].map((number) => ({ route, number }))
                : [{ route, number: '1' }]
        );
        for (const { route, number } of requests) {
            const suffix = route.path.slice(proposalsPath.length);
            const key = `${route.method} ${suffix}`;
            if (['POST', 'PUT', 'PATCH'].includes(route.method)) {
                expect(Object.hasOwn(bodies, key), `Missing valid body fixture: ${key}`).toBe(true);
            }
            const path = route.path.replace(':id', data.id).replace(':number', number);
            expect(path, `Unknown path parameter: ${key}`).not.toContain(':');
            const response = await request(route.method, path, bodies[key]);
            const text = await response.text();
            for (const value of privateValues) expect(text, key).not.toContain(value);
            const result = JSON.parse(text);
            if (route.method === 'GET' && suffix === '/:id') {
                expect(response.status, key).toBe(200);
                expect(result.data).toMatchObject({
                    id: data.id,
                    status: 'ERASED',
                    number: data.number
                });
                expect(result.data.versions[0]).toMatchObject({
                    amountMinor: 2_500_000,
                    cycle: 'monthly',
                    paymentMethod: 'MANUAL',
                    recipientName: '',
                    recipientEmail: '',
                    content: { items: [] }
                });
                if (state === 'answered') expect(result.data.showsOutcome).toBe('ACCEPTED');
            } else {
                expect(response.status, key).toBe(409);
                expect(result.error.reason, key).toBe('PROPOSAL_ERASED');
            }
        }
    });
});
