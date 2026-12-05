import { existsSync } from 'fs';
import { join } from 'path';
import { config } from '../src/config';
import { AI_PROVIDER, AiProvider } from '../src/minutes/ai/ai.provider';
import { MinutesService, docxToText } from '../src/minutes/minutes.service';
import { Harness, boot, makeDocx, seedMember, seedSecretariat, signIn, upload } from './helpers';

const TRANSCRIPT = [
  'ناقش الأعضاء خطة الحملة وتكلفتها 500 دينار.',
  'تقرر اعتماد الخطة الاولى.',
  'تم تأجيل بند الشراكات.',
  'كلف الأستاذ خالد محمود بمتابعة الموردين.',
].join('\n');

let h: Harness;
let admin: string, liaison: string, viewer: string, outsider: string, observer: string, noKey4: string;
beforeAll(async () => {
  h = await boot();
  await seedSecretariat(h.pool);
  await seedMember(h.pool, { username: 'liaison1', memberships: [['02', 'liaison']], keys: [1, 3, 14] });
  await seedMember(h.pool, { username: 'viewer1', memberships: [['02', 'member']], keys: [] });
  await seedMember(h.pool, { username: 'outsider', memberships: [['04', 'member']], keys: [1, 3, 14] });
  await seedMember(h.pool, { username: 'observer', memberships: [['04', 'member']], keys: [13] });
  await seedMember(h.pool, { username: 'assist', memberships: [['03', 'secretary_assistant']], keys: [1] });
  [admin, liaison, viewer, outsider, observer, noKey4] = await Promise.all(['admin', 'liaison1', 'viewer1', 'outsider', 'observer', 'assist'].map((u) => signIn(h, u)));
});
afterAll(() => h.close());

const j = (m: 'GET' | 'POST' | 'PUT', url: string, body?: unknown, cookie = liaison) => h.call(m, url, body, cookie);
const newMinute = async (committeeCode = '02', cookie = liaison) => (await j('POST', '/api/minutes', { committeeCode, title: 'اجتماع الحملة', meetingDate: '2026-12-01' }, cookie)).body.id as string;
/** Runs a minute up to a locked transcript with the standard test text. */
async function lockedMinute() {
  const id = await newMinute();
  await j('POST', `/api/minutes/${id}/sources/text`, { text: TRANSCRIPT });
  await j('POST', `/api/minutes/${id}/extract`);
  const r = await j('POST', `/api/minutes/${id}/lock-transcript`);
  expect(r.status).toBe(200);
  return id;
}
const detailed = async (id: string) => (await j('GET', `/api/minutes/${id}`)).body.detailedMinuteText as string;
const actions = async () => (await h.pool.query(`SELECT action_type FROM audit_logs ORDER BY seq`)).rows.map((r) => r.action_type);

describe('creating a minute', () => {
  it('needs key 1 and membership of the committee, and refuses suspended committees', async () => {
    const body = { committeeCode: '02', title: 'اجتماع عادي', meetingDate: '2026-12-01' };
    expect((await j('POST', '/api/minutes', body, viewer)).status).toBe(403);
    expect((await j('POST', '/api/minutes', body, outsider)).status).toBe(403);
    expect((await j('POST', '/api/minutes', body, noKey4)).status).toBe(403);
    await seedMember(h.pool, { username: 'treasurer', memberships: [['06', 'member']], keys: [1] });
    const t = await signIn(h, 'treasurer');
    const r = await j('POST', '/api/minutes', { ...body, committeeCode: '06' }, t);
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/موقوفة/);
  });

  it('validates input and numbers meeting refs per committee and day', async () => {
    expect((await j('POST', '/api/minutes', { committeeCode: '02', title: 'x', meetingDate: '2026-12-01' })).status).toBe(400);
    expect((await j('POST', '/api/minutes', { committeeCode: '02', title: 'عنوان صحيح', meetingDate: '1/12/2026' })).status).toBe(400);
    const a = await j('POST', '/api/minutes', { committeeCode: '02', title: 'الاول', meetingDate: '2026-11-30' });
    const b = await j('POST', '/api/minutes', { committeeCode: '02', title: 'الثاني', meetingDate: '2026-11-30' });
    expect(a.status).toBe(201);
    expect(a.body.meetingRef).toBe('M02-20261130-1');
    expect(b.body.meetingRef).toBe('M02-20261130-2');
    expect(await actions()).toContain('minute.created');
  });
});

describe('step 1: sources', () => {
  let id: string;
  beforeAll(async () => { id = await newMinute(); });
  const file = (name: string, body: Buffer | string, q = '', cookie = liaison) => upload(h, `/api/minutes/${id}/sources/file?filename=${encodeURIComponent(name)}${q}`, body, cookie);

  it('stores pasted text', async () => {
    expect((await j('POST', `/api/minutes/${id}/sources/text`, { text: 'قصير' })).status).toBe(400);
    const r = await j('POST', `/api/minutes/${id}/sources/text`, { text: 'نص الاجتماع الملصوق هنا' });
    expect(r.status).toBe(201);
    expect(r.body.category).toBe('raw_text');
  });

  it('never accepts video, and rejects unknown types and empty files', async () => {
    for (const n of ['a.mp4', 'a.MOV', 'a.mkv']) {
      const r = await file(n, Buffer.from('x'));
      expect(r.status).toBe(400);
      expect(r.body.message).toMatch(/الفيديو/);
    }
    expect((await file('a.exe', Buffer.from('x'))).status).toBe(400);
    expect((await file('a.m4a', Buffer.alloc(0))).status).toBe(400);
  });

  it('classifies audio, PDF, Word and text, remembering the browser-side processing', async () => {
    const a = await file('talk.m4a', Buffer.from('audio'), '&normalized16k=1');
    expect(a.body.category).toBe('audio_normalized');
    const fromVideo = await file('rec.opus', Buffer.from('audio'), '&videoStripped=1&normalized16k=1');
    expect(fromVideo.body.category).toBe('video_audio_extracted');
    expect((await file('list.pdf', Buffer.from('%PDF'))).body.category).toBe('pdf_text');
    expect((await file('mins.docx', await makeDocx('x', [['a']]))).body.category).toBe('docx');
    expect((await file('notes.txt', 'ملاحظات')).body.category).toBe('raw_text');
    const rows = (await h.pool.query(`SELECT video_track_stripped, audio_normalized_16khz FROM minute_source_files WHERE original_filename='rec.opus'`)).rows[0];
    expect(rows).toEqual({ video_track_stripped: true, audio_normalized_16khz: true });
  });

  it('enforces the size limit', async () => {
    const saved = config.maxUploadBytes;
    config.maxUploadBytes = 4;
    const r = await file('big.m4a', Buffer.from('12345678'));
    config.maxUploadBytes = saved;
    expect(r.status).toBe(400);
  });

  it('treats a non-binary body as empty', async () => {
    const r = await h.call('POST', `/api/minutes/${id}/sources/file?filename=a.m4a`, { not: 'bytes' }, liaison);
    expect(r.status).toBe(400);
  });

  it('keeps other committees and non-writers out', async () => {
    expect((await file('x.m4a', Buffer.from('x'), '', outsider)).status).toBe(403);
    expect((await file('x.m4a', Buffer.from('x'), '', viewer)).status).toBe(403);
  });
});

describe('steps 1 to 2: extraction, clean-up and the locked transcript', () => {
  it('needs at least one source', async () => {
    const id = await newMinute();
    expect((await j('POST', `/api/minutes/${id}/extract`)).status).toBe(400);
    expect((await j('POST', `/api/minutes/${id}/purify`)).status).toBe(400);
    expect((await j('PUT', `/api/minutes/${id}/transcript`, { text: 'x' })).status).toBe(400);
    expect((await j('POST', `/api/minutes/${id}/lock-transcript`)).status).toBe(400);
  });

  it('merges several sources under their file names and records the AI job', async () => {
    const id = await newMinute();
    await j('POST', `/api/minutes/${id}/sources/text`, { text: 'النص الاول للاجتماع كاملا' });
    await upload(h, `/api/minutes/${id}/sources/file?filename=rec.m4a`, Buffer.from('a'), liaison);
    const docx = await makeDocx('قائمة الحضور', [['الاسم', 'الصفة'], ['خالد', 'عضو']]);
    await upload(h, `/api/minutes/${id}/sources/file?filename=att.docx`, docx, liaison);
    await upload(h, `/api/minutes/${id}/sources/file?filename=scan.pdf`, Buffer.from('%PDF'), liaison);
    const r = await j('POST', `/api/minutes/${id}/extract`);
    expect(r.status).toBe(200);
    expect(r.body.rawTranscript).toContain('--- rec.m4a ---');
    expect(r.body.rawTranscript).toContain('مزوّد ذكاء اصطناعي');
    expect(r.body.rawTranscript).toContain('الاسم | الصفة');
    expect(r.body.rawTranscript).toContain('خالد | عضو');
    const jobs = (await h.pool.query(`SELECT agent, status, provider FROM ai_jobs WHERE pipeline_id=$1`, [id])).rows;
    expect(jobs).toEqual([{ agent: 1, status: 'done', provider: 'rule-based' }]);
    expect((await j('GET', `/api/minutes/${id}`)).body.wizardStep).toBe(2);
  });

  it('records a failed AI job and reports the error', async () => {
    const id = await newMinute();
    await upload(h, `/api/minutes/${id}/sources/file?filename=rec.m4a`, Buffer.from('a'), liaison);
    const ai = h.app.get<AiProvider>(AI_PROVIDER);
    const spy = jest.spyOn(ai, 'transcribe').mockRejectedValueOnce(new Error('engine down'));
    expect((await j('POST', `/api/minutes/${id}/extract`)).status).toBe(500);
    spy.mockRestore();
    expect((await h.pool.query(`SELECT status, error FROM ai_jobs WHERE pipeline_id=$1`, [id])).rows[0]).toEqual({ status: 'failed', error: 'engine down' });
  });

  it('cleans the text, accepts manual edits, then locks it as an immutable reference', async () => {
    const id = await newMinute();
    await j('POST', `/api/minutes/${id}/sources/text`, { text: 'يعني طيب ناقشنا الميزانية 500 دينار.\nتقرر اعتماد الخطة.' });
    await j('POST', `/api/minutes/${id}/extract`);
    const p = await j('POST', `/api/minutes/${id}/purify`);
    expect(p.body.purifiedTranscript).not.toMatch(/يعني|طيب/);
    expect((await j('PUT', `/api/minutes/${id}/transcript`, { text: 'ناقشنا الميزانية 500 دينار.\nتقرر اعتماد الخطة.' })).status).toBe(200);
    const locked = await j('POST', `/api/minutes/${id}/lock-transcript`);
    expect(locked.body).toMatchObject({ transcriptLocked: true, wizardStep: 3, fidelityCheckStatus: 'passed_stylistic', aiProvider: 'rule-based' });
    expect(locked.body.detailedMinuteText).toContain('ثالثاً: القرارات');
    expect(locked.body.summaryMinuteText).toContain('المحضر المختصر');
    // nothing about the transcript can change now
    expect((await j('POST', `/api/minutes/${id}/lock-transcript`)).status).toBe(409);
    expect((await j('PUT', `/api/minutes/${id}/transcript`, { text: 'تعديل' })).status).toBe(409);
    expect((await j('POST', `/api/minutes/${id}/extract`)).status).toBe(409);
    expect((await j('POST', `/api/minutes/${id}/purify`)).status).toBe(409);
    expect((await j('POST', `/api/minutes/${id}/sources/text`, { text: 'نص اضافي بعد القفل' })).status).toBe(409);
    expect((await upload(h, `/api/minutes/${id}/sources/file?filename=a.m4a`, Buffer.from('a'), liaison)).status).toBe(409);
    await expect(h.pool.query(`UPDATE meeting_minutes_pipeline SET purified_transcript='tampered' WHERE id=$1`, [id])).rejects.toThrow(/immutable/);
    await expect(h.pool.query(`UPDATE meeting_minutes_pipeline SET transcript_locked=false WHERE id=$1`, [id])).rejects.toThrow(/immutable/);
  });

  it('can skip clean-up when the source is already clean', async () => {
    const id = await newMinute();
    await j('POST', `/api/minutes/${id}/sources/text`, { text: 'نص نظيف جاهز. تقرر اعتماد البند.' });
    await j('POST', `/api/minutes/${id}/extract`);
    const r = await j('POST', `/api/minutes/${id}/lock-transcript`);
    expect(r.body.purifiedTranscript).toBe(r.body.rawTranscript);
  });
});

describe('step 3: editing with the Fidelity Guard', () => {
  it('accepts rewording and keeps the summary in sync', async () => {
    const id = await lockedMinute();
    const text = (await detailed(id)).replace('ناقش الأعضاء خطة الحملة وتكلفتها 500 دينار.', 'استعرض الأعضاء خطة الحملة وتكلفتها 500 دينار.');
    const r = await j('PUT', `/api/minutes/${id}/detailed`, { text });
    expect(r.status).toBe(200);
    expect(r.body.fidelityCheckStatus).toBe('passed_stylistic');
    expect(r.body.flags).toEqual([]);
    expect(r.body.summaryMinuteText).toContain('استعرض الأعضاء');
    expect(await actions()).toContain('minute.detailed_saved');
  });

  it('flags a changed number, blocks submission, and lets the committee revert to the original', async () => {
    const id = await lockedMinute();
    const original = await detailed(id);
    const r = await j('PUT', `/api/minutes/${id}/detailed`, { text: original.replace('500 دينار', '900 دينار') });
    expect(r.body.fidelityCheckStatus).toBe('flagged_contradiction');
    expect(r.body.flags).toHaveLength(1);
    expect(r.body.flags[0]).toMatchObject({ category: 'number', resolution: null });
    const blocked = await j('POST', `/api/minutes/${id}/submit`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toMatch(/مخالفة/);
    const rev = await j('POST', `/api/minutes/${id}/flags/${r.body.flags[0].id}`, { action: 'revert' });
    expect(rev.status).toBe(200);
    expect(rev.body.detailedMinuteText).toBe(original);
    expect(rev.body.flags).toEqual([]);
    expect(rev.body.fidelityCheckStatus).toBe('passed_stylistic');
  });

  it('lets the committee keep a contradicting edit with a written justification the Secretariat will see', async () => {
    const id = await lockedMinute();
    const edited = (await detailed(id)).replace('تم تأجيل بند الشراكات.', 'تقرر اعتماد بند الشراكات.');
    const r = await j('PUT', `/api/minutes/${id}/detailed`, { text: edited });
    expect(r.body.flags[0].category).toBe('status');
    const flagId = r.body.flags[0].id;
    expect((await j('POST', `/api/minutes/${id}/flags/${flagId}`, { action: 'justify', justification: 'قصير' })).status).toBe(400);
    const ok = await j('POST', `/api/minutes/${id}/flags/${flagId}`, { action: 'justify', justification: 'أُعيد البند للتصويت واعتُمد في نهاية الجلسة' });
    expect(ok.body.fidelityCheckStatus).toBe('justified_for_secretariat');
    expect(ok.body.committeeOverrideJustification).toContain('أُعيد البند');
    expect((await j('POST', `/api/minutes/${id}/flags/${flagId}`, { action: 'revert' })).status).toBe(409);
    // a later unrelated edit keeps the justified flag, and does not re-flag it
    const again = await j('PUT', `/api/minutes/${id}/detailed`, { text: edited + '\nرفعت الجلسة.' });
    expect(again.body.fidelityCheckStatus).toBe('justified_for_secretariat');
    expect(again.body.flags).toHaveLength(1);
    expect((await j('POST', `/api/minutes/${id}/submit`)).status).toBe(200);
  });

  it('turns the status back to flagged when a new violation appears after a justification', async () => {
    const id = await lockedMinute();
    const first = (await detailed(id)).replace('تم تأجيل بند الشراكات.', 'تقرر اعتماد بند الشراكات.');
    const r = await j('PUT', `/api/minutes/${id}/detailed`, { text: first });
    await j('POST', `/api/minutes/${id}/flags/${r.body.flags[0].id}`, { action: 'justify', justification: 'مبرر رسمي مكتوب كامل' });
    const second = await j('PUT', `/api/minutes/${id}/detailed`, { text: first.replace('500 دينار', '700 دينار') });
    expect(second.body.fidelityCheckStatus).toBe('flagged_contradiction');
    // justifying the remaining one leaves nothing open
    const open = second.body.flags.find((f: any) => !f.resolution);
    const done = await j('POST', `/api/minutes/${id}/flags/${open.id}`, { action: 'justify', justification: 'مبرر ثان مكتوب كامل' });
    expect(done.body.fidelityCheckStatus).toBe('justified_for_secretariat');
    expect(done.body.committeeOverrideJustification).toContain('---');
    // and a justification on one flag while another is still open keeps the status flagged
    const id2 = await lockedMinute();
    const two = (await detailed(id2)).replace('500 دينار', '900 دينار').replace('تم تأجيل بند الشراكات.', 'تقرر اعتماد بند الشراكات.');
    const f2 = await j('PUT', `/api/minutes/${id2}/detailed`, { text: two });
    expect(f2.body.flags).toHaveLength(2);
    const part = await j('POST', `/api/minutes/${id2}/flags/${f2.body.flags[0].id}`, { action: 'justify', justification: 'مبرر لواحد فقط من اثنين' });
    expect(part.body.fidelityCheckStatus).toBe('flagged_contradiction');
  });

  it('reverting a flagged sentence that has no original removes it', async () => {
    const id = await lockedMinute();
    const r = await j('PUT', `/api/minutes/${id}/detailed`, { text: (await detailed(id)) + '\nتقرر رفض بند جديد تماما.' });
    const flag = r.body.flags[0];
    expect(flag.originalText).toBeNull();
    const rev = await j('POST', `/api/minutes/${id}/flags/${flag.id}`, { action: 'revert' });
    expect(rev.body.detailedMinuteText).not.toContain('بند جديد تماما');
  });

  it('needs key 3, the right committee and a locked transcript', async () => {
    const id = await lockedMinute();
    const text = await detailed(id);
    expect((await h.call('PUT', `/api/minutes/${id}/detailed`, { text }, viewer)).status).toBe(403);
    expect((await h.call('PUT', `/api/minutes/${id}/detailed`, { text }, outsider)).status).toBe(403);
    const early = await newMinute();
    expect((await j('PUT', `/api/minutes/${early}/detailed`, { text: 'نص' })).status).toBe(409);
    expect((await j('POST', `/api/minutes/${early}/submit`)).status).toBe(409);
    const ghost = '11111111-1111-4111-8111-111111111111';
    expect((await j('POST', `/api/minutes/${id}/flags/${ghost}`, { action: 'revert' })).status).toBe(404);
    expect((await j('POST', `/api/minutes/${id}/flags/${ghost}`, { action: 'nope' })).status).toBe(400);
    expect((await j('PUT', `/api/minutes/${ghost}/detailed`, { text }, liaison)).status).toBe(404);
  });
});

describe('step 4: the Secretariat', () => {
  let id: string;
  beforeAll(async () => {
    id = await newMinute();
    await j('POST', `/api/minutes/${id}/sources/text`, { text: TRANSCRIPT });
    await upload(h, `/api/minutes/${id}/sources/file?filename=rec.m4a&normalized16k=1`, Buffer.from('audio'), liaison);
    await j('POST', `/api/minutes/${id}/extract`);
    await j('POST', `/api/minutes/${id}/lock-transcript`);
  });

  it('receives a submitted minute with a 48-hour deadline', async () => {
    const r = await j('POST', `/api/minutes/${id}/submit`);
    expect(r.status).toBe(200);
    const left = new Date(r.body.slaDueAt).getTime() - Date.now();
    expect(left).toBeGreaterThan(47 * 3_600_000);
    expect(left).toBeLessThanOrEqual(48 * 3_600_000);
    expect((await j('GET', `/api/minutes/${id}`)).body).toMatchObject({ approvalStatus: 'submitted_to_secretariat', wizardStep: 4 });
    // frozen for the committee while it waits
    expect((await j('PUT', `/api/minutes/${id}/detailed`, { text: 'x' })).status).toBe(409);
    expect((await j('POST', `/api/minutes/${id}/submit`)).status).toBe(409);
  });

  it('shows it in the inbox, flagging overdue ones', async () => {
    const inbox = (await j('GET', '/api/secretariat/inbox', undefined, admin)).body;
    expect(inbox.minutes.find((m: any) => m.id === id)).toMatchObject({ overdue: false, hasJustification: false });
    await h.pool.query(`UPDATE meeting_minutes_pipeline SET sla_due_at = NOW() - INTERVAL '1 hour' WHERE id=$1`, [id]);
    const late = (await j('GET', '/api/secretariat/inbox', undefined, admin)).body;
    expect(late.minutes.find((m: any) => m.id === id).overdue).toBe(true);
    expect((await j('GET', '/api/secretariat/inbox', undefined, liaison)).status).toBe(403);
  });

  it('only the Secretariat with key 4 may decide', async () => {
    expect((await j('POST', `/api/minutes/${id}/approve`, {}, liaison)).status).toBe(403);
    expect((await j('POST', `/api/minutes/${id}/approve`, {}, noKey4)).status).toBe(403);
    expect((await j('POST', `/api/minutes/${id}/return`, { comments: ['ملاحظة'] }, liaison)).status).toBe(403);
    const notSec = await seedMember(h.pool, { username: 'coord', memberships: [['02', 'coordinator']], keys: [4] });
    expect(notSec).toBeTruthy();
    const cookie = await signIn(h, 'coord');
    expect((await j('POST', `/api/minutes/${id}/approve`, {}, cookie)).status).toBe(403);
  });

  it('returns a minute with comments, which reopens editing for the committee', async () => {
    expect((await j('POST', `/api/minutes/${id}/return`, { comments: [] }, admin)).status).toBe(400);
    expect((await j('POST', `/api/minutes/${id}/return`, { comments: ['أضيفوا أسماء الحضور بالتفصيل'] }, admin)).status).toBe(200);
    const v = (await j('GET', `/api/minutes/${id}`)).body;
    expect(v.approvalStatus).toBe('returned_word_comments');
    expect(v.comments[0].body).toContain('أسماء الحضور');
    expect(v.slaDueAt).toBeNull();
    expect((await j('POST', `/api/minutes/${id}/return`, { comments: ['مرة ثانية'] }, admin)).status).toBe(409);
    expect((await j('PUT', `/api/minutes/${id}/detailed`, { text: (await detailed(id)) + '\nالحضور: خمسة اعضاء.' })).status).toBe(200);
    expect((await j('POST', `/api/minutes/${id}/submit`)).status).toBe(200);
  });

  it('approves: locks the minute, freezes a version, and starts the 90-day audio countdown', async () => {
    const r = await j('POST', `/api/minutes/${id}/approve`, {}, admin);
    expect(r.body.version).toBe('v1.0');
    const v = (await j('GET', `/api/minutes/${id}`)).body;
    expect(v.approvalStatus).toBe('locked_published');
    expect(v.versions).toHaveLength(1);
    const audio = v.sources.find((s: any) => s.category === 'audio_normalized');
    const days = (new Date(audio.autoDeleteAt).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(89.9);
    expect(days).toBeLessThanOrEqual(90);
    const text = v.sources.find((s: any) => s.category === 'raw_text');
    expect(text.autoDeleteAt).toBeNull();
    expect((await j('POST', `/api/minutes/${id}/approve`, {}, admin)).status).toBe(409);
    const snap = await j('GET', `/api/minutes/${id}/versions/v1.0`);
    expect(snap.body.detailedMinuteText).toBe(v.detailedMinuteText);
    expect((await j('GET', `/api/minutes/${id}/versions/v9.9`)).status).toBe(404);
    expect(await actions()).toEqual(expect.arrayContaining(['minute.submitted', 'minute.returned', 'minute.approved']));
  });

  it('refuses to approve while a flag is open', async () => {
    const m = await lockedMinute();
    const r = await j('PUT', `/api/minutes/${m}/detailed`, { text: (await detailed(m)).replace('500 دينار', '900 دينار') });
    expect(r.body.flags).toHaveLength(1);
    await h.pool.query(`UPDATE meeting_minutes_pipeline SET approval_status='submitted_to_secretariat' WHERE id=$1`, [m]);
    const a = await j('POST', `/api/minutes/${m}/approve`, {}, admin);
    expect(a.status).toBe(409);
    expect(a.body.message).toMatch(/غير محسومة/);
  });
});

describe('approved minutes are immutable', () => {
  it('rejects edits through the API and straight through the database', async () => {
    const id = await lockedMinute();
    await j('POST', `/api/minutes/${id}/submit`);
    await j('POST', `/api/minutes/${id}/approve`, {}, admin);
    expect((await j('PUT', `/api/minutes/${id}/detailed`, { text: 'تعديل' })).status).toBe(409);
    expect((await j('POST', `/api/minutes/${id}/submit`)).status).toBe(409);
    await expect(h.pool.query(`UPDATE meeting_minutes_pipeline SET detailed_minute_text='x' WHERE id=$1`, [id])).rejects.toThrow(/locked/);
    await expect(h.pool.query(`UPDATE meeting_minutes_pipeline SET summary_minute_text='x' WHERE id=$1`, [id])).rejects.toThrow(/locked/);
    await expect(h.pool.query(`UPDATE minute_versions SET detailed_minute_text='x' WHERE pipeline_id=$1`, [id])).rejects.toThrow(/append-only/);
    await expect(h.pool.query(`DELETE FROM minute_versions WHERE pipeline_id=$1`, [id])).rejects.toThrow(/append-only/);
    await expect(h.pool.query(`DELETE FROM meeting_minutes_pipeline WHERE id=$1`, [id])).rejects.toThrow(/never deleted/);
  });
});

describe('reopening an approved minute', () => {
  let id: string;
  beforeAll(async () => {
    id = await lockedMinute();
    await j('POST', `/api/minutes/${id}/submit`);
    await j('POST', `/api/minutes/${id}/approve`, {}, admin);
  });

  it('needs key 14, the committee, a reason and a locked minute', async () => {
    const reason = { reason: 'تبيّن خطأ في المبلغ المعتمد' };
    expect((await j('POST', `/api/minutes/${id}/reopen-requests`, reason, viewer)).status).toBe(403);
    expect((await j('POST', `/api/minutes/${id}/reopen-requests`, reason, outsider)).status).toBe(403);
    expect((await j('POST', `/api/minutes/${id}/reopen-requests`, { reason: 'قصير' })).status).toBe(400);
    const draft = await lockedMinute();
    expect((await j('POST', `/api/minutes/${draft}/reopen-requests`, reason)).status).toBe(409);
  });

  it('can be rejected, leaving the minute locked, and only one request may be pending', async () => {
    const r = await j('POST', `/api/minutes/${id}/reopen-requests`, { reason: 'تبيّن خطأ في المبلغ المعتمد' });
    expect(r.status).toBe(201);
    expect((await j('POST', `/api/minutes/${id}/reopen-requests`, { reason: 'طلب ثان للمحضر نفسه' })).status).toBe(409);
    const inbox = (await j('GET', '/api/secretariat/inbox', undefined, admin)).body;
    expect(inbox.reopenRequests.find((x: any) => x.id === r.body.id)).toMatchObject({ overdue: false });
    expect((await j('POST', `/api/reopen-requests/${r.body.id}/decision`, { approve: false }, liaison)).status).toBe(403);
    expect((await j('POST', `/api/reopen-requests/${r.body.id}/decision`, { approve: 'yes' }, admin)).status).toBe(400);
    expect((await j('POST', `/api/reopen-requests/${r.body.id}/decision`, { approve: false, note: 'غير مبرر' }, admin)).status).toBe(200);
    expect((await j('POST', `/api/reopen-requests/${r.body.id}/decision`, { approve: false }, admin)).status).toBe(409);
    expect((await j('GET', `/api/minutes/${id}`)).body.approvalStatus).toBe('locked_published');
    expect((await j('POST', `/api/reopen-requests/11111111-1111-4111-8111-111111111111/decision`, { approve: true }, admin)).status).toBe(404);
  });

  it('when approved, becomes v1.1 for editing, keeps the old version, and records the reason on re-approval', async () => {
    const r = await j('POST', `/api/minutes/${id}/reopen-requests`, { reason: 'تبيّن خطأ في المبلغ المعتمد' });
    expect((await j('POST', `/api/reopen-requests/${r.body.id}/decision`, { approve: true }, admin)).status).toBe(200);
    const v = (await j('GET', `/api/minutes/${id}`)).body;
    expect(v).toMatchObject({ approvalStatus: 'draft', versionNumber: 'v1.1', wizardStep: 3, transcriptLocked: true });
    const fixed = (await detailed(id)).replace('تم تأجيل بند الشراكات.', 'تم تأجيل بند الشراكات إلى جلسة لاحقة.');
    expect((await j('PUT', `/api/minutes/${id}/detailed`, { text: fixed })).status).toBe(200);
    expect((await j('POST', `/api/minutes/${id}/submit`)).status).toBe(200);
    expect((await j('POST', `/api/minutes/${id}/approve`, {}, admin)).body.version).toBe('v1.1');
    const after = (await j('GET', `/api/minutes/${id}`)).body;
    expect(after.versions.map((x: any) => x.versionNumber)).toEqual(['v1.0', 'v1.1']);
    expect(after.versions[1].reopenReason).toContain('خطأ في المبلغ');
    expect((await j('GET', `/api/minutes/${id}/versions/v1.0`)).body.detailedMinuteText).not.toContain('إلى جلسة لاحقة');
    expect((await j('GET', `/api/minutes/${id}/versions/v1.1`)).body.detailedMinuteText).toContain('إلى جلسة لاحقة');
  });
});

describe('who can see minutes', () => {
  it('shows committee members and the Secretariat their minutes, others only with key 13', async () => {
    const id = await newMinute('02');
    expect((await j('GET', `/api/minutes/${id}`, undefined, viewer)).status).toBe(200);
    expect((await j('GET', `/api/minutes/${id}`, undefined, admin)).status).toBe(200);
    expect((await j('GET', `/api/minutes/${id}`, undefined, outsider)).status).toBe(403);
    expect((await j('GET', `/api/minutes/${id}`, undefined, observer)).status).toBe(200);
    expect((await j('PUT', `/api/minutes/${id}/transcript`, { text: 'x' }, observer)).status).toBe(403);
    expect((await j('GET', '/api/minutes/not-a-uuid')).status).toBe(400);
    expect((await j('GET', '/api/minutes/11111111-1111-4111-8111-111111111111')).status).toBe(404);
  });

  it('filters the list by access, committee and status', async () => {
    await newMinute('04', outsider);
    const mine = (await j('GET', '/api/minutes', undefined, outsider)).body;
    expect(mine.every((m: any) => m.committeeCode === '04')).toBe(true);
    expect((await j('GET', '/api/minutes?committee=02', undefined, admin)).body.every((m: any) => m.committeeCode === '02')).toBe(true);
    expect((await j('GET', '/api/minutes?status=locked_published', undefined, admin)).body.every((m: any) => m.approvalStatus === 'locked_published')).toBe(true);
    expect((await j('GET', '/api/minutes?status=nonsense', undefined, admin)).body).toEqual([]);
  });
});

describe('90-day audio retention', () => {
  it('deletes expired audio files and leaves text and unexpired audio alone', async () => {
    const id = await newMinute();
    await j('POST', `/api/minutes/${id}/sources/text`, { text: 'نص الاجتماع للاحتفاظ به' });
    await upload(h, `/api/minutes/${id}/sources/file?filename=old.m4a`, Buffer.from('old audio'), liaison);
    await upload(h, `/api/minutes/${id}/sources/file?filename=new.m4a`, Buffer.from('new audio'), liaison);
    const rows = (await h.pool.query(`SELECT id, original_filename, storage_bucket_path FROM minute_source_files WHERE pipeline_id=$1`, [id])).rows;
    const pathOf = (n: string) => join(config.storageDir, rows.find((r) => r.original_filename === n).storage_bucket_path);
    await h.pool.query(`UPDATE minute_source_files SET auto_delete_at = NOW() - INTERVAL '1 day' WHERE original_filename IN ('old.m4a', 'نص ملصوق.txt') AND pipeline_id=$1`, [id]);
    await h.pool.query(`UPDATE minute_source_files SET auto_delete_at = NOW() + INTERVAL '5 days' WHERE original_filename = 'new.m4a' AND pipeline_id=$1`, [id]);
    const svc = h.app.get(MinutesService);
    expect(await svc.purgeExpiredAudio()).toBe(1);
    expect(existsSync(pathOf('old.m4a'))).toBe(false);
    expect(existsSync(pathOf('new.m4a'))).toBe(true);
    expect(existsSync(pathOf('نص ملصوق.txt'))).toBe(true);
    expect((await h.pool.query(`SELECT deleted_at FROM minute_source_files WHERE original_filename='old.m4a' AND pipeline_id=$1`, [id])).rows[0].deleted_at).not.toBeNull();
    expect(await svc.purgeExpiredAudio()).toBe(0);
    expect(await actions()).toContain('minute.audio_purged');
    const view = (await j('GET', `/api/minutes/${id}`)).body;
    expect(view.sources.find((s: any) => s.filename === 'old.m4a').deleted).toBe(true);
    // a missing file does not break the purge
    await h.pool.query(`UPDATE minute_source_files SET auto_delete_at = NOW() - INTERVAL '1 day', deleted_at = NULL WHERE original_filename='old.m4a' AND pipeline_id=$1`, [id]);
    expect(await svc.purgeExpiredAudio()).toBe(1);
  });
});

describe('docx conversion', () => {
  it('keeps table rows as pipe-separated lines and decodes entities', async () => {
    const t = await docxToText(await makeDocx('عنوان &amp; ملاحظة', [['أ', 'ب'], ['1', '2']]));
    expect(t).toContain('عنوان & ملاحظة');
    expect(t).toContain('أ | ب');
    expect(t).toContain('1 | 2');
  });
});
