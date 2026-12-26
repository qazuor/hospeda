import { Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import type { ReactNode } from 'react';
import { Heading } from '../components/heading.js';

/** One public agreement line shown in a billing notice. */
export interface AgreementNoticeLine {
    readonly vertical: string;
    readonly planName: string;
    readonly detail?: string;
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

/** Renders the shared agreement identity, public lines and account action. */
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
        >
            <Heading>{heading}</Heading>
            {paragraphs.map((paragraph) => (
                <Text key={paragraph}>{paragraph}</Text>
            ))}
            {lines.map((line) => (
                <Text key={`${line.vertical}:${line.planName}`}>
                    <strong>{line.vertical}</strong>: {line.planName}
                    {line.detail ? ` — ${line.detail}` : null}
                </Text>
            ))}
            {children}
            {showAccountAction && accountUnclaimed ? <Text>{activateAccount}</Text> : null}
            {showAccountAction && !accountUnclaimed && accountUrl ? (
                <Button href={accountUrl}>{accountCta}</Button>
            ) : null}
        </EmailLayout>
    );
}
