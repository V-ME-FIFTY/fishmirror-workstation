'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { DB_PATH, TRACK_DEFAULTS, getDefaultSettings, mergeSettings } = require('./config');

function nowIso() {
  return new Date().toISOString();
}

function makeId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function safeJsonParse(str, fallback) {
  if (!str) return fallback;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

class FishMirrorDB {
  constructor(dbPath = DB_PATH) {
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.initSchema();
  }

  initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS books (
        id TEXT PRIMARY KEY,
        track TEXT NOT NULL,
        platform TEXT NOT NULL,
        title TEXT NOT NULL,
        genre TEXT NOT NULL,
        premise TEXT NOT NULL DEFAULT '',
        synopsis TEXT NOT NULL DEFAULT '',
        style_sample TEXT NOT NULL DEFAULT '',
        forbidden_words_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'planning',
        sign_stage TEXT NOT NULL DEFAULT 'unsigned',
        target_words INTEGER NOT NULL DEFAULT 220000,
        daily_quota INTEGER NOT NULL DEFAULT 4300,
        ending_lock_words INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS entities (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        kind TEXT NOT NULL DEFAULT 'character',
        name TEXT NOT NULL,
        aliases_json TEXT NOT NULL DEFAULT '[]',
        profile_json TEXT NOT NULL DEFAULT '{}',
        content TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS world_states (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        chapter_no INTEGER NOT NULL DEFAULT 0,
        state_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS outlines (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        volume_no INTEGER NOT NULL DEFAULT 1,
        chapter_no INTEGER NOT NULL,
        arc_type TEXT NOT NULL DEFAULT 'normal',
        title TEXT NOT NULL DEFAULT '',
        beat_json TEXT NOT NULL DEFAULT '{}',
        updated_at TEXT NOT NULL,
        UNIQUE(book_id, chapter_no)
      );

      CREATE TABLE IF NOT EXISTS chapters (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        chapter_no INTEGER NOT NULL,
        title TEXT NOT NULL,
        beat TEXT NOT NULL DEFAULT '',
        content TEXT NOT NULL DEFAULT '',
        content_clean TEXT NOT NULL DEFAULT '',
        net_chars INTEGER NOT NULL DEFAULT 0,
        summary TEXT NOT NULL DEFAULT '',
        qa_score INTEGER NOT NULL DEFAULT 0,
        qa_report_json TEXT NOT NULL DEFAULT '{}',
        rewrite_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'draft',
        scheduled_at TEXT,
        published_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(book_id, chapter_no)
      );

      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'queued',
        params_json TEXT NOT NULL DEFAULT '{}',
        progress_json TEXT NOT NULL DEFAULT '{}',
        logs_json TEXT NOT NULL DEFAULT '[]',
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS publish_calendar (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        pub_date TEXT NOT NULL,
        entry_type TEXT NOT NULL DEFAULT 'published',
        chapter_nos_json TEXT NOT NULL DEFAULT '[]',
        net_chars INTEGER NOT NULL DEFAULT 0,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        UNIQUE(book_id, pub_date)
      );

      CREATE INDEX IF NOT EXISTS idx_entities_book ON entities(book_id);
      CREATE INDEX IF NOT EXISTS idx_world_states_book_ch ON world_states(book_id, chapter_no DESC);
      CREATE INDEX IF NOT EXISTS idx_outlines_book_ch ON outlines(book_id, chapter_no ASC);
      CREATE INDEX IF NOT EXISTS idx_chapters_book_ch ON chapters(book_id, chapter_no ASC);
      CREATE INDEX IF NOT EXISTS idx_jobs_book ON jobs(book_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_calendar_book_date ON publish_calendar(book_id, pub_date DESC);
    `);
  }

  close() {
    this.db.close();
  }

  // ==================== SETTINGS ====================
  getSettings() {
    const row = this.db.prepare('SELECT value_json FROM settings WHERE key = ?').get('global');
    const defaults = getDefaultSettings();
    if (!row) return defaults;
    return mergeSettings(defaults, safeJsonParse(row.value_json, {}));
  }

  saveSettings(patch) {
    const merged = mergeSettings(this.getSettings(), patch);
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
      )
      .run('global', JSON.stringify(merged), ts);
    return merged;
  }

  // ==================== BOOKS ====================
  _mapBook(row) {
    if (!row) return null;
    return {
      id: row.id,
      track: row.track,
      platform: row.platform,
      title: row.title,
      genre: row.genre,
      premise: row.premise,
      synopsis: row.synopsis,
      styleSample: row.style_sample,
      forbiddenWords: safeJsonParse(row.forbidden_words_json, []),
      status: row.status,
      signStage: row.sign_stage,
      targetWords: row.target_words,
      dailyQuota: row.daily_quota,
      endingLockWords: row.ending_lock_words,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  createBook(input) {
    const track = input.track === 'fanqie_boutique' ? 'fanqie_boutique' : 'qimao_auto';
    const settings = this.getSettings();
    const defaults = settings.tracks[track] || TRACK_DEFAULTS[track];
    const id = makeId('book');
    const ts = nowIso();
    const title = String(input.title || '未命名新书').trim();
    const genre = String(input.genre || (track === 'qimao_auto' ? '现代都市' : '悬疑脑洞')).trim();
    const premise = String(input.premise || '').trim();
    const synopsis = String(input.synopsis || '').trim();
    const styleSample = String(input.styleSample || '').trim();
    const forbiddenWords = Array.isArray(input.forbiddenWords)
      ? input.forbiddenWords.map((w) => String(w).trim()).filter(Boolean)
      : [];
    const targetWords = Number(input.targetWords) || defaults.targetWords;
    const dailyQuota = Number(input.dailyQuota) || defaults.dailyQuota;
    const endingLockWords =
      input.endingLockWords !== undefined
        ? input.endingLockWords
        : defaults.endingLockWords;

    this.db
      .prepare(
        `INSERT INTO books (
          id, track, platform, title, genre, premise, synopsis, style_sample,
          forbidden_words_json, status, sign_stage, target_words, daily_quota,
          ending_lock_words, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        track,
        defaults.platform,
        title,
        genre,
        premise,
        synopsis,
        styleSample,
        JSON.stringify(forbiddenWords),
        'planning',
        'unsigned',
        targetWords,
        dailyQuota,
        endingLockWords,
        ts,
        ts
      );

    // Seed initial empty world state at chapter 0
    this.saveWorldState(id, 0, {
      timeline: '开篇前',
      location: '起始地点',
      protagonist: { name: '待定主角', realm: '初始阶段', status: '健康', goals: [] },
      characters: {},
      items: [],
      foreshadowing: [],
      recentEvents: []
    });

    return this.getBook(id);
  }

  getBook(id) {
    const row = this.db.prepare('SELECT * FROM books WHERE id = ?').get(id);
    return this._mapBook(row);
  }

  updateBook(id, patch) {
    const cur = this.getBook(id);
    if (!cur) return null;
    const ts = nowIso();
    const next = {
      title: patch.title !== undefined ? String(patch.title).trim() : cur.title,
      genre: patch.genre !== undefined ? String(patch.genre).trim() : cur.genre,
      premise: patch.premise !== undefined ? String(patch.premise) : cur.premise,
      synopsis: patch.synopsis !== undefined ? String(patch.synopsis) : cur.synopsis,
      styleSample: patch.styleSample !== undefined ? String(patch.styleSample) : cur.styleSample,
      forbiddenWords: Array.isArray(patch.forbiddenWords)
        ? patch.forbiddenWords.map((w) => String(w).trim()).filter(Boolean)
        : cur.forbiddenWords,
      status: patch.status !== undefined ? String(patch.status) : cur.status,
      signStage: patch.signStage !== undefined ? String(patch.signStage) : cur.signStage,
      targetWords: patch.targetWords !== undefined ? Number(patch.targetWords) : cur.targetWords,
      dailyQuota: patch.dailyQuota !== undefined ? Number(patch.dailyQuota) : cur.dailyQuota,
      endingLockWords:
        patch.endingLockWords !== undefined ? patch.endingLockWords : cur.endingLockWords
    };
    this.db
      .prepare(
        `UPDATE books SET
          title=?, genre=?, premise=?, synopsis=?, style_sample=?, forbidden_words_json=?,
          status=?, sign_stage=?, target_words=?, daily_quota=?, ending_lock_words=?, updated_at=?
         WHERE id=?`
      )
      .run(
        next.title,
        next.genre,
        next.premise,
        next.synopsis,
        next.styleSample,
        JSON.stringify(next.forbiddenWords),
        next.status,
        next.signStage,
        next.targetWords,
        next.dailyQuota,
        next.endingLockWords,
        ts,
        id
      );
    return this.getBook(id);
  }

  deleteBook(id) {
    const res = this.db.prepare('DELETE FROM books WHERE id = ?').run(id);
    return res.changes > 0;
  }

  listBooksWithStats() {
    const rows = this.db.prepare('SELECT * FROM books ORDER BY updated_at DESC').all();
    return rows.map((row) => {
      const book = this._mapBook(row);
      const stats = this.db
        .prepare(
          `SELECT
            COUNT(*) AS chapter_count,
            COALESCE(SUM(net_chars), 0) AS total_net_words,
            COALESCE(SUM(CASE WHEN status IN ('ready','scheduled') THEN 1 ELSE 0 END), 0) AS ready_chapter_count,
            COALESCE(SUM(CASE WHEN status IN ('ready','scheduled') THEN net_chars ELSE 0 END), 0) AS ready_net_words,
            COALESCE(SUM(CASE WHEN status = 'qa_failed' THEN 1 ELSE 0 END), 0) AS qa_failed_count,
            COALESCE(ROUND(AVG(CASE WHEN qa_score > 0 THEN qa_score END), 1), 0) AS avg_qa_score
          FROM chapters WHERE book_id = ?`
        )
        .get(book.id);
      const bufferDays = book.dailyQuota > 0
        ? Number((stats.ready_net_words / book.dailyQuota).toFixed(1))
        : 0;
      const endingLockActive = Boolean(
        book.endingLockWords && stats.total_net_words >= book.endingLockWords
      );
      return {
        ...book,
        chapterCount: Number(stats.chapter_count || 0),
        totalNetWords: Number(stats.total_net_words || 0),
        readyChapterCount: Number(stats.ready_chapter_count || 0),
        readyNetWords: Number(stats.ready_net_words || 0),
        qaFailedCount: Number(stats.qa_failed_count || 0),
        avgQaScore: Number(stats.avg_qa_score || 0),
        bufferDays,
        endingLockActive
      };
    });
  }

  // ==================== ENTITIES ====================
  _mapEntity(row) {
    if (!row) return null;
    return {
      id: row.id,
      bookId: row.book_id,
      kind: row.kind,
      name: row.name,
      aliases: safeJsonParse(row.aliases_json, []),
      profile: safeJsonParse(row.profile_json, {}),
      content: row.content,
      updatedAt: row.updated_at
    };
  }

  listEntities(bookId) {
    return this.db
      .prepare('SELECT * FROM entities WHERE book_id = ? ORDER BY kind ASC, name ASC')
      .all(bookId)
      .map((r) => this._mapEntity(r));
  }

  createEntity(bookId, input) {
    const id = makeId('ent');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO entities (id, book_id, kind, name, aliases_json, profile_json, content, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        bookId,
        String(input.kind || 'character'),
        String(input.name || '未命名实体').trim(),
        JSON.stringify(Array.isArray(input.aliases) ? input.aliases : []),
        JSON.stringify(input.profile && typeof input.profile === 'object' ? input.profile : {}),
        String(input.content || ''),
        ts
      );
    return this._mapEntity(this.db.prepare('SELECT * FROM entities WHERE id = ?').get(id));
  }

  updateEntity(bookId, eid, patch) {
    const row = this.db.prepare('SELECT * FROM entities WHERE id = ? AND book_id = ?').get(eid, bookId);
    if (!row) return null;
    const cur = this._mapEntity(row);
    const ts = nowIso();
    this.db
      .prepare(
        `UPDATE entities SET kind=?, name=?, aliases_json=?, profile_json=?, content=?, updated_at=?
         WHERE id=? AND book_id=?`
      )
      .run(
        patch.kind !== undefined ? String(patch.kind) : cur.kind,
        patch.name !== undefined ? String(patch.name).trim() : cur.name,
        JSON.stringify(Array.isArray(patch.aliases) ? patch.aliases : cur.aliases),
        JSON.stringify(patch.profile !== undefined ? patch.profile : cur.profile),
        patch.content !== undefined ? String(patch.content) : cur.content,
        ts,
        eid,
        bookId
      );
    return this._mapEntity(this.db.prepare('SELECT * FROM entities WHERE id = ?').get(eid));
  }

  deleteEntity(bookId, eid) {
    return this.db.prepare('DELETE FROM entities WHERE id = ? AND book_id = ?').run(eid, bookId).changes > 0;
  }

  // ==================== WORLD STATES ====================
  _mapWorldState(row) {
    if (!row) return null;
    return {
      id: row.id,
      bookId: row.book_id,
      chapterNo: row.chapter_no,
      state: safeJsonParse(row.state_json, {}),
      createdAt: row.created_at
    };
  }

  getLatestWorldState(bookId) {
    const row = this.db
      .prepare('SELECT * FROM world_states WHERE book_id = ? ORDER BY chapter_no DESC, created_at DESC LIMIT 1')
      .get(bookId);
    return this._mapWorldState(row);
  }

  listWorldStates(bookId, limit = 20) {
    return this.db
      .prepare('SELECT * FROM world_states WHERE book_id = ? ORDER BY chapter_no DESC, created_at DESC LIMIT ?')
      .all(bookId, limit)
      .map((r) => this._mapWorldState(r));
  }

  saveWorldState(bookId, chapterNo, stateObj) {
    const id = makeId('ws');
    const ts = nowIso();
    this.db
      .prepare(
        'INSERT INTO world_states (id, book_id, chapter_no, state_json, created_at) VALUES (?, ?, ?, ?, ?)'
      )
      .run(id, bookId, Number(chapterNo) || 0, JSON.stringify(stateObj || {}), ts);
    return this._mapWorldState(this.db.prepare('SELECT * FROM world_states WHERE id = ?').get(id));
  }

  // ==================== OUTLINES ====================
  _mapOutline(row) {
    if (!row) return null;
    return {
      id: row.id,
      bookId: row.book_id,
      volumeNo: row.volume_no,
      chapterNo: row.chapter_no,
      arcType: row.arc_type,
      title: row.title,
      beat: safeJsonParse(row.beat_json, {}),
      updatedAt: row.updated_at
    };
  }

  listOutlines(bookId) {
    return this.db
      .prepare('SELECT * FROM outlines WHERE book_id = ? ORDER BY chapter_no ASC')
      .all(bookId)
      .map((r) => this._mapOutline(r));
  }

  getOutline(bookId, chapterNo) {
    const row = this.db
      .prepare('SELECT * FROM outlines WHERE book_id = ? AND chapter_no = ?')
      .get(bookId, Number(chapterNo));
    return this._mapOutline(row);
  }

  upsertOutline(bookId, input) {
    const id = makeId('out');
    const ts = nowIso();
    const chNo = Number(input.chapterNo);
    const volNo = Number(input.volumeNo) || Math.ceil(chNo / 30);
    const arcType = String(input.arcType || 'normal');
    const title = String(input.title || `第${chNo}章`).trim();
    const beatObj = typeof input.beat === 'object' && input.beat !== null
      ? input.beat
      : { summary: String(input.beat || '') };
    this.db
      .prepare(
        `INSERT INTO outlines (id, book_id, volume_no, chapter_no, arc_type, title, beat_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(book_id, chapter_no) DO UPDATE SET
           volume_no = excluded.volume_no,
           arc_type = excluded.arc_type,
           title = excluded.title,
           beat_json = excluded.beat_json,
           updated_at = excluded.updated_at`
      )
      .run(id, bookId, volNo, chNo, arcType, title, JSON.stringify(beatObj), ts);
    return this.getOutline(bookId, chNo);
  }

  // ==================== CHAPTERS ====================
  _mapChapter(row) {
    if (!row) return null;
    return {
      id: row.id,
      bookId: row.book_id,
      chapterNo: row.chapter_no,
      title: row.title,
      beat: row.beat,
      content: row.content,
      contentClean: row.content_clean,
      netChars: row.net_chars,
      summary: row.summary,
      qaScore: row.qa_score,
      qaReport: safeJsonParse(row.qa_report_json, {}),
      rewriteCount: row.rewrite_count,
      status: row.status,
      scheduledAt: row.scheduled_at,
      publishedAt: row.published_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  listChapters(bookId) {
    return this.db
      .prepare('SELECT * FROM chapters WHERE book_id = ? ORDER BY chapter_no ASC')
      .all(bookId)
      .map((r) => this._mapChapter(r));
  }

  getChapter(bookId, chapterNo) {
    const row = this.db
      .prepare('SELECT * FROM chapters WHERE book_id = ? AND chapter_no = ?')
      .get(bookId, Number(chapterNo));
    return this._mapChapter(row);
  }

  upsertChapter(bookId, chapterNo, data) {
    const existing = this.getChapter(bookId, chapterNo);
    const ts = nowIso();
    const id = existing ? existing.id : makeId('ch');
    const title = data.title !== undefined ? String(data.title).trim() : (existing ? existing.title : `第${chapterNo}章`);
    const beat = data.beat !== undefined ? String(data.beat) : (existing ? existing.beat : '');
    const content = data.content !== undefined ? String(data.content) : (existing ? existing.content : '');
    const contentClean = data.contentClean !== undefined ? String(data.contentClean) : (existing ? existing.contentClean : content);
    const netChars = data.netChars !== undefined ? Number(data.netChars) : (existing ? existing.netChars : 0);
    const summary = data.summary !== undefined ? String(data.summary) : (existing ? existing.summary : '');
    const qaScore = data.qaScore !== undefined ? Number(data.qaScore) : (existing ? existing.qaScore : 0);
    const qaReport = data.qaReport !== undefined ? data.qaReport : (existing ? existing.qaReport : {});
    const rewriteCount = data.rewriteCount !== undefined ? Number(data.rewriteCount) : (existing ? existing.rewriteCount : 0);
    const status = data.status !== undefined ? String(data.status) : (existing ? existing.status : 'draft');
    const scheduledAt = data.scheduledAt !== undefined ? data.scheduledAt : (existing ? existing.scheduledAt : null);
    const publishedAt = data.publishedAt !== undefined ? data.publishedAt : (existing ? existing.publishedAt : null);

    this.db
      .prepare(
        `INSERT INTO chapters (
          id, book_id, chapter_no, title, beat, content, content_clean, net_chars,
          summary, qa_score, qa_report_json, rewrite_count, status, scheduled_at,
          published_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(book_id, chapter_no) DO UPDATE SET
          title=excluded.title, beat=excluded.beat, content=excluded.content,
          content_clean=excluded.content_clean, net_chars=excluded.net_chars,
          summary=excluded.summary, qa_score=excluded.qa_score,
          qa_report_json=excluded.qa_report_json, rewrite_count=excluded.rewrite_count,
          status=excluded.status, scheduled_at=excluded.scheduled_at,
          published_at=excluded.published_at, updated_at=excluded.updated_at`
      )
      .run(
        id, bookId, Number(chapterNo), title, beat, content, contentClean, netChars,
        summary, qaScore, JSON.stringify(qaReport), rewriteCount, status, scheduledAt,
        publishedAt, existing ? existing.createdAt : ts, ts
      );

    this.db.prepare('UPDATE books SET updated_at = ? WHERE id = ?').run(ts, bookId);
    return this.getChapter(bookId, chapterNo);
  }

  getRecentChapters(bookId, beforeChapterNo, limit = 5) {
    return this.db
      .prepare(
        'SELECT * FROM chapters WHERE book_id = ? AND chapter_no < ? ORDER BY chapter_no DESC LIMIT ?'
      )
      .all(bookId, Number(beforeChapterNo), limit)
      .map((r) => this._mapChapter(r))
      .reverse();
  }

  getTotalNetWords(bookId) {
    const row = this.db
      .prepare('SELECT COALESCE(SUM(net_chars), 0) AS total FROM chapters WHERE book_id = ?')
      .get(bookId);
    return Number(row.total || 0);
  }

  // ==================== JOBS ====================
  _mapJob(row) {
    if (!row) return null;
    return {
      id: row.id,
      bookId: row.book_id,
      type: row.type,
      status: row.status,
      params: safeJsonParse(row.params_json, {}),
      progress: safeJsonParse(row.progress_json, {}),
      logs: safeJsonParse(row.logs_json, []),
      error: row.error,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  createJob(bookId, type, params = {}) {
    const id = makeId('job');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO jobs (id, book_id, type, status, params_json, progress_json, logs_json, error, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        bookId,
        type,
        'queued',
        JSON.stringify(params),
        JSON.stringify({ completed: 0, total: 0, percent: 0, currentStep: '等待启动' }),
        JSON.stringify([]),
        null,
        ts,
        ts
      );
    return this.getJob(id);
  }

  getJob(id) {
    const row = this.db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
    return this._mapJob(row);
  }

  listJobs(bookId = null, limit = 30) {
    const rows = bookId
      ? this.db.prepare('SELECT * FROM jobs WHERE book_id = ? ORDER BY created_at DESC LIMIT ?').all(bookId, limit)
      : this.db.prepare('SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?').all(limit);
    return rows.map((r) => this._mapJob(r));
  }

  updateJob(id, patch) {
    const cur = this.getJob(id);
    if (!cur) return null;
    const ts = nowIso();
    const status = patch.status !== undefined ? patch.status : cur.status;
    const progress = patch.progress !== undefined ? { ...cur.progress, ...patch.progress } : cur.progress;
    const logs = patch.appendLog
      ? [...cur.logs.slice(-149), { ts, message: patch.appendLog, level: patch.logLevel || 'info' }]
      : (patch.logs !== undefined ? patch.logs : cur.logs);
    const error = patch.error !== undefined ? patch.error : cur.error;

    this.db
      .prepare('UPDATE jobs SET status=?, progress_json=?, logs_json=?, error=?, updated_at=? WHERE id=?')
      .run(status, JSON.stringify(progress), JSON.stringify(logs), error, ts, id);
    return this.getJob(id);
  }

  // ==================== PUBLISH CALENDAR ====================
  _mapCalendar(row) {
    if (!row) return null;
    return {
      id: row.id,
      bookId: row.book_id,
      date: row.pub_date,
      type: row.entry_type,
      chapterNos: safeJsonParse(row.chapter_nos_json, []),
      netChars: row.net_chars,
      note: row.note,
      createdAt: row.created_at
    };
  }

  listCalendarEntries(bookId, monthPrefix = null) {
    const rows = monthPrefix
      ? this.db
          .prepare('SELECT * FROM publish_calendar WHERE book_id = ? AND pub_date LIKE ? ORDER BY pub_date ASC')
          .all(bookId, `${monthPrefix}%`)
      : this.db
          .prepare('SELECT * FROM publish_calendar WHERE book_id = ? ORDER BY pub_date DESC LIMIT 60')
          .all(bookId);
    return rows.map((r) => this._mapCalendar(r));
  }

  upsertCalendarEntry(bookId, { date, type, chapterNos = [], netChars = 0, note = '' }) {
    const id = makeId('cal');
    const ts = nowIso();
    this.db
      .prepare(
        `INSERT INTO publish_calendar (id, book_id, pub_date, entry_type, chapter_nos_json, net_chars, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(book_id, pub_date) DO UPDATE SET
           entry_type = excluded.entry_type,
           chapter_nos_json = excluded.chapter_nos_json,
           net_chars = excluded.net_chars,
           note = excluded.note`
      )
      .run(id, bookId, date, type, JSON.stringify(chapterNos), Number(netChars) || 0, String(note || ''), ts);
    const row = this.db
      .prepare('SELECT * FROM publish_calendar WHERE book_id = ? AND pub_date = ?')
      .get(bookId, date);
    return this._mapCalendar(row);
  }

  exportBookBackup(bookId) {
    const book = this.getBook(bookId);
    if (!book) return null;
    return {
      exportedAt: nowIso(),
      version: '2.0.0',
      book,
      entities: this.listEntities(bookId),
      worldStates: this.listWorldStates(bookId, 200),
      outlines: this.listOutlines(bookId),
      chapters: this.listChapters(bookId),
      calendar: this.listCalendarEntries(bookId)
    };
  }
}

module.exports = { FishMirrorDB, makeId, nowIso };
