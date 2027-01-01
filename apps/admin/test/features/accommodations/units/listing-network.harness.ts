/**
 * The network of the tests about one complex: what each read answers, by its path, and the writes
 * that were sent. The API client is the real one: only `fetch` is replaced.
 */
import { vi } from 'vitest';
import { ID } from './units-panel.harness';

export const BASE = `/api/v1/admin/accommodations/${ID}`;

/** A request that was sent, without the address every one shares. */
export interface SentCall {
    readonly call: string;
    readonly body: unknown;
    readonly reason: string | null;
    readonly signal: AbortSignal | null | undefined;
}

type Answer = () => Response | Promise<Response>;

/** Every request, reads included. */
export const calls: SentCall[] = [];
const reads = new Map<string, Answer>();
let writes: Answer[] = [];

/** Sets what a read answers from now on. */
export function onGet(path: string, answer: Answer): void {
    reads.set(path, answer);
}

/** Answers the writes in order. */
export function onSend(...answers: readonly Answer[]): void {
    writes = [...answers];
}

/** The writes that were sent. */
export const sentWrites = (): readonly SentCall[] =>
    calls.filter(({ call }) => !call.startsWith('GET '));

/** How many times a path was read. */
export const readsOf = (path: string): number =>
    calls.filter(({ call }) => call.split('?')[0] === `GET ${path}`).length;

/** Starts a test with nothing sent and nothing to answer. */
export function resetListingNetwork(): void {
    calls.length = 0;
    reads.clear();
    writes = [];
    vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(String(input), 'http://localhost');
            const method = init?.method ?? 'GET';
            const path = url.pathname.replace(BASE, '');
            calls.push({
                call: `${method} ${path}${url.search}`,
                body: init?.body ? JSON.parse(String(init.body)) : undefined,
                reason: new Headers(init?.headers).get('x-action-reason'),
                signal: init?.signal
            });
            const answer = method === 'GET' ? reads.get(path) : writes.shift();
            if (!answer) throw new Error(`Unexpected ${method} ${path}`);
            return answer();
        })
    );
}
