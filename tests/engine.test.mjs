import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createAppServer } = require('../server/index.js');
const { cleanNovelText, countNetChars, runQualityGates } = require('../server/qa.js');

process.env.FISHMIRROR_MOCK_LLM = '1';

function makeTempDbPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fishmirror-test-'));
  return path.join(dir, 'test.db');
}

async function reqJson(baseUrl, method, urlPath, body = null) {
  const resp = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await resp.json();
  return { status: resp.status, data };
}

test('4道自动质检门禁：清洗Markdown、AI套话密度、跨章8-gram查重、敏感词与番茄TTS体检', async () => {
  const dirtyText = [
    '# 第1章 标题',
    '**他不禁深吸一口气，眼中闪过一丝冷光，嘴角勾起一抹冷笑，空气仿佛凝固，令人窒息，一时间难以置信。**',
    '这里提到了中南海和碎尸万段等高危词。',
    '（内心戏一）（内心戏二）（内心戏三）饕餮魑魅魍魉。',
    '“第一句无归属对话。”',
    '“第二句无归属对话。”',
    '“第三句无归属对话。”',
    '“第四句无归属对话。”'
  ].join('\n');

  const cleaned = cleanNovelText(dirtyText);
  assert.ok(!cleaned.includes('**'), '应清除 Markdown 加粗符号');
  assert.ok(!cleaned.includes('# 第1章'), '应清除 Markdown 标题符号');

  const fanqieQa = await runQualityGates({
    text: dirtyText,
    track: 'fanqie_boutique',
    previousChapters: [cleaned],
    customForbiddenWords: ['自定义禁词']
  });

  assert.equal(fanqieQa.passed, false);
  assert.equal(fanqieQa.gates.format.passed, false, '字数不足应被 Gate A 拦截');
  assert.equal(fanqieQa.gates.aiAndDedup.passed, false, 'AI味与查重应被 Gate B 拦截');
  assert.equal(fanqieQa.gates.sensitive.passed, false, '敏感词应被 Gate C 拦截');
  assert.ok(fanqieQa.gates.sensitive.hitCount >= 2);
  assert.ok(fanqieQa.gates.tts, '番茄轨必须开启 TTS 体检');
  assert.equal(fanqieQa.gates.tts.passed, false, '生僻字/括号/连续无归属对话应被 TTS 体检拦截');
  assert.ok(fanqieQa.gates.aiAndDedup.maxCrossOverlap > 0.8, '相同文本 8-gram 重叠率应接近 100%');
});

test('双轨端到端闭环：七猫开书+批产自动重写+18万字收尾锁+全勤日历请假上限+排期干跑', async () => {
  const dbPath = makeTempDbPath();
  const { server, db, llm, pipeline } = createAppServer({ dbPath });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Health check & Antigravity default gateway
    const health = await reqJson(baseUrl, 'GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.sqlite, true);
    assert.equal(health.data.gateway.provider, 'antigravity');
    assert.equal(health.data.gateway.baseUrl, 'http://127.0.0.1:8080/v1/chat/completions');

    // 2. Create Track A (Qimao) and Track B (Fanqie) books and verify isolation
    const qimaoRes = await reqJson(baseUrl, 'POST', '/api/books', {
      track: 'qimao_auto',
      title: '旧码头神瞳鉴宝录',
      genre: '现代都市',
      premise: '底层学徒觉醒鉴宝异能，反杀黑心商会'
    });
    assert.equal(qimaoRes.status, 201);
    const qBook = qimaoRes.data.book;
    assert.equal(qBook.platform, 'qimao');
    assert.equal(qBook.endingLockWords, 180000);

    const fanqieRes = await reqJson(baseUrl, 'POST', '/api/books', {
      track: 'fanqie_boutique',
      title: '钟楼守夜人手记',
      genre: '悬疑脑洞',
      premise: '作者原创冷峻悬疑推理',
      styleSample: '雨点砸在铁皮檐上，像一把生锈的碎钉子。'
    });
    assert.equal(fanqieRes.status, 201);
    const fBook = fanqieRes.data.book;
    assert.equal(fBook.platform, 'fanqie');
    assert.equal(fBook.endingLockWords, null);

    // 3. Track A Bootstrap Book (bible + outlines + 2 opening chapters)
    const bootRes = await reqJson(baseUrl, 'POST', `/api/books/${qBook.id}/bootstrap`, {
      openingChapters: 2,
      totalPlannedChapters: 30
    });
    assert.equal(bootRes.status, 202);
    const doneBoot = await pipeline.waitForJob(bootRes.data.job.id);
    assert.equal(doneBoot.status, 'completed');

    const qDetail = await reqJson(baseUrl, 'GET', `/api/books/${qBook.id}`);
    assert.ok(qDetail.data.entities.length >= 3, '开书应自动落库人物与道具卡');
    assert.ok(qDetail.data.outlines.length >= 20, '开书应自动写入结构化细纲');
    assert.equal(qDetail.data.chapters.length, 2);
    assert.ok(qDetail.data.chapters[0].netChars >= 2150, '每章净字数应稳超2150');
    assert.equal(qDetail.data.chapters[0].status, 'ready');

    // 4. Inject 1-time QA failure on Chapter 3 to verify automatic defect-driven rewrite!
    llm.mockFailOnceChapters.add(3);
    const batchRes = await reqJson(baseUrl, 'POST', `/api/books/${qBook.id}/batch-chapters`, {
      count: 2,
      fromChapter: 3,
      autoRewrite: true,
      maxRewrites: 2
    });
    assert.equal(batchRes.status, 202);

    // Verify SSE stream on job
    const sseResp = await fetch(`${baseUrl}/api/jobs/${batchRes.data.job.id}/stream`);
    assert.equal(sseResp.status, 200);
    const sseBody = await sseResp.text();
    assert.ok(sseBody.includes('event: snapshot'), 'SSE 应输出 snapshot 事件');
    assert.ok(sseBody.includes('event: done'), 'SSE 应以 done 事件收尾');

    const ch3 = db.getChapter(qBook.id, 3);
    assert.equal(ch3.status, 'ready', '第3章经自动重写后应质检通过并进入存稿池');
    assert.ok(ch3.rewriteCount >= 1, '第3章应记录自动重写次数 >= 1');
    assert.ok(ch3.summary.length > 10, '应自动提取滚动摘要');

    // 5. Verify Qimao 180k-word ending lock trigger
    db.updateBook(qBook.id, { endingLockWords: 4000 }); // Lower threshold in test so current ~9k net words triggers ending_arc
    const lockBatch = await reqJson(baseUrl, 'POST', `/api/books/${qBook.id}/batch-chapters`, {
      count: 1,
      fromChapter: 5
    });
    const doneLock = await pipeline.waitForJob(lockBatch.data.job.id);
    assert.equal(doneLock.status, 'completed');
    assert.equal(doneLock.progress.endingLockTriggered, true, '超过收尾锁字数后应自动激活 ending_arc');
    const latestWs = db.getLatestWorldState(qBook.id);
    assert.equal(latestWs.chapterNo, 5);
    assert.equal(latestWs.state.foreshadowing.length, 0, 'ending_arc 收尾阶段应清空/回收未解伏笔');

    // 6. Full-attendance Calendar: low buffer alert + strict max 1 leave/month rule
    const cal1 = await reqJson(baseUrl, 'GET', `/api/books/${qBook.id}/calendar?month=2026-12`);
    assert.equal(cal1.data.lowBufferAlert, true, '存稿不足7天应触发低水位报警');

    const leave1 = await reqJson(baseUrl, 'POST', `/api/books/${qBook.id}/calendar/checkin`, {
      date: '2026-12-10',
      type: 'leave'
    });
    assert.equal(leave1.status, 200);
    assert.equal(leave1.data.calendarSummary.leaveDaysUsed, 1);

    const leave2 = await reqJson(baseUrl, 'POST', `/api/books/${qBook.id}/calendar/checkin`, {
      date: '2026-12-15',
      type: 'leave'
    });
    assert.equal(leave2.status, 400, '同月第2次请假必须被硬拦截');
    assert.ok(leave2.data.error.includes('请假红线'));

    // 7. Export qimao_daily + Schedule Drafts + Dry-Run scripts/schedule-publish.mjs
    const expRes = await reqJson(baseUrl, 'POST', `/api/books/${qBook.id}/export`, {
      mode: 'qimao_daily',
      days: 3
    });
    assert.equal(expRes.status, 200);
    assert.ok(expRes.data.files.length >= 2);
    assert.equal(expRes.data.files[0].meets4000Quota, true, '七猫每日双更包必须稳超4000字');

    const schedRes = await reqJson(baseUrl, 'POST', `/api/books/${qBook.id}/schedule-drafts`, {
      days: 2,
      startDate: '2026-12-26',
      chaptersPerDay: 2
    });
    assert.equal(schedRes.status, 200);
    assert.equal(schedRes.data.plan.totalScheduledChapters, 4);
    assert.equal(schedRes.data.plan.dailySummary[0].meetsQuota, true);

    const dryOut = execFileSync(
      process.execPath,
      [path.resolve('scripts/schedule-publish.mjs'), '--plan', schedRes.data.planPath, '--dry-run'],
      { encoding: 'utf8' }
    );
    assert.ok(dryOut.includes('全勤红线校验通过'), '排期脚本 dry-run 应校验通过');

    // 8. Track B Fanqie Boutique Co-Pilot (3-variant beats + controlled expand stays draft + readiness audit)
    const beatsRes = await reqJson(baseUrl, 'POST', `/api/books/${fBook.id}/fanqie/beats`, {
      chapterNo: 1,
      authorIdea: '雨夜钟楼出现一具带着旧怀表的陌生访客',
      keyLines: '“这表停在三年前那个雨夜。”'
    });
    assert.equal(beatsRes.status, 200);
    assert.equal(beatsRes.data.variants.length, 3, '番茄轨应返回 3 套差异化细纲');

    const expandRes = await reqJson(baseUrl, 'POST', `/api/books/${fBook.id}/fanqie/expand`, {
      chapterNo: 1,
      selectedBeat: beatsRes.data.variants[0],
      authorDraft: '雨点砸在铁皮檐上，像一把生锈的碎钉子。'
    });
    assert.equal(expandRes.status, 200);
    assert.equal(expandRes.data.chapter.status, 'draft', '番茄精品轨扩写后绝不能自动发布或标记 ready');
    assert.ok(expandRes.data.qaReport.gates.tts, '番茄扩写结果必须附带 TTS 听书体检');

    const readyRes = await reqJson(baseUrl, 'POST', `/api/books/${fBook.id}/fanqie/readiness`);
    assert.equal(readyRes.status, 200);
    assert.equal(readyRes.data.readyToSign, false, '仅1章未满2万字应被签约体检拦截以保护3次申签机会');
    assert.ok(readyRes.data.blockers.length >= 1);

    // 9. Static web hosting & frontend rebrand/dual-track mount smoke verification
    const htmlResp = await fetch(`${baseUrl}/`);
    assert.equal(htmlResp.status, 200);
    const htmlText = await htmlResp.text();
    assert.ok(htmlText.includes('id="view-factory"'), '首页应挂载双轨工厂视图容器');
    assert.ok(htmlText.includes('./dual-track.js'), '首页应引入 dual-track.js 模块');
    assert.ok(htmlText.includes('V-ME-FIFTY/fishmirror-workstation'), '仓库链接应已更新为 fishmirror-workstation');
    assert.ok(!htmlText.includes('V-ME-FIFTY/yuyumojing-workstation'), '不应残留旧 GitHub 仓库链接');

    const dtJsResp = await fetch(`${baseUrl}/dual-track.js`);
    assert.equal(dtJsResp.status, 200);
    const dtJsText = await dtJsResp.text();
    assert.ok(dtJsText.includes('FishMirrorDualTrack'), 'dual-track.js 应正常托管并返回');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});
