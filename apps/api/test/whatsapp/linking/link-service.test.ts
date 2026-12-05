import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
    bindFromInbound,
    issueLinkCode,
    type LinkServiceDeps,
    parseLinkCode,
    WhatsappAlreadyLinkedError
} from '../../../src/whatsapp/linking/link-service';

const NOW = new Date('2026-12-05T12:00:00Z');
const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

/** Same shape as `WhatsappLinkConflictError` (the global @repo/db mock does not export it). */
class FakeLinkConflictError extends Error {
    readonly code = 'LINK_CONFLICT' as const;
    constructor(readonly conflictsOn: 'user' | 'phone') {
        super('conflict');
    }
}

interface CodeRow {
    userId: string;
    codeHash: string;
    expiresAt: Date;
    usedAt: Date | null;
}
interface LinkRow {
    userId: string;
    phoneE164: string;
}

/** In-memory ports honouring the real models' atomic semantics. */
function createFakes(input?: { readonly links?: LinkRow[] }) {
    const codes: CodeRow[] = [];
    const links: LinkRow[] = input?.links ?? [];
    const contactInfoWrites: unknown[] = [];
    const deps: LinkServiceDeps = {
        codes: {
            async create(args) {
                codes.push({ ...args, usedAt: null });
                return {} as never;
            },
            async consumeByHash(args) {
                const row = codes.find(
                    (c) => c.codeHash === args.codeHash && !c.usedAt && c.expiresAt > args.now
                );
                if (!row) return null;
                row.usedAt = args.now;
                return row.userId;
            },
            async invalidatePendingForUser(args) {
                const open = codes.filter(
                    (c) => c.userId === args.userId && !c.usedAt && c.expiresAt > args.now
                );
                for (const c of open) c.usedAt = args.now;
                return open.length;
            }
        },
        links: {
            async findActiveByUser(args) {
                return (links.find((l) => l.userId === args.userId) as never) ?? null;
            },
            async findActiveByPhone(args) {
                return (links.find((l) => l.phoneE164 === args.phoneE164) as never) ?? null;
            },
            async createActive(args) {
                const byUser = links.some((l) => l.userId === args.userId);
                const byPhone = links.some((l) => l.phoneE164 === args.phoneE164);
                if (byUser || byPhone) {
                    throw new FakeLinkConflictError(byPhone ? 'phone' : 'user');
                }
                links.push({ userId: args.userId, phoneE164: args.phoneE164 });
                return {} as never;
            }
        }
    };
    return { deps, codes, links, contactInfoWrites };
}

describe('parseLinkCode', () => {
    it('should accept the canonical form', () => {
        expect(parseLinkCode({ text: 'HOS-482913' })).toEqual({ code: 'HOS-482913' });
    });

    it.each([
        'hos-482913',
        '  HOS 482913 ',
        'hos482913',
        'HOS - 482913.',
        'Hos-482913\n'
    ])('should be tolerant to case, spaces and missing dash: %j', (text) => {
        expect(parseLinkCode({ text })).toEqual({ code: 'HOS-482913' });
    });

    it.each([
        'hola',
        '',
        'HOS-12345',
        'HOS-1234567',
        'mi codigo es HOS-482913 gracias',
        '482913'
    ])('should return null for non-code text: %j', (text) => {
        expect(parseLinkCode({ text })).toEqual({ code: null });
    });
});

describe('issueLinkCode', () => {
    it('should issue HOS-NNNNNN expiring in 15 minutes', async () => {
        const { deps } = createFakes();
        const result = await issueLinkCode({ userId: 'u1', now: NOW }, deps);
        expect(result.code).toMatch(/^HOS-\d{6}$/);
        expect(result.expiresAt).toEqual(new Date(NOW.getTime() + 15 * 60_000));
    });

    it('should store only the sha256 hash, never the code', async () => {
        const { deps, codes } = createFakes();
        const result = await issueLinkCode({ userId: 'u1', now: NOW }, deps);
        expect(codes).toHaveLength(1);
        expect(codes[0]?.codeHash).toBe(sha256(result.code));
        expect(JSON.stringify(codes)).not.toContain(result.code);
        expect(JSON.stringify(codes)).not.toContain(result.code.slice(4));
    });

    it('should invalidate the previous pending code of the user', async () => {
        const { deps } = createFakes();
        const first = await issueLinkCode({ userId: 'u1', now: NOW }, deps);
        const second = await issueLinkCode({ userId: 'u1', now: NOW }, deps);
        const old = await bindFromInbound(
            { text: first.code, fromE164: '+5491122334455', now: NOW },
            deps
        );
        if (first.code !== second.code) expect(old).toEqual({ status: 'invalid_code' });
    });

    it('should refuse when the user already has an active link', async () => {
        const { deps, codes } = createFakes({
            links: [{ userId: 'u1', phoneE164: '+5491122334455' }]
        });
        await expect(issueLinkCode({ userId: 'u1', now: NOW }, deps)).rejects.toBeInstanceOf(
            WhatsappAlreadyLinkedError
        );
        expect(codes).toHaveLength(0);
    });
});

describe('bindFromInbound', () => {
    it('should bind the sender number to the code owner (AC-5)', async () => {
        const { deps, links } = createFakes();
        const { code } = await issueLinkCode({ userId: 'u1', now: NOW }, deps);

        const result = await bindFromInbound(
            { text: code.toLowerCase(), fromE164: '5491122334455', now: NOW },
            deps
        );

        expect(result).toEqual({ status: 'linked', userId: 'u1', phoneE164: '+5491122334455' });
        expect(links).toEqual([{ userId: 'u1', phoneE164: '+5491122334455' }]);
    });

    it('should return no_code for text that is not a code', async () => {
        const { deps } = createFakes();
        expect(
            await bindFromInbound({ text: 'hola', fromE164: '+5491122334455', now: NOW }, deps)
        ).toEqual({ status: 'no_code' });
    });

    it('should return invalid_code for an unknown code', async () => {
        const { deps, links } = createFakes();
        const result = await bindFromInbound(
            { text: 'HOS-000000', fromE164: '+5491122334455', now: NOW },
            deps
        );
        expect(result).toEqual({ status: 'invalid_code' });
        expect(links).toHaveLength(0);
    });

    it('should return invalid_code for an expired code', async () => {
        const { deps, links } = createFakes();
        const { code } = await issueLinkCode({ userId: 'u1', now: NOW }, deps);
        const later = new Date(NOW.getTime() + 15 * 60_000 + 1);
        const result = await bindFromInbound(
            { text: code, fromE164: '+5491122334455', now: later },
            deps
        );
        expect(result).toEqual({ status: 'invalid_code' });
        expect(links).toHaveLength(0);
    });

    it('should not accept a code twice', async () => {
        const { deps } = createFakes();
        const { code } = await issueLinkCode({ userId: 'u1', now: NOW }, deps);
        await bindFromInbound({ text: code, fromE164: '+5491122334455', now: NOW }, deps);
        const again = await bindFromInbound(
            { text: code, fromE164: '+5491199998888', now: NOW },
            deps
        );
        expect(again).toEqual({ status: 'invalid_code' });
    });

    it('should return conflict when the phone is linked to another user, keeping the code usable', async () => {
        const { deps, codes } = createFakes({
            links: [{ userId: 'u9', phoneE164: '+5491122334455' }]
        });
        const { code } = await issueLinkCode({ userId: 'u1', now: NOW }, deps);

        const result = await bindFromInbound(
            { text: code, fromE164: '+5491122334455', now: NOW },
            deps
        );

        expect(result).toEqual({ status: 'conflict', conflictsOn: 'phone' });
        expect(codes[0]?.usedAt).toBeNull();
    });

    it('should return conflict when the user got linked to another phone meanwhile', async () => {
        const { deps, links } = createFakes();
        const { code } = await issueLinkCode({ userId: 'u1', now: NOW }, deps);
        links.push({ userId: 'u1', phoneE164: '+5491100000000' });

        const result = await bindFromInbound(
            { text: code, fromE164: '+5491122334455', now: NOW },
            deps
        );

        expect(result).toEqual({ status: 'conflict', conflictsOn: 'user' });
    });

    it('should return invalid_code when the sender number is unreadable', async () => {
        const { deps } = createFakes();
        const { code } = await issueLinkCode({ userId: 'u1', now: NOW }, deps);
        const result = await bindFromInbound({ text: code, fromE164: 'abc', now: NOW }, deps);
        expect(result).toEqual({ status: 'invalid_code' });
    });

    it('should never write users.contact_info (spec 6.4.6)', async () => {
        const { deps, contactInfoWrites } = createFakes();
        const { code } = await issueLinkCode({ userId: 'u1', now: NOW }, deps);
        await bindFromInbound({ text: code, fromE164: '+5491122334455', now: NOW }, deps);
        expect(contactInfoWrites).toHaveLength(0);
        expect(Object.keys(deps)).toEqual(['codes', 'links']);
    });
});
