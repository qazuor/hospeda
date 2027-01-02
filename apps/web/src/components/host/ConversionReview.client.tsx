/**
 * @file ConversionReview.client.tsx
 * @description The page where an owner reads what will happen to their listings if the team joins
 * them, and accepts or declines (HOS-55, US-18). What they accept cannot be undone, so an answer
 * only goes out over what is on the screen.
 */

import type { OwnerConversionDetail } from '@repo/schemas';
import { type ReactNode, useState } from 'react';
import { Alert, type AlertTone } from '@/components/account/ui/Alert';
import { Button } from '@/components/account/ui/Button';
import { ConfirmDialog } from '@/components/account/ui/ConfirmDialog';
import { LinkButton } from '@/components/account/ui/LinkButton';
import { buildLoginRedirect } from '@/lib/auth-redirect';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import { formatNoticeInstant } from '@/lib/listing/listing-notices';
import { type ConversionPlanContext, resolveConversionCoverage } from '@/lib/units/conversion-plan';
import { buildUrl } from '@/lib/urls';
import styles from './conversion/Conversion.module.css';
import { ConversionPlan } from './conversion/ConversionPlan';
import { ConversionBlock, ConversionPreview } from './conversion/ConversionPreview';
import { type ConversionNames, CONVERSION_ROOT as ROOT } from './conversion/conversion-texts';
import {
    type ConversionDecision,
    useConversionDecision
} from './conversion/use-conversion-decision';
import { VerifyEmailAction } from './conversion/VerifyEmailAction';

/** Props of {@link ConversionReview}. */
export interface ConversionReviewProps {
    readonly locale: SupportedLocale;
    /** The listing of the address: it may be one of those that disappear. */
    readonly accommodationId: string;
    readonly accommodationName: string;
    readonly initial: OwnerConversionDetail;
    readonly names: ConversionNames;
    readonly planContext: ConversionPlanContext;
    /** The email of the account, to verify it when the answer needs it. */
    readonly accountEmail: string;
    /** A support session inside the account: it reads and does not answer. */
    readonly isReadOnly: boolean;
}

/** How the proposal is now: its tone and its words. */
function describeState({
    conversion,
    isGone,
    locale
}: Pick<ConversionDecision, 'conversion' | 'isGone'> & {
    readonly locale: SupportedLocale;
}): { readonly tone: AlertTone; readonly text: string } {
    const { t } = createTranslations(locale);
    const say = (key: string, params?: Record<string, string>): string =>
        t(`${ROOT}.state.${key}`, undefined, params);
    if (isGone) return { tone: 'info', text: say('GONE') };
    const { status, preview, acceptedAt } = conversion;
    if (status === 'ACCEPTED') {
        if (!preview) return { tone: 'warning', text: say('ACCEPTED_OUTDATED') };
        const date = acceptedAt
            ? formatNoticeInstant({ iso: new Date(acceptedAt).toISOString(), locale })
            : null;
        if (preview.impediments.length > 0) {
            return {
                tone: 'warning',
                text: date ? say('ACCEPTED_BLOCKED_ON', { date }) : say('ACCEPTED_BLOCKED')
            };
        }
        const accepted = date ? say('ACCEPTED_ON', { date }) : say('ACCEPTED');
        return resolveConversionCoverage(preview) === 'REQUIRED'
            ? { tone: 'success', text: `${accepted} ${say('ACCEPTED_NEEDS_PLAN')}` }
            : { tone: 'success', text: accepted };
    }
    if (status === 'SENT') return { tone: 'info', text: say(preview ? 'SENT' : 'UPDATING') };
    if (status === 'APPLIED') return { tone: 'success', text: say('APPLIED') };
    if (status === 'DECLINED' || status === 'CANCELLED') return { tone: 'info', text: say(status) };
    return { tone: 'info', text: say('PREPARING') };
}

/** Where to go once there is nothing left to answer. */
function ClosedLink({
    conversion,
    isGone,
    locale
}: Pick<ConversionDecision, 'conversion' | 'isGone'> & { readonly locale: SupportedLocale }) {
    const { t } = createTranslations(locale);
    // A listing that disappeared has no page: when nobody knows how it ended, go to all of them.
    const isApplied = !isGone && conversion.status === 'APPLIED';
    const path = isApplied
        ? `mi-cuenta/propiedades/${conversion.targetAccommodationId}/editar`
        : 'mi-cuenta/propiedades';
    return (
        <div className={styles.actions}>
            <LinkButton
                variant="secondary"
                href={buildUrl({ locale, path })}
            >
                {t(`${ROOT}.state.${isApplied ? 'openListing' : 'openListings'}`)}
            </LinkButton>
        </div>
    );
}

/** What to do about the last thing that happened, when there is something. */
function renderNoticeAction({
    decision: { notice, pending, check },
    accountEmail,
    locale
}: {
    readonly decision: ConversionDecision;
    readonly accountEmail: string;
    readonly locale: SupportedLocale;
}): ReactNode {
    const { t } = createTranslations(locale);
    switch (notice) {
        case 'UNCONFIRMED':
            return (
                <Button
                    variant="secondary"
                    loading={pending === 'check'}
                    onClick={() => void check()}
                >
                    {t(`${ROOT}.notice.check`)}
                </Button>
            );
        case 'SIGN_IN':
            return (
                <LinkButton
                    href={buildLoginRedirect({ locale, currentUrl: window.location.pathname })}
                >
                    {t(`${ROOT}.notice.signIn`)}
                </LinkButton>
            );
        case 'VERIFY_EMAIL':
            return (
                <VerifyEmailAction
                    email={accountEmail}
                    locale={locale}
                />
            );
        case 'FORBIDDEN':
            return (
                <LinkButton
                    variant="secondary"
                    href={buildUrl({ locale, path: 'contacto' })}
                >
                    {t(`${ROOT}.plan.options.contact`)}
                </LinkButton>
            );
        default:
            return null;
    }
}

/** The two answers, with the confirmation of the decline. */
function DecisionBlock({
    decision,
    canAccept,
    locale
}: {
    readonly decision: ConversionDecision;
    readonly canAccept: boolean;
    readonly locale: SupportedLocale;
}) {
    const { t } = createTranslations(locale);
    const [isDeclining, setIsDeclining] = useState(false);
    const { pending, accept, decline } = decision;
    return (
        <ConversionBlock title={t(`${ROOT}.decide.title`)}>
            {canAccept ? <p className={styles.text}>{t(`${ROOT}.decide.irreversible`)}</p> : null}
            <div className={styles.actions}>
                {canAccept ? (
                    <Button
                        size="lg"
                        loading={pending === 'accept'}
                        disabled={pending === 'decline'}
                        onClick={({ detail }) => {
                            // The second click of a double one: nobody has read what came back.
                            if (detail < 2) void accept();
                        }}
                    >
                        {t(`${ROOT}.decide.accept`)}
                    </Button>
                ) : null}
                <Button
                    size="lg"
                    variant="secondary"
                    loading={pending === 'decline'}
                    disabled={pending === 'accept'}
                    onClick={() => setIsDeclining(true)}
                >
                    {t(`${ROOT}.decide.decline`)}
                </Button>
            </div>
            <ConfirmDialog
                open={isDeclining}
                locale={locale}
                title={t(`${ROOT}.decide.confirm.title`)}
                description={t(`${ROOT}.decide.confirm.text`)}
                confirmLabel={t(`${ROOT}.decide.confirm.button`)}
                onCancel={() => setIsDeclining(false)}
                onConfirm={() => {
                    // It closes first: on closing it gives the focus back, and the answer moves it.
                    setIsDeclining(false);
                    void decline();
                }}
            />
        </ConversionBlock>
    );
}

/**
 * The proposal, and the answer of the owner.
 *
 * @param props - See {@link ConversionReviewProps}
 */
export function ConversionReview({
    locale,
    accommodationId,
    accommodationName,
    initial,
    names,
    planContext,
    accountEmail,
    isReadOnly
}: ConversionReviewProps) {
    const { t } = createTranslations(locale);
    const decision = useConversionDecision({ initial });
    const { conversion, isGone, notice, statusRef } = decision;
    const { status, kind, targetFamily, targetAccommodationId, preview, planHash } = conversion;
    const isOpen =
        !isGone && status !== 'APPLIED' && status !== 'DECLINED' && status !== 'CANCELLED';
    const state = describeState({ conversion, isGone, locale });
    // Nobody knows how the proposal is until it can be read again.
    const isUnconfirmed = notice === 'UNCONFIRMED' || notice === 'SIGN_IN';
    const isAnswerable = isOpen && status === 'SENT' && !isUnconfirmed;
    const canAccept = preview !== null && planHash !== null && preview.impediments.length === 0;

    return (
        <div className={styles.root}>
            <div
                ref={statusRef}
                tabIndex={-1}
                className={styles.status}
            >
                {notice ? (
                    <Alert
                        tone={isUnconfirmed ? 'danger' : 'warning'}
                        locale={locale}
                        action={renderNoticeAction({ decision, accountEmail, locale })}
                    >
                        {t(`${ROOT}.notice.${notice}`)}
                    </Alert>
                ) : null}
                {/* With the answer unconfirmed nobody knows how it is: it would say "not accepted". */}
                {isUnconfirmed ? null : (
                    <Alert
                        tone={state.tone}
                        locale={locale}
                    >
                        {state.text}
                    </Alert>
                )}
            </div>
            {isOpen ? (
                <>
                    <p className={styles.text}>{t(`${ROOT}.intro.${kind}.${targetFamily}`)}</p>
                    {accommodationId === targetAccommodationId ? null : (
                        <p className={styles.text}>
                            {t(`${ROOT}.fromSource`, undefined, { name: accommodationName })}
                        </p>
                    )}
                </>
            ) : (
                <ClosedLink
                    conversion={conversion}
                    isGone={isGone}
                    locale={locale}
                />
            )}
            {isOpen && preview ? (
                <>
                    <ConversionPreview
                        preview={preview}
                        names={names}
                        listings={planContext.listings}
                        isAccepted={status === 'ACCEPTED'}
                        locale={locale}
                    />
                    <ConversionPlan
                        locale={locale}
                        preview={preview}
                        context={planContext}
                        isAccepted={status === 'ACCEPTED'}
                        isReadOnly={isReadOnly}
                    />
                </>
            ) : null}
            {isReadOnly && isOpen && status === 'SENT' ? (
                <p className={styles.text}>{t(`${ROOT}.decide.readOnly`)}</p>
            ) : null}
            {isAnswerable && !isReadOnly ? (
                <DecisionBlock
                    decision={decision}
                    canAccept={canAccept}
                    locale={locale}
                />
            ) : null}
        </div>
    );
}
