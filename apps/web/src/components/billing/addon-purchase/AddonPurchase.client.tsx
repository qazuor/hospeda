import type { AddonOffersResponse } from '@repo/schemas';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { billingAddonApi } from '@/lib/api/endpoints-protected-addons';
import { isAlreadyGranted } from '@/lib/billing/addon-already-granted';
import {
    type AutoTargetLabel,
    describeAutoTarget,
    type ResolvedAutoTarget,
    resolveAutoSelectedTarget
} from '@/lib/billing/addon-auto-target';
import {
    type ActiveAddonInstance,
    type AddonSubscriptionTarget,
    addonPlansPath,
    addonPurchaseErrorMessage,
    closedCopyKey,
    eligibleSubscriptionTargets,
    isAddonActiveOnTarget,
    isOfferFullyActive,
    mintOrderRequestId,
    orderIdentityReleased,
    processingCopyKey,
    purchaseStateFrom
} from '@/lib/billing/addon-purchase';
import { announceAddonPurchaseSettled } from '@/lib/billing/addon-purchase-settled';
import { useRememberedPayerEmail } from '@/lib/billing/use-remembered-payer-email';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildUrl } from '@/lib/urls';
import stylesNotice from '../PaidSignupsPausedNotice.module.css';
import { AddonOfferList } from './AddonOfferList';
import styles from './AddonPurchase.module.css';
import { AddonPurchaseAddAnother } from './AddonPurchaseAddAnother';
import { AddonPurchaseOutcome } from './AddonPurchaseOutcome';
import { AddonPurchaseReturnActions } from './AddonPurchaseReturnActions';
import { AddonPurchaseStepper } from './AddonPurchaseStepper';
import { AddonPurchaseSummary } from './AddonPurchaseSummary';
import { AddonSubscriptionPicker } from './AddonSubscriptionPicker';
import { type AddonTarget, AddonTargetPicker } from './AddonTargetPicker';
import { loadListingTargets, loadSubscriptionTargets } from './load-addon-targets';
import { useAddonOffers } from './use-addon-offers';
import { type AddonPurchaseView, useAddonPurchaseBack } from './use-addon-purchase-back';
import { useAddonPurchasePoll } from './use-addon-purchase-poll';
import { useTrialPackWarning } from './use-trial-pack-warning';

type Offer = AddonOffersResponse['items'][number];
type View = AddonPurchaseView;

/**
 * Owner-only addon purchase screen. Billing reads happen in the browser, so the page itself
 * stays session-blind. A recurring addon is paid at the provider checkout and a one-time one
 * on a Mercado Pago payment page (HOS-2179); both redirect, and the return lands here with
 * `?compra=<id>`, which the screen re-reads until it settles. No card data is ever asked for.
 */
export function AddonPurchase(input: {
    readonly locale: SupportedLocale;
    readonly returnOrderRequestId: string | null;
    readonly accountEmail: string;
    readonly navigateToCheckout?: (url: string) => void;
    /** HOS-2599: the account's subscription verticals; only compatible add-ons are offered. */
    readonly accountVerticals?: readonly string[] | null;
}) {
    const accountVerticals = input.accountVerticals ?? null;
    const { t } = useMemo(() => createTranslations(input.locale), [input.locale]);
    const productPreselectionAttempted = useRef(false);
    const [offer, setOffer] = useState<Offer | null>(null);
    const [targets, setTargets] = useState<readonly AddonTarget[]>([]);
    const [target, setTarget] = useState<AddonTarget | null>(null);
    const [subscriptionTargets, setSubscriptionTargets] = useState<
        readonly AddonSubscriptionTarget[]
    >([]);
    const [subscriptionTarget, setSubscriptionTarget] = useState<AddonSubscriptionTarget | null>(
        null
    );
    // HOS-2988: step 2 was resolved without asking; the stepper says what it resolved to.
    const [autoTarget, setAutoTarget] = useState<AutoTargetLabel | null>(null);
    const [emptyReason, setEmptyReason] = useState<'INACTIVE' | 'NONE'>('NONE');
    const [orderRequestId, setOrderRequestId] = useState<string | null>(null);
    const [view, setView] = useState<View>(input.returnOrderRequestId ? 'PROCESSING' : 'LOADING');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [purchasesPaused, setPurchasesPaused] = useState(false);
    const [payerEmail, setPayerEmail] = useState(input.accountEmail);
    // HOS-2616: the email declared on the last approved charge prefills the purchase until the
    // payer types another one or asks to change it. It is declared, never confirmed.
    const { rememberedEmail } = useRememberedPayerEmail();
    const [usingRememberedEmail, setUsingRememberedEmail] = useState(false);
    const [payerEmailEdited, setPayerEmailEdited] = useState(false);
    useEffect(() => {
        if (!rememberedEmail || payerEmailEdited) return;
        setPayerEmail(rememberedEmail);
        setUsingRememberedEmail(true);
    }, [rememberedEmail, payerEmailEdited]);
    // The purchase the screen waits on: the one the owner came back for, or the one a replay
    // answered without a link. A purchase another screen holds is not ours to read.
    const [pollOrderRequestId, setPollOrderRequestId] = useState(input.returnOrderRequestId);
    // A purchase another screen holds (PENDING_ELSEWHERE) carries no order id this screen can
    // read, so nothing would ever end its wait: it shows the "come back later" ending at once.
    const [waitingElsewhere, setWaitingElsewhere] = useState(false);
    const [activeInstances, setActiveInstances] = useState<readonly ActiveAddonInstance[]>([]);
    const [liveSubscriptions, setLiveSubscriptions] = useState<
        readonly AddonSubscriptionTarget[] | null
    >(null);
    const targetVertical = target?.vertical ?? subscriptionTarget?.vertical ?? null;
    const free =
        !!offer &&
        (targetVertical
            ? offer.freeUnderGrantVerticals.includes(targetVertical)
            : offer.compatibleVerticals.some((vertical) =>
                  offer.freeUnderGrantVerticals.includes(vertical)
              ));

    // HOS-3206 AC-1: a pack bought inside a running trial is charged now and ends with the trial.
    const trialPackWarning = useTrialPackWarning({
        enabled: view === 'SUMMARY' && !!offer && !free,
        verticals: targetVertical ? [targetVertical] : (offer?.compatibleVerticals ?? [])
    });

    const { offers, catalogVerticals } = useAddonOffers({
        accountVerticals,
        activeInstances,
        returnOrderRequestId: input.returnOrderRequestId,
        t,
        setView,
        setError
    });

    // HOS-2362: what the account already holds, so a bought addon shows as active instead of
    // inviting a purchase the API refuses. Best effort: if the read fails the screen simply
    // behaves as before and the server stays the authority.
    const refreshActive = useCallback(async () => {
        try {
            const result = await billingAddonApi.listRecurringAddons();
            if (!result.ok) return;
            setActiveInstances(result.data.items);
            if (!result.data.items.some((item) => item.status === 'ACTIVE')) return;
            const subs = await billingSubscriptionApi.listMine({});
            if (subs.ok)
                setLiveSubscriptions(
                    eligibleSubscriptionTargets({
                        subscriptions: subs.data.subscriptions,
                        compatibleVerticals: subs.data.subscriptions.map((item) => item.vertical)
                    })
                );
        } catch {
            // Leave the screen on its pre-read behavior.
        }
    }, []);

    useEffect(() => {
        void refreshActive();
    }, [refreshActive]);

    const poll = useAddonPurchasePoll({
        orderRequestId: pollOrderRequestId,
        enabled: view === 'PROCESSING',
        loadError: t('billing.addonPurchase.loadError')
    });
    useEffect(() => {
        if (!poll.read) return;
        const state = purchaseStateFrom({ read: poll.read });
        if (state === 'ACTIVE') setView('ACTIVE');
        else if (state === 'CLOSED') setView('CLOSED');
    }, [poll.read]);
    const waitingKind = poll.read?.chargeKind ?? offer?.chargeKind ?? null;
    const waitEnded = poll.exhausted || waitingElsewhere;
    // HOS-2974: «Tus complementos activos» read the list before the activation landed; tell it
    // to read again once this screen stops waiting (activated, closed or out of budget).
    const returnWaitEnded = view === 'ACTIVE' || view === 'CLOSED' || waitEnded;
    useEffect(() => {
        if (!input.returnOrderRequestId || !returnWaitEnded) return;
        announceAddonPurchaseSettled({
            instanceId: poll.read?.instanceId ?? null,
            outcome: view === 'ACTIVE' ? 'ACTIVE' : view === 'CLOSED' ? 'CLOSED' : 'TIMEOUT'
        });
    }, [input.returnOrderRequestId, returnWaitEnded, view, poll.read?.instanceId]);

    /** Enter the summary with a destination the owner did not have to choose (D-2, D-4). */
    const enterSummaryAutomatically = useCallback((resolved: ResolvedAutoTarget<AddonTarget>) => {
        if (resolved.kind === 'subscription') setSubscriptionTarget(resolved.target);
        if (resolved.kind === 'listing') setTarget(resolved.target);
        setAutoTarget(describeAutoTarget({ selected: resolved }));
        setOrderRequestId(mintOrderRequestId());
        setView('SUMMARY');
    }, []);

    const selectOffer = useCallback(
        async (selected: Offer) => {
            // Any selection ends the `?product=` preselection.
            productPreselectionAttempted.current = true;
            setOffer(selected);
            setTarget(null);
            setSubscriptionTarget(null);
            setAutoTarget(null);
            setOrderRequestId(null);
            setError(null);
            setPurchasesPaused(false);
            const base = { ...selected, activeInstances };
            if (selected.scopeType === 'USER' || selected.scopeType === 'GLOBAL') {
                const resolved = resolveAutoSelectedTarget<AddonTarget>({
                    ...base,
                    subscriptionTargets: [],
                    listingTargets: []
                });
                if (resolved.auto) enterSummaryAutomatically(resolved);
                return;
            }
            setView('LOADING');
            try {
                const fallbackMessage = t('billing.addonPurchase.loadError');
                if (selected.scopeType === 'VERTICAL_SUBSCRIPTION') {
                    const { items, emptyReason: reason } = await loadSubscriptionTargets({
                        offer: selected,
                        fallbackMessage
                    });
                    setSubscriptionTargets(items);
                    setEmptyReason(reason);
                    const resolved = resolveAutoSelectedTarget<AddonTarget>({
                        ...base,
                        subscriptionTargets: items,
                        listingTargets: []
                    });
                    if (resolved.auto) enterSummaryAutomatically(resolved);
                    else setView('SUBSCRIPTIONS');
                    return;
                }
                const items = await loadListingTargets({ offer: selected, fallbackMessage });
                setTargets(items);
                const resolved = resolveAutoSelectedTarget<AddonTarget>({
                    ...base,
                    subscriptionTargets: [],
                    listingTargets: items
                });
                if (resolved.auto) enterSummaryAutomatically(resolved);
                else setView('TARGETS');
            } catch (cause) {
                setError(
                    cause instanceof Error ? cause.message : t('billing.addonPurchase.loadError')
                );
                setView('OFFERS');
            }
        },
        [activeInstances, enterSummaryAutomatically, t]
    );

    useEffect(() => {
        if (
            productPreselectionAttempted.current ||
            input.returnOrderRequestId ||
            view !== 'OFFERS' ||
            offers.length === 0
        ) {
            return;
        }
        // HOS-3221: not marked done while the product is absent: an add-on the owner holds can
        // stay hidden until the active instances load.
        const slug = new URLSearchParams(window.location.search).get('product');
        const selected = offers.find((candidate) => candidate.slug === slug);
        if (selected) void selectOffer(selected);
    }, [input.returnOrderRequestId, offers, selectOffer, view]);

    const selectSubscription = (selected: AddonSubscriptionTarget) => {
        setSubscriptionTarget(selected);
        setOrderRequestId(mintOrderRequestId());
        setView('SUMMARY');
    };

    const selectTarget = (selected: AddonTarget) => {
        setTarget(selected);
        setOrderRequestId(mintOrderRequestId());
        setView('SUMMARY');
    };

    const { backView, goBack } = useAddonPurchaseBack({
        view,
        target,
        subscriptionTarget,
        subscriptionTargetCount: subscriptionTargets.length,
        autoSelected: autoTarget !== null,
        busy,
        setError,
        setPurchasesPaused,
        setOffer,
        setTarget,
        setSubscriptionTarget,
        setOrderRequestId,
        setAutoTarget,
        setView
    });

    const confirmPurchase = async () => {
        if (!offer || !orderRequestId || busy) return;
        setBusy(true);
        setError(null);
        setPurchasesPaused(false);
        setWaitingElsewhere(false);
        const body = {
            productId: offer.productId,
            addonVersionId: offer.addonVersionId,
            targetId: target?.listingId ?? subscriptionTarget?.id ?? null,
            orderRequestId
        };
        try {
            if (free) {
                const result = await billingAddonApi.chooseFree({ body });
                if (result.ok) setView('ACTIVE');
                else setError(addonPurchaseErrorMessage({ error: result.error, t }));
            } else {
                // A one-time addon neither asks for the payer email nor sends it (P-8).
                let payer: { payerEmail?: string } = {};
                if (offer.chargeKind === 'PERIODICO') {
                    const email = z.email().safeParse(payerEmail);
                    if (!email.success) {
                        setError(t('billing.addonPurchase.payerEmailInvalid'));
                        return;
                    }
                    payer = { payerEmail: email.data };
                }
                const result = await billingAddonApi.purchase({ body: { ...body, ...payer } });
                if (result.ok) {
                    const state = purchaseStateFrom({ response: result.data });
                    if (state === 'REDIRECT' && result.data.checkoutUrl)
                        (
                            input.navigateToCheckout ??
                            ((url: string) => window.location.assign(url))
                        )(result.data.checkoutUrl);
                    else if (state === 'PROCESSING' || state === 'SETTLED') {
                        // Our own purchase without a link to follow: read it until it settles.
                        if (result.data.outcome === 'PENDING_ELSEWHERE') setWaitingElsewhere(true);
                        else setPollOrderRequestId(orderRequestId);
                        setView('PROCESSING');
                    } else setView('CLOSED');
                } else if (result.error.code === 'ADDON_PURCHASES_FROZEN') setPurchasesPaused(true);
                else {
                    // HOS-2321: the server released this order identity, so the next click must
                    // be a new order or it would replay the abandoned attempt.
                    if (orderIdentityReleased({ error: result.error }))
                        setOrderRequestId(mintOrderRequestId());
                    setError(
                        result.error.code === 'ADDON_ORDER_REQUEST_ABANDONED'
                            ? t('billing.addonPurchase.attemptExpired')
                            : addonPurchaseErrorMessage({ error: result.error, t })
                    );
                    // HOS-2362: lost a race with another purchase; re-read so the addon shows
                    // as active and send the owner back to the offers.
                    if (result.error.code === 'ADDON_ALREADY_ACTIVE') {
                        void refreshActive();
                        setView('OFFERS');
                    }
                }
            }
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : t('billing.addonPurchase.loadError'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className={styles.root}>
            {purchasesPaused && (
                <div
                    role="status"
                    className={stylesNotice.notice}
                    data-testid="addon-purchases-paused-notice"
                >
                    <p className={stylesNotice.title}>{t('billing.addonPurchase.paused.title')}</p>
                    <p className={stylesNotice.body}>{t('billing.addonPurchase.paused.body')}</p>
                </div>
            )}
            {error && (
                <p
                    role="alert"
                    className={styles.error}
                >
                    {error}
                </p>
            )}
            <AddonPurchaseStepper
                view={view}
                autoTarget={autoTarget}
                canGoBack={backView !== null}
                busy={busy}
                onBack={goBack}
                locale={input.locale}
                t={t}
            />
            {view === 'LOADING' && <p>{t('billing.addonPurchase.loading')}</p>}
            {view === 'OFFERS' && (
                <AddonOfferList
                    locale={input.locale}
                    offers={offers}
                    catalogVerticals={catalogVerticals}
                    isActive={(candidate) =>
                        isOfferFullyActive({
                            offer: candidate,
                            active: activeInstances,
                            subscriptionTargets: liveSubscriptions
                        })
                    }
                    onSelect={(selected) => {
                        void selectOffer(selected);
                    }}
                    t={t}
                />
            )}
            {view === 'TARGETS' && (
                <AddonTargetPicker
                    items={targets}
                    isActive={(item) =>
                        !!offer &&
                        isAddonActiveOnTarget({
                            active: activeInstances,
                            slug: offer.slug,
                            targetId: item.listingId
                        })
                    }
                    isIncluded={({ vertical }) => !!offer && isAlreadyGranted({ offer, vertical })}
                    onSelect={selectTarget}
                    t={t}
                />
            )}
            {view === 'SUBSCRIPTIONS' && (
                <AddonSubscriptionPicker
                    items={subscriptionTargets}
                    isActive={(item) =>
                        !!offer &&
                        isAddonActiveOnTarget({
                            active: activeInstances,
                            slug: offer.slug,
                            targetId: item.id
                        })
                    }
                    isIncluded={({ vertical }) => !!offer && isAlreadyGranted({ offer, vertical })}
                    onSelect={selectSubscription}
                    emptyReason={emptyReason}
                    locale={input.locale}
                    plansHref={buildUrl({
                        locale: input.locale,
                        path: addonPlansPath({
                            compatibleVerticals: offer?.compatibleVerticals ?? []
                        })
                    })}
                    t={t}
                />
            )}
            {view === 'SUMMARY' && offer && (
                <AddonPurchaseSummary
                    offer={offer}
                    target={target}
                    subscriptionTarget={subscriptionTarget}
                    payerEmail={payerEmail}
                    onPayerEmailChange={(value) => {
                        setPayerEmailEdited(true);
                        setPayerEmail(value);
                    }}
                    usingRememberedEmail={usingRememberedEmail}
                    onUseAnotherEmail={() => {
                        setPayerEmailEdited(true);
                        setUsingRememberedEmail(false);
                    }}
                    free={free}
                    trialPackWarning={trialPackWarning}
                    busy={busy}
                    locale={input.locale}
                    onConfirm={() => {
                        void confirmPurchase();
                    }}
                    t={t}
                />
            )}
            {(view === 'PROCESSING' || view === 'ACTIVE' || view === 'CLOSED') && (
                <AddonPurchaseOutcome
                    view={view}
                    processingKey={
                        waitingElsewhere
                            ? 'billing.addonPurchase.waitingPaymentLong'
                            : processingCopyKey({
                                  chargeKind: waitingKind,
                                  exhausted: poll.exhausted
                              })
                    }
                    waitEnded={waitEnded}
                    pollError={poll.error}
                    closedKey={closedCopyKey({ read: poll.read })}
                    t={t}
                />
            )}
            <AddonPurchaseAddAnother
                view={view}
                read={poll.read}
                locale={input.locale}
                t={t}
            />
            <AddonPurchaseReturnActions
                view={view}
                read={poll.read}
                defaultEmail={payerEmail}
                locale={input.locale}
                navigateToCheckout={input.navigateToCheckout}
                t={t}
            />
        </div>
    );
}
