import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('wires the screen feedback boundary to the component reporter', () => {
    const root = readFileSync('src/routes/__root.tsx', 'utf8');
    expect(root).toMatch(
        /<GlobalErrorBoundary>\s*<FeedbackErrorBoundary[\s\S]*?onError=\{reportScreenError\}[\s\S]*?\{children\}/
    );
    expect(root).toMatch(/reportComponentError\(error, info\.componentStack \?\? undefined\)/);
});
