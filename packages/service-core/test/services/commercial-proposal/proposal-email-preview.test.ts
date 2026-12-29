/**
 * HOS-3317: the email preview of a proposal, with fake ports. It asks the
 * permission, refuses an erased proposal and renders in the version's language.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { CommercialProposalService } from '../../../src/services/commercial-proposal/commercial-proposal.service.js';
import type { Actor } from '../../../src/types/index.js';

const PROPOSAL = '00000000-0000-4000-8000-0000000000b1';

const actor: Actor = {
    id: '00000000-0000-4000-8000-0000000000a1',
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.COMMERCIAL_PROPOSAL_MANAGE]
};

const input = {
    id: PROPOSAL,
    versionNumber: 1,
    subject: 'Propuesta',
    bodyJson: { type: 'doc' as const, content: [] }
};

function world({
    locale = 'es',
    erasedAt = null
}: {
    readonly locale?: string;
    readonly erasedAt?: Date | null;
} = {}) {
    const renderHtml = vi.fn(async (_input: unknown) => '<html></html>');
    const findById = vi.fn(async () => ({ id: PROPOSAL, number: 7, erasedAt }));
    const service = new CommercialProposalService({}, {
        catalogReader: {},
        labelResolver: {},
        settingsReader: {},
        mailer: { renderHtml },
        siteUrl: 'https://site.test',
        proposalModel: { findById },
        versionModel: { findByNumber: async () => ({ versionNumber: 1, locale }) }
    } as never);
    return { service, renderHtml, findById };
}

describe('CommercialProposalService.previewEmail', () => {
    it.each(['es', 'en', 'pt'])('renders in the language of the version (%s)', async (locale) => {
        const { service, renderHtml } = world({ locale });

        const result = await service.previewEmail({ actor, ...input });

        expect(result.error).toBeUndefined();
        expect(renderHtml).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                locale,
                optOutUrl: `https://site.test/${locale}/correos/baja/?token=test`
            })
        );
    });

    it('refuses an erased proposal without rendering', async () => {
        const { service, renderHtml } = world({ erasedAt: new Date('2026-03-18T00:00:00.000Z') });

        const result = await service.previewEmail({ actor, ...input });

        expect(result.error?.reason).toBe('PROPOSAL_ERASED');
        expect(renderHtml).not.toHaveBeenCalled();
    });

    it('refuses a version number past int4 as invalid, before reading', async () => {
        const { service, findById } = world();

        const largest = await service.previewEmail({
            actor,
            ...input,
            versionNumber: 2_147_483_647
        });
        findById.mockClear();
        const past = await service.previewEmail({ actor, ...input, versionNumber: 2_147_483_648 });

        expect(largest.error).toBeUndefined();
        expect(past.error?.code).toBe('VALIDATION_ERROR');
        expect(findById).not.toHaveBeenCalled();
    });

    it('asks the permission before reading', async () => {
        const { service, renderHtml, findById } = world();

        const result = await service.previewEmail({
            actor: { ...actor, permissions: [PermissionEnum.ACCESS_PANEL_ADMIN] },
            ...input
        });

        expect(result.error?.code).toBe('FORBIDDEN');
        expect(findById).not.toHaveBeenCalled();
        expect(renderHtml).not.toHaveBeenCalled();
    });
});
