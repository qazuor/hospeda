import { Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import { Fragment } from 'react';
import { Heading } from '../components/heading.js';
import { AgreementNotice, type AgreementNoticeProps } from './agreement-notice.js';

/** Resolved copy, base URL and locale of the manual installment opened mail (HOS-2130). */
export interface ManualInstallmentOpenedProps {
    readonly preview: string;
    readonly heading: string;
    readonly paragraphs: readonly string[];
    readonly cta: string;
    readonly baseUrl: string;
    readonly locale: 'es' | 'en' | 'pt';
}

/** Tells the owner that a manual installment is open and links to their partner account page. */
export function ManualInstallmentOpened({
    preview,
    heading,
    paragraphs,
    cta,
    baseUrl,
    locale
}: ManualInstallmentOpenedProps) {
    return (
        <EmailLayout
            locale={locale}
            previewText={preview}
        >
            <Heading>{heading}</Heading>
            {paragraphs.map((paragraph) => (
                <Text key={paragraph}>{paragraph}</Text>
            ))}
            <Button href={`${baseUrl}/${locale}/mi-cuenta/partner/`}>{cta}</Button>
        </EmailLayout>
    );
}

/** Props of the installment mail of a commercial agreement. */
export interface AgreementManualInstallmentOpenedProps
    extends Omit<AgreementNoticeProps, 'children'> {
    readonly howToPayTitle: string;
    /** Staff's plain text: React escapes it and its line breaks are kept. */
    readonly howToPay: string;
}

/** Tells an agreement customer that an installment is open, what it covers and how to pay it. */
export function AgreementManualInstallmentOpened({
    howToPayTitle,
    howToPay,
    ...notice
}: AgreementManualInstallmentOpenedProps) {
    return (
        <AgreementNotice {...notice}>
            <Text>
                <strong>{howToPayTitle}</strong>
                {howToPay.split(/\r?\n/).map((line, position) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: fixed text, lines may repeat
                    <Fragment key={`${position}:${line}`}>
                        <br />
                        {line}
                    </Fragment>
                ))}
            </Text>
        </AgreementNotice>
    );
}
