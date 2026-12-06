import { describe, expect, it } from 'vitest';

describe('@repo/ai-core barrel', () => {
    describe('when the package is imported', () => {
        it('should import without throwing', async () => {
            // Arrange — dynamic import so any top-level side-effect error surfaces
            // Act
            const act = () => import('../src/index.js');

            // Assert
            await expect(act()).resolves.toBeDefined();
        });

        it('should export a module object (not null/undefined)', async () => {
            // Arrange + Act
            const mod = await import('../src/index.js');

            // Assert
            expect(mod).toBeDefined();
            expect(typeof mod).toBe('object');
        });
    });
});

describe('@repo/ai-core agent exports', () => {
    it('should export the run-agent capability and the untrusted-output wrapper', async () => {
        // Arrange + Act
        const mod = await import('../src/index.js');

        // Assert
        expect(typeof mod.executeRunAgent).toBe('function');
        expect(typeof mod.wrapUntrustedToolOutput).toBe('function');
        expect(typeof mod.providerSupportsRunAgent).toBe('function');
        expect(
            typeof mod.createAiService({ getProvider: () => new mod.StubProvider() }).runAgent
        ).toBe('function');
    });
});
