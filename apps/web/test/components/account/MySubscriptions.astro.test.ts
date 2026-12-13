import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
    resolve(__dirname, '../../../src/components/account/MySubscriptions.astro'),
    'utf8'
);
const locales = ['es', 'en', 'pt'] as const;
describe('MySubscriptions SSR block', () => {
    it('shows the active successor notice instead of predecessor details and actions', () => {
        expect(source).toMatch(
            /\{activeSuccessor && successorSummary[\s\S]*?\? <p[^>]*data-testid="my-subscription-replaced"[\s\S]*?: <>[\s\S]*?<SubscriptionCancel/u
        );
        expect(source).toContain('account.subscription.mine.replacedBy');
    });

    it('explains the hourly predecessor cancellation window in every supported locale', () => {
        const expected = {
            es: 'Reemplazada por {{plan}}; se da de baja en la próxima hora.',
            en: 'Replaced by {{plan}}; it will be canceled within the next hour.',
            pt: 'Substituída por {{plan}}; será cancelada na próxima hora.'
        };

        for (const locale of locales) {
            const translations = JSON.parse(
                readFileSync(
                    resolve(
                        __dirname,
                        '../../../../../packages/i18n/src/locales',
                        locale,
                        'account.json'
                    ),
                    'utf8'
                )
            ) as { subscription: { mine: { replacedBy: string } } };
            expect(translations.subscription.mine.replacedBy).toBe(expected[locale]);
        }
    });

    it('HOS-2714: a pending-authorization card mounts the resume/cancel island and drops the dead-end line only when expired', () => {
        expect(source).toMatch(
            /row\.status === 'PENDING_AUTHORIZATION' && <PendingAuthorizationActions\s+client:visible\s+subscriptionId=\{row\.id\}/u
        );
        expect(source).toContain("pendingProps(row).view !== 'expired'");
        expect(source).toContain('plansPathForVertical({ vertical: row.vertical })');
        // The server resolved the state with its clock: the page never compares dates itself.
        expect(source).not.toContain('new Date()');
        expect(source).toContain('formatSignupWindowEnd({ iso: windowEndsAt, locale })');
        expect(source).toContain('getBrandPhoneWhatsAppUrl()');
    });

    it('HOS-2714: ships the pending-authorization copy in every supported locale', () => {
        for (const locale of locales) {
            const translations = JSON.parse(
                readFileSync(
                    resolve(
                        __dirname,
                        '../../../../../packages/i18n/src/locales',
                        locale,
                        'account.json'
                    ),
                    'utf8'
                )
            ) as {
                subscription: {
                    mine: { pendingAuthorization: Record<string, unknown> };
                };
            };
            const copy = translations.subscription.mine.pendingAuthorization;
            expect(Object.keys(copy).sort()).toEqual(
                [
                    'cancel',
                    'cancelled',
                    'confirm',
                    'deadline',
                    'expired',
                    'preparing',
                    'processing',
                    // HOS-2728: the provider-refusal copy (cause, retry, cancel, WhatsApp).
                    'rejection',
                    'reload',
                    'resume',
                    'stuckHint',
                    'support',
                    'unavailableCancellable',
                    'unavailableSupport'
                ].sort()
            );
        }
    });

    it('renders the individual grace notice only for card payments with their grace date', () => {
        expect(source).toContain(
            "row.status === 'GRACE_PERIOD' && GRACE_NOTICE[row.paymentMethod] && row.graceEndsAt"
        );
        expect(source).toContain('data-testid="my-subscription-grace"');
        expect(source).toContain('date: date(row.graceEndsAt)');
        expect(source).toContain('data-testid="my-subscription-plan-change-grace"');
        expect(source).toMatch(
            /\{row\.status === 'GRACE_PERIOD' && <p[^>]*data-testid="my-subscription-plan-change-grace"/u
        );
        expect(source).toContain('GRACE_PLAN_CHANGE_KEY[row.paymentMethod]');
    });
    it('points the empty state «Ver planes» at the role-resolved plans page (owner decision 2)', () => {
        expect(source).toContain('readonly plansPath: string;');
        expect(source).toContain(
            'href={buildUrl({ locale, path: plansPath })} data-testid="my-subscription-empty-plans"'
        );
        const page = readFileSync(
            resolve(__dirname, '../../../src/pages/[lang]/mi-cuenta/suscripcion/index.astro'),
            'utf8'
        );
        expect(page).toContain(
            'plansPath={resolveEmptySubscriptionPlansPath({ roles: user.roles })}'
        );
    });
    it('offers cancellation only for allowed states and handles empty and failed reads', () => {
        expect(source).toContain('CANCELLATION_OFFERED[row.status]');
        expect(source).toContain('account.subscription.mine.loadError');
        expect(source).toContain('account.subscription.mine.empty');
        expect(source).toContain("row.status === 'CANCEL_SCHEDULED'");
    });
    it('offers promo redemption only through the status and payment-method eligibility record (AC:B9b:12 HOS-1591 TEST:B9b:12 (support))', () => {
        expect(source).toContain('PROMO_REDEEM_OFFERED[row.status][row.paymentMethod]');
        const article = source.slice(
            source.indexOf('<PlanSummary name={summary.title}'),
            source.indexOf('</PlanSummary>')
        );
        expect(article).toContain('PROMO_REDEEM_OFFERED[row.status][row.paymentMethod]');
        expect(article).toContain(
            '<PromoCodeRedeem client:visible vertical={row.vertical as PublishVerticalSlug} locale={locale} offer="SUBSCRIPTION" subscriptionId={row.id} />'
        );
    });

    it('TEST:B8b:14 mounts the plan-change offer only for ACTIVE rows', () => {
        const article = source.slice(
            source.indexOf('<PlanSummary name={summary.title}'),
            source.indexOf('</PlanSummary>')
        );
        expect(article).toContain("row.status === 'ACTIVE' && <PlanChangeOffer client:visible");
        expect(article).toContain('subscriptionId={row.id}');
        expect(article).toContain('vertical={row.vertical as PricingSituationVertical}');
        expect([...article.matchAll(/<PlanChangeOffer client:visible/gu)]).toHaveLength(1);
        expect(
            [...article.matchAll(/data-testid="my-subscription-plan-change-[^"]+"/gu)].map(
                ([attribute]) => attribute
            )
        ).toEqual([
            'data-testid="my-subscription-plan-change-checkout"',
            'data-testid="my-subscription-plan-change-deadline"',
            'data-testid="my-subscription-plan-change-coverage"',
            'data-testid="my-subscription-plan-change-paused"',
            'data-testid="my-subscription-plan-change-grace"'
        ]);
    });
    it('passes current and deferred courtesy months to the plan offer and shows the successor deadline', () => {
        expect(source).toContain(
            'totalCourtesyMonths({ row, deferredCourtesies: result.deferredCourtesies })'
        );
        expect(source).toContain('row.succession?.checkoutDeadline');
        expect(source).toContain('date: date(row.succession.checkoutDeadline)');
    });
    it('HOS-2381 shows the queued plan change date from the read, so it survives a reload', () => {
        const article = source.slice(
            source.indexOf('<PlanSummary name={summary.title}'),
            source.indexOf('</PlanSummary>')
        );
        const notice = article.match(
            /\{([^{}]+) && <p class=\{styles\.line\} data-testid="my-subscription-scheduled-change">\{t\('account\.subscription\.mine\.planChange\.downgrade', undefined, \{ date: date\(row\.scheduledChange\.effectiveAt\) \}\)\}<\/p>\}/u
        );
        expect(notice).not.toBeNull();
        const shows = (row: { status: string; scheduledChange?: { effectiveAt: string } | null }) =>
            Boolean(runInNewContext(notice?.[1] ?? 'false', { row }));
        const queued = { effectiveAt: '2026-12-05T22:10:44.000Z' };
        expect(shows({ status: 'ACTIVE', scheduledChange: queued })).toBe(true);
        expect(shows({ status: 'ACTIVE', scheduledChange: null })).toBe(false);
        expect(shows({ status: 'ACTIVE' })).toBe(false);
        expect(shows({ status: 'PAUSED', scheduledChange: queued })).toBe(false);
    });
    it('HOS-2344 offers resume and cancel for an open successor checkout in any status', () => {
        expect(source).toContain(
            "import { PlanChangeCheckoutPending } from './PlanChangeCheckoutPending.client';"
        );
        expect(source).toContain(
            '{row.succession?.checkoutOpen && row.succession.successorId && <PlanChangeCheckoutPending client:visible successorId={row.succession.successorId} checkoutUrl={row.succession.checkoutUrl ?? null} locale={locale} />}'
        );
    });
    it('TEST:B9b:8 mounts pause for ACTIVE and PAUSED courtesy, but not other PAUSED reasons', () => {
        const article = source.slice(
            source.indexOf('<PlanSummary name={summary.title}'),
            source.indexOf('</PlanSummary>')
        );
        const pauseOffer = article.match(/\{\(([^{}]+)\) && <PauseOffer client:visible/u);
        expect(pauseOffer).not.toBeNull();
        expect([...article.matchAll(/<PauseOffer client:visible/gu)]).toHaveLength(1);
        expect(pauseOffer?.[1]).toBe(
            "row.status === 'ACTIVE' || (row.status === 'PAUSED' && row.pause?.reason === 'COURTESY')"
        );
        const mountsPauseOffer = (row: { status: string; pause?: { reason: string } }) =>
            runInNewContext(pauseOffer?.[1] ?? 'false', { row }) as boolean;
        expect(mountsPauseOffer({ status: 'ACTIVE' })).toBe(true);
        expect(mountsPauseOffer({ status: 'PAUSED', pause: { reason: 'COURTESY' } })).toBe(true);
        expect(mountsPauseOffer({ status: 'PAUSED', pause: { reason: 'CUSTOMER_REQUEST' } })).toBe(
            false
        );
        expect(mountsPauseOffer({ status: 'PAUSED', pause: { reason: 'ADMIN' } })).toBe(false);
        expect(article).toContain(
            "row.status === 'PAUSED' && row.pause?.reason === 'CUSTOMER_REQUEST' && <ResumeOffer client:visible"
        );
    });
    it('renders deferred courtesy balances with plural wording and the payment condition', () => {
        expect(source).toContain('result?.deferredCourtesies.map((c) =>');
        expect(source).toContain('tPlural(DEFERRED_COURTESY_KEY, c.balanceMonths');
        expect(source).toContain('data-testid="my-subscription-deferred-courtesy"');
    });
    it('TEST:B8b:25 mounts resume only for customer pauses and keeps the paused change-plan refusal', () => {
        const article = source.slice(
            source.indexOf('<PlanSummary name={summary.title}'),
            source.indexOf('</PlanSummary>')
        );
        expect(article).toContain(
            "row.status === 'PAUSED' && row.pause?.reason === 'CUSTOMER_REQUEST' && <ResumeOffer client:visible"
        );
        expect([...article.matchAll(/<ResumeOffer client:visible/gu)]).toHaveLength(1);
        expect(article).toContain(
            'row.status === \'PAUSED\' && <p class={styles.line} data-testid="my-subscription-plan-change-paused"'
        );
        expect(article).toContain("row.status === 'PAUSED' && <PausedCancel client:visible");
        expect(article).toContain("row.status === 'PAUSED' && row.pause?.expectedEndAt");
        expect(source).toContain("PAUSED: 'account.subscription.mine.status.PAUSED'");
        expect(article).toContain(
            'row.status === \'SUSPENDED\' && row.succession?.checkoutOpen && <p class={styles.line} data-testid="my-subscription-plan-change-coverage"'
        );
    });
    it('shows empty only when subscriptions and deferred courtesies are both empty', () => {
        expect(source).toContain(
            'result.subscriptions.length === 0 && result.deferredCourtesies.length === 0'
        );
    });
    it('uses the scheduled-renewal resolver and the live service end for the row 22 copy', () => {
        expect(source).toContain('resolveScheduledRenewal({ row })');
        expect(source).toContain('data-renewal=');
        expect(source).toContain('date: date(row.serviceEndsAt)');
        expect(source).toContain('paidAfterCancellationAddons');
    });
});

describe('MySubscriptions plan summary — TEST:1755:9', () => {
    it('wires the summary helper, conditional price and next charge lines inside each subscription card', () => {
        const article = source.slice(
            source.indexOf('<PlanSummary name={summary.title}'),
            source.indexOf('</PlanSummary>')
        );
        expect(source).toContain('resolveMySubscriptionSummary({ row, locale, t })');
        // HOS-2485: each subscription is a kit PlanSummary, the plan name its heading.
        expect(article).not.toBe('');
        expect(source).toContain('<PlanSummary name={summary.title}');
        // HOS-2697: the price and the next charge are ONE island fed by the same row, so a
        // redeem refreshes the quote, the line order and the price label together.
        expect(article).not.toContain('slot="price"');
        expect(article).not.toContain('slot="renewal"');
        expect(article).toContain(
            '<SubscriptionNextCharge client:load slot="money" initialRow={row}'
        );
        expect(
            readFileSync(
                resolve(
                    __dirname,
                    '../../../src/components/account/SubscriptionNextCharge.client.tsx'
                ),
                'utf8'
            )
        ).toContain('data-testid="my-subscription-price"');
        expect(article).toContain('offer="SUBSCRIPTION" subscriptionId={row.id}');
        expect(article).toContain('data-testid="my-subscription-vertical"');
    });

    it('uses the account vertical label for deferred courtesy cards (AC:1755:6)', () => {
        expect(source).toContain('resolveMySubscriptionVerticalLabelKey({ vertical: c.vertical })');
        expect(source).toContain(
            '<PlanSummary name={t(resolveMySubscriptionVerticalLabelKey({ vertical: c.vertical }))}>'
        );
    });
});

describe('MySubscriptions cancellation confirmation — TEST:1762:5', () => {
    it('names the plan and the vertical of each subscription on its cancel island', () => {
        const article = source.slice(
            source.indexOf('<PlanSummary name={summary.title}'),
            source.indexOf('</PlanSummary>')
        );
        const open = article.indexOf('<SubscriptionCancel');
        const cancel = article.slice(open, article.indexOf('/>', open));

        expect(article).toContain('planName={summary.title}');
        expect(article).toContain('verticalLabel={t(summary.verticalLabelKey)}');
        expect(cancel).toContain('planName={summary.title}');
        expect(cancel).toContain('verticalLabel={t(summary.verticalLabelKey)}');
    });

    it('HOS-2553: shows the exact state and a what-to-do line for the two unsettled states', () => {
        expect(source).toContain(
            "PENDING_AUTHORIZATION: 'account.subscription.mine.status.PENDING_AUTHORIZATION'"
        );
        expect(source).toContain(
            "CHARGE_DECLINED: 'account.subscription.mine.status.CHARGE_DECLINED'"
        );
        expect(source).toMatch(
            /row\.status === 'CHARGE_DECLINED' \|\| \(row\.status === 'PENDING_AUTHORIZATION' && pendingProps\(row\)\.view !== 'expired'\)\) && <p[^>]*data-testid="my-subscription-todo"/u
        );
    });

    it('HOS-2553: has the status and what-to-do copy in every supported locale', () => {
        for (const locale of locales) {
            const { subscription } = JSON.parse(
                readFileSync(
                    resolve(
                        __dirname,
                        '../../../../../packages/i18n/src/locales',
                        locale,
                        'account.json'
                    ),
                    'utf8'
                )
            ) as {
                subscription: {
                    mine: Record<string, unknown> & { status: Record<string, string> };
                };
            };
            expect(subscription.mine.status.PENDING_AUTHORIZATION).toBeTruthy();
            expect(subscription.mine.status.CHARGE_DECLINED).toBeTruthy();
            expect(subscription.mine.pendingAuthorizationTodo).toBeTruthy();
            expect(subscription.mine.chargeDeclinedTodo).toBeTruthy();
        }
    });
});

describe('MySubscriptions action row — HOS-2599', () => {
    const article = source.slice(
        source.indexOf('<PlanSummary name={summary.title}'),
        source.indexOf('</PlanSummary>')
    );
    const actions = article.slice(
        article.indexOf('<div class={styles.actions} data-testid="my-subscription-actions">'),
        article.indexOf('</div>', article.indexOf('<SubscriptionCancel'))
    );

    it('wraps the pause, plan-change and cancel islands in one actions container', () => {
        expect(actions).not.toBe('');
        expect(actions).toContain('<PauseOffer client:visible');
        expect(actions).toContain('<PlanChangeOffer client:visible');
        expect(actions).toContain('<SubscriptionCancel client:visible');
        expect(actions).not.toContain('<PromoCodeRedeem');
    });

    it('keeps the informational lines outside the actions container', () => {
        expect(actions).not.toContain('<p ');
    });

    it('sets the promo redemption apart in its own block after the actions', () => {
        expect(article.indexOf('class={styles.promo}')).toBeGreaterThan(
            article.indexOf('<SubscriptionCancel')
        );
    });

    it('lets an expanded island take the full row below the triggers', () => {
        const css = readFileSync(
            resolve(__dirname, '../../../src/components/account/MySubscriptions.module.css'),
            'utf8'
        );
        expect(css).toMatch(
            /\.actions \[data-expanded=["']true["']\] \{[^}]*flex: 1 1 100%;[^}]*order: 1;/u
        );
        expect(css).toMatch(/\.actions \{[^}]*flex-wrap: wrap;/u);
    });
});
