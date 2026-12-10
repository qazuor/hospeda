import {
    type NewsletterScheduleCalendarItem,
    type NewsletterScheduleSimulationResponse,
    NewsletterScheduleTestSendRequestSchema,
    PermissionEnum
} from '@repo/schemas';
import { useState } from 'react';
import { ResolutionReport } from '@/components/newsletter/dynamic-block/ResolutionReport';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
    useScheduleCalendar,
    useScheduleSimulationTestSend,
    useSimulateSchedule
} from '@/hooks/newsletter/use-newsletter-schedules';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { useHasPermission } from '@/hooks/use-user-permissions';
import { RunReason, ScheduleWarnings } from './ScheduleDiagnostics';
import { scheduleLocales } from './schedule-content';
import { scheduleErrorMessage, scheduleKey, slotLabel } from './schedule-ui';

/** A read-only projection of upcoming schedule slots. */
export function CalendarSlots({
    slots
}: Readonly<{ slots: readonly NewsletterScheduleCalendarItem[] }>) {
    const { t, locale } = useTranslations();
    return (
        <ol className="divide-y rounded-md border">
            {slots.map((slot) => (
                <li
                    key={String(slot.slotAt)}
                    className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm"
                >
                    <time dateTime={new Date(slot.slotAt).toISOString()}>
                        {slotLabel({ instant: slot.slotAt, locale })}
                    </time>
                    {slot.skipped && (
                        <Badge variant="secondary">{t(`${scheduleKey}.skipped`)}</Badge>
                    )}
                    {slot.afterEnd && (
                        <Badge variant="outline">{t(`${scheduleKey}.afterEnd`)}</Badge>
                    )}
                </li>
            ))}
        </ol>
    );
}

/** Audience excluded because the current version does not enable their language. */
export function MissingLocaleAudience({
    audience
}: Readonly<{ audience: NewsletterScheduleSimulationResponse['excludedByMissingLocale'] }>) {
    const { t } = useTranslations();
    if (!audience.total) return null;
    return (
        <div className="rounded-md border bg-muted p-3 text-sm">
            <p className="font-medium">
                {t(`${scheduleKey}.${audience.total === 1 ? 'excluded_one' : 'excluded_other'}`, {
                    count: audience.total
                })}
            </p>
            <ul>
                {scheduleLocales.map((locale) =>
                    audience.byLocale[locale] ? (
                        <li key={locale}>
                            {t(`${scheduleKey}.locale.${locale}`)}: {audience.byLocale[locale]}
                        </li>
                    ) : null
                )}
            </ul>
        </div>
    );
}

type TestSendRequest = ReturnType<typeof NewsletterScheduleTestSendRequestSchema.parse>;

/** Simulation output. Each campaign's server-rendered HTML stays inside an opaque sandbox. */
export function SimulationOutput({
    result,
    send,
    sending
}: Readonly<{
    result: NewsletterScheduleSimulationResponse;
    send?: (input: Readonly<TestSendRequest>) => void;
    sending: boolean;
}>) {
    const { t } = useTranslations();
    const segmentIndices = new Map<string, number>();
    const tabs = result.perLocale.map((preview) => {
        const { locale, segmentKey, itemsByBlock } = preview;
        const language = t(`${scheduleKey}.locale.${locale}`);
        if (!segmentKey) return { ...preview, tabId: locale, label: language };
        const index = (segmentIndices.get(locale) ?? 0) + 1;
        segmentIndices.set(locale, index);
        const count = Object.values(itemsByBlock).reduce((total, ids) => total + ids.length, 0);
        return {
            ...preview,
            tabId: `${locale}:${segmentKey}`,
            label: t(
                `${scheduleKey}.${count === 1 ? 'segmentPreview_one' : 'segmentPreview_other'}`,
                {
                    locale: language,
                    index,
                    count
                }
            )
        };
    });
    const first = tabs[0];
    return (
        <div
            className="space-y-4"
            data-testid="schedule-simulation-result"
        >
            {result.nextSlotHasSkipNextRun && (
                <p role="status">{t(`${scheduleKey}.skipNextNotice`)}</p>
            )}
            {result.wouldSkip && (
                <p role="status">
                    {t(`${scheduleKey}.wouldSkip`)}: <RunReason reason={result.wouldSkip.reason} />
                </p>
            )}
            <ScheduleWarnings warnings={result.warnings} />
            <MissingLocaleAudience audience={result.excludedByMissingLocale} />
            <ResolutionReport report={result.report} />
            {first ? (
                <Tabs
                    key={tabs.map(({ tabId }) => tabId).join(',')}
                    defaultValue={first.tabId}
                >
                    <TabsList aria-label={t(`${scheduleKey}.locales`)}>
                        {tabs.map(({ tabId, label }) => (
                            <TabsTrigger
                                value={tabId}
                                key={tabId}
                            >
                                {label}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                    {tabs.map(({ locale, segmentKey, tabId, label, subject, html }) => (
                        <TabsContent
                            key={tabId}
                            value={tabId}
                            className="space-y-3"
                        >
                            <h3 className="font-medium">{subject}</h3>
                            <iframe
                                title={t(`${scheduleKey}.iframe`, { locale: label })}
                                sandbox=""
                                referrerPolicy="no-referrer"
                                srcDoc={html}
                                className="h-[32rem] w-full rounded-md border bg-white"
                            />
                            {send && (
                                <Button
                                    disabled={sending}
                                    variant="outline"
                                    onClick={() =>
                                        send({
                                            locale,
                                            simulationId: result.simulationId,
                                            ...(segmentKey ? { segmentKey } : {})
                                        })
                                    }
                                >
                                    {t(`${scheduleKey}.testSend`)}
                                </Button>
                            )}
                        </TabsContent>
                    ))}
                </Tabs>
            ) : (
                <p className="text-muted-foreground text-sm">{t(`${scheduleKey}.noPreview`)}</p>
            )}
        </div>
    );
}

/** Simulate the saved template and browse server-projected slots. */
export function SchedulePreview({
    scheduleId,
    onAudience
}: Readonly<{
    scheduleId: string;
    onAudience: (
        value: Pick<
            NewsletterScheduleSimulationResponse,
            'versionNumber' | 'excludedByMissingLocale'
        >
    ) => void;
}>) {
    const { t } = useTranslations();
    const { addToast } = useToast();
    const canSend = useHasPermission(PermissionEnum.NEWSLETTER_CAMPAIGN_SEND);
    const simulate = useSimulateSchedule({ scheduleId });
    const testSend = useScheduleSimulationTestSend({ scheduleId });
    const [count, setCount] = useState(10);
    const calendar = useScheduleCalendar({ scheduleId, count });
    const runSimulation = async () => {
        try {
            const result = await simulate.mutateAsync();
            onAudience({
                versionNumber: result.versionNumber,
                excludedByMissingLocale: result.excludedByMissingLocale
            });
        } catch {
            // The mutation error is displayed next to the button.
        }
    };
    const send = async (input: Readonly<TestSendRequest>) => {
        const request = NewsletterScheduleTestSendRequestSchema.safeParse(input);
        if (!request.success) return;
        try {
            const result = await testSend.mutateAsync(request.data);
            addToast({
                variant: 'success',
                message: t(`${scheduleKey}.testSent`, { email: result.sentTo })
            });
        } catch (error) {
            addToast({ variant: 'error', message: scheduleErrorMessage({ error, t }) });
        }
    };
    return (
        <div className="space-y-6">
            <section className="space-y-3">
                <p className="text-muted-foreground text-sm">{t(`${scheduleKey}.savedPreview`)}</p>
                <Button
                    disabled={simulate.isPending || testSend.isPending}
                    onClick={() => void runSimulation()}
                >
                    {t(`${scheduleKey}.simulate`)}
                </Button>
                {simulate.isPending && <p role="status">{t('admin-common.states.loading')}</p>}
                {simulate.isError && (
                    <p role="alert">{scheduleErrorMessage({ error: simulate.error, t })}</p>
                )}
                {simulate.data && (
                    <SimulationOutput
                        result={simulate.data}
                        sending={testSend.isPending}
                        send={canSend ? (input) => void send(input) : undefined}
                    />
                )}
            </section>
            <section className="space-y-3">
                <h2 className="font-semibold">{t(`${scheduleKey}.calendar`)}</h2>
                <label className="flex items-center gap-2 text-sm">
                    {t(`${scheduleKey}.slotCount`)}
                    <select
                        className="rounded-md border bg-background p-2"
                        value={count}
                        onChange={(e) => setCount(Number(e.target.value))}
                    >
                        {[3, 10, 26, 52].map((size) => (
                            <option
                                key={size}
                                value={size}
                            >
                                {size}
                            </option>
                        ))}
                    </select>
                </label>
                {calendar.isPending && <p role="status">{t('admin-common.states.loading')}</p>}
                {calendar.isError && (
                    <p role="alert">{scheduleErrorMessage({ error: calendar.error, t })}</p>
                )}
                {calendar.data && <CalendarSlots slots={calendar.data} />}
            </section>
        </div>
    );
}
