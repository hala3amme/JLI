import {
  BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import mammoth from 'mammoth';
import { extname } from 'path';
import { COMMITTEES } from '@jli/shared';
import { AuditService } from '../audit/audit.service';
import { Ctx } from '../common/context';
import { Db, DbService } from '../db/db';
import {
  aiJobs, fidelityFlags, meetings, minuteComments, minuteGenerated, minuteReopenRequests, minuteSourceFiles,
  minuteVersions, minutesPipeline,
} from '../db/schema';
import { AI_PROVIDER, AiProvider, summarize } from './ai/ai.provider';
import { extractDecisions } from './decisions';
import { runFidelityGuard } from './fidelity';
import { STORAGE, Storage } from '../storage/storage.service';
import { config } from '../config';

const AUDIO = new Set(['.mp3', '.m4a', '.wav', '.opus', '.ogg', '.aac', '.amr', '.3gp', '.wma', '.flac', '.webm']);
const VIDEO = new Set(['.mp4', '.mov', '.mkv', '.avi', '.m4v']);
const EDITABLE = ['draft', 'returned_word_comments'];
const HOURS_48 = 48 * 3_600_000;
const DAYS_90 = 90 * 86_400_000;

type Pipeline = typeof minutesPipeline.$inferSelect;

@Injectable()
export class MinutesService {
  constructor(
    private readonly dbs: DbService,
    private readonly audit: AuditService,
    @Inject(AI_PROVIDER) private readonly ai: AiProvider,
    @Inject(STORAGE) private readonly storage: Storage,
  ) {}

  // ---------- access ----------
  private need(ctx: Ctx, key: number) {
    if (!ctx.effective.permissions.includes(key)) throw new ForbiddenException('لا تملك الصلاحية المطلوبة لهذا الإجراء');
  }
  private inCommittee(ctx: Ctx, code: string) {
    return ctx.effective.memberships.some((m) => m.committeeCode === code);
  }
  private canView(ctx: Ctx, code: string) {
    return ctx.effective.isSecretariat || this.inCommittee(ctx, code) || ctx.effective.permissions.includes(13);
  }
  private needCommittee(ctx: Ctx, code: string) {
    if (!this.inCommittee(ctx, code)) throw new ForbiddenException('هذا المحضر يخص لجنة ليست لجنتك');
  }

  private async load(id: string, db: Db = this.dbs.db): Promise<Pipeline> {
    const [p] = await db.select().from(minutesPipeline).where(eq(minutesPipeline.id, id));
    if (!p) throw new NotFoundException('المحضر غير موجود');
    return p;
  }
  /** The partner committee of a joint meeting sees the joint minute too (it is archived in both logs). */
  private async jointPartner(ctx: Ctx, meetingRef: string) {
    const r = await this.dbs.pool.query(
      `SELECT j.partner_committee FROM meetings m JOIN joint_meeting_requests j ON j.id = m.joint_request_id WHERE m.meeting_ref = $1`, [meetingRef]);
    return !!r.rowCount && this.inCommittee(ctx, r.rows[0].partner_committee);
  }
  private async loadForView(ctx: Ctx, id: string) {
    const p = await this.load(id);
    if (!this.canView(ctx, p.entityCode) && !(await this.jointPartner(ctx, p.meetingRef))) throw new ForbiddenException('لا تملك صلاحية الاطلاع على هذا المحضر');
    return p;
  }
  private async loadForWrite(ctx: Ctx, id: string, key: number, db: Db = this.dbs.db) {
    const p = await this.load(id, db);
    this.need(ctx, key);
    this.needCommittee(ctx, p.entityCode);
    if (!EDITABLE.includes(p.approvalStatus)) throw new ConflictException('المحضر مقفل أو بانتظار أمانة السر ولا يمكن تعديله');
    return p;
  }

  private async job(pipelineId: string, agent: number, work: () => Promise<void>) {
    const [j] = await this.dbs.db.insert(aiJobs).values({ pipelineId, agent, provider: this.ai.name }).returning({ id: aiJobs.id });
    try {
      await work();
      await this.dbs.db.update(aiJobs).set({ status: 'done', finishedAt: new Date() }).where(eq(aiJobs.id, j.id));
    } catch (e) {
      await this.dbs.db.update(aiJobs).set({ status: 'failed', error: String((e as Error).message), finishedAt: new Date() }).where(eq(aiJobs.id, j.id));
      throw e;
    }
  }

  // ---------- step 1: create and add sources ----------
  async create(ctx: Ctx, input: { committeeCode: string; title: string; meetingDate: string }) {
    this.need(ctx, 1);
    this.needCommittee(ctx, input.committeeCode);
    const committee = COMMITTEES.find((c) => c.code === input.committeeCode)!;
    if (committee.suspended) throw new ConflictException('اللجنة موقوفة حالياً (قراءة فقط)');
    return this.dbs.tx(async (tx) => {
      const day = input.meetingDate.replaceAll('-', '');
      const prefix = `M${input.committeeCode}-${day}-`;
      const [{ n }] = await tx.select({ n: sql<number>`COUNT(*)::int` }).from(meetings).where(sql`${meetings.meetingRef} LIKE ${prefix + '%'}`);
      const ref = `${prefix}${n + 1}`;
      await tx.insert(meetings).values({ meetingRef: ref, committeeCode: input.committeeCode, title: input.title, meetingDate: input.meetingDate, createdBy: ctx.actor.id });
      const [p] = await tx.insert(minutesPipeline).values({ meetingRef: ref, entityCode: input.committeeCode }).returning({ id: minutesPipeline.id });
      await this.audit.log({ actorId: ctx.actor.id, action: 'minute.created', target: `minute:${p.id}`, details: { meetingRef: ref, title: input.title }, ctx }, tx);
      return { id: p.id, meetingRef: ref };
    });
  }

  async addText(ctx: Ctx, id: string, text: string) {
    const p = await this.loadForWrite(ctx, id, 1);
    if (p.transcriptLocked) throw new ConflictException('الترانسكريبت مقفل');
    const path = await this.storage.put(Buffer.from(text, 'utf8'), '.txt');
    return this.insertSource(ctx, p, 'doc_text_pane', 'نص ملصوق.txt', 'raw_text', path, {});
  }

  async addFile(ctx: Ctx, id: string, filename: string, buf: Buffer, flags: { videoStripped?: boolean; normalized16k?: boolean }) {
    const p = await this.loadForWrite(ctx, id, 1);
    if (p.transcriptLocked) throw new ConflictException('الترانسكريبت مقفل');
    const ext = extname(filename).toLowerCase();
    if (VIDEO.has(ext)) throw new BadRequestException('لا يُقبل الفيديو أبداً: يُستخلص الصوت في المتصفح قبل الرفع ويُحذف الفيديو');
    if (!buf.length) throw new BadRequestException('الملف فارغ');
    let pane: 'audio_pane' | 'doc_text_pane';
    let category: string;
    if (AUDIO.has(ext)) { pane = 'audio_pane'; category = flags.videoStripped ? 'video_audio_extracted' : 'audio_normalized'; }
    else if (ext === '.pdf') { pane = 'doc_text_pane'; category = 'pdf_text'; }
    else if (ext === '.docx') { pane = 'doc_text_pane'; category = 'docx'; }
    else if (ext === '.txt') { pane = 'doc_text_pane'; category = 'raw_text'; }
    else throw new BadRequestException('نوع الملف غير مدعوم (صوت، PDF، Word، أو نص)');
    if (buf.length > config.maxUploadBytes) throw new BadRequestException('الملف أكبر من الحد المسموح');
    const path = await this.storage.put(buf, ext);
    return this.insertSource(ctx, p, pane, filename, category, path, flags);
  }

  private async insertSource(ctx: Ctx, p: Pipeline, pane: string, filename: string, category: string, path: string, flags: { videoStripped?: boolean; normalized16k?: boolean }) {
    return this.dbs.tx(async (tx) => {
      const [f] = await tx.insert(minuteSourceFiles).values({
        pipelineId: p.id, paneType: pane, originalFilename: filename, fileCategory: category, storageBucketPath: path,
        videoTrackStripped: !!flags.videoStripped, audioNormalized16khz: !!flags.normalized16k,
      }).returning({ id: minuteSourceFiles.id });
      await this.audit.log({ actorId: ctx.actor.id, action: 'minute.source_added', target: `minute:${p.id}`, details: { filename, category }, ctx }, tx);
      return { id: f.id, category };
    });
  }

  // ---------- step 1 -> 2: extract text ----------
  async extract(ctx: Ctx, id: string) {
    const p = await this.loadForWrite(ctx, id, 1);
    if (p.transcriptLocked) throw new ConflictException('الترانسكريبت مقفل');
    const sources = await this.dbs.db.select().from(minuteSourceFiles)
      .where(and(eq(minuteSourceFiles.pipelineId, id), isNull(minuteSourceFiles.deletedAt))).orderBy(asc(minuteSourceFiles.createdAt));
    if (!sources.length) throw new BadRequestException('أضف تسجيلاً صوتياً أو مستنداً أو نصاً أولاً');
    const parts: string[] = [];
    await this.job(id, 1, async () => {
      for (const s of sources) {
        const buf = await this.storage.get(s.storageBucketPath);
        let text: string;
        if (s.paneType === 'audio_pane') text = await this.ai.transcribe(buf, s.originalFilename);
        else if (s.fileCategory === 'pdf_text') text = await this.ai.extractPdf(buf, s.originalFilename);
        else if (s.fileCategory === 'docx') text = await docxToText(buf);
        else text = buf.toString('utf8');
        parts.push(sources.length > 1 ? `--- ${s.originalFilename} ---\n${text.trim()}` : text.trim());
      }
    });
    const raw = parts.join('\n\n');
    await this.dbs.tx(async (tx) => {
      await tx.update(minutesPipeline).set({ rawTranscript: raw, purifiedTranscript: null, wizardStep: 2 }).where(eq(minutesPipeline.id, id));
      await this.audit.log({ actorId: ctx.actor.id, action: 'minute.extracted', target: `minute:${id}`, details: { sources: sources.length, provider: this.ai.name }, ctx }, tx);
    });
    return { rawTranscript: raw };
  }

  // ---------- step 2: clean and lock the transcript ----------
  async purify(ctx: Ctx, id: string) {
    const p = await this.loadForWrite(ctx, id, 1);
    if (p.transcriptLocked) throw new ConflictException('الترانسكريبت مقفل');
    if (!p.rawTranscript) throw new BadRequestException('لا يوجد نص لتنقيته، استخرج النص أولاً');
    let result!: { text: string; uncertain: string[] };
    await this.job(id, 1, async () => { result = await this.ai.purify(p.rawTranscript!); });
    await this.dbs.tx(async (tx) => {
      await tx.update(minutesPipeline).set({ purifiedTranscript: result.text }).where(eq(minutesPipeline.id, id));
      await this.audit.log({ actorId: ctx.actor.id, action: 'minute.purified', target: `minute:${id}`, ctx }, tx);
    });
    return { purifiedTranscript: result.text, uncertain: result.uncertain };
  }

  async saveTranscript(ctx: Ctx, id: string, text: string) {
    const p = await this.loadForWrite(ctx, id, 1);
    if (p.transcriptLocked) throw new ConflictException('الترانسكريبت مقفل');
    if (p.wizardStep < 2) throw new BadRequestException('استخرج النص أولاً');
    await this.dbs.tx(async (tx) => {
      await tx.update(minutesPipeline).set({ purifiedTranscript: text }).where(eq(minutesPipeline.id, id));
      await this.audit.log({ actorId: ctx.actor.id, action: 'minute.transcript_edited', target: `minute:${id}`, ctx }, tx);
    });
    return { ok: true };
  }

  /** Locks the transcript as the immutable reference and drafts the detailed minute from it. */
  async lockTranscript(ctx: Ctx, id: string) {
    const p = await this.loadForWrite(ctx, id, 1);
    if (p.transcriptLocked) throw new ConflictException('الترانسكريبت مقفل مسبقاً');
    const transcript = p.purifiedTranscript ?? p.rawTranscript;
    if (!transcript) throw new BadRequestException('لا يوجد نص لقفله');
    const [m] = await this.dbs.db.select().from(meetings).where(eq(meetings.meetingRef, p.meetingRef));
    const committeeName = COMMITTEES.find((c) => c.code === p.entityCode)!.nameAr;
    let draft!: Awaited<ReturnType<AiProvider['generateMinute']>>;
    await this.job(id, 2, async () => {
      draft = await this.ai.generateMinute(transcript, { committeeName, title: m.title, date: String(m.meetingDate) });
    });
    await this.dbs.tx(async (tx) => {
      await tx.update(minutesPipeline).set({
        purifiedTranscript: transcript, transcriptLocked: true, transcriptLockedAt: new Date(), transcriptLockedBy: ctx.actor.id,
        detailedMinuteText: draft.detailed, summaryMinuteText: summarize(draft.detailed), summarySyncedAt: new Date(),
        fidelityCheckStatus: 'passed_stylistic', wizardStep: 3,
      }).where(eq(minutesPipeline.id, id));
      await tx.insert(minuteGenerated).values({ pipelineId: id, detailedText: draft.detailed, decisionsJson: draft.decisions, provider: this.ai.name })
        .onConflictDoUpdate({ target: minuteGenerated.pipelineId, set: { detailedText: draft.detailed, decisionsJson: draft.decisions, provider: this.ai.name, generatedAt: new Date() } });
      await this.audit.log({ actorId: ctx.actor.id, action: 'minute.transcript_locked', target: `minute:${id}`, details: { provider: this.ai.name }, ctx }, tx);
    });
    return this.view(ctx, id);
  }

  // ---------- step 3: edit with the Fidelity Guard ----------
  async saveDetailed(ctx: Ctx, id: string, text: string) {
    const p = await this.loadForWrite(ctx, id, 3);
    if (!p.transcriptLocked) throw new ConflictException('اقفل الترانسكريبت أولاً');
    await this.dbs.tx(async (tx) => {
      await this.applyDetailed(tx, p, text);
      await this.audit.log({ actorId: ctx.actor.id, action: 'minute.detailed_saved', target: `minute:${id}`, ctx }, tx);
    });
    return this.view(ctx, id);
  }

  /** Stores new minute text, re-runs the guard, keeps justified flags that still apply, and re-syncs the summary. */
  private async applyDetailed(tx: Db, p: Pipeline, text: string) {
    const [base] = await tx.select().from(minuteGenerated).where(eq(minuteGenerated.pipelineId, p.id));
    const found = runFidelityGuard(p.purifiedTranscript ?? '', base.detailedText, text);
    const existing = await tx.select().from(fidelityFlags).where(eq(fidelityFlags.pipelineId, p.id));
    const justified = existing.filter((f) => f.resolution === 'justified');
    const keep = new Set<string>();
    const fresh = found.filter((f) => {
      const j = justified.find((x) => x.editedText === f.editedText && x.category === f.category);
      if (j) keep.add(j.id);
      return !j;
    });
    // flags that no longer apply (reverted, reworded away) are dropped; justified ones that still apply stay
    const drop = existing.filter((f) => !keep.has(f.id)).map((f) => f.id);
    if (drop.length) await tx.delete(fidelityFlags).where(inArray(fidelityFlags.id, drop));
    if (fresh.length) {
      await tx.insert(fidelityFlags).values(fresh.map((f) => ({ pipelineId: p.id, category: f.category, originalText: f.originalText, editedText: f.editedText, detail: f.detail })));
    }
    const status = fresh.length ? 'flagged_contradiction' : keep.size ? 'justified_for_secretariat' : 'passed_stylistic';
    await tx.update(minutesPipeline).set({
      detailedMinuteText: text,
      summaryMinuteText: summarize(text),
      summarySyncedAt: new Date(),
      fidelityCheckStatus: status,
      fidelityMismatchDetails: fresh.length ? fresh.map((f) => f.detail).join('\n') : null,
    }).where(eq(minutesPipeline.id, p.id));
  }

  async resolveFlag(ctx: Ctx, id: string, flagId: string, body: { action: 'revert' } | { action: 'justify'; justification: string }) {
    const p = await this.loadForWrite(ctx, id, 3);
    const [flag] = await this.dbs.db.select().from(fidelityFlags).where(and(eq(fidelityFlags.id, flagId), eq(fidelityFlags.pipelineId, id)));
    if (!flag) throw new NotFoundException('التنبيه غير موجود');
    if (flag.resolution) throw new ConflictException('تم البتّ في هذا التنبيه مسبقاً');
    await this.dbs.tx(async (tx) => {
      if (body.action === 'revert') {
        const current = p.detailedMinuteText ?? '';
        const restored = current.includes(flag.editedText)
          ? current.replace(flag.editedText, flag.originalText ?? '').replace(/\n{2,}/g, '\n')
          : current;
        await this.applyDetailed(tx, p, restored);
      } else {
        await tx.update(fidelityFlags).set({ resolution: 'justified', justification: body.justification, resolvedAt: new Date(), resolvedBy: ctx.actor.id }).where(eq(fidelityFlags.id, flagId));
        const [{ open }] = await tx.select({ open: sql<number>`COUNT(*)::int` }).from(fidelityFlags).where(and(eq(fidelityFlags.pipelineId, id), isNull(fidelityFlags.resolution)));
        const all = await tx.select({ j: fidelityFlags.justification }).from(fidelityFlags).where(and(eq(fidelityFlags.pipelineId, id), eq(fidelityFlags.resolution, 'justified')));
        await tx.update(minutesPipeline).set({
          fidelityCheckStatus: open ? 'flagged_contradiction' : 'justified_for_secretariat',
          committeeOverrideJustification: all.map((x) => x.j).join('\n---\n'),
        }).where(eq(minutesPipeline.id, id));
      }
      await this.audit.log({ actorId: ctx.actor.id, action: 'minute.flag_resolved', target: `minute:${id}`, details: { flagId, action: body.action, category: flag.category }, ctx }, tx);
    });
    return this.view(ctx, id);
  }

  // ---------- step 4: submit, return, approve ----------
  async submit(ctx: Ctx, id: string) {
    const p = await this.loadForWrite(ctx, id, 3);
    if (!p.transcriptLocked || !p.detailedMinuteText) throw new ConflictException('أكمل خطوات المحضر قبل الرفع');
    if (p.fidelityCheckStatus === 'flagged_contradiction') throw new ConflictException('توجد تعديلات مخالفة للأصل: استعد النص الأصلي أو أرفق مبرراً رسمياً');
    const joint = await this.dbs.pool.query(
      `SELECT j.partner_review FROM meetings m JOIN joint_meeting_requests j ON j.id = m.joint_request_id WHERE m.meeting_ref = $1`, [p.meetingRef]);
    if (joint.rowCount && !['approved', 'escalated'].includes(joint.rows[0].partner_review)) {
      throw new ConflictException('المحضر المشترك يحتاج اعتماد اللجنة الشريكة أو رفع الخلاف لأمانة السر أولاً');
    }
    const due = new Date(Date.now() + HOURS_48);
    await this.dbs.tx(async (tx) => {
      await tx.update(minutesPipeline).set({ approvalStatus: 'submitted_to_secretariat', slaDueAt: due, wizardStep: 4 }).where(eq(minutesPipeline.id, id));
      await this.audit.log({ actorId: ctx.actor.id, action: 'minute.submitted', target: `minute:${id}`, details: { slaDueAt: due.toISOString() }, ctx }, tx);
    });
    return { slaDueAt: due };
  }

  private async loadSubmitted(ctx: Ctx, id: string) {
    this.need(ctx, 4);
    if (!ctx.effective.isSecretariat) throw new ForbiddenException('هذا الإجراء لأمانة السر فقط');
    const p = await this.load(id);
    if (p.approvalStatus !== 'submitted_to_secretariat') throw new ConflictException('المحضر ليس بانتظار أمانة السر');
    return p;
  }

  async returnWithComments(ctx: Ctx, id: string, comments: string[]) {
    const p = await this.loadSubmitted(ctx, id);
    await this.dbs.tx(async (tx) => {
      await tx.insert(minuteComments).values(comments.map((body) => ({ pipelineId: id, authorId: ctx.actor.id, body, versionNumber: p.versionNumber })));
      await tx.update(minutesPipeline).set({ approvalStatus: 'returned_word_comments', slaDueAt: null, wizardStep: 3 }).where(eq(minutesPipeline.id, id));
      await this.audit.log({ actorId: ctx.actor.id, action: 'minute.returned', target: `minute:${id}`, details: { comments: comments.length }, ctx }, tx);
    });
    return { ok: true };
  }

  async approve(ctx: Ctx, id: string) {
    const p = await this.loadSubmitted(ctx, id);
    if (p.fidelityCheckStatus === 'flagged_contradiction') throw new ConflictException('توجد تنبيهات غير محسومة');
    const now = new Date();
    await this.dbs.tx(async (tx) => {
      const [reopen] = await tx.select().from(minuteReopenRequests).where(and(eq(minuteReopenRequests.pipelineId, id), eq(minuteReopenRequests.status, 'approved'))).orderBy(desc(minuteReopenRequests.decidedAt)).limit(1);
      await tx.update(minutesPipeline).set({ approvalStatus: 'locked_published', lockedBySecretariat: ctx.actor.id, lockedAt: now, slaDueAt: null }).where(eq(minutesPipeline.id, id));
      await tx.insert(minuteVersions).values({
        pipelineId: id, versionNumber: p.versionNumber, detailedMinuteText: p.detailedMinuteText!, summaryMinuteText: p.summaryMinuteText!,
        fidelityCheckStatus: p.fidelityCheckStatus, committeeOverrideJustification: p.committeeOverrideJustification, lockedBy: ctx.actor.id,
        lockedAt: now, reopenReason: p.versionNumber === 'v1.0' ? null : reopen?.reason ?? null,
      });
      // decisions of the new version replace those of the previous one (Say-Do ratio counts approved only)
      await tx.execute(sql`UPDATE decisions SET superseded_at = NOW() WHERE pipeline_id = ${id} AND superseded_at IS NULL`);
      for (const d of extractDecisions(p.detailedMinuteText!)) {
        await tx.execute(sql`INSERT INTO decisions (pipeline_id, committee_code, version_number, text, status) VALUES (${id}, ${p.entityCode}, ${p.versionNumber}, ${d.text}, ${d.status})`);
      }
      // audio is deleted 90 days after the final lock (spec section 1.5)
      await tx.update(minuteSourceFiles).set({ autoDeleteAt: new Date(now.getTime() + DAYS_90) })
        .where(and(eq(minuteSourceFiles.pipelineId, id), eq(minuteSourceFiles.paneType, 'audio_pane'), isNull(minuteSourceFiles.deletedAt)));
      await this.audit.log({ actorId: ctx.actor.id, action: 'minute.approved', target: `minute:${id}`, details: { version: p.versionNumber }, ctx }, tx);
    });
    return { version: p.versionNumber };
  }

  // ---------- reopening ----------
  async requestReopen(ctx: Ctx, id: string, reason: string) {
    this.need(ctx, 14);
    const p = await this.load(id);
    this.needCommittee(ctx, p.entityCode);
    if (p.approvalStatus !== 'locked_published') throw new ConflictException('المحضر غير مقفل');
    const [open] = await this.dbs.db.select({ id: minuteReopenRequests.id }).from(minuteReopenRequests).where(and(eq(minuteReopenRequests.pipelineId, id), eq(minuteReopenRequests.status, 'pending')));
    if (open) throw new ConflictException('يوجد طلب إعادة فتح معلّق لهذا المحضر');
    return this.dbs.tx(async (tx) => {
      const [r] = await tx.insert(minuteReopenRequests).values({ pipelineId: id, requestedBy: ctx.actor.id, reason, slaDueAt: new Date(Date.now() + HOURS_48) }).returning({ id: minuteReopenRequests.id });
      await this.audit.log({ actorId: ctx.actor.id, action: 'minute.reopen_requested', target: `minute:${id}`, details: { reason }, ctx }, tx);
      return { id: r.id };
    });
  }

  async decideReopen(ctx: Ctx, requestId: string, approve: boolean, note?: string) {
    this.need(ctx, 4);
    if (!ctx.effective.isSecretariat) throw new ForbiddenException('هذا الإجراء لأمانة السر فقط');
    const [r] = await this.dbs.db.select().from(minuteReopenRequests).where(eq(minuteReopenRequests.id, requestId));
    if (!r) throw new NotFoundException('الطلب غير موجود');
    if (r.status !== 'pending') throw new ConflictException('تم البتّ في الطلب مسبقاً');
    const p = await this.load(r.pipelineId);
    await this.dbs.tx(async (tx) => {
      await tx.update(minuteReopenRequests).set({ status: approve ? 'approved' : 'rejected', decidedBy: ctx.actor.id, decidedAt: new Date(), decisionNote: note ?? null }).where(eq(minuteReopenRequests.id, requestId));
      if (approve) {
        const [maj, min] = p.versionNumber.slice(1).split('.').map(Number);
        await tx.update(minutesPipeline).set({ approvalStatus: 'draft', versionNumber: `v${maj}.${min + 1}`, wizardStep: 3, lockedAt: null, lockedBySecretariat: null }).where(eq(minutesPipeline.id, p.id));
      }
      await this.audit.log({ actorId: ctx.actor.id, action: approve ? 'minute.reopen_approved' : 'minute.reopen_rejected', target: `minute:${p.id}`, details: { requestId, note: note ?? null }, ctx }, tx);
    });
    return { ok: true };
  }

  // ---------- reading ----------
  async list(ctx: Ctx, committee?: string, status?: string) {
    const rows = await this.dbs.db.select({ p: minutesPipeline, m: meetings }).from(minutesPipeline)
      .innerJoin(meetings, eq(meetings.meetingRef, minutesPipeline.meetingRef)).orderBy(desc(meetings.createdAt));
    const partnerRefs = new Set(
      (await this.dbs.pool.query(`SELECT m.meeting_ref FROM meetings m JOIN joint_meeting_requests j ON j.id = m.joint_request_id WHERE j.partner_committee = ANY($1)`, [ctx.effective.memberships.map((x) => x.committeeCode)])).rows.map((r) => r.meeting_ref));
    return rows
      .filter(({ p }) => (this.canView(ctx, p.entityCode) || partnerRefs.has(p.meetingRef)) && (!committee || p.entityCode === committee) && (!status || p.approvalStatus === status))
      .map(({ p, m }) => ({ id: p.id, meetingRef: p.meetingRef, committeeCode: p.entityCode, title: m.title, meetingDate: m.meetingDate, wizardStep: p.wizardStep, approvalStatus: p.approvalStatus, versionNumber: p.versionNumber, fidelityCheckStatus: p.fidelityCheckStatus, slaDueAt: p.slaDueAt }));
  }

  async view(ctx: Ctx, id: string) {
    const p = await this.loadForView(ctx, id);
    const [m] = await this.dbs.db.select().from(meetings).where(eq(meetings.meetingRef, p.meetingRef));
    const sources = await this.dbs.db.select().from(minuteSourceFiles).where(eq(minuteSourceFiles.pipelineId, id)).orderBy(asc(minuteSourceFiles.createdAt));
    const flags = await this.dbs.db.select().from(fidelityFlags).where(eq(fidelityFlags.pipelineId, id)).orderBy(asc(fidelityFlags.createdAt));
    const comments = await this.dbs.db.select().from(minuteComments).where(eq(minuteComments.pipelineId, id)).orderBy(asc(minuteComments.createdAt));
    const versions = await this.dbs.db.select({ versionNumber: minuteVersions.versionNumber, lockedAt: minuteVersions.lockedAt, reopenReason: minuteVersions.reopenReason }).from(minuteVersions).where(eq(minuteVersions.pipelineId, id)).orderBy(asc(minuteVersions.lockedAt));
    const reopen = await this.dbs.db.select().from(minuteReopenRequests).where(eq(minuteReopenRequests.pipelineId, id)).orderBy(desc(minuteReopenRequests.createdAt));
    return {
      id: p.id, meetingRef: p.meetingRef, committeeCode: p.entityCode, title: m.title, meetingDate: m.meetingDate,
      wizardStep: p.wizardStep, approvalStatus: p.approvalStatus, versionNumber: p.versionNumber, slaDueAt: p.slaDueAt,
      rawTranscript: p.rawTranscript, purifiedTranscript: p.purifiedTranscript, transcriptLocked: p.transcriptLocked,
      detailedMinuteText: p.detailedMinuteText, summaryMinuteText: p.summaryMinuteText,
      fidelityCheckStatus: p.fidelityCheckStatus, committeeOverrideJustification: p.committeeOverrideJustification,
      aiProvider: this.ai.name,
      sources: sources.map((s) => ({ id: s.id, filename: s.originalFilename, category: s.fileCategory, pane: s.paneType, autoDeleteAt: s.autoDeleteAt, deleted: !!s.deletedAt })),
      flags: flags.map((f) => ({ id: f.id, category: f.category, originalText: f.originalText, editedText: f.editedText, detail: f.detail, resolution: f.resolution, justification: f.justification })),
      comments: comments.map((c) => ({ id: c.id, body: c.body, versionNumber: c.versionNumber, createdAt: c.createdAt })),
      versions, reopenRequests: reopen.map((r) => ({ id: r.id, reason: r.reason, status: r.status, slaDueAt: r.slaDueAt, decisionNote: r.decisionNote })),
    };
  }

  async version(ctx: Ctx, id: string, versionNumber: string) {
    await this.loadForView(ctx, id);
    const [v] = await this.dbs.db.select().from(minuteVersions).where(and(eq(minuteVersions.pipelineId, id), eq(minuteVersions.versionNumber, versionNumber)));
    if (!v) throw new NotFoundException('النسخة غير موجودة');
    return v;
  }

  /** The Secretariat's unified approval inbox: submitted minutes and reopen requests, oldest deadline first. */
  async inbox(ctx: Ctx) {
    if (!ctx.effective.isSecretariat) throw new ForbiddenException('هذا الإجراء لأمانة السر فقط');
    const now = Date.now();
    const rows = await this.dbs.db.select({ p: minutesPipeline, m: meetings }).from(minutesPipeline)
      .innerJoin(meetings, eq(meetings.meetingRef, minutesPipeline.meetingRef))
      .where(eq(minutesPipeline.approvalStatus, 'submitted_to_secretariat')).orderBy(asc(minutesPipeline.slaDueAt));
    const reopen = await this.dbs.db.select({ r: minuteReopenRequests, p: minutesPipeline, m: meetings }).from(minuteReopenRequests)
      .innerJoin(minutesPipeline, eq(minutesPipeline.id, minuteReopenRequests.pipelineId))
      .innerJoin(meetings, eq(meetings.meetingRef, minutesPipeline.meetingRef))
      .where(eq(minuteReopenRequests.status, 'pending')).orderBy(asc(minuteReopenRequests.slaDueAt));
    return {
      minutes: rows.map(({ p, m }) => ({ id: p.id, meetingRef: p.meetingRef, committeeCode: p.entityCode, title: m.title, versionNumber: p.versionNumber, slaDueAt: p.slaDueAt, overdue: !!p.slaDueAt && p.slaDueAt.getTime() < now, hasJustification: p.fidelityCheckStatus === 'justified_for_secretariat', committeeOverrideJustification: p.committeeOverrideJustification })),
      reopenRequests: reopen.map(({ r, p, m }) => ({ id: r.id, pipelineId: p.id, title: m.title, reason: r.reason, slaDueAt: r.slaDueAt, overdue: r.slaDueAt.getTime() < now })),
    };
  }

  // ---------- retention ----------
  /** Deletes audio files whose 90 days have passed. Returns how many were removed. */
  async purgeExpiredAudio(now = new Date()): Promise<number> {
    const due = await this.dbs.db.select().from(minuteSourceFiles)
      .where(and(eq(minuteSourceFiles.paneType, 'audio_pane'), isNull(minuteSourceFiles.deletedAt), sql`${minuteSourceFiles.autoDeleteAt} <= ${now.toISOString()}`));
    for (const f of due) {
      await this.storage.remove(f.storageBucketPath);
      await this.dbs.db.update(minuteSourceFiles).set({ deletedAt: now }).where(eq(minuteSourceFiles.id, f.id));
    }
    if (due.length) await this.audit.log({ actorId: await this.audit.systemActorId(), action: 'minute.audio_purged', details: { count: due.length, files: due.map((d) => d.id) } });
    return due.length;
  }
}

/** Word to text; tables become pipe rows so attendance lists and task tables keep their structure. */
export async function docxToText(buf: Buffer): Promise<string> {
  const { value: html } = await mammoth.convertToHtml({ buffer: buf });
  const asRows = html.replace(/<tr[^>]*>([\s\S]*?)<\/tr>/g, (_m, row: string) =>
    `\n${[...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => c[1].replace(/<[^>]+>/g, '').trim()).join(' | ')}\n`);
  return asRows
    .replace(/<\/(p|h\d|li|table)>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
