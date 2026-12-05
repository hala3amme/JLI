import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { ReactElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { vi } from 'vitest';
import { AuthProvider } from '../src/lib/auth';
import { REFERENCE } from './fixtures';

export type Handler = unknown | ((body: unknown, url: string) => unknown);
export const calls: { method: string; url: string; body?: unknown }[] = [];

/** Routes are matched as "METHOD /path" (query string ignored unless the key includes it). */
export function installApi(api: typeof import('../src/lib/api'), table: Record<string, Handler>) {
  const handle = async (method: string, url: string, body?: unknown) => {
    calls.push({ method, url, body });
    const key = [`${method} ${url}`, `${method} ${url.split('?')[0]}`].find((k) => k in table);
    if (!key) throw new api.ApiError(404, `no mock for ${method} ${url}`);
    const h = table[key];
    const out = typeof h === 'function' ? await (h as (b: unknown, u: string) => unknown)(body, url) : h;
    if (out instanceof Error) throw out;
    return out;
  };
  calls.length = 0;
  vi.mocked(api.get).mockImplementation(((url: string) => handle('GET', url)) as never);
  vi.mocked(api.post).mockImplementation(((url: string, body?: unknown) => handle('POST', url, body)) as never);
  vi.mocked(api.put).mockImplementation(((url: string, body: unknown) => handle('PUT', url, body)) as never);
  vi.mocked(api.uploadFile).mockImplementation(((url: string, body: unknown) => handle('UPLOAD', url, body)) as never);
}

export const baseMe = (over: Record<string, unknown> = {}) => ({
  id: 'u1', username: 'sara', fullNameAr: 'سارة أحمد', stage: 'active', mustChangePassword: false, isSecretariat: false,
  memberships: [{ committeeCode: '02', role: 'liaison' }], permissions: [1, 3, 5, 14], viewAs: null, ...over,
});

export function renderPage(ui: ReactElement, opts: { path?: string; route?: string; me?: object | null } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const path = opts.path ?? '/';
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <AuthProvider>
          <Routes>
            <Route path={opts.route ?? '*'} element={ui} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

export const withBase = (table: Record<string, Handler>, me: object | null = baseMe()): Record<string, Handler> => ({
  'GET /api/auth/me': me ?? new Error('unauthorized'),
  'GET /api/reference': REFERENCE,
  ...table,
});
