import { Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import { Fragment, type ReactNode } from 'react';
import { Heading } from '../components/heading.js';

/** One public agreement line shown in a billing notice. */
export interface AgreementNoticeLine {
    readonly vertical: string;
    readonly planName: string;
    readonly detail?: string;
    readonly addonIntro?: string;
    readonly addons?: readonly string[];
}

/** Props shared by the agreement variants of existing billing templates. */
export interface AgreementNoticeProps {
    readonly locale: 'es' | 'en' | 'pt';
    readonly subject: string;
    readonly heading: string;
    readonly paragraphs: readonly string[];
    readonly lines: readonly AgreementNoticeLine[];
    readonly accountUnclaimed: boolean;
    readonly accountUrl?: string;
    readonly accountCta: string;
    readonly activateAccount: string;
    readonly showAccountAction?: boolean;
    readonly children?: ReactNode;
}

/**
 * Renders the shared agreement identity, public lines and account action.
 *
 * The footer carries no "Mi cuenta" links for an unclaimed customer (AC-18.10) nor for a
 * notice sent before the agreement was activated (no claim link was sent yet): both cases
 * render the public footer, with no account or preferences link.
 */
export function AgreementNotice({
    locale,
    subject,
    heading,
    paragraphs,
    lines,
    accountUnclaimed,
    accountUrl,
    accountCta,
    activateAccount,
    showAccountAction = true,
    children
}: AgreementNoticeProps) {
    return (
        <EmailLayout
            locale={locale}
            previewText={subject}
            footerLink={accountUnclaimed || !showAccountAction ? 'none' : 'preferences'}
        >
            <Heading>{heading}</Heading>
            {paragraphs.map((paragraph) => (
                <Text key={paragraph}>
                    {paragraph.split('\n').map((line, index) => (
                        <Fragment key={line}>
                            {index > 0 ? <br /> : null}
                            {line}
                        </Fragment>
                    ))}
                </Text>
            ))}
            {lines.map((line) => (
                <Fragment key={`${line.vertical}:${line.planName}`}>
                    <Text>
                        <strong>{line.vertical}</strong>: {line.planName}
                        {line.detail ? ` — ${line.detail}` : null}
                    </Text>
                    {line.addonIntro ? <Text>{line.addonIntro}</Text> : null}
                    {line.addons?.map((addon) => (
                        <Text key={addon}>{addon}</Text>
                    ))}
                </Fragment>
            ))}
            {children}
            {showAccountAction && accountUnclaimed ? <Text>{activateAccount}</Text> : null}
            {showAccountAction && !accountUnclaimed && accountUrl ? (
                <Button href={accountUrl}>{accountCta}</Button>
            ) : null}
        </EmailLayout>
    );
}
