import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { CronJobsPanel } from '@/features/cron-jobs';

const jobs = vi.hoisted(() => ({ value: [] as unknown[] }));

vi.mock('@tanstack/react-router', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@tanstack/react-router')>()),
    Link: ({ to, search, children }: { to: string; search: object; children: ReactNode }) => (
        <a
            href={to}
            data-search={JSON.stringify(search)}
        >
            {children}
        </a>
    )
}));
vi.mock('@/hooks/use-translations', () => ({
    useTranslations: () => ({ t: (key: string) => key })
}));
vi.mock('@/features/cron-jobs/hooks', () => ({
    useCronJobsQuery: () => ({ data: { jobs: jobs.value }, isLoading: false, error: null })
}));
vi.mock('@/features/cron-jobs/components/CronJobCard', () => ({
    CronJobCard: ({ job }: { job: { name: string } }) => <p>{job.name}</p>
}));

const job = (name: string, status: string) => ({
    name,
    displayName: name,
    category: 'billing',
    enabled: true,
    lastRun: { status }
});
const KEY = 'admin-billing.cron';

function expectShowAllLink() {
    const link = screen.getByRole('link', { name: `${KEY}.showAll` });
    expect(link).toHaveAttribute('href', '/plataforma/tareas');
    expect(link).toHaveAttribute('data-search', '{}');
}

beforeEach(() => {
    jobs.value = [job('healthy', 'success')];
});

it('says no job failed, not that there are no jobs, and links to all of them', () => {
    render(<CronJobsPanel failuresOnly />);
    expect(screen.getByText(`${KEY}.noFailedJobs`)).toBeInTheDocument();
    expect(screen.queryByText(`${KEY}.noJobs`)).not.toBeInTheDocument();
    expectShowAllLink();
});

it('lists only the failed jobs and keeps the link to all of them', () => {
    jobs.value = [job('healthy', 'success'), job('broken', 'failed')];
    render(<CronJobsPanel failuresOnly />);
    expect(screen.getByText('broken')).toBeInTheDocument();
    expect(screen.queryByText('healthy')).not.toBeInTheDocument();
    expectShowAllLink();
});

it('keeps the original empty text and no link without the filter', () => {
    jobs.value = [];
    render(<CronJobsPanel />);
    expect(screen.getByText(`${KEY}.noJobs`)).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
});
