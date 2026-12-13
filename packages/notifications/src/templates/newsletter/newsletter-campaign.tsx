import { Hr, Link, Section, Text } from '@react-email/components';
import { Callout, EmailLayout } from '@repo/email';
import { Heading } from '../components/heading.js';

/**
 * Props for NewsletterCampaign template (wrapper)
 */
export interface NewsletterCampaignProps {
    /** Campaign subject — rendered as H1 at the top of the body */
    subject: string;
    /**
     * Pre-rendered, sanitised HTML body for the campaign.
     *
     * SECURITY: This HTML is injected verbatim into the email DOM. It MUST
     * have been produced by `renderNewsletterEmail()` or `renderTiptapEmailContent()` in
     * `packages/notifications/src/utils/tiptap-email-renderer.ts` (T-101-15),
     * which strips disallowed tags, applies inline styles, and escapes
     * untrusted content. Do NOT pass arbitrary admin-typed or user-supplied
     * HTML directly to this prop.
     */
    bodyHtml?: string;
    /** Trusted fragments from renderNewsletterEmail; when supplied, override bodyHtml. */
    segments?: readonly string[];
    /**
     * Stable unsubscribe URL with HMAC token. Used for the explicit
     * unsubscribe CTA in the footer (not the EmailLayout placeholder).
     */
    unsubscribeUrl: string;
    /** Localized notice for the first digest sent to a bulk-subscribed recipient. */
    firstEditionNotice?: { readonly text: string; readonly link: string };
    /** What's New see-all link, rendered after the body and before the footer (HOS-2981). */
    seeAllLink?: { readonly text: string; readonly label: string; readonly url: string };
    /** Localized opt-out for the originating recurring template. */
    scheduleOptOut?: { readonly url: string; readonly label: string } | undefined;
    /** Optional preheader text (shown in inbox preview, separate from subject) */
    preheaderText?: string;
    /** When true, prefixes subject and shows a test banner at the top */
    isTest?: boolean;
}

/**
 * Newsletter campaign email wrapper
 *
 * Wraps pre-rendered TipTap HTML with Hospeda branding header, the campaign
 * subject as H1, and a footer with the stable unsubscribe link.
 *
 * SECURITY CONTRACT: `bodyHtml` MUST be sanitised upstream (see T-101-15
 * tiptap-email-renderer). This template trusts the input.
 *
 * @param props - Campaign payload
 */
export function NewsletterCampaign(props: NewsletterCampaignProps) {
    const { subject, bodyHtml, segments, unsubscribeUrl, preheaderText, isTest = false } = props;

    const previewText = preheaderText?.trim()
        ? isTest
            ? `[PRUEBA] ${preheaderText.trim()}`
            : preheaderText.trim()
        : isTest
          ? `[PRUEBA] ${subject}`
          : subject;

    const displaySubject = isTest ? `[PRUEBA] ${subject}` : subject;

    // SECURITY: text fragments are sanitized; card fragments are rendered from plain data.
    // This is a deliberate injection point for trusted campaign HTML.
    const sanitisedBody = { __html: segments?.join('') ?? bodyHtml ?? '' };

    return (
        <EmailLayout
            footerLink="none"
            previewText={previewText}
        >
            {isTest && (
                <Callout tone="warning">
                    <Text style={styles.testBannerText}>
                        [PRUEBA] Este es un envío de prueba. No fue enviado a la lista real.
                    </Text>
                </Callout>
            )}

            <Heading>{displaySubject}</Heading>

            {props.firstEditionNotice && (
                <Callout tone="warning">
                    <Text>
                        {props.firstEditionNotice.text}{' '}
                        <Link href={unsubscribeUrl}>{props.firstEditionNotice.link}</Link>.
                    </Text>
                </Callout>
            )}

            <div
                style={styles.body}
                // biome-ignore lint/security/noDangerouslySetInnerHtml: bodyHtml is pre-sanitised by tiptap-email-renderer (T-101-15). See security contract in props JSDoc.
                dangerouslySetInnerHTML={sanitisedBody}
            />

            {props.seeAllLink && (
                <Text style={styles.seeAllText}>
                    {props.seeAllLink.text}{' '}
                    <Link href={props.seeAllLink.url}>{props.seeAllLink.label}</Link>
                </Text>
            )}

            <Hr style={styles.divider} />

            <Section style={styles.unsubscribeSection}>
                {props.scheduleOptOut && (
                    <Text style={styles.unsubscribeText}>
                        <Link
                            href={props.scheduleOptOut.url}
                            style={styles.unsubscribeLink}
                        >
                            {props.scheduleOptOut.label}
                        </Link>
                    </Text>
                )}
                <Text style={styles.unsubscribeText}>
                    ¿No querés recibir más estos correos?{' '}
                    <Link
                        href={unsubscribeUrl}
                        style={styles.unsubscribeLink}
                    >
                        Darme de baja
                    </Link>
                </Text>
            </Section>
        </EmailLayout>
    );
}

const styles = {
    seeAllText: {
        fontSize: '15px',
        margin: '24px 0 0'
    },
    testBannerText: {
        fontSize: '14px',
        fontWeight: '600',
        margin: 0,
        textAlign: 'center' as const
    },
    body: {
        color: '#1e293b',
        fontSize: '16px',
        lineHeight: '24px',
        margin: '16px 0 24px'
    },
    divider: {
        borderColor: '#e2e8f0',
        margin: '32px 0 16px'
    },
    unsubscribeSection: {
        margin: '0 0 8px',
        textAlign: 'center' as const
    },
    unsubscribeText: {
        color: '#64748b',
        fontSize: '13px',
        lineHeight: '20px',
        margin: 0
    },
    unsubscribeLink: {
        color: '#64748b',
        textDecoration: 'underline'
    }
};
