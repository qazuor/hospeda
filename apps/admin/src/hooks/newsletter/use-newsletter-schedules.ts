import type {
    CreateNewsletterSchedule,
    CreateNewsletterScheduleVersionRequest,
    NewsletterSchedule,
    NewsletterScheduleAdminDetailSchema,
    NewsletterScheduleCalendarItem,
    NewsletterScheduleConfigSchema,
    NewsletterScheduleDetailSchema,
    NewsletterScheduleRunDetailSchema,
    NewsletterScheduleRunHistory,
    NewsletterScheduleSimulationResponse,
    NewsletterScheduleTestSendRequestSchema,
    NewsletterScheduleTestSendResponseSchema,
    NewsletterScheduleVersion,
    RenameNewsletterScheduleRequestSchema,
    SkipUntilNewsletterScheduleRequestSchema,
    UpdateNewsletterScheduleRecurrenceRequestSchema
} from '@repo/schemas';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { infer as Infer } from 'zod';
import { fetchApi } from '@/lib/api/client';

type Detail = Infer<typeof NewsletterScheduleDetailSchema>;
type Target = Readonly<{ scheduleId: string }>;
type Page = Readonly<{ page: number; pageSize: number }>;
type Paged<T> = Readonly<{
    items: readonly T[];
    pagination: Page & Readonly<{ total: number; totalPages: number }>;
}>;
const base = '/api/v1/admin/newsletter/schedules';

/** Schedule cache namespaces; invalidating detail also refreshes its dependent history. */
export const newsletterScheduleQueryKeys = {
    all: ['newsletter-schedules'] as const,
    lists: ['newsletter-schedules', 'list'] as const,
    list: (pagination: Page) => [...newsletterScheduleQueryKeys.lists, pagination] as const,
    detail: ({ scheduleId }: Target) => ['newsletter-schedules', 'detail', scheduleId] as const,
    config: ['newsletter-schedules', 'config'] as const
};

async function request<T>({
    path = '',
    method = 'GET',
    body
}: Readonly<{
    path?: string;
    method?: 'GET' | 'POST' | 'PATCH';
    body?: object;
}>): Promise<T> {
    const result = await fetchApi<{ readonly data: T }>({ path: `${base}${path}`, method, body });
    return result.data.data;
}

function useHistory<T>({
    scheduleId,
    page,
    pageSize,
    resource
}: Target &
    Page &
    Readonly<{
        resource: 'runs' | 'versions';
    }>) {
    return useQuery({
        queryKey: [...newsletterScheduleQueryKeys.detail({ scheduleId }), resource, page, pageSize],
        queryFn: () =>
            request<Paged<T>>({
                path: `/${scheduleId}/${resource}?page=${page}&pageSize=${pageSize}`
            })
    });
}

/** Fetch a page of recurring templates. */
export function useNewsletterSchedules(pagination: Page) {
    return useQuery({
        queryKey: newsletterScheduleQueryKeys.list(pagination),
        queryFn: () =>
            request<Paged<NewsletterSchedule>>({
                path: `?page=${pagination.page}&pageSize=${pagination.pageSize}`
            })
    });
}

/** Fetch a template with its current immutable version and locale bodies. */
export function useNewsletterSchedule(target: Target) {
    return useQuery({
        queryKey: newsletterScheduleQueryKeys.detail(target),
        refetchOnWindowFocus: false,
        refetchInterval: false,
        queryFn: () =>
            request<Infer<typeof NewsletterScheduleAdminDetailSchema>>({
                path: `/${target.scheduleId}`
            })
    });
}

/** Fetch configuration used by the recurrence editor. */
export function useScheduleConfig() {
    return useQuery({
        queryKey: newsletterScheduleQueryKeys.config,
        queryFn: () => request<Infer<typeof NewsletterScheduleConfigSchema>>({ path: '/config' })
    });
}

/** Fetch a page of immutable versions. */
export function useScheduleVersions(input: Target & Page) {
    return useHistory<NewsletterScheduleVersion>({ ...input, resource: 'versions' });
}

/** Fetch a page of recorded runs. */
export function useScheduleRuns(input: Target & Page) {
    return useHistory<NewsletterScheduleRunHistory>({ ...input, resource: 'runs' });
}

/** Fetch one run with the recorded items and campaign references. */
export function useScheduleRun({ scheduleId, runId }: Target & Readonly<{ runId: string }>) {
    return useQuery({
        queryKey: [...newsletterScheduleQueryKeys.detail({ scheduleId }), 'run', runId],
        queryFn: () =>
            request<Infer<typeof NewsletterScheduleRunDetailSchema>>({
                path: `/${scheduleId}/runs/${runId}`
            })
    });
}

/** Fetch server-projected upcoming slots. */
export function useScheduleCalendar({ scheduleId, count }: Target & Readonly<{ count: number }>) {
    return useQuery({
        queryKey: [...newsletterScheduleQueryKeys.detail({ scheduleId }), 'calendar', count],
        queryFn: () =>
            request<NewsletterScheduleCalendarItem[]>({
                path: `/${scheduleId}/calendar?count=${count}`
            })
    });
}

function useScheduleWrite<Input, Output>({
    target,
    send
}: Readonly<{
    target?: Target;
    send: (input: Input) => Promise<Output>;
}>) {
    const client = useQueryClient();
    return useMutation({
        mutationFn: send,
        meta: { errorNotice: 'silent' },
        onSuccess: async () => {
            await Promise.all([
                client.invalidateQueries({ queryKey: newsletterScheduleQueryKeys.lists }),
                ...(target
                    ? [
                          client.invalidateQueries({
                              queryKey: newsletterScheduleQueryKeys.detail(target)
                          })
                      ]
                    : [])
            ]);
        }
    });
}

/** Create a paused template and initial version. */
export function useCreateSchedule() {
    return useScheduleWrite({
        send: (body: CreateNewsletterSchedule) => request<Detail>({ method: 'POST', body })
    });
}

/** Rename a template without changing the version. */
export function useRenameSchedule(target: Target) {
    return useScheduleWrite({
        target,
        send: (body: Infer<typeof RenameNewsletterScheduleRequestSchema>) =>
            request<NewsletterSchedule>({ path: `/${target.scheduleId}`, method: 'PATCH', body })
    });
}

/** Append a new immutable version. */
export function useCreateScheduleVersion(target: Target) {
    return useScheduleWrite({
        target,
        send: (body: CreateNewsletterScheduleVersionRequest) =>
            request<Detail>({ path: `/${target.scheduleId}/versions`, method: 'POST', body })
    });
}

/** Replace recurrence independently of content. */
export function useChangeScheduleRecurrence(target: Target) {
    return useScheduleWrite({
        target,
        send: (body: Infer<typeof UpdateNewsletterScheduleRecurrenceRequestSchema>) =>
            request<NewsletterSchedule>({
                path: `/${target.scheduleId}/recurrence`,
                method: 'PATCH',
                body
            })
    });
}

type Control =
    | Readonly<{ action: 'activate' | 'resume' | 'pause' | 'skip-next' | 'end' }>
    | (Readonly<{ action: 'skip-until' }> & Infer<typeof SkipUntilNewsletterScheduleRequestSchema>);

/** Apply a lifecycle action, including setting or clearing the skip boundary. */
export function useScheduleControl(target: Target) {
    return useScheduleWrite({
        target,
        send: (input: Control) =>
            request<NewsletterSchedule>({
                path: `/${target.scheduleId}/${input.action}`,
                method: 'POST',
                body:
                    input.action === 'skip-until'
                        ? { until: input.until }
                        : input.action === 'pause'
                          ? {}
                          : undefined
            })
    });
}

/** Duplicate current content into a new paused template. */
export function useDuplicateSchedule(target: Target) {
    return useScheduleWrite({
        target,
        send: () => request<Detail>({ path: `/${target.scheduleId}/duplicate`, method: 'POST' })
    });
}

/** Resolve the current saved template without writing to the schedule cache. */
export function useSimulateSchedule({ scheduleId }: Target) {
    return useMutation({
        mutationFn: () =>
            request<NewsletterScheduleSimulationResponse>({
                path: `/${scheduleId}/simulate`,
                method: 'POST'
            }),
        meta: { errorNotice: 'silent' }
    });
}

/** Send one simulated locale to the signed-in administrator. */
export function useScheduleSimulationTestSend({ scheduleId }: Target) {
    return useMutation({
        mutationFn: (body: Infer<typeof NewsletterScheduleTestSendRequestSchema>) =>
            request<Infer<typeof NewsletterScheduleTestSendResponseSchema>>({
                path: `/${scheduleId}/simulate/test-send`,
                method: 'POST',
                body
            }),
        meta: { errorNotice: 'silent' }
    });
}
