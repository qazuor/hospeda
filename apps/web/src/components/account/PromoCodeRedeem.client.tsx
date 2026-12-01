import { type FormEvent, useEffect, useRef, useState } from 'react';
import { type PublishVerticalSlug, promoCodeApi } from '@/lib/api/endpoints-protected';
import {
    parseRedeemResult,
    readRedeemRejection,
    resolveRedeemNotice
} from '@/lib/billing/promo-redeem';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import styles from './PromoCodeRedeem.module.css';
import { Button, Disclosure, Field, TextInput } from './ui';

export interface PromoCodeRedeemProps {
    readonly vertical: PublishVerticalSlug;
    readonly locale: SupportedLocale;
    readonly offer: 'SUBSCRIPTION' | 'TRIAL';
}
type State = 'idle' | 'pending' | 'done' | 'rejected' | 'error';

/** Inline promo redemption for subscriptions and active trials. */
export function PromoCodeRedeem({ vertical, locale, offer }: PromoCodeRedeemProps) {
    const { t, tPlural } = createTranslations(locale);
    // Announces hydration with `data-hydrated` (same ref-based pattern as
    // SignupCheckout, HOS-1890): the input is server-rendered, so a code typed
    // before React attaches stays in the DOM while `code` state is still '' and
    // the submit sends an empty code (HOS-2401).
    const rootRef = useRef<HTMLElement>(null);
    useEffect(() => {
        rootRef.current?.setAttribute('data-hydrated', 'true');
    }, []);
    const [code, setCode] = useState('');
    const [state, setState] = useState<State>('idle');
    const [lines, setLines] = useState<
        readonly {
            readonly key: string;
            readonly params?: Readonly<Record<string, string | number>>;
        }[]
    >([]);
    const [reason, setReason] = useState<string | null>(null);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setState('pending');
        setReason(null);
        try {
            const result = await promoCodeApi.redeem({
                code: code.toUpperCase().replace(/\s+/g, ''),
                vertical
            });
            if (!result.ok) {
                const rejected = readRedeemRejection({ result });
                setReason(rejected);
                setState(rejected ? 'rejected' : 'error');
                return;
            }
            const parsed = parseRedeemResult({ result });
            if (!parsed) {
                setState('error');
                return;
            }
            setLines(resolveRedeemNotice({ result: parsed, locale }));
            setState('done');
        } catch {
            setState('error');
        }
    }

    const titleKey =
        offer === 'TRIAL'
            ? 'account.subscription.promoRedeem.trialTitle'
            : 'account.subscription.promoRedeem.subscriptionTitle';
    return (
        <section
            ref={rootRef}
            className={styles.root}
            data-testid="promo-redeem"
            data-vertical={vertical}
        >
            {/* Closed by default (HOS-2694): the summary is visible, so the island hydrates
                (`client:visible`) as soon as it scrolls into view, before anyone opens it. */}
            <Disclosure summary={t(titleKey)}>
                <form
                    className={styles.form}
                    onSubmit={(event) => void submit(event)}
                >
                    <Field
                        label={t('account.subscription.promoRedeem.label')}
                        locale={locale}
                        id={`promo-code-${vertical}-${offer}`}
                        className={styles.field}
                    >
                        <TextInput
                            name="code"
                            autoComplete="off"
                            value={code}
                            onChange={(event) => setCode(event.currentTarget.value)}
                            required
                            maxLength={64}
                        />
                    </Field>
                    <Button
                        type="submit"
                        disabled={state === 'pending'}
                    >
                        {t(
                            state === 'pending'
                                ? 'account.subscription.promoRedeem.pending'
                                : 'account.subscription.promoRedeem.submit'
                        )}
                    </Button>
                </form>
                <div
                    className={styles.result}
                    aria-live="polite"
                >
                    {state === 'done' && (
                        <div data-testid="promo-redeem-notice">
                            {lines.map((line) => (
                                <p key={line.key}>
                                    {line.params?.count === undefined
                                        ? t(line.key, undefined, line.params)
                                        : tPlural(
                                              line.key,
                                              line.params.count as number,
                                              line.params
                                          )}
                                </p>
                            ))}
                        </div>
                    )}
                    {state === 'rejected' && reason && (
                        <p data-testid="promo-redeem-error">{t(`common.apiError.${reason}`)}</p>
                    )}
                    {state === 'error' && (
                        <p data-testid="promo-redeem-error">
                            {t('account.subscription.promoRedeem.error')}
                        </p>
                    )}
                </div>
            </Disclosure>
        </section>
    );
}
