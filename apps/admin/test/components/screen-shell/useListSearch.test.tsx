import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { parseListSearch, useListSearch } from '@/components/screen-shell/useListSearch';

const schema = z.object({
    page: z.coerce.number().int().positive(),
    pageSize: z.coerce.number().int().positive().max(100),
    q: z.string().trim().optional(),
    sort: z.enum(['asc', 'desc'])
});
const defaults = { page: 1, pageSize: 20, sort: 'desc' } as const;
const parse = (input: Record<string, unknown>) => parseListSearch({ schema, defaults, input });

it('defaults an empty URL and keeps independently valid values', () => {
    expect(parse({})).toEqual(defaults);
    expect(parse({ page: '3', pageSize: 999, q: 123, sort: 'invalid', extra: true })).toEqual({
        ...defaults,
        page: 3,
        q: '123'
    });
});

it('resets page on filter and sort but not when just moving page', () => {
    const { result } = renderHook(() => {
        const [url, navigate] = useState<Record<string, unknown>>({ page: 3, pageSize: 10 });
        return { ...useListSearch({ schema, defaults, search: parse(url), navigate }), url };
    });
    act(() => result.current.setSearch({ q: ' Ana ' }));
    expect(result.current.search).toEqual({ ...defaults, pageSize: 10, q: 'Ana' });
    expect(result.current.hasActiveFilters).toBe(true);
    act(() => result.current.setSearch({ page: 2 }));
    expect(result.current.url).toEqual({ page: 2, pageSize: 10, q: 'Ana' });
    act(() => result.current.setSearch({ sort: 'asc' }));
    expect(result.current.search.page).toBe(1);
    act(() => result.current.clearFilters());
    expect(result.current.url).toEqual({ pageSize: 10 });
    expect(result.current.hasActiveFilters).toBe(false);
});
