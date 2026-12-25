'use strict';

const { EventEmitter } = require('node:events');
const { TRACK_DEFAULTS } = require('./config');
const { cleanNovelText, countNetChars, extractJsonBlock, runQualityGates } = require('./qa');

class DualTrackPipeline extends EventEmitter {
  constructor(db, llmRouter) {
    super();
    this.db = db;
    this.llm = llmRouter;
    this.cancelledJobs = new Set();
    this.activePromises = new Map();
  }

  _emitJob(jobId, event, payload) {
    this.emit(`job:${jobId}`, { event, data: payload });
  }

  _logJob(jobId, message, level = 'info', progressPatch = null) {
    const patch = { appendLog: message, logLevel: level };
    if (progressPatch) patch.progress = progressPatch;
    const job = this.db.updateJob(jobId, patch);
    this._emitJob(jobId, 'log', { ts: new Date().toISOString(), level, message, progress: job.progress });
    if (progressPatch) {
      this._emitJob(jobId, 'progress', job.progress);
    }
    return job;
  }

  cancelJob(jobId) {
    const job = this.db.getJob(jobId);
    if (!job) return null;
    this.cancelledJobs.add(jobId);
    if (job.status === 'queued' || job.status === 'running') {
      const updated = this.db.updateJob(jobId, {
        status: 'cancelled',
        appendLog: '收到取消指令，任务已停止',
        logLevel: 'warn'
      });
      this._emitJob(jobId, 'done', updated);
      return updated;
    }
    return job;
  }

  _getTrackConfig(book) {
    const settings = this.db.getSettings();
    return settings.tracks[book.track] || TRACK_DEFAULTS[book.track] || TRACK_DEFAULTS.qimao_auto;
  }

  _selectRelevantEntities(bookId, beatObj, worldState) {
    const all = this.db.listEntities(bookId);
    if (all.length <= 8) return all;
    const castNames = new Set(Array.isArray(beatObj?.cast) ? beatObj.cast : []);
    const beatText = JSON.stringify(beatObj || {});
    const activeChars = Object.keys((worldState && worldState.characters) || {});
    activeChars.forEach((n) => castNames.add(n));
    const matched = all.filter((e) => {
      if (e.kind === 'world' || e.kind === 'cheat') return true;
      if (castNames.has(e.name)) return true;
      if (beatText.includes(e.name)) return true;
      return (e.aliases || []).some((a) => a && beatText.includes(a));
    });
    return matched.length > 0 ? matched.slice(0, 10) : all.slice(0, 8);
  }

  _buildBookSystemPrompt(book, trackCfg, entities, worldState, recentChapters, arcType = 'normal') {
    const entityBlocks = entities
      .map((e) => `- [${e.kind}] ${e.name}（别名：${(e.aliases || []).join('/') || '无'}）：${JSON.stringify(e.profile || {})} ${e.content}`)
      .join('\n');
    const summaryBlocks = recentChapters
      .slice(-3)
      .map((c) => `第${c.chapterNo}章《${c.title}》摘要：${c.summary || c.contentClean.slice(0, 160)}`)
      .join('\n');

    const endingLockNotice =
      arcType === 'ending_arc'
        ? `\n【⚠️ 18万字收尾锁已激活】本书已进入完本收束阶段！本章节必须推进主线终局清算，主动回收以下未解伏笔：${JSON.stringify((worldState && worldState.foreshadowing) || [])}，禁止再开新地图或无关支线，确保 20~23 万字完整圆满大结局。`
        : '';

    const fanqieNotice =
      book.track === 'fanqie_boutique'
        ? `\n【番茄精品与TTS听书要求】严禁 AI 高频套话（每千字≤1次）；少用生僻字与括号内心戏；长对话务必带清晰动作或说话人标识；严格贴合作者样章笔风：${book.styleSample || '克制自然、细节有画面感'}`
        : `\n【七猫全勤快节奏要求】前300字立刻给冲突与钩子，短段落（每段≤100字），爽点兑现干脆，章尾留强悬念。`;

    const forbiddenLine =
      book.forbiddenWords && book.forbiddenWords.length > 0
        ? `\n【本书禁用词（严禁出现）】${book.forbiddenWords.join('、')}`
        : '';

    return [
      `你是专业中文网文执笔专家，正在创作《${book.title}》（题材：${book.genre}，平台：${book.platform}）。`,
      `核心卖点：${book.premise || book.synopsis || '强冲突成长逆袭'}`,
      `笔风要求：${trackCfg.defaultStyleGuide}`,
      fanqieNotice,
      endingLockNotice,
      forbiddenLine,
      '硬性输出格式：直接输出纯小说正文，禁止输出 Markdown 标题（#）、加粗（**）、分割线（---）或任何解释性前缀后缀；每段中文首行缩进两格。',
      '',
      `=== 出场人物与关键设定（共 ${entities.length} 条） ===`,
      entityBlocks || '（暂无额外人物卡）',
      '',
      '=== 当前世界状态账本（world_state.json） ===',
      JSON.stringify(worldState || {}, null, 2),
      '',
      '=== 前3章滚动摘要 ===',
      summaryBlocks || '（本书开篇）'
    ]
      .filter((s) => s !== null && s !== undefined)
      .join('\n');
  }

  async syncChapterState(bookId, chapterNo, { arcType: arcTypeOverride = null } = {}) {
    const book = this.db.getBook(bookId);
    const ch = this.db.getChapter(bookId, chapterNo);
    if (!book || !ch) throw new Error('书目或章节不存在');
    const latestWs = this.db.getLatestWorldState(bookId);
    const prevState = (latestWs && latestWs.state) || {};
    const outline = this.db.getOutline(bookId, chapterNo);
    const totalWords = this.db.getTotalNetWords(bookId);
    const effectiveArcType = arcTypeOverride ||
      ((book.track === 'qimao_auto' && book.endingLockWords && totalWords >= book.endingLockWords) ? 'ending_arc' : (outline?.arcType || 'normal'));

    const res = await this.llm.chat({
      tier: 'fast',
      taskType: 'extract_state',
      meta: { bookTitle: book.title, genre: book.genre, chapterNo, worldState: prevState, arcType: effectiveArcType },
      temperature: 0.2,
      maxTokens: 1200,
      systemPrompt:
        '你是长篇网文连续性记忆官。请基于最新章节正文，增量更新世界状态账本并提炼≤250字状态摘要。严格只输出 JSON：{"summary":"...","worldState":{"timeline":"...","location":"...","protagonist":{...},"characters":{...},"items":[...],"foreshadowing":[...],"recentEvents":[...]}}',
      userPrompt: `【上一章账本】\n${JSON.stringify(prevState, null, 2)}\n\n【第${chapterNo}章《${ch.title}》正文】\n${(ch.contentClean || ch.content).slice(0, 3600)}`
    });

    const parsed = extractJsonBlock(res.content);
    const summary = (parsed && parsed.summary)
      ? String(parsed.summary).slice(0, 300)
      : `第${chapterNo}章：${(ch.contentClean || ch.content).slice(0, 120)}...`;
    const nextState = (parsed && parsed.worldState && typeof parsed.worldState === 'object')
      ? parsed.worldState
      : { ...prevState, timeline: `第${chapterNo}章后`, recentEvents: [...(prevState.recentEvents || []).slice(-4), summary] };

    const updatedChapter = this.db.upsertChapter(bookId, chapterNo, { summary });
    const savedWs = this.db.saveWorldState(bookId, chapterNo, nextState);
    return { summary: updatedChapter.summary, worldState: savedWs };
  }

  async _generateSingleChapter({ book, trackCfg, chapterNo, autoRewrite = true, maxRewrites = 2, runCritic = true, onLog = null }) {
    const totalWordsBefore = this.db.getTotalNetWords(book.id);
    const outline = this.db.getOutline(book.id, chapterNo);
    const endingLockTriggered = Boolean(
      book.track === 'qimao_auto' &&
      book.endingLockWords &&
      totalWordsBefore >= book.endingLockWords
    );
    const arcType = endingLockTriggered ? 'ending_arc' : (outline?.arcType || 'normal');
    if (endingLockTriggered && onLog) {
      onLog(`已触发 18 万字收尾锁（当前累计 ${totalWordsBefore} 净字），第 ${chapterNo} 章切入 ending_arc 收束伏笔`, 'warn');
    }

    const latestWs = this.db.getLatestWorldState(book.id);
    const worldState = (latestWs && latestWs.state) || {};
    const beatObj = (outline && outline.beat) || {
      setup: `承接上章结尾悬念，推进《${book.title}》第${chapterNo}章主线冲突。`,
      escalation: '主角查明对手破绽并反向设局。',
      twist: '当场亮牌反转局势，兑现核心爽点。',
      hook: '引出更深一层幕后线索，章尾断章留钩。'
    };
    const title = (outline && outline.title) || `第${chapterNo}章 ${arcType === 'ending_arc' ? '终局收网' : '破局交锋'}`;
    const entities = this._selectRelevantEntities(book.id, beatObj, worldState);
    const recentChapters = this.db.getRecentChapters(book.id, chapterNo, 5);
    const prevTexts = recentChapters.map((c) => c.contentClean || c.content).filter(Boolean);

    const sysPrompt = this._buildBookSystemPrompt(book, trackCfg, entities, worldState, recentChapters, arcType);
    const targetWords = Math.round((trackCfg.chapterMinChars + trackCfg.chapterMaxChars) / 2);
    const tier = chapterNo <= 12 ? 'strong' : 'body';

    if (onLog) onLog(`开始生成第 ${chapterNo} 章《${title}》（模型档位：${tier}，目标 ${targetWords} 净字）`);

    const draftRes = await this.llm.chat({
      tier,
      taskType: 'write_chapter',
      meta: { bookTitle: book.title, genre: book.genre, chapterNo, title, arcType, isRetry: false },
      temperature: 0.78,
      maxTokens: 4500,
      systemPrompt: sysPrompt,
      userPrompt: `请严格按以下四幕细纲撰写第 ${chapterNo} 章《${title}》，净字数控制在 ${trackCfg.chapterMinChars}~${trackCfg.chapterMaxChars} 字之间：\n${JSON.stringify(beatObj, null, 2)}`
    });

    let currentText = draftRes.content;
    let cleaned = cleanNovelText(currentText);
    let netChars = countNetChars(cleaned);

    // Auto-expand once if under minimum net char floor
    if (netChars < trackCfg.chapterMinChars) {
      if (onLog) onLog(`第 ${chapterNo} 章初稿仅 ${netChars} 净字（低于下限 ${trackCfg.chapterMinChars}），自动触发续写补齐`, 'warn');
      const expandRes = await this.llm.chat({
        tier,
        taskType: 'expand_chapter',
        meta: { bookTitle: book.title, genre: book.genre, chapterNo, title, arcType },
        temperature: 0.75,
        maxTokens: 4500,
        systemPrompt: sysPrompt,
        userPrompt: `当前草稿净字数仅 ${netChars} 字，未达到 ${trackCfg.chapterMinChars} 字硬下限。请保持剧情连贯与节奏紧凑，补充细节动作与对话，输出完整达标的第 ${chapterNo} 章正文（${trackCfg.chapterMinChars}~${trackCfg.chapterMaxChars}净字）：\n\n${cleaned}`
      });
      currentText = expandRes.content;
    }

    let qaReport = await runQualityGates({
      text: currentText,
      track: book.track,
      trackConfig: trackCfg,
      previousChapters: prevTexts,
      customForbiddenWords: book.forbiddenWords,
      worldState,
      runCritic,
      llmRouter: this.llm,
      chapterNo
    });

    let rewriteCount = 0;
    while (!qaReport.passed && autoRewrite && rewriteCount < maxRewrites) {
      rewriteCount += 1;
      if (onLog) {
        onLog(`第 ${chapterNo} 章质检未过（${qaReport.score}分：${qaReport.defects.join('；')}），触发第 ${rewriteCount}/${maxRewrites} 次定向重写`, 'warn');
      }
      const rewriteRes = await this.llm.chat({
        tier: 'strong',
        taskType: 'rewrite_chapter',
        meta: { bookTitle: book.title, genre: book.genre, chapterNo, title, arcType, isRetry: true },
        temperature: 0.7,
        maxTokens: 4600,
        systemPrompt: sysPrompt,
        userPrompt: `第 ${chapterNo} 章未通过自动质检，必须修复以下全部缺陷并输出纯净完整正文（无 Markdown 符号、净字数 ${trackCfg.chapterMinChars}~${trackCfg.chapterMaxChars} 字）：\n缺陷清单：\n- ${qaReport.defects.join('\n- ')}\n\n原稿参考：\n${qaReport.cleanContent}`
      });
      currentText = rewriteRes.content;
      qaReport = await runQualityGates({
        text: currentText,
        track: book.track,
        trackConfig: trackCfg,
        previousChapters: prevTexts,
        customForbiddenWords: book.forbiddenWords,
        worldState,
        runCritic,
        llmRouter: this.llm,
        chapterNo
      });
    }

    const finalStatus =
      book.track === 'fanqie_boutique'
        ? 'draft' // Track B never auto-marks ready/published without author review
        : (qaReport.passed ? 'ready' : 'qa_failed');

    const saved = this.db.upsertChapter(book.id, chapterNo, {
      title,
      beat: typeof beatObj === 'string' ? beatObj : JSON.stringify(beatObj),
      content: currentText,
      contentClean: qaReport.cleanContent,
      netChars: qaReport.netChars,
      qaScore: qaReport.score,
      qaReport,
      rewriteCount,
      status: finalStatus
    });

    // Update rolling summary & structured world_state.json
    const synced = await this.syncChapterState(book.id, chapterNo, { arcType });
    const refreshed = this.db.getChapter(book.id, chapterNo);

    if (onLog) {
      onLog(
        `第 ${chapterNo} 章完成：${refreshed.netChars} 净字 · 质检 ${refreshed.qaScore} 分 · 重写 ${rewriteCount} 次 · 状态 [${refreshed.status}]`,
        qaReport.passed ? 'success' : 'warn'
      );
    }

    return { chapter: refreshed, qaReport, worldState: synced.worldState, endingLockTriggered };
  }

  // ==================== TRACK A: BOOTSTRAP BOOK JOB ====================
  startBootstrapJob(bookId, params = {}) {
    const book = this.db.getBook(bookId);
    if (!book) throw new Error('书目不存在');
    const openingChapters = Math.max(0, Math.min(12, Number(params.openingChapters ?? 3)));
    const totalPlannedChapters = Math.max(10, Math.min(200, Number(params.totalPlannedChapters ?? 100)));
    const job = this.db.createJob(bookId, 'bootstrap_book', { openingChapters, totalPlannedChapters });

    const promise = this._runBootstrapJob(job.id, book, { openingChapters, totalPlannedChapters })
      .catch((err) => {
        const failed = this.db.updateJob(job.id, {
          status: 'failed',
          error: err.message,
          appendLog: `开书任务异常中断：${err.message}`,
          logLevel: 'error'
        });
        this._emitJob(job.id, 'error', { message: err.message, job: failed });
      })
      .finally(() => {
        this.activePromises.delete(job.id);
      });

    this.activePromises.set(job.id, promise);
    return job;
  }

  async _runBootstrapJob(jobId, book, { openingChapters, totalPlannedChapters }) {
    const totalSteps = 2 + openingChapters;
    let completed = 0;
    const trackCfg = this._getTrackConfig(book);

    this.db.updateJob(jobId, {
      status: 'running',
      progress: { completed: 0, total: totalSteps, percent: 0, currentStep: '生成世界观与人物圣经' }
    });
    this._logJob(jobId, `启动一键开书工厂：《${book.title}》（${trackCfg.label}）`);

    // Step 1: Bible + Characters + World State
    const bibleRes = await this.llm.chat({
      tier: 'strong',
      taskType: 'bootstrap_bible',
      meta: { bookTitle: book.title, genre: book.genre },
      temperature: 0.75,
      maxTokens: 3200,
      systemPrompt:
        '你是头部网文总编。请输出完整开书企划 JSON：{"titleCandidates":[...],"synopsis":"...","worldRules":[...],"entities":[{"kind":"character|item|faction","name":"...","aliases":[...],"profile":{...},"content":"..."}],"initialWorldState":{"timeline":"...","location":"...","protagonist":{...},"characters":{...},"items":[...],"foreshadowing":[...],"recentEvents":[...]}}',
      userPrompt: `请为《${book.title}》（题材：${book.genre}，目标平台：${book.platform}，核心卖点：${book.premise || '强冲突逆袭'}）设计高过签率的完整人物卡、世界观规则与初始状态账本。`
    });
    const bible = extractJsonBlock(bibleRes.content) || {};

    if (bible.synopsis) {
      this.db.updateBook(book.id, { synopsis: bible.synopsis, status: 'writing' });
    }
    if (Array.isArray(bible.entities)) {
      const existingNames = new Set(this.db.listEntities(book.id).map((e) => e.name));
      for (const ent of bible.entities) {
        if (ent && ent.name && !existingNames.has(ent.name)) {
          this.db.createEntity(book.id, ent);
          existingNames.add(ent.name);
        }
      }
    }
    if (bible.initialWorldState && typeof bible.initialWorldState === 'object') {
      this.db.saveWorldState(book.id, 0, bible.initialWorldState);
    }

    completed += 1;
    this._logJob(jobId, `已落库人物与世界观设定（共 ${this.db.listEntities(book.id).length} 条实体）`, 'success', {
      completed,
      total: totalSteps,
      percent: Math.round((completed / totalSteps) * 100),
      currentStep: '生成百章卷纲与前30章四幕细纲'
    });

    if (this.cancelledJobs.has(jobId)) return;

    // Step 2: Volume & Chapter Outlines
    const outlineBatchCount = Math.min(30, totalPlannedChapters);
    const outRes = await this.llm.chat({
      tier: 'strong',
      taskType: 'bootstrap_outlines',
      meta: { bookTitle: book.title, genre: book.genre, totalPlannedChapters: outlineBatchCount },
      temperature: 0.72,
      maxTokens: 4000,
      systemPrompt:
        '你是网文大纲架构师。请生成分章四幕细纲，严格只输出 JSON：{"outlines":[{"volumeNo":1,"chapterNo":1,"arcType":"normal|ending_arc","title":"第1章 ...","beat":{"setup":"...","escalation":"...","twist":"...","hook":"...","cast":["..."]}}]}',
      userPrompt: `基于《${book.title}》简介：${bible.synopsis || book.premise}，规划前 ${outlineBatchCount} 章高节奏四幕细纲（全书总目标 ${book.targetWords} 字）。`
    });
    const outParsed = extractJsonBlock(outRes.content);
    const outlines = Array.isArray(outParsed?.outlines) ? outParsed.outlines : [];
    for (const o of outlines) {
      if (o && o.chapterNo) {
        this.db.upsertOutline(book.id, o);
      }
    }

    completed += 1;
    this._logJob(jobId, `已写入 ${outlines.length} 章结构化四幕细纲`, 'success', {
      completed,
      total: totalSteps,
      percent: Math.round((completed / totalSteps) * 100),
      currentStep: openingChapters > 0 ? `生成黄金开篇前 ${openingChapters} 章` : '完成'
    });

    // Step 3: Optional Opening Chapters
    const freshBook = this.db.getBook(book.id);
    for (let chNo = 1; chNo <= openingChapters; chNo += 1) {
      if (this.cancelledJobs.has(jobId)) return;
      const result = await this._generateSingleChapter({
        book: freshBook,
        trackCfg,
        chapterNo: chNo,
        autoRewrite: true,
        maxRewrites: 2,
        runCritic: true,
        onLog: (msg, lvl) => this._logJob(jobId, msg, lvl)
      });
      completed += 1;
      this._emitJob(jobId, 'chapter', {
        chapterNo: result.chapter.chapterNo,
        title: result.chapter.title,
        netChars: result.chapter.netChars,
        qaScore: result.chapter.qaScore,
        status: result.chapter.status,
        rewriteCount: result.chapter.rewriteCount
      });
      this._logJob(jobId, `开篇第 ${chNo}/${openingChapters} 章已入库`, 'info', {
        completed,
        total: totalSteps,
        percent: Math.round((completed / totalSteps) * 100),
        currentStep: chNo < openingChapters ? `生成开篇第 ${chNo + 1} 章` : '开书初始化完成'
      });
    }

    const doneJob = this.db.updateJob(jobId, {
      status: 'completed',
      progress: { completed: totalSteps, total: totalSteps, percent: 100, currentStep: '开书初始化完成' },
      appendLog: `开书工厂执行完毕：人物卡 ${this.db.listEntities(book.id).length} 条、细纲 ${this.db.listOutlines(book.id).length} 章、开篇正文 ${openingChapters} 章`,
      logLevel: 'success'
    });
    this._emitJob(jobId, 'done', doneJob);
  }

  // ==================== TRACK A: BATCH CHAPTERS JOB ====================
  startBatchChaptersJob(bookId, params = {}) {
    const book = this.db.getBook(bookId);
    if (!book) throw new Error('书目不存在');
    const existingChapters = this.db.listChapters(bookId);
    const maxNo = existingChapters.reduce((m, c) => Math.max(m, c.chapterNo), 0);
    const count = Math.max(1, Math.min(50, Number(params.count) || 5));
    const fromChapter = Number(params.fromChapter) || (maxNo + 1);
    const autoRewrite = params.autoRewrite !== false;
    const maxRewrites = Math.max(0, Math.min(4, Number(params.maxRewrites ?? 2)));
    const runCritic = params.runCritic !== false;

    const job = this.db.createJob(bookId, 'batch_chapters', {
      count,
      fromChapter,
      toChapter: fromChapter + count - 1,
      autoRewrite,
      maxRewrites,
      runCritic
    });

    const promise = this._runBatchChaptersJob(job.id, bookId, {
      count,
      fromChapter,
      autoRewrite,
      maxRewrites,
      runCritic
    })
      .catch((err) => {
        const failed = this.db.updateJob(job.id, {
          status: 'failed',
          error: err.message,
          appendLog: `批产队列异常中断（可从断点续跑）：${err.message}`,
          logLevel: 'error'
        });
        this._emitJob(job.id, 'error', { message: err.message, job: failed });
      })
      .finally(() => {
        this.activePromises.delete(job.id);
      });

    this.activePromises.set(job.id, promise);
    return job;
  }

  async _runBatchChaptersJob(jobId, bookId, { count, fromChapter, autoRewrite, maxRewrites, runCritic }) {
    const book = this.db.getBook(bookId);
    const trackCfg = this._getTrackConfig(book);
    this.db.updateBook(bookId, { status: 'writing' });

    this.db.updateJob(jobId, {
      status: 'running',
      progress: {
        completed: 0,
        total: count,
        percent: 0,
        currentStep: `准备批产第 ${fromChapter}~${fromChapter + count - 1} 章`,
        readyCount: 0,
        failedCount: 0,
        endingLockTriggered: false
      }
    });
    this._logJob(jobId, `启动批产队列：连续生成 ${count} 章（第 ${fromChapter} → ${fromChapter + count - 1} 章）`);

    let readyCount = 0;
    let failedCount = 0;
    let endingLockTriggered = false;

    for (let i = 0; i < count; i += 1) {
      if (this.cancelledJobs.has(jobId)) return;
      const chapterNo = fromChapter + i;
      const freshBook = this.db.getBook(bookId);

      const result = await this._generateSingleChapter({
        book: freshBook,
        trackCfg,
        chapterNo,
        autoRewrite,
        maxRewrites,
        runCritic,
        onLog: (msg, lvl) => this._logJob(jobId, msg, lvl)
      });

      if (result.endingLockTriggered) endingLockTriggered = true;
      if (result.qaReport.passed) readyCount += 1;
      else failedCount += 1;

      const completed = i + 1;
      const progress = {
        completed,
        total: count,
        percent: Math.round((completed / count) * 100),
        currentStep: completed < count ? `准备生成第 ${chapterNo + 1} 章` : '批产队列执行完成',
        lastChapterNo: chapterNo,
        readyCount,
        failedCount,
        endingLockTriggered
      };
      this.db.updateJob(jobId, { progress });
      this._emitJob(jobId, 'chapter', {
        chapterNo: result.chapter.chapterNo,
        title: result.chapter.title,
        netChars: result.chapter.netChars,
        qaScore: result.chapter.qaScore,
        status: result.chapter.status,
        rewriteCount: result.chapter.rewriteCount,
        endingLockTriggered: result.endingLockTriggered
      });
      this._emitJob(jobId, 'progress', progress);
    }

    const doneJob = this.db.updateJob(jobId, {
      status: 'completed',
      appendLog: `批产队列结束：合格入池 ${readyCount} 章，待人工处理 ${failedCount} 章`,
      logLevel: failedCount === 0 ? 'success' : 'warn'
    });
    this._emitJob(jobId, 'done', doneJob);
  }

  async waitForJob(jobId) {
    const p = this.activePromises.get(jobId);
    if (p) await p;
    return this.db.getJob(jobId);
  }

  // ==================== TRACK B: FANQIE BOUTIQUE CO-PILOT ====================
  async generateFanqieBeats(bookId, { chapterNo, authorIdea, keyLines = '' }) {
    const book = this.db.getBook(bookId);
    if (!book) throw new Error('书目不存在');
    const chNo = Number(chapterNo) || (this.db.listChapters(bookId).length + 1);
    const latestWs = this.db.getLatestWorldState(bookId);
    const worldState = (latestWs && latestWs.state) || {};
    const entities = this._selectRelevantEntities(bookId, { summary: authorIdea }, worldState);
    const recentChapters = this.db.getRecentChapters(bookId, chNo, 3);
    const trackCfg = this._getTrackConfig(book);

    const res = await this.llm.chat({
      tier: 'strong',
      taskType: 'fanqie_beats',
      meta: { bookTitle: book.title, genre: book.genre, chapterNo: chNo },
      temperature: 0.85,
      maxTokens: 2000,
      systemPrompt:
        `${this._buildBookSystemPrompt(book, trackCfg, entities, worldState, recentChapters)}\n请基于作者给出的本章构思，输出 3 套风格与切入角度明显不同的差异化四幕细纲，严格返回 JSON：{"variants":[{"title":"...","angle":"...","beats":["前300字...","中段...","反转...","章尾钩子..."],"hook":"..."}]}`,
      userPrompt: `第 ${chNo} 章作者构思：${authorIdea || '推进主线核心冲突'}\n作者预设关键台词/节点：${keyLines || '无'}`
    });

    const parsed = extractJsonBlock(res.content);
    const variants = Array.isArray(parsed?.variants) && parsed.variants.length > 0
      ? parsed.variants
      : [{ title: `第${chNo}章 备选细纲`, angle: '强冲突主线', beats: [String(res.content).slice(0, 400)], hook: '章尾反转留钩' }];
    return { chapterNo: chNo, variants, model: res.model };
  }

  async expandFanqieScene(bookId, { chapterNo, selectedBeat, authorDraft = '', instruction = '' }) {
    const book = this.db.getBook(bookId);
    if (!book) throw new Error('书目不存在');
    const chNo = Number(chapterNo) || (this.db.listChapters(bookId).length + 1);
    const latestWs = this.db.getLatestWorldState(bookId);
    const worldState = (latestWs && latestWs.state) || {};
    const entities = this._selectRelevantEntities(bookId, selectedBeat, worldState);
    const recentChapters = this.db.getRecentChapters(bookId, chNo, 5);
    const trackCfg = this._getTrackConfig(book);

    const res = await this.llm.chat({
      tier: 'strong',
      taskType: 'fanqie_expand',
      meta: { bookTitle: book.title, genre: book.genre, chapterNo: chNo, authorDraft },
      temperature: 0.72,
      maxTokens: 4500,
      systemPrompt: this._buildBookSystemPrompt(book, trackCfg, entities, worldState, recentChapters),
      userPrompt: `请严格保留作者草稿的原意、语气与关键台词，按选定细纲补全动作、环境与自然对话细节（目标 ${trackCfg.chapterMinChars}~${trackCfg.chapterMaxChars} 净字，杜绝AI味，注意番茄听书播报流畅度）：\n\n【选定细纲】\n${typeof selectedBeat === 'string' ? selectedBeat : JSON.stringify(selectedBeat || {}, null, 2)}\n\n【作者草稿/核心句】\n${authorDraft || '（请按细纲生成初稿供作者修改）'}\n\n【额外指令】\n${instruction || '无'}`
    });

    const qaReport = await runQualityGates({
      text: res.content,
      track: 'fanqie_boutique',
      trackConfig: trackCfg,
      previousChapters: recentChapters.map((c) => c.contentClean || c.content).filter(Boolean),
      customForbiddenWords: book.forbiddenWords,
      worldState,
      runCritic: true,
      llmRouter: this.llm,
      chapterNo: chNo
    });

    // Track B hard isolation: NEVER mark ready/scheduled/published automatically!
    const title = (selectedBeat && selectedBeat.title) || `第${chNo}章`;
    const chapter = this.db.upsertChapter(bookId, chNo, {
      title,
      beat: typeof selectedBeat === 'string' ? selectedBeat : JSON.stringify(selectedBeat || {}),
      content: res.content,
      contentClean: qaReport.cleanContent,
      netChars: qaReport.netChars,
      qaScore: qaReport.score,
      qaReport,
      status: 'draft'
    });

    return { chapter, content: qaReport.cleanContent, netChars: qaReport.netChars, qaReport };
  }

  async auditFanqieReadiness(bookId) {
    const book = this.db.getBook(bookId);
    if (!book) throw new Error('书目不存在');
    const trackCfg = this._getTrackConfig(book);
    const chapters = this.db.listChapters(bookId);
    const totalNetWords = chapters.reduce((s, c) => s + (c.netChars || 0), 0);

    let milestone = '蓄水期（<2万字，距第1次签约节点还差 ' + Math.max(0, 20000 - totalNetWords) + ' 字）';
    if (totalNetWords >= 100000) milestone = '满10万字（全勤次月生效期，重点冲听读+阅读收益≥500元）';
    else if (totalNetWords >= 80000) milestone = '8万字第3次终极签约窗口（最后机会）';
    else if (totalNetWords >= 50000) milestone = '5万字首轮书测 + 第2次签约窗口';
    else if (totalNetWords >= 20000) milestone = '2万字第1次签约窗口';

    const blockers = [];
    const recommendations = [];

    if (chapters.length === 0) {
      return {
        readyToSign: false,
        score: 0,
        minScoreRequired: trackCfg.signReadinessMinScore || 85,
        milestone,
        totalNetWords: 0,
        chapterCount: 0,
        openingHookScore: 0,
        climaxCheck: { checked: false, passed: false, message: '尚无章节正文' },
        ttsAvgScore: 0,
        avgAiClichePer1k: 0,
        blockers: ['尚无任何章节正文，至少需完成前 10 章（约 2 万字）再评估第 1 次申签'],
        recommendations: ['先在「番茄精修台」完成黄金前 3 章并做 TTS 与 AI 味体检']
      };
    }

    let sumScore = 0;
    let sumTts = 0;
    let sumAi = 0;
    let sensitiveHitsTotal = 0;
    const prevTexts = [];

    for (const ch of chapters) {
      const report = (ch.qaReport && ch.qaReport.gates)
        ? ch.qaReport
        : await runQualityGates({
            text: ch.contentClean || ch.content,
            track: 'fanqie_boutique',
            trackConfig: trackCfg,
            previousChapters: prevTexts.slice(-5),
            customForbiddenWords: book.forbiddenWords,
            runCritic: false
          });
      prevTexts.push(report.cleanContent || ch.contentClean || ch.content);
      sumScore += report.score || 0;
      sumTts += report.gates?.tts?.score ?? 85;
      sumAi += report.gates?.aiAndDedup?.aiDensityPer1k ?? 0;
      sensitiveHitsTotal += report.gates?.sensitive?.hitCount ?? 0;
    }

    const avgScore = Math.round(sumScore / chapters.length);
    const ttsAvgScore = Math.round(sumTts / chapters.length);
    const avgAiClichePer1k = Number((sumAi / chapters.length).toFixed(2));

    // Check opening 300 chars conflict/dialogue energy in Chapter 1
    const ch1Text = (chapters[0].contentClean || chapters[0].content || '').slice(0, 360);
    const hasDialogueOrConflict = /[“"「！？!?]/.test(ch1Text) && countNetChars(ch1Text) >= 180;
    const openingHookScore = hasDialogueOrConflict ? Math.min(100, Math.max(82, avgScore)) : 62;
    if (!hasDialogueOrConflict) {
      blockers.push('第1章前300字缺少直接冲突或人物对话，黄金开篇留存风险高');
    }

    // Check Chapters 20~25 climax milestone if >= 20 chapters
    let climaxCheck;
    if (chapters.length >= 20) {
      const windowChs = chapters.filter((c) => c.chapterNo >= 20 && c.chapterNo <= 25);
      const climaxAvg = windowChs.reduce((s, c) => s + (c.qaScore || avgScore), 0) / Math.max(1, windowChs.length);
      const passed = climaxAvg >= 82;
      climaxCheck = {
        checked: true,
        passed,
        avgScore: Math.round(climaxAvg),
        message: passed ? '第20~25章首测大高潮区间质量达标' : '第20~25章首测区间评分偏低，建议拉高冲突密度'
      };
      if (!passed) blockers.push(climaxCheck.message);
    } else {
      climaxCheck = {
        checked: false,
        passed: true,
        message: `当前仅 ${chapters.length} 章，请提前在细纲中把第一个大高潮锁定在第 20~25 章（5万字书测生死线）`
      };
    }

    if (totalNetWords < 18000) {
      blockers.push(`总净字数 ${totalNetWords} 字，尚未达到番茄 2 万字第 1 次申签门槛（别浪费 3 次机会里的第 1 次）`);
    }
    if (avgAiClichePer1k > (trackCfg.maxAiClichePer1k || 1.0)) {
      blockers.push(`平均 AI 套话密度 ${avgAiClichePer1k}/千字，超过番茄精品红线 ${trackCfg.maxAiClichePer1k}/千字`);
    }
    if (ttsAvgScore < 80) {
      blockers.push(`TTS 听书友好均分仅 ${ttsAvgScore}（建议≥80），会影响番茄听书分成冲 500 元全勤线`);
    }
    if (sensitiveHitsTotal > 0) {
      blockers.push(`全书存在 ${sensitiveHitsTotal} 处敏感词/禁用词命中，必须先清理再提交`);
    }

    const finalScore = Math.max(
      0,
      Math.min(100, Math.round(avgScore * 0.55 + openingHookScore * 0.25 + ttsAvgScore * 0.2 - (sensitiveHitsTotal > 0 ? 20 : 0)))
    );
    const minScoreRequired = trackCfg.signReadinessMinScore || 85;
    const readyToSign = blockers.length === 0 && finalScore >= minScoreRequired;

    if (readyToSign) {
      recommendations.push('内部体检已过 85 分放行线，可在番茄作家后台提交当前阶段签约评估。');
    } else {
      recommendations.push('优先逐条消除上方阻塞项后再提交，保住 2万 / 5万 / 8万字共 3 次签约机会。');
    }

    return {
      readyToSign,
      score: finalScore,
      minScoreRequired,
      milestone,
      totalNetWords,
      chapterCount: chapters.length,
      openingHookScore,
      climaxCheck,
      ttsAvgScore,
      avgAiClichePer1k,
      blockers,
      recommendations
    };
  }
}

module.exports = { DualTrackPipeline };
