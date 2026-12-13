import { describe, expect, it } from 'vitest';
import { workerRedisUrl } from '../src/redis';

describe('workerRedisUrl', () => {
    it.each([
        ['redis://localhost:6381', 1, 'redis://localhost:6381/1'],
        ['redis://localhost:6381/0', 2, 'redis://localhost:6381/2'],
        ['redis://localhost:6381/7', 15, 'redis://localhost:6381/15'],
        [
            'rediss://user:secret@cache.example:6380/3?tls=1',
            4,
            'rediss://user:secret@cache.example:6380/4?tls=1'
        ]
    ])('should rewrite %s for pool %i', (baseUrl, poolId, expected) => {
        expect(workerRedisUrl({ baseUrl, poolId }).url).toBe(expected);
    });

    it.each([0, 16, 1.5, -1])('should reject poolId %d', (poolId) => {
        expect(() => workerRedisUrl({ baseUrl: 'redis://localhost:6381', poolId })).toThrow();
    });

    it.each([
        'http://localhost:6381',
        'localhost:6381',
        'not a url'
    ])('should reject base URL %s', (baseUrl) => {
        expect(() => workerRedisUrl({ baseUrl, poolId: 1 })).toThrow(/redis/);
    });
});
