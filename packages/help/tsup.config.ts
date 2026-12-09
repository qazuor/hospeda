import { defineConfig } from 'tsup';

export default defineConfig({
    entry: ['src/index.ts', 'src/markdown.ts'],
    noExternal: ['marked'],
    outDir: 'dist',
    target: 'es2022',
    format: ['esm', 'cjs'],
    splitting: false,
    sourcemap: true,
    clean: true,
    dts: process.env.SKIP_PACKAGE_DTS !== 'true',
    bundle: true,
    tsconfig: './tsconfig.json',
    esbuildOptions(options) {
        options.resolveExtensions = ['.ts', '.js', '.json'];
    }
});
