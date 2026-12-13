import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
    bindFromInbound,
    issueLinkCode,
    LINK_CODE_MAX_FAILED_ATTEMPTS,
    type LinkServiceDeps,
    parseLinkCode,
    WhatsappAlreadyLinkedError
} from '../../../src/whatsapp/linking/link-service';

const NOW = new Date('2026-12-05T12:00:00Z');
const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');
const SAMPLE = 'HOS-K7PM-3QXD';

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
    const failures = new Map<string, number>();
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
        },
        attempts: {
            async reserve(args) {
                // Atomic like Redis INCR: read and write with no await in between.
                const count = (failures.get(args.phoneE164) ?? 0) + 1;
                failures.set(args.phoneE164, count);
                await Promise.resolve();
                return { allowed: count <= LINK_CODE_MAX_FAILED_ATTEMPTS };
            }
        }
    };
    return { deps, codes, links, contactInfoWrites, failures };
}

describe('parseLinkCode', () => {
    it('should accept the canonical form', () => {
        expect(parseLinkCode({ text: SAMPLE })).toEqual({ code: SAMPLE });
    });

    it.each([
        'hos-k7pm-3qxd',
        '  HOS K7PM 3QXD ',
        'hosk7pm3qxd',
        'HOS - K7PM-3QXD.',
        'Hos-K7pm3qxd\n'
    ])('should be tolerant to case, spaces and missing dash: %j', (text) => {
        expect(parseLinkCode({ text })).toEqual({ code: SAMPLE });
    });

    it.each([
        ['perdon me equivoque, el codigo es hos-k7pm-3qxd', SAMPLE],
        ['mi codigo es HOS-K7PM-3QXD gracias', SAMPLE],
        ['el codigo es hos k7pm 3qxd.', SAMPLE],
        ['hos-k7pm-3qxd, repito: hos k7pm 3qxd', SAMPLE]
    ])('should find a single code embedded in a sentence: %j', (text, code) => {
        expect(parseLinkCode({ text })).toEqual({ code });
    });

    it('should refuse a message carrying two different codes', () => {
        expect(parseLinkCode({ text: 'HOS-K7PM-3QXD o HOS-ABCD-EFGH?' })).toEqual({ code: null });
    });

    it.each([
        'hola',
        '',
        'HOS-482913',
        'HOS-K7PM-3QX',
        'HOS-K7PM-3QXDA',
        'HOS-K7PM-3QX0',
        'HOS-K7PM-3QXI',
        'K7PM3QXD',
        'hos suky 2h5s2',
        'xhos-k7pm-3qxd',
        'Hola, quiero ver hospeda para mi familia',
        'busco en Hospeda test',
        'hospedaje tres casas',
        'hostel para dos',
        'el codigo es HOS-K7PM-3QXD-JKMN',
        'HOS-K7PM-3QXD y HOS-ABCD-EFGH',
        'HOS-K7PM 3QX0'
    ])('should return null for non-code text: %j', (text) => {
        expect(parseLinkCode({ text })).toEqual({ code: null });
    });
});

describe('issueLinkCode', () => {
    it('should issue HOS-XXXX-XXXX from the unambiguous alphabet, expiring in 15 minutes', async () => {
        const { deps } = createFakes();
        const result = await issueLinkCode({ userId: 'u1', now: NOW }, deps);
        expect(result.code).toMatch(/^HOS-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
        expect(result.expiresAt).toEqual(new Date(NOW.getTime() + 15 * 60_000));
    });

    it('should store only the sha256 hash, never the code', async () => {
        const { deps, codes } = createFakes();
        const result = await issueLinkCode({ userId: 'u1', now: NOW }, deps);
        expect(codes).toHaveLength(1);
        expect(codes[0]?.codeHash).toBe(sha256(result.code));
        expect(JSON.stringify(codes)).not.toContain(result.code);
        expect(JSON.stringify(codes)).not.toContain(result.code.slice(4, 8));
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
            { text: 'HOS-AAAA-AAAA', fromE164: '+5491122334455', now: NOW },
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
        expect(Object.keys(deps)).toEqual(['codes', 'links', 'attempts']);
    });

    describe('failed-attempt cap (brute-force guard)', () => {
        const PHONE = '+5491122334455';

        it('should count each invalid code against the sender', async () => {
            // Arrange
            const { deps, failures } = createFakes();

            // Act
            await bindFromInbound({ text: 'HOS-AAAA-AAAA', fromE164: PHONE, now: NOW }, deps);

            // Assert
            expect(failures.get(PHONE)).toBe(1);
        });

        it('should refuse even a valid code once the sender hit the cap, without consuming it', async () => {
            // Arrange
            const { deps, codes, links } = createFakes();
            for (let i = 0; i < LINK_CODE_MAX_FAILED_ATTEMPTS; i += 1) {
                await bindFromInbound({ text: 'HOS-AAAA-AAAA', fromE164: PHONE, now: NOW }, deps);
            }
            const { code } = await issueLinkCode({ userId: 'u1', now: NOW }, deps);

            // Act
            const result = await bindFromInbound({ text: code, fromE164: PHONE, now: NOW }, deps);

            // Assert
            expect(result).toEqual({ status: 'too_many_attempts' });
            expect(links).toHaveLength(0);
            expect(codes[0]?.usedAt).toBeNull();
        });

        it('should not count a non-code message, and count a successful link once', async () => {
            // Arrange
            const { deps, failures } = createFakes();
            const { code } = await issueLinkCode({ userId: 'u1', now: NOW }, deps);

            // Act
            await bindFromInbound({ text: 'hola', fromE164: PHONE, now: NOW }, deps);
            await bindFromInbound({ text: code, fromE164: PHONE, now: NOW }, deps);

            // Assert
            expect(failures.get(PHONE)).toBe(1);
        });

        it('should let at most the cap through when wrong codes arrive concurrently', async () => {
            // Arrange
            const { deps } = createFakes();
            let lookups = 0;
            const consume = deps.codes.consumeByHash.bind(deps.codes);
            const counted: LinkServiceDeps = {
                ...deps,
                codes: {
                    ...deps.codes,
                    consumeByHash: async (args) => {
                        lookups += 1;
                        return consume(args);
                    }
                }
            };

            // Act
            await Promise.all(
                Array.from({ length: 20 }, () =>
                    bindFromInbound({ text: 'HOS-AAAA-AAAA', fromE164: PHONE, now: NOW }, counted)
                )
            );

            // Assert
            expect(lookups).toBe(LINK_CODE_MAX_FAILED_ATTEMPTS);
        });
    });
});
