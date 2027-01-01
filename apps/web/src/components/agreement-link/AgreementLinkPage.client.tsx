/**
 * @file AgreementLinkPage.client.tsx
 * @description The signed link of a commercial agreement (HOS-3464): takes the token out of
 * the address, resolves it and draws the terms. It reads no session.
 *
 * The token lives only in a ref: never in state, storage, the URL or a log.
 *
 * Hydration: `client:load`, it is the whole page.
 */

import type { AgreementLinkResolveResponse } from '@repo/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AgreementManualPayment } from '@/components/account/agreements/AgreementManualPayment';
import { AgreementTerms } from '@/components/account/agreements/AgreementTerms';
import { Button } from '@/components/account/ui/Button';
import { agreementLinksApi } from '@/lib/api/endpoints-public-agreement-links';
import type { ApiError } from '@/lib/api/types';
import { agreementRetryDelay } from '@/lib/billing/agreement-authorize-error';
import { formatDate, formatPrice } from '@/lib/format-utils';
import { createT, type SupportedLocale } from '@/lib/i18n';
import { AgreementLinkAuthorize } from './AgreementLinkAuthorize.client';
import styles from './AgreementLinkPage.module.css';

/** Window of the resolve limit, used when `Retry-After` cannot be read. */
const RATE_LIMIT_FALLBACK_MS = 60_000;

/** Props of {@link AgreementLinkPage}. */
export interface AgreementLinkPageProps {
    readonly locale: SupportedLocale;
}

type State =
    | { readonly kind: 'loading' }
    | { readonly kind: 'gone' }
    | { readonly kind: 'unreadable' }
    | { readonly kind: 'limited'; readonly retryAfterMs: number }
    | { readonly kind: 'terms'; readonly terms: AgreementLinkResolveResponse };

/** A dead link (404/410) is a fact; anything else means the answer could not be read. */
function failureState({ error }: { readonly error: ApiError }): State {
    if (error.status === 404 || error.status === 410) return { kind: 'gone' };
    if (error.status !== 429) return { kind: 'unreadable' };
    return {
        kind: 'limited',
        retryAfterMs:
            agreementRetryDelay({ value: error.retryAfter, now: Date.now() }) ||
            RATE_LIMIT_FALLBACK_MS
    };
}

/** Resolves the link in the address and draws what the server answers. */
export function AgreementLinkPage({ locale }: AgreementLinkPageProps) {
    const t = createT(locale);
    const token = useRef<string | null>(null);
    const request = useRef(0);
    const [state, setState] = useState<State>({ kind: 'loading' });
    const [waiting, setWaiting] = useState(false);
    const readToken = useCallback(() => token.current ?? '', []);
    const onGone = useCallback(() => setState({ kind: 'gone' }), []);

    const resolve = useCallback(async () => {
        const current = ++request.current;
        const value = token.current;
        if (!value) {
            setState({ kind: 'gone' });
            return;
        }
        setState({ kind: 'loading' });
        const result = await agreementLinksApi.resolve({ token: value });
        if (current !== request.current) return;
        if (result.ok) {
            setState({ kind: 'terms', terms: result.data });
            return;
        }
        const next = failureState({ error: result.error });
        setWaiting(next.kind === 'limited');
        setState(next);
    }, []);

    useEffect(() => {
        // Reads `#t=` and removes it BEFORE any request, so it stays out of history.
        const takeToken = () => {
            const raw = new URLSearchParams(window.location.hash.slice(1)).get('t');
            if (raw === null) return false;
            window.history.replaceState(
                window.history.state,
                '',
                window.location.pathname + window.location.search
            );
            token.current = raw;
            return true;
        };
        takeToken();
        void resolve();
        // A second link pasted over this page changes only the fragment: no reload happens.
        const onHashChange = () => {
            if (takeToken()) void resolve();
        };
        window.addEventListener('hashchange', onHashChange);
        return () => window.removeEventListener('hashchange', onHashChange);
    }, [resolve]);

    useEffect(() => {
        if (state.kind !== 'limited') return;
        const timer = setTimeout(() => setWaiting(false), state.retryAfterMs);
        return () => clearTimeout(timer);
    }, [state]);

    if (state.kind === 'loading')
        return (
            <section
                className={styles.card}
                aria-busy="true"
            >
                <p>{t('billing.agreements.link.loading')}</p>
            </section>
        );
    if (state.kind === 'gone')
        return (
            <section className={styles.card}>
                <h1 className={styles.heading}>{t('billing.agreements.link.noLongerValid')}</h1>
            </section>
        );
    if (state.kind === 'unreadable' || state.kind === 'limited') {
        const limited = state.kind === 'limited';
        return (
            <section className={styles.card}>
                <p role="alert">
                    {t(
                        limited
                            ? 'billing.agreements.processing.title'
                            : 'billing.agreements.link.readFailed'
                    )}
                </p>
                <Button
                    disabled={limited && waiting}
                    onClick={() => void resolve()}
                >
                    {t('billing.agreements.processing.retry')}
                </Button>
            </section>
        );
    }

    const { terms } = state;
    const date = (value: string) =>
        formatDate({
            date: value,
            locale,
            options: { dateStyle: 'long', timeZone: 'America/Argentina/Buenos_Aires' }
        });
    const card = terms.state === 'AUTHORIZABLE' || terms.state === 'CHECKOUT_PENDING';
    return (
        <section
            className={styles.card}
            data-state={terms.state}
        >
            <h1 className={styles.heading}>
                {t(
                    terms.state === 'MANUAL_PAYMENT_DUE'
                        ? 'billing.agreements.link.manualPaymentDue'
                        : 'billing.agreements.link.valid'
                )}
            </h1>
            <h2 className={styles.name}>{terms.customerTradeName}</h2>
            <p className={styles.price}>
                {formatPrice({
                    amount: terms.amountMinor / 100,
                    currency: terms.currency,
                    locale,
                    showDecimals: true
                })}{' '}
                <span>{t(`billing.common.${terms.cycle}`)}</span>
            </p>
            <AgreementTerms
                lines={terms.lines}
                items={terms.items}
                locale={locale}
            />
            {terms.state === 'BLOCKED' && (
                <p role="status">{t('billing.agreements.blocked.AGREEMENT_NOT_AVAILABLE')}</p>
            )}
            {terms.state === 'MANUAL_PAYMENT_DUE' && (
                <AgreementManualPayment
                    // The link only ever serves an OFFERED version: its installment is the first.
                    installment={{
                        amountMinor: terms.amountMinor,
                        lastPayableDay: terms.lastPayableDay,
                        first: true
                    }}
                    howToPay={terms.howToPay}
                    locale={locale}
                />
            )}
            {card && (
                <AgreementLinkAuthorize
                    pending={terms.state === 'CHECKOUT_PENDING'}
                    locale={locale}
                    readToken={readToken}
                    onGone={onGone}
                />
            )}
            {card && (
                <p className={styles.note}>
                    {t('billing.agreements.link.expires', undefined, {
                        date: date(terms.linkExpiresAt)
                    })}
                </p>
            )}
        </section>
    );
}
