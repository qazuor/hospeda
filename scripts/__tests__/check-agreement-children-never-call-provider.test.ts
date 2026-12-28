/**
 * @fileoverview GUARD (HOS-3603, AC-6.5): the provider is never called with a child's id. Each
 * fixture plants the same fault in another shape, and each accepted shape has its control. The
 * blind spots are in the header of the guard.
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
    INVENTORY_PATH,
    MIN_SCANNED_FILES,
    run
} from '../check-agreement-children-never-call-provider';
import { skipInCiWhenGuardHasOwnStep } from './helpers/guard-own-ci-step';
import { plantTree, removePlantedTrees } from './helpers/planted-tree';

afterEach(removePlantedTrees);

const DIR = 'packages/service-core/src/services/billing';
const FILE = `${DIR}/zz-planted.ts`;

function check(source: string, inventory: unknown = [], file = FILE) {
    return run({ root: plantTree({ [file]: source }), inventory, minScannedFiles: 1 });
}

describe('check-agreement-children-never-call-provider', () => {
    it.skipIf(
        skipInCiWhenGuardHasOwnStep({ guard: 'check:agreement-children-never-call-provider' })
    )('accepts the repository tree', { timeout: 60_000 }, () => {
        const result = run();
        expect(result.output).toContain('OK: ');
        expect(result.exitCode).toBe(0);
    });

    it.each([
        [
            'the plain call',
            'export async function f(child: Row, ports: Ports) { await ports.provider.cancel({ authorizationId: child.id }); }',
            'cancel'
        ],
        [
            'a call split over lines',
            'export async function f(child: Row, ports: Ports) {\n await ports\n  .provider\n  .cancel(\n   {\n    authorizationId:\n     child.id\n   }\n  );\n}',
            'cancel'
        ],
        [
            'a read',
            'export async function f(child: Row, ports: Ports) { await ports.provider.readAuthorization({ authorizationId: child.id }); }',
            'readAuthorization'
        ],
        [
            'a copy of the provider',
            'export async function f(child: Row, ports: Ports) { const gateway = ports.provider; await gateway.pause(child); }',
            'pause'
        ],
        [
            'a renamed destructuring',
            'export async function f(child: Row, ports: Ports) { const { provider: gateway } = ports; await gateway.resume(child); }',
            'resume'
        ],
        [
            'a parameter typed through an import alias',
            'import type { PaymentProvider as Gateway } from "@repo/payments";\nexport async function f(child: Row, gateway: Gateway, input: Input) { await gateway.refund(input); }',
            'refund'
        ],
        [
            'an unknown receiver that is given a provider key',
            'export async function f(child: Row, mp: Client) { await mp.cancel({ authorizationId: child.id }); }',
            'cancel'
        ],
        [
            'an unknown receiver of a method only the provider has',
            'export async function f(child: Row, mp: Client, input: Input) { await mp.listCharges(input); }',
            'listCharges'
        ],
        [
            'a string access',
            'export async function f(child: Row, ports: Ports) { await ports.provider["changeAmount"]({ authorizationId: child.id }); }',
            'changeAmount'
        ],
        [
            'a dynamic access',
            'export async function f(child: Row, ports: Ports, method: Method) { await ports.provider[method]({ authorizationId: child.id }); }',
            '[dynamic]'
        ],
        [
            'an optional call',
            'export async function f(child: Row, ports: Ports) { await ports.provider?.cancel({ authorizationId: child.id }); }',
            'cancel'
        ],
        [
            'an id copied to a const',
            'export async function f(child: Row, ports: Ports) { const authorizationId = child.id; await ports.provider.cancel({ authorizationId }); }',
            'cancel'
        ],
        [
            'an input built before the call',
            'export async function f(child: Row, ports: Ports) { const input = { authorizationId: child.id }; await ports.provider.cancel(input); }',
            'cancel'
        ],
        [
            'a fallback to the id of the row',
            'export async function f(child: Row, ports: Ports) { await ports.provider.cancel({ authorizationId: child.providerLink?.providerId ?? child.id }); }',
            'cancel'
        ],
        [
            'a second id that is not of the provider',
            'export async function f(child: Row, link: Link, ports: Ports) { await ports.provider.cancel({ authorizationId: link.providerId, chargeId: child.id }); }',
            'cancel'
        ],
        [
            'a ternary with one good branch, the first',
            'export async function f(child: Row, link: Link, ports: Ports) { await ports.provider.cancel({ authorizationId: link ? link.providerId : child.id }); }',
            'cancel'
        ],
        [
            'a ternary with one good branch, the second',
            'export async function f(child: Row, link: Link, ports: Ports) { await ports.provider.cancel({ authorizationId: child ? child.id : link.providerId }); }',
            'cancel'
        ],
        [
            'a private field',
            'export class C { #provider; async f(child: Row) { await this.#provider.pause(child); } }',
            'pause'
        ],
        [
            'a class field typed as the provider',
            'export class C { private readonly gateway: PaymentProvider; async f(child: Row) { await this.gateway.pause(child); } }',
            'pause'
        ],
        [
            'a private class field typed as the provider',
            'export class C { readonly #gateway: PaymentProvider; async f(child: Row) { await this.#gateway.pause(child); } }',
            'pause'
        ],
        [
            'an input with no provider id',
            'export async function f(child: Row, ports: Ports) { await ports.provider.authorize({ reference: child.id }); }',
            'authorize'
        ]
    ])('rejects %s', (_shape, source, method) => {
        const result = check(source);
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain(
            ` f calls the provider's ${method} without a provider-side id`
        );
    });

    it.each([
        [
            'destructured',
            'export async function f(ports: Ports) { const { cancel: stop } = ports.provider; await stop({}); }'
        ],
        [
            'destructured one level down',
            'export async function f(ports: Ports) { const { provider: { cancel } } = ports; await cancel({}); }'
        ],
        [
            'handed to Reflect.apply',
            'export async function f(ports: Ports) { await Reflect.apply(ports.provider.cancel, ports.provider, []); }'
        ]
    ])('rejects a method %s', (_shape, source) => {
        const result = check(source);
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain(" f takes the provider's cancel without calling it");
    });

    it('rejects a wrapper at the caller that hands it the id of the row, whatever its name', () => {
        const result = check(
            'export async function f(child: Row, ports: Ports) { await renamedWrapper({ authorizationId: child.id }, ports); }'
        );
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain(`${FILE}:1 f fills authorizationId with child.id`);
    });

    it('rejects a select that calls the id of the row a provider id', () => {
        const result = check(
            'export const f = () => db.select({ providerId: subscriptions.id }).from(subscriptions);'
        );
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('f fills providerId with subscriptions.id');
    });

    it('sees the fault in the API too', () => {
        const file = 'apps/api/src/services/zz-planted.ts';
        const result = check(
            'export async function f(child: Row, ports: Ports) { await ports.provider.cancel({ authorizationId: child.id }); }',
            [],
            file
        );
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain(`${file}:1 f calls the provider's cancel`);
    });

    it.each([
        'apps/api/src/utils/zz.ts',
        'apps/api/src/routes/agreements/zz.ts',
        'apps/api/src/routes/admin/zz.ts',
        'apps/api/src/services/account-closure/zz.ts',
        'packages/service-core/src/services/partner/zz.ts',
        'packages/db/src/models/provider-link/zz.ts'
    ])('checks what fills a provider id in %s', (file) => {
        const result = check(
            'export async function f(child: Row, ports: Ports) { await cancelOurAuthorization({ authorizationId: child.id }, ports); }',
            [],
            file
        );
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain(`${file}:1 f fills authorizationId with child.id`);
    });

    it.each([
        'authorizationId',
        'chargeId',
        'paymentPageId'
    ])('rejects a child handed over as %s outside billing', (key) => {
        const file = 'apps/api/src/lib/zz.ts';
        const result = check(
            `export async function f(child: Row, ports: Ports) { await wrapper({ ${key}: child.id }, ports); }`,
            [],
            file
        );
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain(`${file}:1 f fills ${key} with child.id`);
    });

    it.each([
        'packages/service-core/src/services/billing/zz.ts',
        'packages/db/src/models/provider-link/zz.ts',
        'packages/db/src/models/subscription/zz.ts',
        'apps/api/src/routes/billing-agreement/zz.ts',
        'apps/api/src/services/account-closure/zz.ts',
        'apps/api/src/utils/provider-watch/zz.ts',
        'apps/api/src/cron/jobs/zz.ts'
    ])('rejects a child handed over as providerId or providerFactId in %s', (file) => {
        for (const key of ['providerId', 'providerFactId']) {
            const result = check(
                `export async function f(child: Row) { await wrapper({ ${key}: child.id }); }`,
                [],
                file
            );
            expect(result.exitCode).toBe(1);
            expect(result.output).toContain(`${file}:1 f fills ${key} with child.id`);
        }
    });

    it.each([
        [
            'an AI provider, twice',
            'apps/api/src/services/ai-service.factory.ts',
            'export function f(id: string) { if (off) throw new AiProviderUnconfiguredError({ providerId: id }); throw new AiProviderUnconfiguredError({ providerId: id }); }'
        ],
        [
            'a new AI error',
            'packages/ai-core/src/engine/zz.ts',
            'export function f(id: string) { throw new AiProviderDownError({ providerId: id }); }'
        ],
        [
            'a login provider',
            'apps/api/src/lib/zz.ts',
            'export const f = (profile: Profile) => ({ providerId: profile.provider });'
        ],
        [
            'a photo',
            'packages/service-core/src/services/media/zz.ts',
            'export const f = (p: Photo) => ({ providerId: String(p.id) });'
        ]
    ])('takes a providerId that names %s', (_what, file, source) => {
        expect(check(source, [], file)).toMatchObject({ exitCode: 0 });
    });

    it.each([
        [
            'a fixed word that names a login provider',
            'export const f = () => db.insert(accounts).values({ providerId: "credential" });'
        ],
        ['a named schema', 'export const shape = z.object({ providerId: AiProviderIdSchema });'],
        [
            'the link of a row',
            'export async function f(row: Row, ports: Ports) { await ports.provider.cancel({ authorizationId: row.providerLink.providerId }); }'
        ],
        [
            'a select of the link column',
            'export async function f(ports: Ports) { const [link] = await db.select({ authorizationId: providerLinks.providerId }).from(providerLinks); const id = link?.authorizationId ?? null; if (id) await ports.provider.cancel({ authorizationId: id }); }'
        ],
        [
            'a destructured input',
            'export async function f({ authorizationId }: Input, ports: Ports) { await ports.provider.cancel({ authorizationId }); }'
        ],
        [
            'an input built before the call',
            'export async function f(row: Row, ports: Ports) { const input = { authorizationId: row.providerLink.providerId }; await ports.provider.cancel(input); }'
        ],
        [
            'the charge of a payment',
            'export async function f(payment: Payment, ports: Ports) { await ports.provider.readCharge({ chargeId: payment.providerFactId }); }'
        ],
        [
            'the cancel of something else',
            'export async function f(subscription: Row) { await reservations.cancel({ id: subscription.id }); }'
        ]
    ])('accepts %s', (_shape, source) => {
        expect(check(source).output).toContain('OK: ');
    });

    const CREATES =
        'export async function f(row: Row, ports: Ports) { await ports.provider.authorize({ reference: row.id }); }';
    const entry = { file: FILE, symbol: 'f', sites: 1, reason: 'test' };

    it('accepts an inventoried site', () => {
        expect(check(CREATES, [entry]).exitCode).toBe(0);
    });

    it('rejects a second site in an inventoried function', () => {
        const result = check(CREATES.replace(/ }$/, ' await ports.provider.refund(input); }'), [
            entry
        ]);
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('2 site(s)');
    });

    it('rejects an entry whose function was renamed, and the renamed site', () => {
        const result = check(CREATES.replace('function f', 'function g'), [entry]);
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain(`${FILE}@f: stale entry`);
        expect(result.output).toContain(`${FILE}:1 g calls the provider's authorize`);
    });

    it('rejects an entry without a reason and a repeated one', () => {
        expect(check(CREATES, [{ ...entry, reason: ' ' }]).exitCode).toBe(1);
        expect(check(CREATES, [entry, entry]).output).toContain('declared twice');
    });

    it('fails when it scans nothing, even if asked for no minimum', () => {
        const result = run({ root: plantTree({}), inventory: [], minScannedFiles: 0 });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('only 0 file(s) scanned');
    });

    it('applies its floor by default and reads the checked-in inventory', () => {
        const result = run({ root: plantTree({ [FILE]: 'export const x = 1;' }), inventory: [] });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain(`expected at least ${MIN_SCANNED_FILES}`);
        const stored = plantTree({ [FILE]: CREATES, [INVENTORY_PATH]: JSON.stringify([entry]) });
        expect(run({ root: stored, minScannedFiles: 1 }).exitCode).toBe(0);
    });
});
