/**
 * What the tests of the units panel share: a listing with one group, the network it talks to and
 * the ways to use the screen. The API client is the real one: only `fetch` is replaced.
 */
import { type AccommodationFamily, PublicationStatusEnum } from '@repo/schemas';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import { UnitGroupsPanel } from '@/features/accommodations/components/units/UnitGroupsPanel';
import { createTestQueryClient } from '../../../helpers/create-test-query-client';

export const uuid = (last: number) =>
    `550e8400-e29b-41d4-a716-4466554400${String(last).padStart(2, '0')}`;
export const ID = uuid(0);
export const GROUP = uuid(1);
export const DRAFT = uuid(2);
export const PUBLISHED = uuid(3);
export const STORED = uuid(4);
const BASE = `/api/v1/admin/accommodations/${ID}`;
export const TOKENS = ['a'.repeat(64), 'b'.repeat(64)] as const;

export const unit = (id: string, name: string, status: string, outOfService = false) => ({
    id,
    unitGroupId: GROUP,
    name,
    status,
    outOfService,
    sortOrder: 0
});
export const group = {
    id: GROUP,
    name: 'Cabaña del río',
    description: null,
    saleMode: 'UNIT',
    bathroomKind: 'PRIVATE',
    price: 50_000,
    currency: 'ARS',
    capacity: 4,
    bedrooms: 2,
    bathrooms: 1,
    beds: [{ kind: 'DOUBLE', count: 1 }],
    areaM2: null,
    sortOrder: 0,
    version: 3,
    amenityIds: [],
    coverUrl: null,
    missing: [] as string[],
    units: [
        unit(DRAFT, 'Uno', 'DRAFT'),
        unit(PUBLISHED, 'Dos', 'PUBLISHED', true),
        unit(STORED, 'Tres', 'STORED')
    ]
};
export const listed = {
    unitNoun: 'CABIN',
    plannedUnitCount: null,
    groups: [group],
    usage: { limitKey: 'max_complex_units', published: 1, max: 5 as number | null }
};

interface SentRequest {
    readonly call: string;
    readonly body: unknown;
    readonly reason: string | null;
}
export let sent: SentRequest[] = [];

export const ok = (data: unknown) => Response.json({ success: true, data });
export const refuse = (status: number, error: Record<string, unknown>) =>
    Response.json({ success: false, error: { message: 'refused', ...error } }, { status });

export let reads = 0;
let read: unknown = listed;
let pending: (() => Response)[] = [];

/** Sets what the reads answer: the data, or the whole answer. */
export function onRead(data: unknown): void {
    read = data;
}

/** Answers the writes in order. */
export function onWrite(...answers: readonly (() => Response)[]): void {
    pending = [...answers];
}

/** The network: the reads of the units, and the writes, which are registered. */
async function answer(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const request = new Request(new URL(String(input), 'http://localhost'), init);
    const { pathname, search } = new URL(request.url);
    if (request.method === 'GET' && pathname === `${BASE}/units`) {
        reads += 1;
        return typeof read === 'function' ? (read as () => Response)() : ok(read);
    }
    if (request.method === 'GET') throw new Error(`Unexpected GET ${pathname}`);
    const text = await request.text();
    sent.push({
        call: `${request.method} ${pathname.replace(BASE, '')}${search}`,
        body: text ? JSON.parse(text) : undefined,
        reason: request.headers.get('x-action-reason')
    });
    const next = pending.shift();
    if (!next) throw new Error(`Unexpected ${request.method} ${pathname}`);
    return next();
}

export async function open({
    data,
    family = 'COMPLEX',
    publicationStatus = PublicationStatusEnum.PUBLISHED
}: {
    readonly data?: unknown;
    readonly family?: AccommodationFamily;
    readonly publicationStatus?: PublicationStatusEnum;
} = {}) {
    if (data) onRead(data);
    const client = createTestQueryClient();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    render(
        <QueryClientProvider client={client}>
            <UnitGroupsPanel
                accommodationId={ID}
                family={family}
                publicationStatus={publicationStatus}
                currency={null}
            />
        </QueryClientProvider>
    );
    if (family !== 'SINGLE') await screen.findByText('Uso del plan del dueño');
    return { client, invalidate };
}

export const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
export const inDialog = () => within(screen.getByRole('dialog'));
export const type = (label: string, value: string) =>
    fireEvent.change(inDialog().getByLabelText(label), { target: { value } });
export const submit = (name = 'Guardar') =>
    fireEvent.click(inDialog().getByRole('button', { name }));
export const rowOf = (name: string) => {
    const row = screen.getByText(name).closest('li');
    if (!row) throw new Error(`Missing unit ${name}`);
    return within(row);
};

/** Starts a test with nothing sent and the listing as it is. */
export function resetNetwork(): void {
    sent = [];
    reads = 0;
    read = listed;
    pending = [];
    vi.stubGlobal('fetch', vi.fn(answer));
}
