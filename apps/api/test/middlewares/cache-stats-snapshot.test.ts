/**
 * HOS-3217: the public stats snapshot must never enter the server-side response
 * cache. It shares the `/api/v1/public/stats` prefix (home counters, cached) and
 * the cache matches with `startsWith`, so it has to be excluded explicitly.
 */

import { describe, expect, it } from 'vitest';
import { generateCacheKey } from '../../src/middlewares/cache';
import {
    NO_CACHE_ENDPOINTS,
    PRIVATE_CACHE_ENDPOINTS,
    PUBLIC_CACHE_ENDPOINTS
} from '../../src/middlewares/cache.constants';

const keyFor = (path: string, queryString = '') =>
    generateCacheKey({
        path,
        queryString,
        publicEndpoints: PUBLIC_CACHE_ENDPOINTS,
        privateEndpoints: PRIVATE_CACHE_ENDPOINTS,
        noCacheEndpoints: NO_CACHE_ENDPOINTS
    });

describe('generateCacheKey and the public stats snapshot (HOS-3217)', () => {
    it('never caches /api/v1/public/stats-snapshot, with or without a range', () => {
        expect(keyFor('/api/v1/public/stats-snapshot')).toBeNull();
        expect(keyFor('/api/v1/public/stats-snapshot', 'range=last30d')).toBeNull();
        expect(keyFor('/api/v1/public/stats-snapshot', 'range=yesterday')).toBeNull();
    });

    it('never caches the token-bound stats-access endpoints (HOS-3217 F2)', () => {
        expect(keyFor('/api/v1/public/stats-access/session')).toBeNull();
        expect(keyFor('/api/v1/public/stats-access/query')).toBeNull();
        expect(keyFor('/api/v1/public/stats-access/query', 'x=1')).toBeNull();
    });

    it('still caches the home counters at /api/v1/public/stats (the test can fail)', () => {
        expect(keyFor('/api/v1/public/stats')).toBe('public:/api/v1/public/stats');
    });
});
