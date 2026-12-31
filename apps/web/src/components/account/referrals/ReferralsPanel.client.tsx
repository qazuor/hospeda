/**
 * The «Referidos» section of Mi Cuenta (HOS-3058, HOS-3054 spec §7.5, AC-18).
 *
 * Reads `GET /api/v1/protected/referrals/me` in the browser, so the page that
 * mounts it stays session-blind. Five states through `AsyncRegion`:
 * loading (skeleton), error (retry), locked (the user may not refer: D9 «sin
 * acceso único»), and ready, whose referrals list has its own empty state. A
 * person whose only title is a commercial agreement is also ready, but sees only
 * their history: no code, no link and no share button (HOS-3437, AC-13.9).
 *
 * Every program value in the copy (months per referral, annual cap) comes from
 * the API, never from code (G7).
 *
 * @module components/account/referrals/ReferralsPanel
 */

import { SparkleIcon, WhatsappIcon } from '@repo/icons';
import type { MyReferralItem, MyReferralsAgreementOnly, MyReferralsResponse } from '@repo/schemas';
import { useCallback, useEffect, useState } from 'react';
import {
    Alert,
    AsyncRegion,
    type AsyncResult,
    Button,
    CopyField,
    DataList,
    EmptyState,
    ErrorState,
    LinkButton,
    ListRow,
    LockedState,
    type LockReason,
    Section,
    Skeleton,
    StatusPill,
    type StatusTone
} from '@/components/account/ui';
import { referralsApi } from '@/lib/api/endpoints-protected-referrals';
import { formatDate } from '@/lib/format-utils';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { buildWhatsAppShareUrl } from '@/lib/referrals/whatsapp-share';
import { buildUrl } from '@/lib/urls';
import styles from './ReferralsPanel.module.css';

/** The eligible payload. */
type EligibleReferrals = Extract<MyReferralsResponse, { eligible: true }>;

/** The payloads that draw the referrals list. */
type VisibleReferrals = EligibleReferrals | MyReferralsAgreementOnly;

/** Tone of each referral status pill: color is never the only signal, the word is always shown. */
const REFERRAL_STATUS_TONES: Readonly<Record<MyReferralItem['status'], StatusTone>> = {
    SIGNED_UP: 'neutral',
    QUALIFYING: 'info',
    QUALIFIED: 'info',
    REWARDED: 'success',
    VOIDED: 'danger'
};

/** Reward statuses that grant nothing: the row shows the status alone, never the kind. */
const REWARD_STATUSES_WITHOUT_KIND: ReadonlySet<string> = new Set(['VOIDED']);

/**
 * The reward line of one referral: «kind · status» for a reward that was or
 * will be applied, the status alone for a `VOIDED` one, and nothing while no
 * reward exists or when the yearly cap was reached (the pill says it).
 *
 * @param input.referral - The referral
 * @param input.t - The bound translation function
 * @returns The line, or `undefined`
 */
export function describeReward({
    referral,
    t
}: {
    readonly referral: MyReferralItem;
    readonly t: (key: string) => string;
}): string | undefined {
    // Over the yearly cap the row's own pill says so (P-120): nothing to add.
    if (!referral.rewardStatus || referral.rewardStatus === 'OVER_CAP') return undefined;
    const status = t(`account.referrals.rewardStatus.${referral.rewardStatus}`);
    if (REWARD_STATUSES_WITHOUT_KIND.has(referral.rewardStatus) || !referral.rewardKind) {
        return status;
    }
    return `${t(`account.referrals.rewardKind.${referral.rewardKind}`)} · ${status}`;
}

/** Moves the «referrals last seen» marker up to `readAt` (HOS-3144); never throws. */
async function markReferralsSeen({ readAt }: { readonly readAt: string }): Promise<void> {
    try {
        await referralsApi.markSeen({ readAt });
    } catch {
        // Best effort: the pending item simply stays until the next visit.
    }
}

/** Props of {@link ReferralsPanel}. */
export interface ReferralsPanelProps {
    /** Active locale. */
    readonly locale: SupportedLocale;
}

/**
 * The referrals island.
 *
 * @param props - See {@link ReferralsPanelProps}.
 * @returns The section's content for the current state.
 */
export function ReferralsPanel({ locale }: ReferralsPanelProps) {
    const { t } = createTranslations(locale);
    const [state, setState] = useState<AsyncResult<VisibleReferrals>>({ status: 'loading' });

    const load = useCallback(async () => {
        setState({ status: 'loading' });
        const retry = () => void load();
        try {
            const result = await referralsApi.getMine();
            if (!result.ok) {
                setState({ status: 'error', retry });
                return;
            }
            if (!result.data.eligible && !('reason' in result.data)) {
                const reason: LockReason = {
                    kind: 'plan',
                    feature: t('account.referrals.locked.feature'),
                    description: t('account.referrals.locked.description'),
                    plans: [],
                    plansHref: buildUrl({ locale, path: 'planes' })
                };
                setState({ status: 'locked', reason });
                return;
            }
            setState({ status: 'ready', data: result.data });
            // HOS-3144: the rows above keep the «nuevo» flags of THIS read; the
            // marker moves only now, and only up to this read's `readAt`. Best
            // effort: a failed write just leaves the pending item until the next visit.
            void markReferralsSeen({ readAt: result.data.readAt });
        } catch {
            setState({ status: 'error', retry });
        }
    }, [locale, t]);

    // biome-ignore lint/correctness/useExhaustiveDependencies: run once on mount; `load` is its own retry
    useEffect(() => {
        void load();
    }, []);

    return (
        <div
            className={styles.panel}
            data-state={state.status}
        >
            <AsyncRegion
                state={state}
                loading={() => (
                    <Skeleton
                        locale={locale}
                        shape="block"
                        lines={3}
                    />
                )}
                error={({ retry }) => (
                    <ErrorState
                        locale={locale}
                        onRetry={retry}
                    />
                )}
                // A visible answer is never "empty": the list below owns that state.
                empty={() => null}
                locked={(reason) => (
                    <LockedState
                        reason={reason}
                        locale={locale}
                    />
                )}
                ready={(data) => (
                    <>
                        {data.eligible ? (
                            <ReferralsShare
                                data={data}
                                locale={locale}
                            />
                        ) : (
                            <Alert locale={locale}>
                                {t('account.referrals.agreementOnly.notice')}
                            </Alert>
                        )}
                        <ReferralsHistory
                            data={data}
                            locale={locale}
                        />
                    </>
                )}
            />
        </div>
    );
}

/** What only an eligible person sees: the hero with the code, the link and the share buttons. */
function ReferralsShare({
    data,
    locale
}: {
    readonly data: EligibleReferrals;
    readonly locale: SupportedLocale;
}) {
    const { t, tPlural } = createTranslations(locale);
    const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

    const handleShare = async () => {
        try {
            await navigator.share({
                url: data.link,
                title: t('account.referrals.shareTitle'),
                text: t('account.referrals.shareText')
            });
        } catch {
            // The person closed the share sheet: nothing to report.
        }
    };

    return (
        <>
            <section
                className={styles.hero}
                data-testid="referrals-hero"
            >
                <span
                    className={styles.heroIcon}
                    aria-hidden="true"
                >
                    <SparkleIcon
                        size="lg"
                        weight="fill"
                    />
                </span>
                <div className={styles.heroBody}>
                    <p className={styles.eyebrow}>{t('account.referrals.heroEyebrow')}</p>
                    <h2 className={styles.heroTitle}>
                        {tPlural('account.referrals.intro', data.program.rewardMonths, {
                            count: data.program.rewardMonths
                        })}
                    </h2>
                    <p className={styles.heroNote}>
                        {tPlural('account.referrals.capNote', data.program.annualCapMonths, {
                            count: data.program.annualCapMonths
                        })}
                    </p>
                </div>
                <div className={styles.codeBox}>
                    <span className={styles.codeLabel}>{t('account.referrals.codeLabel')}</span>
                    <span
                        className={styles.code}
                        data-testid="referrals-code"
                    >
                        {data.code}
                    </span>
                </div>
            </section>

            <Section
                title={t('account.referrals.linkLabel')}
                helpId="section:account.referrals-link"
            >
                <CopyField
                    label={t('account.referrals.linkLabel')}
                    value={data.link}
                    locale={locale}
                />
                <div className={styles.shareRow}>
                    {canShare ? (
                        <Button
                            variant="secondary"
                            onClick={() => void handleShare()}
                        >
                            {t('account.referrals.share')}
                        </Button>
                    ) : null}
                    <LinkButton
                        variant="primary"
                        external
                        locale={locale}
                        href={buildWhatsAppShareUrl({
                            message: t('account.referrals.whatsappMessage'),
                            link: data.link
                        })}
                        data-testid="referrals-whatsapp-share"
                    >
                        <WhatsappIcon
                            size="sm"
                            aria-hidden="true"
                        />
                        {t('account.referrals.whatsapp')}
                    </LinkButton>
                </div>
            </Section>
        </>
    );
}

/** The month totals and the referrals list, shown to every person with a visible answer. */
function ReferralsHistory({
    data,
    locale
}: {
    readonly data: VisibleReferrals;
    readonly locale: SupportedLocale;
}) {
    const { t, tPlural } = createTranslations(locale);
    const months = (count: number) => tPlural('account.referrals.months', count, { count });

    return (
        <>
            <Section
                title={t('account.referrals.summaryTitle')}
                helpId="section:account.referrals-summary"
            >
                <dl className={styles.summary}>
                    <div className={styles.summaryItem}>
                        <dt>{t('account.referrals.summary.applied')}</dt>
                        <dd data-summary="applied">{months(data.summary.monthsApplied)}</dd>
                    </div>
                    <div className={styles.summaryItem}>
                        <dt>{t('account.referrals.summary.banked')}</dt>
                        <dd data-summary="banked">{months(data.summary.monthsBanked)}</dd>
                    </div>
                    <div className={styles.summaryItem}>
                        <dt>{t('account.referrals.summary.capRemaining')}</dt>
                        <dd data-summary="capRemaining">
                            {months(data.summary.capRemainingMonths)}
                        </dd>
                    </div>
                </dl>
            </Section>

            <Section
                title={t('account.referrals.listTitle')}
                helpId="section:account.referrals-list"
            >
                {data.referrals.some(
                    (referral) =>
                        referral.status === 'QUALIFIED' && referral.rewardStatus !== 'OVER_CAP'
                ) ? (
                    <p className={styles.statusNote}>{t('account.referrals.qualifiedNote')}</p>
                ) : null}
                {data.referrals.length === 0 ? (
                    <EmptyState
                        title={t('account.referrals.empty.title')}
                        // «Share your link» makes no sense to a person who has none.
                        description={
                            data.eligible ? t('account.referrals.empty.description') : undefined
                        }
                        variant="compact"
                    />
                ) : (
                    <DataList label={t('account.referrals.listTitle')}>
                        {data.referrals.map((referral) => (
                            <ListRow
                                key={referral.id}
                                rowId={referral.id}
                                title={
                                    <>
                                        {referral.refereeDisplayName ??
                                            t('account.referrals.anonymous')}
                                        {referral.isNew ? (
                                            <>
                                                {' '}
                                                <StatusPill tone="info">
                                                    {t('account.referrals.newBadge')}
                                                </StatusPill>
                                            </>
                                        ) : null}
                                    </>
                                }
                                meta={t('account.referrals.signedUpOn', undefined, {
                                    date: formatDate({ date: referral.createdAt, locale })
                                })}
                                description={describeReward({ referral, t })}
                                trailing={
                                    <StatusPill
                                        tone={
                                            referral.rewardStatus === 'OVER_CAP'
                                                ? 'neutral'
                                                : REFERRAL_STATUS_TONES[referral.status]
                                        }
                                    >
                                        {t(
                                            referral.rewardStatus === 'OVER_CAP'
                                                ? 'account.referrals.rewardStatus.OVER_CAP'
                                                : `account.referrals.status.${referral.status}`
                                        )}
                                    </StatusPill>
                                }
                            />
                        ))}
                    </DataList>
                )}
            </Section>
        </>
    );
}
