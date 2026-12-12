import { defineConfig } from 'tsup';

const shared = {
    outDir: 'dist',
    target: 'es2022',
    splitting: false,
    sourcemap: true,
    bundle: true,
    tsconfig: './tsconfig.json',
    esbuildOptions(options: { resolveExtensions?: string[] }) {
        options.resolveExtensions = ['.ts', '.js', '.json'];
    }
} as const;

export default defineConfig([
    {
        ...shared,
        entry: ['src/index.ts'],
        format: ['esm', 'cjs'],
        dts: process.env.SKIP_PACKAGE_DTS !== 'true',
        // tsup builds both configs in parallel into one `dist`; the `!` pattern
        // keeps this clean from deleting what the setupFile build writes.
        clean: ['!vitest-worker-setup.*']
    },
    {
        // The vitest setupFile uses top-level await, so it is ESM only.
        ...shared,
        entry: ['src/vitest-worker-setup.ts'],
        format: ['esm'],
        dts: false,
        clean: false
    }
]);
