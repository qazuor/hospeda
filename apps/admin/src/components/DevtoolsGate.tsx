import { ClientOnly } from '@tanstack/react-router';
import { lazy, Suspense } from 'react';

const Devtools = import.meta.env.DEV
    ? lazy(async () => {
          const [
              { TanStackDevtools },
              { ReactQueryDevtoolsPanel },
              { TanStackRouterDevtoolsPanel }
          ] = await Promise.all([
              import('@tanstack/react-devtools'),
              import('@tanstack/react-query-devtools'),
              import('@tanstack/react-router-devtools')
          ]);

          return {
              default: function AdminDevtools() {
                  return (
                      <TanStackDevtools
                          plugins={[
                              { id: 'query', name: 'Query', render: <ReactQueryDevtoolsPanel /> },
                              {
                                  id: 'router',
                                  name: 'Router',
                                  render: <TanStackRouterDevtoolsPanel />
                              }
                          ]}
                      />
                  );
              }
          };
      })
    : null;

/** Renders TanStack Devtools only in Vite development builds. */
export function DevtoolsGate() {
    if (!Devtools) return null;

    return (
        <ClientOnly>
            <Suspense fallback={null}>
                <Devtools />
            </Suspense>
        </ClientOnly>
    );
}
