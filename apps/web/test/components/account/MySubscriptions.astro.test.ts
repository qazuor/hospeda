import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const source = readFileSync(
    resolve(__dirname, '../../../src/components/account/MySubscriptions.astro'),
    'utf8'
);
const locales = ['es', 'en', 'pt'] as const;
describe('MySubscriptions SSR block', () => {
    it('AC-3.20/3.14 gates the whole own-subscriptions section with the tested visibility policy', () => {
        const page = readFileSync(
            resolve(__dirname, '../../../src/pages/[lang]/mi-cuenta/suscripcion/index.astro'),
            'utf8'
        );
        expect(page).toMatch(
            /const showSubscriptions = shouldShowMySubscriptions\(\{\s*readFailed: shownSubscriptions === null,\s*hasOwnContent: shownSubscriptions !== null && hasOwnSubscriptionContent\(\{ result: shownSubscriptions \}\),\s*hasAgreement: agreements === null \? null : hasAgreement,\s*hasActiveTrial: activeTrials.length > 0\s*\}\);/u
        );
        expect(page).toMatch(/\{showSubscriptions && <MySubscriptions\s/u);
        expect(source).not.toContain('hasAgreement');
        expect(page).toContain('Promise.allSettled([');
        expect(page).toContain('agreementsApi.mine({ cookieHeader })');
        expect(page.indexOf('<AgreedPlanCard')).toBeLessThan(page.indexOf('<MySubscriptions'));
        expect(source).not.toContain('entry.payer');
        expect(source).toContain('result?.subscriptions.map((row)');
    });
    it('H6 preserves unknown agreement presence and mounts retry after a failed SSR read', () => {
        const page = readFileSync(
            resolve(__dirname, '../../../src/pages/[lang]/mi-cuenta/suscripcion/index.astro'),
            'utf8'
        );
        expect(page).toMatch(
            /const billingPresence = await hasBillingPresence\(\{\s*userId: user.id,\s*cookieHeader,\s*agreementPresence: agreements === null \? null : hasAgreement\s*\}\);/u
        );
        expect(page).toMatch(
            /\{\(agreements === null \|\| hasAgreement\) && <AgreedPlanCard\s+client:load\s+initialEntries=\{agreements\}/u
        );
    });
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
                    // HOS-4525: asking Mercado Pago before resuming, and what it answers.
                    'changed',
                    'checking',
                    'closed',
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

    it('renders every state paragraph from the resolver, one block per card', () => {
        // The wording per state is covered by my-subscription-state-lines.test.ts.
        expect(source).toContain(
            '{resolveMySubscriptionStateLines({ row, locale, t }).map((line) => <p class={styles.line} data-testid={line.testId}>{line.text}</p>)}'
        );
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
    });
    it('passes current and deferred courtesy months to the plan offer', () => {
        expect(source).toContain(
            'totalCourtesyMonths({ row, deferredCourtesies: result.deferredCourtesies })'
        );
    });
    it('P-131 offers to undo only a change the owner queued on an ACTIVE card subscription', () => {
        expect(source).toContain(
            "row.status === 'ACTIVE' && row.paymentMethod === 'CARD' && row.scheduledChange?.undoable && row.scheduledChange.target && <ScheduledChangeUndo"
        );
    });
    it('HOS-2344 offers resume and cancel for an open successor checkout in any status', () => {
        expect(source).toContain(
            "import { PlanChangeCheckoutPending } from './PlanChangeCheckoutPending.client';"
        );
        expect(source).toContain(
            '{row.succession?.checkoutOpen && row.succession.successorId && <PlanChangeCheckoutPending client:visible successorId={row.succession.successorId} checkoutUrl={row.succession.checkoutUrl ?? null} locale={locale} />}'
        );
    });
    it('TEST:B9b:8 / P-018 mounts pause for ACTIVE, and as a named forfeit over free months', () => {
        const article = source.slice(
            source.indexOf('<PlanSummary name={summary.title}'),
            source.indexOf('</PlanSummary>')
        );
        expect([...article.matchAll(/<PauseOffer client:visible/gu)]).toHaveLength(2);
        expect(article).toMatch(
            /row\.status === 'PAUSED' && row\.pause\?\.reason === 'COURTESY' && <PauseOffer client:visible [^>]* forfeitsCourtesy \/>/u
        );
        expect(article).toContain("{row.status === 'ACTIVE' && <PauseOffer client:visible");
        expect(source).toContain(
            "if (row.status === 'PAUSED' && row.pause?.reason === 'COURTESY') return 'account.subscription.mine.status.COURTESY';"
        );
    });
    it('renders deferred courtesy balances with plural wording and the payment condition', () => {
        expect(source).toContain('result?.deferredCourtesies.map((c) =>');
        expect(source).toContain('tPlural(DEFERRED_COURTESY_KEY, c.balanceMonths');
        expect(source).toContain('data-testid="my-subscription-deferred-courtesy"');
        expect(source).toContain(
            "<PlanSummary name={t('account.subscription.mine.deferredCourtesyTitle')}>"
        );
    });
    it('TEST:B8b:25 mounts resume only for customer pauses', () => {
        const article = source.slice(
            source.indexOf('<PlanSummary name={summary.title}'),
            source.indexOf('</PlanSummary>')
        );
        expect(article).toContain(
            "row.status === 'PAUSED' && row.pause?.reason === 'CUSTOMER_REQUEST' && <ResumeOffer client:visible"
        );
        expect([...article.matchAll(/<ResumeOffer client:visible/gu)]).toHaveLength(1);
        expect(article).toContain("row.status === 'PAUSED' && <PausedCancel client:visible");
        expect(source).toContain("PAUSED: 'account.subscription.mine.status.PAUSED'");
    });
    it('shows empty only when there is no card to draw, worded for who reads it', () => {
        expect(source).toContain('result && !hasOwnSubscriptionContent({ result })');
        expect(source).toContain('account.subscription.mine.freeTourist.title');
    });
    it('P-124: tells an ended subscription with a way to subscribe again', () => {
        expect(source).toContain('data-testid="my-subscription-ended"');
        expect(source).toContain('data-testid="my-subscription-resubscribe"');
        expect(source).toContain('plansPathForVertical({ vertical: ended.vertical })');
    });
    it('P-017: an ended subscription opens the plans only once its old charge is confirmed as cut', () => {
        const ended = source.slice(source.indexOf('data-testid="my-subscription-ended"'));
        const gate = ended.indexOf('{ended.chargesStopped === true');
        const plansLink = ended.indexOf('data-testid="my-subscription-resubscribe"');
        const checkAgain = ended.indexOf('data-testid="my-subscription-check-again"');
        expect(gate).toBeGreaterThan(-1);
        expect(plansLink).toBeGreaterThan(gate);
        expect(checkAgain).toBeGreaterThan(plansLink);
        expect(ended.slice(gate, plansLink)).toMatch(/=== true\s+\? <LinkButton/u);
        expect(ended).toContain('{ended.chargesStopped !== true && <p');
    });
    it('P-016: a card payer in grace gets the Mercado Pago subscriptions page as primary action', () => {
        expect(source).toContain(
            "row.status === 'GRACE_PERIOD' && row.paymentMethod === 'CARD' && <LinkButton size=\"md\" external locale={locale} href={MERCADO_PAGO_SUBSCRIPTIONS_URL}"
        );
    });
    it('P-017: offers to resubscribe before the plain cancellation, inside the actions row', () => {
        const actions = source.indexOf('data-testid="my-subscription-actions"');
        const resubscribe = source.indexOf('{resubscribeVertical && <ResubscribeOffer');
        expect(resubscribe).toBeGreaterThan(actions);
        expect(resubscribe).toBeLessThan(source.indexOf('<SubscriptionCancel client:visible'));
    });
    it('P-150: leaves out every action the API refuses while acting inside a client account', () => {
        expect(source).toContain(
            '{!readOnly && <div class={styles.actions} data-testid="my-subscription-actions">'
        );
        expect(source).toContain(
            "{!readOnly && row.status === 'PENDING_AUTHORIZATION' && <PendingAuthorizationActions"
        );
        expect(source).toContain(
            '{!readOnly && PROMO_REDEEM_OFFERED[row.status][row.paymentMethod] &&'
        );
        const page = readFileSync(
            resolve(__dirname, '../../../src/pages/[lang]/mi-cuenta/suscripcion/index.astro'),
            'utf8'
        );
        expect(page).toContain('const isActingAs = Boolean(user.actingAs);');
        expect(page).toContain(
            '...(isActingAs && { declinedSignups: [], expiredDeclinedSignups: [] })'
        );
        expect(page).not.toMatch(/\bownSubscriptions\?\.(?:declined|expiredDeclined)Signups/u);
        expect(page).toContain('const addonsHref = hasAddonTargets && !isActingAs ?');
        expect(page).toContain(
            '{activeTrials.length > 0 && !isActingAs && <div data-testid="trial-promo-redeem">'
        );
    });
    it('uses the scheduled-renewal resolver and the live service end for the row 22 copy', () => {
        expect(source).toContain('resolveScheduledRenewal({ row })');
        expect(source).toContain('data-renewal=');
        expect(source).toContain('{date(row.serviceEndsAt)}');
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
