/**
 * @file RequestedUnitsBlock.tsx
 * @description What an inquiry to a complex or a hotel asked for (HOS-55): the
 * units with their count, the dates and the people. Shown above the thread, to
 * the host and to the guest. The names are the ones copied when the inquiry was
 * sent, so they survive a renamed or deleted group. An inquiry that names no
 * unit (every common listing, and a general one) renders nothing.
 */

import { KeyValueList, Section } from '@/components/account/ui';
import type { HelpAnchor } from '@/components/account/ui/help-anchor';
import type { InquiryDetails } from '@/lib/api/endpoints-protected';
import { formatInquiryDates } from '@/lib/format-inquiry-summary';
import { createT, type SupportedLocale } from '@/lib/i18n';
import styles from './RequestedUnitsBlock.module.css';

/** Props of {@link RequestedUnitsBlock}. */
export interface RequestedUnitsBlockProps {
    /** Page locale. */
    readonly locale: SupportedLocale;
    /** What the conversation stores about the inquiry. */
    readonly inquiry: InquiryDetails;
    /** Help anchor of the thread the block belongs to. */
    readonly helpId: HelpAnchor;
}

/**
 * The units, dates and people of an inquiry.
 *
 * @param props - See {@link RequestedUnitsBlockProps}.
 * @returns A Section, or `null` when the inquiry names no unit.
 */
export function RequestedUnitsBlock({ locale, inquiry, helpId }: RequestedUnitsBlockProps) {
    const { requestedUnits, checkIn, checkOut, guests } = inquiry;
    if (!requestedUnits || requestedUnits.length === 0) return null;

    const t = createT(locale);
    const dates = formatInquiryDates({ locale, checkIn, checkOut });

    return (
        <Section
            title={t('conversations.thread.inquiry.label')}
            helpId={helpId}
        >
            <KeyValueList
                items={[
                    {
                        key: 'units',
                        label: t('conversations.thread.inquiry.fields.units'),
                        value: (
                            <ul className={styles.units}>
                                {requestedUnits.map(({ unitGroupId, name, count }) => (
                                    <li key={unitGroupId}>{`${count} ${name}`}</li>
                                ))}
                            </ul>
                        )
                    },
                    ...(guests
                        ? [
                              {
                                  key: 'people',
                                  label: t('conversations.thread.inquiry.fields.people'),
                                  value: String(guests)
                              }
                          ]
                        : []),
                    ...(dates
                        ? [
                              {
                                  key: 'dates',
                                  label: t('conversations.thread.inquiry.fields.dates'),
                                  value: dates
                              }
                          ]
                        : [])
                ]}
            />
        </Section>
    );
}
