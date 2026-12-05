import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// Network helpers are replaced everywhere; tests describe responses with installApi().
vi.mock('../src/lib/api', async (orig) => {
  const actual = await orig<typeof import('../src/lib/api')>();
  return { ...actual, api: vi.fn(), get: vi.fn(), post: vi.fn(), put: vi.fn(), uploadFile: vi.fn() };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
