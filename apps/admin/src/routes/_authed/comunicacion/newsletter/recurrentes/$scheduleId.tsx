import {
    type CreateNewsletterScheduleVersionRequest,
    type NewsletterScheduleSimulationResponse,
    PermissionEnum
} from '@repo/schemas';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import { UnsavedChangesGuard } from '@/components/shared/UnsavedChangesGuard';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
    useCreateScheduleVersion,
    useNewsletterSchedule
} from '@/hooks/newsletter/use-newsletter-schedules';
import { useToast } from '@/hooks/use-toast';
import { useTranslations } from '@/hooks/use-translations';
import { useHasPermission } from '@/hooks/use-user-permissions';
import { ScheduleControls } from './-components/ScheduleControls';
import {
    ScheduleEditor,
    type ScheduleFormHandle,
    ScheduleNameForm,
    ScheduleRecurrenceForm
} from './-components/ScheduleForms';
import { ScheduleHistory } from './-components/ScheduleHistory';
import { SchedulePreview } from './-components/SchedulePreview';
import { scheduleErrorMessage, scheduleKey, slotLabel } from './-components/schedule-ui';

/** Schedule detail, editor, simulation, and history. */
export const Route = createFileRoute('/_authed/comunicacion/newsletter/recurrentes/$scheduleId')({
    component: ScheduleRoute
});

function ScheduleRoute() {
    const { scheduleId } = Route.useParams();
    return (
        <RoutePermissionGuard permissions={[PermissionEnum.NEWSLETTER_SCHEDULE_VIEW]}>
            <SchedulePage
                key={scheduleId}
                scheduleId={scheduleId}
            />
        </RoutePermissionGuard>
    );
}

function SchedulePage({ scheduleId }: Readonly<{ scheduleId: string }>) {
    const { t, locale } = useTranslations();
    const { addToast } = useToast();
    const canWrite = useHasPermission(PermissionEnum.NEWSLETTER_SCHEDULE_WRITE);
    const canManage = useHasPermission(PermissionEnum.NEWSLETTER_SCHEDULE_MANAGE);
    const detail = useNewsletterSchedule({ scheduleId });
    const mutation = useCreateScheduleVersion({ scheduleId });
    const [audience, setAudience] =
        useState<
            Pick<NewsletterScheduleSimulationResponse, 'versionNumber' | 'excludedByMissingLocale'>
        >();
    const nameForm = useRef<ScheduleFormHandle>(null);
    const recurrenceForm = useRef<ScheduleFormHandle>(null);
    const contentForm = useRef<ScheduleFormHandle>(null);
    const save = async (input: CreateNewsletterScheduleVersionRequest) => {
        const result = await mutation.mutateAsync(input);
        setAudience(undefined);
        addToast({
            variant: 'success',
            message: t(`${scheduleKey}.versionSaved`, { number: result.version.versionNumber })
        });
        return result;
    };
    const data = detail.data;
    return (
        <main className="max-w-6xl space-y-5 p-6">
            <UnsavedChangesGuard
                isDirty={() =>
                    [nameForm, recurrenceForm, contentForm].some(
                        (form) => form.current?.hasUnsavedChanges() === true
                    )
                }
                // Saving stays on this screen, and it can still fail: leaving then does ask.
                isSaving={() => false}
            />
            <Link
                className="text-primary underline"
                to="/comunicacion/newsletter/recurrentes"
            >
                {t(`${scheduleKey}.title`)}
            </Link>
            {detail.isPending && <h1 role="status">{t('admin-common.states.loading')}</h1>}
            {detail.isError && (
                <h1 role="alert">{scheduleErrorMessage({ error: detail.error, t })}</h1>
            )}
            {data && (
                <>
                    <header className="space-y-2">
                        <h1 className="font-bold text-2xl">{data.schedule.name}</h1>
                        <div className="flex flex-wrap gap-3 text-sm">
                            <Badge
                                variant="secondary"
                                data-testid="schedule-state"
                                data-state={data.schedule.state}
                            >
                                {t(`${scheduleKey}.state.${data.schedule.state}`)}
                            </Badge>
                            <span>
                                {t(`${scheduleKey}.version`, {
                                    number: data.version.versionNumber
                                })}
                            </span>
                            <span>
                                {t(`${scheduleKey}.nextSlot`)}:{' '}
                                {slotLabel({ instant: data.schedule.nextSlotAt, locale })}
                            </span>
                            <span>
                                {t(`${scheduleKey}.optOutCount`, { count: data.optOutCount })}
                            </span>
                        </div>
                    </header>
                    {canManage && (
                        <ScheduleControls
                            schedule={data.schedule}
                            canDuplicate={canWrite}
                        />
                    )}
                    <Tabs defaultValue="editor">
                        <TabsList aria-label={t(`${scheduleKey}.title`)}>
                            {(['editor', 'preview', 'history'] as const).map((tab) => (
                                <TabsTrigger
                                    key={tab}
                                    value={tab}
                                >
                                    {t(`${scheduleKey}.tab.${tab}`)}
                                </TabsTrigger>
                            ))}
                        </TabsList>
                        <TabsContent
                            value="editor"
                            forceMount
                            className="space-y-5 data-[state=inactive]:hidden"
                        >
                            {canWrite && data.schedule.state !== 'ended' && (
                                <ScheduleNameForm
                                    ref={nameForm}
                                    schedule={data.schedule}
                                />
                            )}
                            <ScheduleRecurrenceForm
                                ref={recurrenceForm}
                                schedule={data.schedule}
                                canManage={canManage && data.schedule.state !== 'ended'}
                            />
                            <ScheduleEditor
                                ref={contentForm}
                                mode="edit"
                                {...data}
                                audience={
                                    audience?.versionNumber === data.version.versionNumber
                                        ? audience
                                        : undefined
                                }
                                save={save}
                                disabled={!canWrite || data.schedule.state === 'ended'}
                            />
                        </TabsContent>
                        <TabsContent
                            value="preview"
                            forceMount
                            className="data-[state=inactive]:hidden"
                        >
                            <SchedulePreview
                                key={data.version.id}
                                scheduleId={scheduleId}
                                onAudience={setAudience}
                            />
                        </TabsContent>
                        <TabsContent value="history">
                            <ScheduleHistory
                                scheduleId={scheduleId}
                                currentVersionId={data.schedule.currentVersionId}
                            />
                        </TabsContent>
                    </Tabs>
                </>
            )}
        </main>
    );
}
