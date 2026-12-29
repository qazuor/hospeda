import { type CreateNewsletterSchedule, PermissionEnum } from '@repo/schemas';
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { RoutePermissionGuard } from '@/components/auth/RoutePermissionGuard';
import { useCreateSchedule } from '@/hooks/newsletter/use-newsletter-schedules';
import { useTranslations } from '@/hooks/use-translations';
import { ScheduleEditor } from './-components/ScheduleForms';
import { scheduleKey } from './-components/schedule-ui';

/** Creation of a paused newsletter template and its first version. */
export const Route = createFileRoute('/_authed/comunicacion/newsletter/recurrentes/new')({
    component: NewScheduleRoute
});

function NewScheduleRoute() {
    return (
        <RoutePermissionGuard permissions={[PermissionEnum.NEWSLETTER_SCHEDULE_WRITE]}>
            <NewSchedulePage />
        </RoutePermissionGuard>
    );
}

function NewSchedulePage() {
    const { t } = useTranslations();
    const navigate = useNavigate();
    const create = useCreateSchedule();
    const save = async (input: CreateNewsletterSchedule) => {
        const result = await create.mutateAsync(input);
        await navigate({
            to: '/comunicacion/newsletter/recurrentes/$scheduleId',
            params: { scheduleId: result.schedule.id }
        });
    };
    return (
        <main className="max-w-5xl space-y-4 p-6">
            <Link
                className="text-primary underline"
                to="/comunicacion/newsletter/recurrentes"
            >
                {t(`${scheduleKey}.title`)}
            </Link>
            <h1 className="font-bold text-2xl">{t(`${scheduleKey}.new`)}</h1>
            <ScheduleEditor
                mode="create"
                save={save}
            />
        </main>
    );
}
