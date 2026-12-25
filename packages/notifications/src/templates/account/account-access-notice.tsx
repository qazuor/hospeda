import { Text } from '@react-email/components';
import { Button, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';

/** Resolved copy of an account access mail (HOS-354 §6.2). */
export interface AccountAccessNoticeProps {
    readonly preview: string;
    readonly heading: string;
    readonly paragraphs: readonly string[];
    readonly cta: string;
    readonly baseUrl: string;
    readonly locale: 'es' | 'en' | 'pt';
    /** Layout: `staff` for the managers, `user` for the operator. */
    readonly variant: 'staff' | 'user';
}

/** Mail about an access to a customer's account. It links to the accounts page. */
export function AccountAccessNotice({
    preview,
    heading,
    paragraphs,
    cta,
    baseUrl,
    locale,
    variant
}: AccountAccessNoticeProps) {
    return (
        <EmailLayout
            locale={locale}
            variant={variant}
            previewText={preview}
        >
            <Heading>{heading}</Heading>
            {paragraphs.map((paragraph) => (
                <Text key={paragraph}>{paragraph}</Text>
            ))}
            <Button href={`${baseUrl}/${locale}/mi-cuenta/cuentas/`}>{cta}</Button>
        </EmailLayout>
    );
}
