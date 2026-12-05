import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { formatDate, formatDateTime } from '../src/lib/format';
import { isEditable, Minute } from '../src/lib/minutes';

describe('format', () => {
  it('formats Gregorian dates with Western digits in Arabic', () => {
    expect(formatDate('2026-12-05T12:00:00Z')).toMatch(/2026/);
    expect(formatDateTime('2026-12-05T12:30:00Z')).toMatch(/\d/);
    expect(formatDateTime(new Date('2026-12-05T12:30:00Z'))).toBe(formatDateTime('2026-12-05T12:30:00Z'));
  });
});

describe('minutes helpers', () => {
  it('lets a minute be edited only while draft or returned', () => {
    expect(isEditable({ approvalStatus: 'draft' } as Minute)).toBe(true);
    expect(isEditable({ approvalStatus: 'returned_word_comments' } as Minute)).toBe(true);
    expect(isEditable({ approvalStatus: 'submitted_to_secretariat' } as Minute)).toBe(false);
    expect(isEditable({ approvalStatus: 'locked_published' } as Minute)).toBe(false);
  });
});

describe('api client', () => {
  const fetchMock = vi.fn();
  beforeEach(() => vi.stubGlobal('fetch', fetchMock));
  afterEach(() => { vi.unstubAllGlobals(); fetchMock.mockReset(); });
  const reply = (status: number, body: unknown) => fetchMock.mockResolvedValueOnce({ ok: status < 400, status, text: async () => (body === null ? '' : JSON.stringify(body)) });

  it('sends JSON with the session cookie and parses the answer', async () => {
    const real = await vi.importActual<typeof import('../src/lib/api')>('../src/lib/api');
    reply(200, { ok: 1 });
    expect(await real.post('/api/x', { a: 1 })).toEqual({ ok: 1 });
    expect(fetchMock).toHaveBeenCalledWith('/api/x', expect.objectContaining({ method: 'POST', credentials: 'same-origin', body: '{"a":1}', headers: { 'content-type': 'application/json' } }));
    reply(200, { v: 2 });
    await real.get('/api/y');
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'GET', body: undefined, headers: undefined });
    reply(200, { v: 3 });
    await real.put('/api/z', { b: 2 });
    expect(fetchMock.mock.calls[2][1]).toMatchObject({ method: 'PUT' });
  });

  it('returns null for an empty body', async () => {
    const real = await vi.importActual<typeof import('../src/lib/api')>('../src/lib/api');
    reply(204, null);
    expect(await real.get('/api/empty')).toBeNull();
  });

  it('turns errors into ApiError with the server message, joined when it is a list', async () => {
    const real = await vi.importActual<typeof import('../src/lib/api')>('../src/lib/api');
    reply(403, { message: 'لا تملك الصلاحية' });
    await expect(real.get('/api/a')).rejects.toMatchObject({ status: 403, message: 'لا تملك الصلاحية' });
    reply(400, { message: ['أ', 'ب'] });
    await expect(real.get('/api/b')).rejects.toMatchObject({ message: 'أ، ب' });
    reply(500, {});
    await expect(real.get('/api/c')).rejects.toMatchObject({ status: 500, message: 'حدث خطأ غير متوقع' });
    expect(new real.ApiError(1, 'x')).toBeInstanceOf(Error);
  });

  it('uploads raw bytes and reports failures', async () => {
    const real = await vi.importActual<typeof import('../src/lib/api')>('../src/lib/api');
    reply(201, { id: 'f1' });
    const blob = new Blob(['abc']);
    expect(await real.uploadFile('/api/up', blob)).toEqual({ id: 'f1' });
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', body: blob, headers: { 'content-type': 'application/octet-stream' } });
    reply(400, { message: ['سيئ'] });
    await expect(real.uploadFile('/api/up', blob)).rejects.toMatchObject({ message: 'سيئ' });
    reply(400, {});
    await expect(real.uploadFile('/api/up', blob)).rejects.toMatchObject({ message: 'فشل الرفع' });
    reply(201, null);
    expect(await real.uploadFile('/api/up', blob)).toBeNull();
  });
});
