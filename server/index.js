'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { URL } = require('node:url');
const { ROOT_DIR, DB_PATH, GATEWAY_PRESETS, TRACK_DEFAULTS } = require('./config');
const { FishMirrorDB } = require('./db');
const { LLMRouter } = require('./llm');
const { cleanNovelText, countNetChars, runQualityGates } = require('./qa');
const { DualTrackPipeline } = require('./pipeline');
const { getCalendarSummary, recordCheckin, exportBookFiles, createSchedulePlan } = require('./exporter');

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.txt': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 12 * 1024 * 1024) {
        reject(new Error('请求体超过 12MB 上限'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('非法 JSON 请求体'));
      }
    });
    req.on('error', reject);
  });
}

function serveStaticWww(req, res, pathname) {
  const wwwDir = path.join(ROOT_DIR, 'www');
  let rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  let target = path.resolve(wwwDir, rel);
  if (!target.startsWith(wwwDir)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  // Fallback to index.txt if index.html is missing or 2-byte placeholder
  if (rel === 'index.html') {
    const htmlStat = fs.existsSync(target) ? fs.statSync(target) : null;
    if (!htmlStat || htmlStat.size < 1024) {
      const fallback = path.join(wwwDir, 'index.txt');
      if (fs.existsSync(fallback)) target = fallback;
    }
  }

  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const ext = path.extname(target).toLowerCase();
  const mime = MIME_MAP[ext] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': mime,
    'Cache-Control': 'no-cache'
  });
  fs.createReadStream(target).pipe(res);
}

function createAppServer({ dbPath = DB_PATH } = {}) {
  const startedAt = Date.now();
  const db = new FishMirrorDB(dbPath);
  const llm = new LLMRouter(db);
  const pipeline = new DualTrackPipeline(db, llm);

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization'
        });
        res.end();
        return;
      }

      const parsedUrl = new URL(req.url, 'http://127.0.0.1');
      const pathname = decodeURIComponent(parsedUrl.pathname);

      if (!pathname.startsWith('/api/')) {
        serveStaticWww(req, res, pathname);
        return;
      }

      // ==================== HEALTH & SETTINGS ====================
      if (req.method === 'GET' && pathname === '/api/health') {
        const settings = db.getSettings();
        return sendJson(res, 200, {
          ok: true,
          version: '2.0.0',
          engine: 'fishmirror-dual-track',
          sqlite: true,
          mockMode: llm.isMockEnabled(),
          uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
          gateway: {
            provider: settings.gateway.provider,
            baseUrl: settings.gateway.baseUrl,
            models: settings.gateway.models,
            hasApiKeys: settings.gateway.apiKeys.length > 0
          }
        });
      }

      if (req.method === 'GET' && pathname === '/api/settings') {
        const settings = db.getSettings();
        return sendJson(res, 200, {
          ...settings,
          presets: GATEWAY_PRESETS,
          trackDefaults: TRACK_DEFAULTS
        });
      }

      if (req.method === 'PUT' && pathname === '/api/settings') {
        const body = await readJsonBody(req);
        const saved = db.saveSettings(body);
        return sendJson(res, 200, saved);
      }

      if (req.method === 'POST' && pathname === '/api/llm/test') {
        const result = await llm.testConnection();
        return sendJson(res, 200, result);
      }

      if (req.method === 'POST' && pathname === '/api/llm/chat') {
        const body = await readJsonBody(req);
        const result = await llm.chat({
          tier: body.tier || 'body',
          model: body.model || null,
          systemPrompt: body.systemPrompt || '',
          userPrompt: body.userPrompt || '',
          temperature: body.temperature ?? 0.75,
          maxTokens: body.maxTokens ?? 3000,
          taskType: body.taskType || 'creative_tool',
          meta: body.meta || {}
        });
        return sendJson(res, 200, result);
      }

      // ==================== STANDALONE QA CHECK ====================
      if (req.method === 'POST' && pathname === '/api/qa/check') {
        const body = await readJsonBody(req);
        const track = body.track === 'fanqie_boutique' ? 'fanqie_boutique' : 'qimao_auto';
        const settings = db.getSettings();
        const report = await runQualityGates({
          text: body.content || '',
          track,
          trackConfig: settings.tracks[track],
          previousChapters: Array.isArray(body.previousChapters) ? body.previousChapters : [],
          customForbiddenWords: Array.isArray(body.customForbiddenWords) ? body.customForbiddenWords : [],
          worldState: body.worldState || null,
          runCritic: Boolean(body.runCritic),
          llmRouter: llm
        });
        return sendJson(res, 200, report);
      }

      // ==================== BOOKS CRUD ====================
      if (req.method === 'GET' && pathname === '/api/books') {
        return sendJson(res, 200, { books: db.listBooksWithStats() });
      }

      if (req.method === 'POST' && pathname === '/api/books') {
        const body = await readJsonBody(req);
        const book = db.createBook(body);
        return sendJson(res, 201, { book });
      }

      // Book-scoped routes: /api/books/:id/...
      const bookMatch = pathname.match(/^\/api\/books\/([^/]+)(\/.*)?$/);
      if (bookMatch) {
        const bookId = bookMatch[1];
        const sub = bookMatch[2] || '';
        const book = db.getBook(bookId);
        if (!book) return sendJson(res, 404, { error: '书目不存在' });

        if (!sub || sub === '/') {
          if (req.method === 'GET') {
            return sendJson(res, 200, {
              book,
              entities: db.listEntities(bookId),
              latestWorldState: db.getLatestWorldState(bookId),
              outlines: db.listOutlines(bookId),
              chapters: db.listChapters(bookId),
              calendarSummary: getCalendarSummary(db, bookId)
            });
          }
          if (req.method === 'PATCH') {
            const body = await readJsonBody(req);
            return sendJson(res, 200, { book: db.updateBook(bookId, body) });
          }
          if (req.method === 'DELETE') {
            db.deleteBook(bookId);
            return sendJson(res, 200, { ok: true });
          }
        }

        // Entities
        if (sub === '/entities' && req.method === 'GET') {
          return sendJson(res, 200, { entities: db.listEntities(bookId) });
        }
        if (sub === '/entities' && req.method === 'POST') {
          const body = await readJsonBody(req);
          return sendJson(res, 201, { entity: db.createEntity(bookId, body) });
        }
        const entMatch = sub.match(/^\/entities\/([^/]+)$/);
        if (entMatch) {
          const eid = entMatch[1];
          if (req.method === 'PUT') {
            const body = await readJsonBody(req);
            const entity = db.updateEntity(bookId, eid, body);
            return entity ? sendJson(res, 200, { entity }) : sendJson(res, 404, { error: '实体不存在' });
          }
          if (req.method === 'DELETE') {
            return sendJson(res, 200, { ok: db.deleteEntity(bookId, eid) });
          }
        }

        // World State
        if (sub === '/world-state' && req.method === 'GET') {
          return sendJson(res, 200, {
            latest: db.getLatestWorldState(bookId),
            history: db.listWorldStates(bookId, 20)
          });
        }
        if (sub === '/world-state' && req.method === 'PUT') {
          const body = await readJsonBody(req);
          const saved = db.saveWorldState(bookId, body.chapterNo || 0, body.state || body);
          return sendJson(res, 200, { latest: saved });
        }

        // Automation Jobs (Bootstrap / Batch Chapters)
        if (sub === '/bootstrap' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const job = pipeline.startBootstrapJob(bookId, body);
          return sendJson(res, 202, { job });
        }
        if (sub === '/batch-chapters' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const job = pipeline.startBatchChaptersJob(bookId, body);
          return sendJson(res, 202, { job });
        }

        // Fanqie Boutique Co-Pilot Routes
        if (sub === '/fanqie/beats' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const result = await pipeline.generateFanqieBeats(bookId, body);
          return sendJson(res, 200, result);
        }
        if (sub === '/fanqie/expand' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const result = await pipeline.expandFanqieScene(bookId, body);
          return sendJson(res, 200, result);
        }
        if (sub === '/fanqie/readiness' && req.method === 'POST') {
          const result = await pipeline.auditFanqieReadiness(bookId);
          return sendJson(res, 200, result);
        }

        // Chapters
        if (sub === '/chapters' && req.method === 'GET') {
          return sendJson(res, 200, { chapters: db.listChapters(bookId) });
        }
        const chActionMatch = sub.match(/^\/chapters\/(\d+)(\/qa|\/sync-state)?$/);
        if (chActionMatch) {
          const chNo = Number(chActionMatch[1]);
          const action = chActionMatch[2] || '';
          if (!action && req.method === 'GET') {
            const chapter = db.getChapter(bookId, chNo);
            return chapter ? sendJson(res, 200, { chapter }) : sendJson(res, 404, { error: '章节不存在' });
          }
          if (!action && req.method === 'PUT') {
            const body = await readJsonBody(req);
            const rawContent = body.content !== undefined ? body.content : undefined;
            const patch = { ...body };
            if (rawContent !== undefined) {
              patch.contentClean = cleanNovelText(rawContent);
              patch.netChars = countNetChars(patch.contentClean);
            }
            const chapter = db.upsertChapter(bookId, chNo, patch);
            return sendJson(res, 200, { chapter });
          }
          if (action === '/qa' && req.method === 'POST') {
            const body = await readJsonBody(req);
            const ch = db.getChapter(bookId, chNo);
            if (!ch) return sendJson(res, 404, { error: '章节不存在' });
            const settings = db.getSettings();
            const prevTexts = db.getRecentChapters(bookId, chNo, 5).map((c) => c.contentClean || c.content);
            const latestWs = db.getLatestWorldState(bookId);
            const qaReport = await runQualityGates({
              text: ch.content || ch.contentClean,
              track: book.track,
              trackConfig: settings.tracks[book.track],
              previousChapters: prevTexts,
              customForbiddenWords: book.forbiddenWords,
              worldState: latestWs ? latestWs.state : null,
              runCritic: Boolean(body.runCritic),
              llmRouter: llm,
              chapterNo: chNo
            });
            const updated = db.upsertChapter(bookId, chNo, {
              contentClean: qaReport.cleanContent,
              netChars: qaReport.netChars,
              qaScore: qaReport.score,
              qaReport,
              status: book.track === 'fanqie_boutique' ? ch.status : (qaReport.passed ? 'ready' : 'qa_failed')
            });
            return sendJson(res, 200, { chapter: updated, qaReport });
          }
          if (action === '/sync-state' && req.method === 'POST') {
            const synced = await pipeline.syncChapterState(bookId, chNo);
            return sendJson(res, 200, synced);
          }
        }

        // Calendar & Export & Schedule
        if (sub === '/calendar' && req.method === 'GET') {
          const month = parsedUrl.searchParams.get('month') || null;
          return sendJson(res, 200, getCalendarSummary(db, bookId, month));
        }
        if (sub === '/calendar/checkin' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const result = recordCheckin(db, bookId, body);
          return sendJson(res, 200, result);
        }
        if (sub === '/export' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const result = exportBookFiles(db, bookId, body);
          return sendJson(res, 200, result);
        }
        if (sub === '/schedule-drafts' && req.method === 'POST') {
          const body = await readJsonBody(req);
          const result = createSchedulePlan(db, bookId, body);
          return sendJson(res, 200, result);
        }
      }

      // ==================== JOBS & SSE ====================
      if (req.method === 'GET' && pathname === '/api/jobs') {
        const bookId = parsedUrl.searchParams.get('bookId') || null;
        return sendJson(res, 200, { jobs: db.listJobs(bookId, 40) });
      }

      const jobMatch = pathname.match(/^\/api\/jobs\/([^/]+)(\/cancel|\/stream)?$/);
      if (jobMatch) {
        const jobId = jobMatch[1];
        const sub = jobMatch[2] || '';
        const job = db.getJob(jobId);
        if (!job) return sendJson(res, 404, { error: '任务不存在' });

        if (!sub && req.method === 'GET') {
          return sendJson(res, 200, { job });
        }
        if (sub === '/cancel' && req.method === 'POST') {
          return sendJson(res, 200, { job: pipeline.cancelJob(jobId) });
        }
        if (sub === '/stream' && req.method === 'GET') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream; charset=utf-8',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
            'Access-Control-Allow-Origin': '*'
          });
          const writeEvent = (ev, data) => {
            res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`);
          };
          writeEvent('snapshot', job);
          if (['completed', 'failed', 'cancelled'].includes(job.status)) {
            writeEvent('done', job);
            res.end();
            return;
          }
          const listener = ({ event, data }) => {
            writeEvent(event, data);
            if (event === 'done' || event === 'error') {
              pipeline.off(`job:${jobId}`, listener);
              res.end();
            }
          };
          pipeline.on(`job:${jobId}`, listener);
          req.on('close', () => {
            pipeline.off(`job:${jobId}`, listener);
          });
          return;
        }
      }

      sendJson(res, 404, { error: `未知接口：${req.method} ${pathname}` });
    } catch (err) {
      sendJson(res, 400, { error: err.message || '请求处理失败' });
    }
  });

  return { server, db, llm, pipeline };
}

if (require.main === module) {
  const port = Number(process.env.FISHMIRROR_PORT) || 3777;
  const host = process.env.FISHMIRROR_HOST || '127.0.0.1';
  const { server, db } = createAppServer();
  server.listen(port, host, () => {
    const settings = db.getSettings();
    console.log(`[FishMirror Dual-Track Engine v2.0] 已启动: http://${host}:${port}`);
    console.log(`[FishMirror] SQLite 数据库: ${db.dbPath}`);
    console.log(`[FishMirror] 默认模型网关: ${settings.gateway.provider} -> ${settings.gateway.baseUrl}`);
    console.log(`[FishMirror] 模拟模式(MOCK): ${process.env.FISHMIRROR_MOCK_LLM === '1' ? '开启' : '关闭'}`);
  });

  const shutdown = () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createAppServer };
