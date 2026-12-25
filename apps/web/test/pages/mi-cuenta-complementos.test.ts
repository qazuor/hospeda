import { readFileSync } from 'node:fs';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildUrl } from '@/lib/urls';

const { listMine, listRecurringAddons, trialSummary } = vi.hoisted(() => ({
    trialSummary: vi.fn(),
    listMine: vi.fn(),
    listRecurringAddons: vi.fn()
}));
vi.mock('@/lib/api/endpoints-protected', () => ({
    billingSubscriptionApi: { listMine },
    publishApi: { trialSummary }
}));
vi.mock('@/lib/api/endpoints-protected-addons', () => ({
    billingAddonApi: { listRecurringAddons }
}));

/**
 * The tests below import these modules lazily, after `vi.resetModules()`. The first
 * import transforms their whole dependency graph, which under v8 coverage took one
 * test past its 15 s budget (CI run 48814101967). Loading them once up front, under
 * its own explicit hook budget, leaves each test only the cheap re-evaluation.
 */
beforeAll(async () => {
    await Promise.all([
        import('@/lib/account-billing-presence'),
        import('@/lib/billing/self-cancel'),
        import('@/lib/billing/addon-purchase')
    ]);
}, 60_000);

const source = readFileSync('src/pages/[lang]/mi-cuenta/complementos/index.astro', 'utf8');
const frontmatter = source.split('---')[1] ?? '';

describe('AC:B10:11 account addon purchase page', () => {
    it('uses the shared fail-closed billing gate and preserves the return settlement', () => {
        expect(frontmatter).toContain('parseReturnOrderRequestId');
        expect(frontmatter).toContain('Astro.locals.user');
        expect(frontmatter).toContain('const title = t(');
        expect(frontmatter).toContain("from '@/lib/account-billing-presence'");
        expect(frontmatter).toContain(
            '!returnOrderRequestId && !await canOpenAddonStore({ userId: user.id, cookieHeader })'
        );
        expect(frontmatter).toContain("Astro.redirect(buildUrl({ locale, path: 'mi-cuenta' }))");
        expect(source).toMatch(/returnOrderRequestId && <AddonPurchase\s+client:load/u);
        expect(source).toContain('id="recurring-addons"');
        expect(source).toContain('listingId={listingId}');
    });
    it('HOS-2988 renders the active add-ons first, then ONE unified store for every eligible vertical', () => {
        expect(frontmatter).toContain('eligibleSubscriptionTargets({');
        expect(frontmatter).toContain('billingSubscriptionApi.listMine({ cookieHeader })');
        // The legacy `#addons-<vertical>` anchors survive as empty targets of the one store.
        expect(source).toMatch(/id=\{`addons-\$\{vertical\}`\}/);
        expect(source.match(/<AddonPurchaseGate/g)).toHaveLength(1);
        expect(source).toContain('<AddonPurchaseGate client:visible');
        expect(source).not.toContain('onlyVertical');
        expect(source).not.toContain('billing.addonPurchase.verticalTitle');
        expect(source).toContain('helpId="section:complementos.recurrentes"');
        expect(source).toContain("t('billing.addonPurchase.addSectionTitle')");
        expect(source.indexOf('id="recurring-addons"')).toBeLessThan(
            source.indexOf('data-testid="add-addons"')
        );
        expect(source).toContain('purchaseBelow={addonVerticals.length > 0}');
    });
    it('HOS-2698 leaves the purchase sections out while a Mercado Pago return settles', () => {
        expect(frontmatter).toMatch(/if \(!returnOrderRequestId\) \{\s*try \{/u);
    });
    it('HOS-2698 no longer renders the purchase sections on the subscription page, only a link here', () => {
        const subscriptionPage = readFileSync(
            'src/pages/[lang]/mi-cuenta/suscripcion/index.astro',
            'utf8'
        );
        expect(subscriptionPage).not.toContain('<AddonPurchaseGate');
        expect(subscriptionPage).not.toContain('addonVerticals');
        expect(subscriptionPage).toContain("path: 'mi-cuenta/complementos'");
        expect(subscriptionPage).toContain('addonsHref={addonsHref}');
        expect(subscriptionPage).toContain('eligibleSubscriptionTargets({');
        const subscriptions = readFileSync('src/components/account/MySubscriptions.astro', 'utf8');
        expect(subscriptions).toContain('{addonsHref && (');
        expect(subscriptions).toContain("t('account.subscription.mine.addAddons')");
    });
});

describe('D5b complementos route access', () => {
    beforeEach(() => {
        vi.resetModules();
        vi.resetAllMocks();
        listMine.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [],
                deferredCourtesies: [],
                declinedSignups: [],
                expiredDeclinedSignups: []
            }
        });
        listRecurringAddons.mockResolvedValue({ ok: true, data: { items: [] } });
    });

    async function runPageGuard(returnOrderRequestId: string | null = null) {
        const { canOpenAddonStore } = await import('@/lib/account-billing-presence');
        const redirect = vi.fn();
        // Execute the actual route guard with the real cached helper; Astro markup
        // is covered by the wiring assertions and the withdrawal component tests.
        const start = frontmatter.indexOf('if (!returnOrderRequestId');
        const guard = frontmatter.slice(start, frontmatter.indexOf('\n}\n', start) + 3);
        expect(guard).toContain('return Astro.redirect');
        const execute = new Function(
            'canOpenAddonStore',
            'Astro',
            'user',
            'cookieHeader',
            'locale',
            'returnOrderRequestId',
            'buildUrl',
            `return (async () => { ${guard} })();`
        );
        await execute(
            canOpenAddonStore,
            { redirect },
            { id: 'addon-owner' },
            'test-session',
            'es',
            returnOrderRequestId,
            buildUrl
        );
        return redirect;
    }

    it('keeps the summary and withdrawal path reachable with an active add-on and zero subscriptions', async () => {
        listRecurringAddons.mockResolvedValue({
            ok: true,
            data: {
                items: [
                    {
                        addonInstanceId: '123e4567-e89b-42d3-a456-426614174001',
                        slug: 'destaque-alfa',
                        name: 'Destaque Alfa',
                        chargeKind: 'PERIODICO',
                        cycle: 'monthly',
                        price: 120000,
                        currency: 'ARS',
                        status: 'ACTIVE',
                        targetId: null,
                        targetName: null,
                        scopeType: 'VERTICAL_SUBSCRIPTION',
                        verticals: ['accommodation'],
                        nextRenewalAt: null
                    }
                ]
            }
        });
        expect(await runPageGuard()).not.toHaveBeenCalled();
        expect(source).toContain('<RecurringAddonWithdrawal client:visible');
        expect(listRecurringAddons).toHaveBeenCalledWith({ cookieHeader: 'test-session' });
    });

    it('redirects to the account dashboard when both lists are empty', async () => {
        expect(await runPageGuard()).toHaveBeenCalledWith('/es/mi-cuenta/');
    });

    it('HOS-3206 lets a trial-only owner into the store', async () => {
        trialSummary.mockResolvedValue({ ok: true, data: { status: 'TRIAL_ACTIVE' } });
        expect(await runPageGuard()).not.toHaveBeenCalled();
    });

    it('redirects on an add-on fetch error', async () => {
        listRecurringAddons.mockRejectedValue(new Error('offline'));
        expect(await runPageGuard()).toHaveBeenCalledWith('/es/mi-cuenta/');
    });

    it('lets the payment return settle even without billing presence', async () => {
        expect(await runPageGuard('123e4567-e89b-42d3-a456-426614174002')).not.toHaveBeenCalled();
        expect(listMine).not.toHaveBeenCalled();
        expect(listRecurringAddons).not.toHaveBeenCalled();
    });
});

describe('HOS-2698 complementos purchase read: a failed read is not «nothing to buy»', () => {
    async function runPurchaseRead(
        returnOrderRequestId: string | null = null,
        trialVerticals: readonly string[] = []
    ) {
        const { billingSubscriptionApi } = await import('@/lib/api/endpoints-protected');
        const { parseOwnSubscriptions } = await import('@/lib/billing/self-cancel');
        const { eligibleSubscriptionTargets } = await import('@/lib/billing/addon-purchase');
        const start = frontmatter.indexOf('let addonVerticals');
        // The block is TypeScript: drop the one annotation so `new Function` can run it.
        const block = frontmatter.slice(start).replace(': readonly string[]', '');
        const execute = new Function(
            'billingSubscriptionApi',
            'parseOwnSubscriptions',
            'eligibleSubscriptionTargets',
            'returnOrderRequestId',
            'cookieHeader',
            'trialVerticals',
            `return (async () => { ${block}
                return { addonVerticals, addonsLoadFailed, needsActiveSubscription }; })();`
        );
        return (await execute(
            billingSubscriptionApi,
            parseOwnSubscriptions,
            eligibleSubscriptionTargets,
            returnOrderRequestId,
            'cookie',
            trialVerticals
        )) as {
            addonVerticals: readonly string[];
            addonsLoadFailed: boolean;
            needsActiveSubscription: boolean;
        };
    }

    beforeEach(() => {
        vi.resetAllMocks();
    });

    it('flags an API refusal as a failed read', async () => {
        listMine.mockResolvedValue({ ok: false, error: { status: 500 } });
        expect(await runPurchaseRead()).toEqual({
            addonVerticals: [],
            addonsLoadFailed: true,
            needsActiveSubscription: false
        });
    });

    it('flags a thrown read as a failed read', async () => {
        listMine.mockRejectedValue(new Error('offline'));
        expect((await runPurchaseRead()).addonsLoadFailed).toBe(true);
    });

    it('a good read with nothing eligible needs an active subscription, it did not fail', async () => {
        listMine.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [],
                deferredCourtesies: [],
                declinedSignups: [],
                expiredDeclinedSignups: []
            }
        });
        expect(await runPurchaseRead()).toEqual({
            addonVerticals: [],
            addonsLoadFailed: false,
            needsActiveSubscription: true
        });
    });

    it('HOS-3206 renders the store for the verticals of a running trial', async () => {
        listMine.mockResolvedValue({
            ok: true,
            data: {
                subscriptions: [],
                deferredCourtesies: [],
                declinedSignups: [],
                expiredDeclinedSignups: []
            }
        });
        expect(await runPurchaseRead(null, ['venue'])).toEqual({
            addonVerticals: ['venue'],
            addonsLoadFailed: false,
            needsActiveSubscription: false
        });
        expect(source).toContain('trialVerticals={trialVerticals}');
    });

    it('does not read at all while a payment return settles', async () => {
        const result = await runPurchaseRead('123e4567-e89b-42d3-a456-426614174002');
        expect(listMine).not.toHaveBeenCalled();
        expect(result.addonsLoadFailed).toBe(false);
        expect(result.needsActiveSubscription).toBe(false);
    });

    it('renders the same retryable PageLoadError the Plan tab uses, and keeps purchaseBelow off', () => {
        expect(source).toMatch(
            /addonsLoadFailed && \([\s\S]*?<PageLoadError client:load[\s\S]*?billing\.addonPurchase\.loadError/u
        );
        expect(source).toContain('purchaseBelow={addonVerticals.length > 0}');
        expect(source).toContain('needsActiveSubscription={needsActiveSubscription}');
    });
});
