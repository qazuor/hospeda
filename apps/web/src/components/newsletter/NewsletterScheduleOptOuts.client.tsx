import { useEffect, useState } from 'react';
import {
    listScheduleOptOuts,
    revertScheduleOptOut,
    type ScheduleOptOutPreference
} from '@/lib/api/newsletter-schedule-optouts';
import type { SupportedLocale } from '@/lib/i18n';
import { createTranslations } from '@/lib/i18n';
import styles from './NewsletterScheduleOptOuts.module.css';

/** Manage the session user's template preferences as a self-contained account island. */
export function NewsletterScheduleOptOuts({
    apiUrl,
    locale
}: {
    readonly apiUrl: string;
    readonly locale: SupportedLocale;
}) {
    const { t } = createTranslations(locale);
    const [items, setItems] = useState<readonly ScheduleOptOutPreference[]>();
    const [loadError, setLoadError] = useState(false);
    const [retry, setRetry] = useState(0);
    const [pending, setPending] = useState<string>();
    const [mutationError, setMutationError] = useState(false);
    const [reverted, setReverted] = useState<ScheduleOptOutPreference>();

    // biome-ignore lint/correctness/useExhaustiveDependencies: Retry intentionally refetches the same URL.
    useEffect(() => {
        const controller = new AbortController();
        async function load() {
            const result = await listScheduleOptOuts({ apiUrl, signal: controller.signal });
            if (controller.signal.aborted) return;
            if (result.ok) setItems(result.data);
            else setLoadError(true);
        }
        void load();
        return () => controller.abort();
    }, [apiUrl, retry]);

    const displayName = (item: ScheduleOptOutPreference) =>
        item.publicName || t('newsletter.scheduleOptOut.unnamed');

    async function revert(item: ScheduleOptOutPreference) {
        if (pending) return;
        setPending(item.scheduleId);
        setMutationError(false);
        setReverted(undefined);
        try {
            const result = await revertScheduleOptOut({ apiUrl, scheduleId: item.scheduleId });
            if (!result.ok) {
                if (result.error.status === 404) {
                    setItems(undefined);
                    setRetry((count) => count + 1);
                } else {
                    setMutationError(true);
                }
                return;
            }
            setItems((current) =>
                current?.filter(({ scheduleId }) => scheduleId !== item.scheduleId)
            );
            setReverted(item);
        } finally {
            setPending(undefined);
        }
    }

    return (
        <section
            id="schedule-opt-outs"
            aria-labelledby="schedule-opt-outs-heading"
            className={styles.section}
        >
            {/* With nothing opted out, «digests you don't receive» would read as a double negation. */}
            <h2 id="schedule-opt-outs-heading">
                {items?.length === 0
                    ? t('newsletter.scheduleOptOut.empty')
                    : t('newsletter.scheduleOptOut.listTitle')}
            </h2>
            {loadError ? (
                <>
                    <p role="alert">{t('newsletter.scheduleOptOut.loadError')}</p>
                    <button
                        className={styles.button}
                        type="button"
                        onClick={() => {
                            setLoadError(false);
                            setRetry(retry + 1);
                        }}
                    >
                        {t('newsletter.scheduleOptOut.retry')}
                    </button>
                </>
            ) : items ? (
                items.length === 0 ? null : (
                    <ul className={styles.list}>
                        {items.map((item) => (
                            <li
                                key={item.scheduleId}
                                className={styles.row}
                            >
                                <span id={`optout-${item.scheduleId}`}>{displayName(item)}</span>
                                <button
                                    type="button"
                                    className={styles.button}
                                    aria-describedby={`optout-${item.scheduleId}`}
                                    disabled={Boolean(pending)}
                                    onClick={() => revert(item)}
                                >
                                    {pending === item.scheduleId
                                        ? t('newsletter.scheduleOptOut.saving')
                                        : t('newsletter.scheduleOptOut.revert')}
                                </button>
                            </li>
                        ))}
                    </ul>
                )
            ) : (
                <p role="status">{t('newsletter.scheduleOptOut.loading')}</p>
            )}
            {mutationError && <p role="alert">{t('newsletter.scheduleOptOut.error')}</p>}
            {reverted && (
                <p role="status">
                    {reverted.isSubscribed
                        ? t('newsletter.scheduleOptOut.reverted', undefined, {
                              name: displayName(reverted)
                          })
                        : t('newsletter.scheduleOptOut.revertedNotSubscribed', undefined, {
                              name: displayName(reverted)
                          })}
                </p>
            )}
        </section>
    );
}
