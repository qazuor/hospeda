/**
 * HOS-3291: the list asks for the permission before reading, passes the
 * Argentine day to the model and logs neither the search text nor the rows.
 */
import type { CommercialProposalListModel } from '@repo/db';
import { PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    CommercialProposalService,
    type CommercialProposalServiceOptions
} from '../../../src/services/commercial-proposal/commercial-proposal.service.js';
import type { Actor } from '../../../src/types/index.js';
import { setLogger } from '../../../src/utils/logging.js';
import { serviceLogger } from '../../../src/utils/service-logger.js';

const actor = (permissions: PermissionEnum[]): Actor => ({
    id: '00000000-0000-4000-8000-000000000009',
    roles: [RoleEnum.ADMIN],
    permissions
});

const staff = actor([PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]);

const ROW = {
    id: '00000000-0000-4000-8000-000000000001',
    number: 7,
    outcome: null,
    erasedAt: null,
    updatedAt: new Date('2026-03-01T12:00:00.000Z'),
    versionNumber: 2,
    versionStatus: 'DRAFT' as const,
    recipientName: 'Nombre Privado',
    recipientEmail: 'privado@example.com',
    recipientCompany: null,
    amountMinor: 1000,
    currency: 'ARS',
    cycle: 'monthly' as const,
    verticals: ['venue'],
    issuedVersionNumber: 1,
    validUntil: '2026-03-16',
    lastSentAt: new Date('2026-03-02T12:00:00.000Z'),
    lastSendStatus: 'delivered' as const,
    lastSendError: null
};

function build() {
    const findPage = vi.fn().mockResolvedValue({ rows: [ROW], total: 41 });
    const unused = {} as never;
    const options: CommercialProposalServiceOptions = {
        renderer: unused,
        catalogReader: unused,
        labelResolver: unused,
        settingsReader: unused,
        clock: () => new Date('2026-03-17T02:59:59.000Z'),
        listModel: { findPage } as unknown as CommercialProposalListModel
    };
    return { service: new CommercialProposalService({}, options), findPage };
}

afterEach(() => {
    setLogger(serviceLogger);
});

describe('CommercialProposalService.list', () => {
    it('refuses an actor without the permission before reading, even with bad input', async () => {
        const { service, findPage } = build();

        const result = await service.list({ actor: actor([]), page: 0 });

        expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
        expect(findPage).not.toHaveBeenCalled();
    });

    it('refuses a page size above 100', async () => {
        const { service, findPage } = build();

        const result = await service.list({ actor: staff, pageSize: 101 });

        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(findPage).not.toHaveBeenCalled();
    });

    it('asks with the Argentine day and defaults, and returns the admin list shape', async () => {
        const { service, findPage } = build();

        const result = await service.list({ actor: staff });

        expect(findPage).toHaveBeenCalledWith({
            page: 1,
            pageSize: 20,
            status: undefined,
            q: undefined,
            today: '2026-03-16',
            tx: undefined
        });
        expect(result.data).toEqual({
            page: 1,
            pageSize: 20,
            total: 41,
            items: [
                {
                    id: ROW.id,
                    number: 7,
                    status: 'DRAFT',
                    showsOutcome: null,
                    recipientName: 'Nombre Privado',
                    recipientEmail: 'privado@example.com',
                    recipientCompany: null,
                    verticals: ['venue'],
                    amountMinor: 1000,
                    currency: 'ARS',
                    cycle: 'monthly',
                    versionNumber: 2,
                    validUntil: '2026-03-16',
                    lastSentAt: ROW.lastSentAt,
                    lastSendStatus: 'delivered',
                    erasedAt: null,
                    updatedAt: ROW.updatedAt
                }
            ]
        });
    });

    it('logs neither the search text nor what was found', async () => {
        const logged: unknown[] = [];
        setLogger(
            new Proxy(serviceLogger, {
                get:
                    () =>
                    (...args: unknown[]) =>
                        logged.push(args)
            })
        );
        const { service } = build();

        await service.list({ actor: staff, q: 'Buscado Secreto', page: 2 });

        const text = JSON.stringify(logged);
        expect(logged.length).toBeGreaterThan(0);
        expect(text).toContain('input: {\\"page\\":2}');
        expect(text).not.toMatch(/Buscado Secreto|Nombre Privado|privado@example/);
    });
});
