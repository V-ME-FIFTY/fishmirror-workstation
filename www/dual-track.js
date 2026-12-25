/* 鱼镜 FishMirror — 双轨批产工厂与番茄精品精修前端模块 (v2.0) */
(function () {
  'use strict';

  const ENGINE_URL_KEY = 'fishmirror_engine_url_v2';
  const DEFAULT_ENGINE_URL = (location.protocol.startsWith('http') && /^127\.0\.0\.1$|^localhost$/i.test(location.hostname))
    ? location.origin
    : 'http://127.0.0.1:3777';

  const OFFLINE_CLICHES = [
    '仿佛', '不禁', '不由得', '眼中闪过一丝', '嘴角勾起', '空气仿佛凝固',
    '深吸一口气', '一时间', '令人窒息', '难以置信', '不可思议', '心中暗道',
    '话音未落', '瞳孔猛地一缩', '冷笑一声', '淡淡一笑', '眉头微皱', '若有所思',
    '神色复杂', '面色大变', '脸色骤变', '缓缓开口', '静静地看着', '一股寒意',
    '背脊发凉', '倒吸一口凉气', '电光石火', '毫无疑问', '总而言之', '与此同时', '宛如'
  ];

  const dtState = {
    engineUrl: localStorage.getItem(ENGINE_URL_KEY) || DEFAULT_ENGINE_URL,
    online: false,
    health: null,
    settings: null,
    books: [],
    selectedBookId: null,
    bookDetail: null,
    activeSubTab: 'ops', // 'ops' | 'chapters' | 'bible' | 'calendar' | 'settings'
    trackFilter: 'all', // 'all' | 'qimao_auto' | 'fanqie_boutique'
    activeJob: null,
    sse: null,
    fanqieBeats: null,
    fanqieSelectedBeatIdx: 0,
    fanqieExpandResult: null,
    fanqieReadiness: null,
    lastSchedule: null,
    lastExport: null,
    offlineQaResult: null
  };

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function toast(msg, type) {
    if (window.FishMirrorBridge && typeof window.FishMirrorBridge.showToast === 'function') {
      window.FishMirrorBridge.showToast(msg, type || 'info');
    } else {
      console.log(`[FishMirror ${type || 'info'}]`, msg);
    }
  }

  function refreshIcons() {
    if (window.FishMirrorBridge && typeof window.FishMirrorBridge.refreshIcons === 'function') {
      window.FishMirrorBridge.refreshIcons();
    } else if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  }

  async function api(path, options) {
    const base = dtState.engineUrl.replace(/\/+$/, '');
    const resp = await fetch(`${base}${path}`, {
      headers: { 'Content-Type': 'application/json', ...((options && options.headers) || {}) },
      ...options
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.error || `HTTP ${resp.status}`);
    }
    return data;
  }

  function runLocalOfflineQa(text, track) {
    const raw = String(text || '');
    const clean = raw
      .replace(/\r\n/g, '\n')
      .split('\n')
      .map(l => l.trim().replace(/^#{1,6}\s+/, '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/^>\s*/, ''))
      .filter(l => l && !/^[-=*_]{3,}$/.test(l))
      .map(l => '　　' + l.replace(/^[\u3000\s]+/, ''))
      .join('\n\n');
    const netChars = (clean.match(/[\u4e00-\u9fffA-Za-z0-9]/g) || []).length;
    const minChars = track === 'fanqie_boutique' ? 2050 : 2150;
    const maxAi = track === 'fanqie_boutique' ? 1.0 : 3.0;
    const aiHits = [];
    let aiTotal = 0;
    OFFLINE_CLICHES.forEach(p => {
      const m = clean.match(new RegExp(p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'));
      if (m && m.length) {
        aiTotal += m.length;
        aiHits.push({ phrase: p, count: m.length });
      }
    });
    const aiDensity = netChars > 0 ? Number(((aiTotal / netChars) * 1000).toFixed(2)) : 0;
    const parens = (clean.match(/[（(][^）)\n]{2,}[）)]/g) || []).length;
    const rare = (clean.match(/[饕餮魑魅魍魉耄耋皴踯躅踟蹰氤氲葳蕤怄瘛疭觳觫鼗戆靁龘龖爨羼麤]/g) || []).length;
    const defects = [];
    let score = 100;
    if (netChars < minChars) {
      defects.push(`净字数偏少：当前 ${netChars} 字，低于下限 ${minChars} 字`);
      score -= 25;
    }
    if (aiDensity > maxAi) {
      defects.push(`AI套话密度超标：${aiDensity}/千字（上限 ${maxAi}/千字），高频：${aiHits.slice(0, 5).map(h => h.phrase).join('、')}`);
      score -= 25;
    }
    if (track === 'fanqie_boutique' && (parens > 2 || rare > 0)) {
      defects.push(`番茄TTS听书提示：括号内心戏 ${parens} 处、生僻字 ${rare} 个，建议精简以拉高听书收益`);
      score -= 15;
    }
    return {
      offline: true,
      passed: defects.length === 0,
      score: Math.max(0, score),
      netChars,
      cleanContent: clean,
      gates: {
        format: { passed: netChars >= minChars, netChars, minChars },
        aiAndDedup: { passed: aiDensity <= maxAi, aiDensityPer1k: aiDensity, maxAiClichePer1k: maxAi, aiHits },
        ...(track === 'fanqie_boutique' ? { tts: { passed: parens <= 2 && rare === 0, score: Math.max(0, 100 - parens * 8 - rare * 10), parentheticalCount: parens, rareCharsCount: rare } } : {})
      },
      defects
    };
  }

  async function probeEngine(silent) {
    try {
      const health = await api('/api/health');
      dtState.online = Boolean(health && health.ok);
      dtState.health = health;
      const [settings, booksRes] = await Promise.all([api('/api/settings'), api('/api/books')]);
      dtState.settings = settings;
      dtState.books = booksRes.books || [];
      if (!dtState.selectedBookId && dtState.books.length > 0) {
        dtState.selectedBookId = dtState.books[0].id;
      }
      if (dtState.selectedBookId) {
        await loadBookDetail(dtState.selectedBookId);
      }
      if (!silent) toast('已连接本地双轨批产引擎 (SQLite)', 'success');
    } catch (err) {
      dtState.online = false;
      dtState.health = null;
      if (!silent) toast(`未检测到本地引擎（${dtState.engineUrl}），已切换离线体检模式`, 'warning');
    }
    render();
  }

  async function loadBookDetail(bookId) {
    if (!dtState.online || !bookId) return;
    try {
      const detail = await api(`/api/books/${bookId}`);
      dtState.bookDetail = detail;
      const jobsRes = await api(`/api/jobs?bookId=${encodeURIComponent(bookId)}`);
      if (jobsRes.jobs && jobsRes.jobs.length > 0) {
        const running = jobsRes.jobs.find(j => j.status === 'running' || j.status === 'queued') || jobsRes.jobs[0];
        dtState.activeJob = running;
        if (running.status === 'running' || running.status === 'queued') {
          attachJobStream(running.id);
        }
      } else {
        dtState.activeJob = null;
      }
    } catch (err) {
      toast(`读取书目失败：${err.message}`, 'warning');
    }
  }

  function detachJobStream() {
    if (dtState.sse) {
      dtState.sse.close();
      dtState.sse = null;
    }
  }

  function attachJobStream(jobId) {
    detachJobStream();
    const base = dtState.engineUrl.replace(/\/+$/, '');
    const es = new EventSource(`${base}/api/jobs/${jobId}/stream`);
    dtState.sse = es;

    const updateDomLogs = () => {
      const box = document.getElementById('dt-job-panel');
      if (box) {
        box.innerHTML = renderJobPanelHtml();
        refreshIcons();
        bindJobCancel();
      }
    };

    es.addEventListener('snapshot', (e) => {
      dtState.activeJob = JSON.parse(e.data);
      updateDomLogs();
    });
    es.addEventListener('progress', (e) => {
      if (dtState.activeJob) {
        dtState.activeJob.progress = JSON.parse(e.data);
        updateDomLogs();
      }
    });
    es.addEventListener('log', (e) => {
      const payload = JSON.parse(e.data);
      if (dtState.activeJob) {
        dtState.activeJob.logs = [...(dtState.activeJob.logs || []).slice(-60), payload];
        if (payload.progress) dtState.activeJob.progress = payload.progress;
        updateDomLogs();
      }
    });
    es.addEventListener('done', async (e) => {
      dtState.activeJob = JSON.parse(e.data);
      detachJobStream();
      await refreshAllData();
      toast('后台流水线任务执行结束', dtState.activeJob.status === 'completed' ? 'success' : 'warning');
    });
    es.addEventListener('error', () => {
      detachJobStream();
    });
  }

  async function refreshAllData() {
    if (!dtState.online) return;
    const booksRes = await api('/api/books');
    dtState.books = booksRes.books || [];
    if (dtState.selectedBookId) {
      await loadBookDetail(dtState.selectedBookId);
    }
    render();
  }

  function renderJobPanelHtml() {
    const job = dtState.activeJob;
    if (!job) return '<div class="text-xs text-slate-400 py-3">当前暂无运行中的后台批产任务。</div>';
    const pct = (job.progress && job.progress.percent) || 0;
    const step = (job.progress && job.progress.currentStep) || job.status;
    const badgeColor = job.status === 'completed'
      ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
      : job.status === 'running' || job.status === 'queued'
        ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
        : 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300';
    const logs = (job.logs || []).slice(-12).reverse();
    return `
      <div class="space-y-2.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 text-xs">
            <span class="px-2 py-0.5 rounded-full font-bold ${badgeColor}">${esc(job.status)}</span>
            <span class="font-semibold">${esc(job.type === 'bootstrap_book' ? '一键开书初始化' : '连续批产章节队列')}</span>
            <span class="text-slate-500 dark:text-slate-400">${esc(step)}</span>
            ${job.progress && job.progress.endingLockTriggered ? '<span class="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 font-bold text-[10px]">18万字收尾锁已激活</span>' : ''}
          </div>
          ${(job.status === 'running' || job.status === 'queued') ? `<button id="dt-btn-cancel-job" type="button" class="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 dark:bg-rose-950 text-rose-600 dark:text-rose-300 text-[11px] font-semibold">停止任务</button>` : ''}
        </div>
        <div class="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
          <div class="h-full bg-gradient-to-r from-indigo-500 to-violet-500 transition-all duration-300" style="width:${pct}%"></div>
        </div>
        <div class="max-h-40 overflow-y-auto custom-scroll rounded-xl bg-slate-950 text-slate-200 p-3 font-mono text-[11px] space-y-1">
          ${logs.length ? logs.map(l => {
            const cls = l.level === 'success' ? 'text-emerald-400' : l.level === 'warn' ? 'text-amber-300' : l.level === 'error' ? 'text-rose-400' : 'text-slate-300';
            return `<div class="${cls}">[${esc((l.ts || '').slice(11, 19))}] ${esc(l.message)}</div>`;
          }).join('') : '<div class="text-slate-500">等待日志输出...</div>'}
        </div>
      </div>
    `;
  }

  function renderQaReportCard(r) {
    if (!r) return '';
    const okCls = r.passed
      ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30'
      : 'border-rose-300 dark:border-rose-800 bg-rose-50/60 dark:bg-rose-950/30';
    return `
      <div class="rounded-xl border ${okCls} p-3.5 space-y-2 text-xs">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="font-bold flex items-center gap-2">
            <span>${r.passed ? '✅ 质检通过' : '⚠️ 质检拦截（需修改/重写）'}</span>
            <span class="px-2 py-0.5 rounded-full bg-white/80 dark:bg-slate-900 font-mono">总分 ${r.score}/100</span>
            <span class="px-2 py-0.5 rounded-full bg-white/80 dark:bg-slate-900 font-mono">净字数 ${r.netChars}</span>
          </div>
          <div class="flex flex-wrap gap-1.5 text-[11px]">
            <span class="px-2 py-0.5 rounded bg-white/70 dark:bg-slate-900">AI味 ${r.gates?.aiAndDedup?.aiDensityPer1k ?? 0}/千字</span>
            ${r.gates?.tts ? `<span class="px-2 py-0.5 rounded bg-white/70 dark:bg-slate-900">TTS听书 ${r.gates.tts.score}分</span>` : ''}
            ${r.gates?.sensitive ? `<span class="px-2 py-0.5 rounded bg-white/70 dark:bg-slate-900">敏感词 ${r.gates.sensitive.hitCount}处</span>` : ''}
          </div>
        </div>
        ${(r.defects && r.defects.length) ? `<ul class="list-disc pl-4 space-y-0.5 text-rose-700 dark:text-rose-300">${r.defects.map(d => `<li>${esc(d)}</li>`).join('')}</ul>` : '<div class="text-emerald-700 dark:text-emerald-300">全部门禁指标达标，可放心入存稿池或提交平台审核。</div>'}
      </div>
    `;
  }

  function renderOfflineMode() {
    return `
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div class="lg:col-span-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xs">
          <div class="flex items-center gap-2.5">
            <div class="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-950 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <i data-lucide="server-off" class="w-5 h-5"></i>
            </div>
            <div>
              <h3 class="font-bold text-sm">本地双轨批产引擎未启动</h3>
              <p class="text-[11px] text-slate-500">当前为纯网页离线模式，启动本地 Node 引擎后解锁 SQLite 多书库与无人值守批产。</p>
            </div>
          </div>
          <div class="p-3 rounded-xl bg-slate-950 text-emerald-400 font-mono text-xs space-y-1.5">
            <div class="text-slate-400"># 在 fishmirror-workstation 目录零依赖秒启：</div>
            <div>npm run start:engine</div>
            <div class="text-slate-400 pt-1"># 零成本离线模拟测试：</div>
            <div>npm run start:engine:mock</div>
          </div>
          <div class="flex gap-2">
            <input id="dt-engine-url-input" type="text" value="${esc(dtState.engineUrl)}" class="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono text-xs" />
            <button id="dt-btn-reconnect" type="button" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold">重新连接</button>
          </div>
        </div>

        <div class="lg:col-span-7 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 shadow-xs">
          <div class="flex items-center justify-between gap-2">
            <h3 class="font-bold text-sm flex items-center gap-2">
              <i data-lucide="shield-check" class="w-4 h-4 text-indigo-500"></i>
              离线即时双轨质检台（浏览器本地可用）
            </h3>
            <div class="flex items-center gap-2">
              <select id="dt-offline-track" class="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs">
                <option value="qimao_auto">轨道 A · 七猫标准（≥2150字）</option>
                <option value="fanqie_boutique">轨道 B · 番茄精品（严AI味+TTS体检）</option>
              </select>
              <button id="dt-btn-load-active-editor" type="button" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-xs font-medium">载入写作台正文</button>
            </div>
          </div>
          <textarea id="dt-offline-qa-text" rows="7" placeholder="粘贴章节正文，立刻检测净汉字数、Markdown残渣、AI套话密度与番茄TTS听书友好度..." class="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs leading-relaxed"></textarea>
          <div class="flex justify-end">
            <button id="dt-btn-run-offline-qa" type="button" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold">立即运行双轨质检</button>
          </div>
          <div id="dt-offline-qa-out">${renderQaReportCard(dtState.offlineQaResult)}</div>
        </div>
      </div>
    `;
  }

  function renderOnlineWorkspace() {
    const detail = dtState.bookDetail;
    const book = detail && detail.book;
    const filteredBooks = dtState.books.filter(b => dtState.trackFilter === 'all' || b.track === dtState.trackFilter);

    return `
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <!-- Left Book Matrix Sidebar -->
        <aside class="lg:col-span-3 space-y-3">
          <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 shadow-xs">
            <div class="flex items-center justify-between">
              <h3 class="font-bold text-xs uppercase tracking-wider text-slate-500">双轨多书矩阵</h3>
              <button id="dt-btn-toggle-new-book" type="button" class="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-semibold">+ 新建书目</button>
            </div>
            <div class="grid grid-cols-3 gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl text-[11px] font-semibold">
              <button data-track-filter="all" type="button" class="dt-filter-btn py-1 rounded-lg ${dtState.trackFilter === 'all' ? 'bg-white dark:bg-slate-900 text-indigo-600 shadow-xs' : 'text-slate-500'}">全部</button>
              <button data-track-filter="qimao_auto" type="button" class="dt-filter-btn py-1 rounded-lg ${dtState.trackFilter === 'qimao_auto' ? 'bg-white dark:bg-slate-900 text-amber-600 shadow-xs' : 'text-slate-500'}">七猫全勤</button>
              <button data-track-filter="fanqie_boutique" type="button" class="dt-filter-btn py-1 rounded-lg ${dtState.trackFilter === 'fanqie_boutique' ? 'bg-white dark:bg-slate-900 text-sky-600 shadow-xs' : 'text-slate-500'}">番茄精品</button>
            </div>

            <!-- Inline Create Book Form (collapsible) -->
            <div id="dt-new-book-form" class="hidden p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
              <select id="dt-nb-track" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                <option value="qimao_auto">轨道 A · 七猫全勤全自动 (22万字短打)</option>
                <option value="fanqie_boutique">轨道 B · 番茄精品养号 (人机精修+TTS)</option>
              </select>
              <input id="dt-nb-title" type="text" placeholder="书名（如：旧码头神瞳鉴宝录）" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900" />
              <input id="dt-nb-genre" type="text" value="现代都市" placeholder="题材（现代都市 / 玄幻 / 悬疑脑洞）" class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900" />
              <textarea id="dt-nb-premise" rows="2" placeholder="核心卖点 / 金手指 / 主角底色..." class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"></textarea>
              <textarea id="dt-nb-style" rows="2" placeholder="（番茄轨选填）粘贴 100~300 字你的原创样章，AI 会严格对齐此笔风..." class="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"></textarea>
              <button id="dt-btn-create-book" type="button" class="w-full py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold">创建并进入此书</button>
            </div>

            <div class="space-y-2 max-h-[520px] overflow-y-auto custom-scroll">
              ${filteredBooks.length ? filteredBooks.map(b => {
                const active = b.id === dtState.selectedBookId;
                const isQimao = b.track === 'qimao_auto';
                return `
                  <button data-select-book="${esc(b.id)}" type="button" class="dt-book-item w-full text-left p-3 rounded-xl border transition-all space-y-1.5 ${active ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/50 shadow-xs' : 'border-slate-200 dark:border-slate-800 hover:border-indigo-300 bg-slate-50/50 dark:bg-slate-950/40'}">
                    <div class="flex items-center justify-between gap-1.5">
                      <span class="font-bold text-xs truncate">《${esc(b.title)}》</span>
                      <span class="px-1.5 py-0.5 rounded text-[10px] font-bold shrink-0 ${isQimao ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' : 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'}">${isQimao ? '七猫全自动' : '番茄精品'}</span>
                    </div>
                    <div class="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                      <span>${b.chapterCount}章 · ${(b.totalNetWords / 10000).toFixed(2)}万字</span>
                      <span class="${b.bufferDays < 7 && isQimao ? 'text-rose-500 font-bold' : 'text-emerald-600 dark:text-emerald-400'}">存稿 ${b.bufferDays}天</span>
                    </div>
                  </button>
                `;
              }).join('') : '<div class="text-xs text-slate-400 text-center py-6">还没有书目，点上方「+ 新建书目」开始双轨产书。</div>'}
            </div>
          </div>
        </aside>

        <!-- Right Active Book Console -->
        <section class="lg:col-span-9 space-y-4">
          ${book ? renderActiveBookDetail(detail) : `
            <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-10 text-center space-y-3">
              <div class="text-base font-bold">新建你的第一本七猫全自动书或番茄精品书</div>
              <p class="text-xs text-slate-500 max-w-md mx-auto">两条轨道在 SQLite 中严格隔离笔风、门禁阈值与发布流程，默认直连本地 Antigravity 网关（127.0.0.1:8080）。</p>
            </div>
          `}
        </section>
      </div>
    `;
  }

  function renderActiveBookDetail(detail) {
    const { book, entities, latestWorldState, chapters, calendarSummary } = detail;
    const isQimao = book.track === 'qimao_auto';
    const totalNet = chapters.reduce((s, c) => s + (c.netChars || 0), 0);
    const pct = Math.min(100, Math.round((totalNet / Math.max(1, book.targetWords)) * 100));

    const tabs = [
      { id: 'ops', label: isQimao ? '七猫全自动产线' : '番茄人机精修与体检' },
      { id: 'chapters', label: `章节库 (${chapters.length})` },
      { id: 'bible', label: `状态账本 & 人物 (${entities.length})` },
      { id: 'calendar', label: `全勤日历 & 排期 (${calendarSummary.bufferDays}天存稿)` },
      { id: 'settings', label: '网关与分级路由' }
    ];

    let tabBody = '';
    if (dtState.activeSubTab === 'ops') {
      tabBody = isQimao ? renderQimaoOps(detail) : renderFanqieOps(detail);
    } else if (dtState.activeSubTab === 'chapters') {
      tabBody = renderChaptersTab(detail);
    } else if (dtState.activeSubTab === 'bible') {
      tabBody = renderBibleTab(detail);
    } else if (dtState.activeSubTab === 'calendar') {
      tabBody = renderCalendarTab(detail);
    } else {
      tabBody = renderGatewaySettingsTab();
    }

    return `
      <!-- Active Book Header Banner -->
      <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 shadow-xs">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div class="flex items-center gap-2 flex-wrap">
              <h3 class="text-base font-bold">《${esc(book.title)}》</h3>
              <span class="px-2 py-0.5 rounded-full text-[11px] font-bold ${isQimao ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' : 'bg-sky-100 text-sky-700 dark:bg-sky-950 dark:text-sky-300'}">${isQimao ? '轨道 A · 七猫全勤全自动' : '轨道 B · 番茄精品养号'}</span>
              <span class="text-xs text-slate-500">${esc(book.genre)}</span>
              ${isQimao && book.endingLockWords && totalNet >= book.endingLockWords ? '<span class="px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300 text-[11px] font-bold">18万字收尾锁生效中</span>' : ''}
            </div>
            <p class="text-xs text-slate-500 mt-1">${esc(book.premise || book.synopsis || '暂无卖点简介')}</p>
          </div>
          <div class="flex items-center gap-3 text-xs tabular-nums">
            <div class="text-right">
              <div class="font-bold text-indigo-600 dark:text-indigo-400">${totalNet.toLocaleString()} / ${(book.targetWords / 10000).toFixed(0)}万字 (${pct}%)</div>
              <div class="text-[11px] text-slate-500">存稿 ${calendarSummary.readyChapters}章 · 可撑 ${calendarSummary.bufferDays} 天</div>
            </div>
          </div>
        </div>
        <div class="flex flex-wrap gap-1.5 border-t border-slate-100 dark:border-slate-800 pt-3">
          ${tabs.map(t => `
            <button data-dt-subtab="${t.id}" type="button" class="dt-subtab-btn px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${dtState.activeSubTab === t.id ? 'bg-indigo-600 text-white shadow-xs' : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'}">${esc(t.label)}</button>
          `).join('')}
        </div>
      </div>

      ${tabBody}
    `;
  }

  function renderQimaoOps(detail) {
    const { chapters, calendarSummary } = detail;
    const nextCh = chapters.reduce((m, c) => Math.max(m, c.chapterNo), 0) + 1;
    return `
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 shadow-xs">
          <h4 class="font-bold text-sm flex items-center gap-2">
            <i data-lucide="sparkles" class="w-4 h-4 text-amber-500"></i>
            Step 1 · 高规格一键开书工厂
          </h4>
          <p class="text-xs text-slate-500 leading-relaxed">调用强模型一次性落库：人物卡库 + 世界观/金手指 + 30 章四幕细纲 + 初始 <code>world_state.json</code> + 黄金开篇正文。</p>
          <div class="flex items-center gap-2 text-xs">
            <label class="text-slate-500">直出开篇章数</label>
            <input id="dt-boot-opening" type="number" min="0" max="12" value="3" class="w-20 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono" />
            <button id="dt-btn-bootstrap" type="button" class="ml-auto px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold">启动一键开书</button>
          </div>
        </div>

        <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 shadow-xs">
          <h4 class="font-bold text-sm flex items-center gap-2">
            <i data-lucide="layers" class="w-4 h-4 text-indigo-500"></i>
            Step 2 · 无人值守连续批产队列
          </h4>
          <p class="text-xs text-slate-500 leading-relaxed">自动挂载出场人物卡 + 前 3 章摘要 + 状态账本，每章过 4 道质检（不达标自动带缺陷重写最多 2 次），18 万字自动切入收尾锁。</p>
          <div class="flex flex-wrap items-center gap-2 text-xs">
            <label class="text-slate-500">起始章</label>
            <input id="dt-batch-from" type="number" min="1" value="${nextCh}" class="w-16 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono" />
            <label class="text-slate-500">连跑章数</label>
            <input id="dt-batch-count" type="number" min="1" max="50" value="10" class="w-16 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono" />
            <label class="flex items-center gap-1 text-slate-600 dark:text-slate-300">
              <input id="dt-batch-rewrite" type="checkbox" checked class="rounded" /> 自动重写
            </label>
            <button id="dt-btn-batch" type="button" class="ml-auto px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold">开始挂机批产</button>
          </div>
        </div>
      </div>

      ${calendarSummary.lowBufferAlert ? `
        <div class="rounded-2xl border border-rose-300 dark:border-rose-800 bg-rose-50/70 dark:bg-rose-950/40 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div class="text-rose-700 dark:text-rose-300 font-semibold">
            ⚠️ 存稿低水位预警：当前合格存稿仅可撑 <strong>${calendarSummary.bufferDays} 天</strong>（低于 7 天安全线），建议立刻囤稿防断更丢全勤！
          </div>
          <button id="dt-btn-quick-refill" type="button" class="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold">一键补产 14 章（7天量）</button>
        </div>
      ` : ''}

      <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-2 shadow-xs">
        <h4 class="font-bold text-sm">后台流水线实时监控（SSE）</h4>
        <div id="dt-job-panel">${renderJobPanelHtml()}</div>
      </div>
    `;
  }

  function renderFanqieOps(detail) {
    const { chapters } = detail;
    const nextCh = chapters.reduce((m, c) => Math.max(m, c.chapterNo), 0) + 1;
    const r = dtState.fanqieReadiness;
    const variants = (dtState.fanqieBeats && dtState.fanqieBeats.variants) || [];

    return `
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div class="lg:col-span-7 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 shadow-xs">
          <h4 class="font-bold text-sm flex items-center gap-2">
            <i data-lucide="pen-line" class="w-4 h-4 text-sky-500"></i>
            作者定魂 · 3 版细纲推演 & 可控局部扩写
          </h4>
          <div class="grid grid-cols-4 gap-2 text-xs">
            <div class="col-span-1">
              <label class="text-[11px] text-slate-500">章节号</label>
              <input id="dt-fq-chno" type="number" min="1" value="${nextCh}" class="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono" />
            </div>
            <div class="col-span-3">
              <label class="text-[11px] text-slate-500">你的本章核心构思（3~5行剧情节点）</label>
              <input id="dt-fq-idea" type="text" placeholder="例如：雨夜旧钟楼，陌生访客亮出停在三年前的怀表，反向设局试探主角" class="w-full mt-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
            </div>
          </div>
          <div class="text-xs">
            <label class="text-[11px] text-slate-500">你预设的关键台词 / 原创草稿段落（AI 会严格保留原意）</label>
            <textarea id="dt-fq-draft" rows="3" placeholder="粘贴你手写的关键对话、金句或开场 200 字..." class="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"></textarea>
          </div>
          <div class="flex flex-wrap gap-2">
            <button id="dt-btn-fq-beats" type="button" class="px-3.5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold">推演 3 版差异化细纲</button>
            <button id="dt-btn-fq-expand" type="button" class="px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold">按选中细纲可控扩写（存草稿）</button>
          </div>

          ${variants.length ? `
            <div class="grid grid-cols-1 gap-2 pt-2">
              ${variants.map((v, i) => `
                <label class="block p-3 rounded-xl border cursor-pointer text-xs ${dtState.fanqieSelectedBeatIdx === i ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/40' : 'border-slate-200 dark:border-slate-800'}">
                  <div class="flex items-center gap-2 font-bold">
                    <input type="radio" name="dt-fq-variant" value="${i}" ${dtState.fanqieSelectedBeatIdx === i ? 'checked' : ''} />
                    <span>${esc(v.title)}</span>
                    <span class="text-[10px] font-medium text-sky-600 dark:text-sky-400">· ${esc(v.angle)}</span>
                  </div>
                  <ul class="list-disc pl-5 mt-1.5 text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
                    ${(v.beats || []).map(b => `<li>${esc(b)}</li>`).join('')}
                  </ul>
                  <div class="text-[11px] text-indigo-600 dark:text-indigo-400 mt-1">章尾钩子：${esc(v.hook)}</div>
                </label>
              `).join('')}
            </div>
          ` : ''}

          ${dtState.fanqieExpandResult ? `
            <div class="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              ${renderQaReportCard(dtState.fanqieExpandResult.qaReport)}
              <div class="flex justify-end">
                <button id="dt-btn-fq-to-workspace" type="button" class="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold">送入鱼镜写作台人工精修定稿 →</button>
              </div>
            </div>
          ` : ''}
        </div>

        <div class="lg:col-span-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 shadow-xs">
          <div class="flex items-center justify-between">
            <h4 class="font-bold text-sm flex items-center gap-2">
              <i data-lucide="award" class="w-4 h-4 text-emerald-500"></i>
              番茄签约 & 5万字书测体检
            </h4>
            <button id="dt-btn-fq-readiness" type="button" class="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold">运行专项体检</button>
          </div>
          <p class="text-[11px] text-slate-500">死保 2万 / 5万 / 8万字共 3 次申签机会：内部评分 ≥85 分且无红线阻塞才放行申签，并专项检测 TTS 听书友好度（拉高听读≥500元全勤收益）。</p>
          ${r ? `
            <div class="space-y-2.5 text-xs">
              <div class="p-3 rounded-xl ${r.readyToSign ? 'bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800' : 'bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800'}">
                <div class="font-bold text-sm">${r.readyToSign ? '✅ 达到放行标准，可提交签约评估' : '🛑 暂不建议申签，先修复阻塞项'}</div>
                <div class="text-[11px] mt-1">${esc(r.milestone)}</div>
              </div>
              <div class="grid grid-cols-2 gap-2 text-center font-mono">
                <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div class="text-base font-bold">${r.score}/${r.minScoreRequired}</div>
                  <div class="text-[10px] text-slate-500">综合签约分</div>
                </div>
                <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div class="text-base font-bold">${r.ttsAvgScore}分</div>
                  <div class="text-[10px] text-slate-500">TTS听书均分</div>
                </div>
                <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div class="text-base font-bold">${r.openingHookScore}分</div>
                  <div class="text-[10px] text-slate-500">前300字开篇</div>
                </div>
                <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div class="text-base font-bold">${r.avgAiClichePer1k}/千</div>
                  <div class="text-[10px] text-slate-500">AI味密度</div>
                </div>
              </div>
              <div class="text-[11px] text-slate-500">20~25章首测高潮检查：${esc(r.climaxCheck?.message || '')}</div>
              ${r.blockers.length ? `<ul class="list-disc pl-4 text-rose-600 dark:text-rose-400 space-y-1">${r.blockers.map(b => `<li>${esc(b)}</li>`).join('')}</ul>` : ''}
            </div>
          ` : '<div class="text-xs text-slate-400 py-8 text-center">点击右上角「运行专项体检」生成番茄签约风险评估报告。</div>'}
        </div>
      </div>
    `;
  }

  function renderChaptersTab(detail) {
    const { chapters } = detail;
    return `
      <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 shadow-xs">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h4 class="font-bold text-sm">章节列表（支持一键同步到鱼镜写作台精修或把写作台正文推回入库）</h4>
          <button id="dt-btn-push-from-workspace" type="button" class="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-300 text-xs font-semibold">将当前写作台正文同步入库</button>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-xs text-left border-collapse">
            <thead>
              <tr class="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th class="py-2 px-2">章号</th>
                <th class="py-2 px-2">标题</th>
                <th class="py-2 px-2">净字数</th>
                <th class="py-2 px-2">质检分</th>
                <th class="py-2 px-2">状态</th>
                <th class="py-2 px-2 text-right">操作</th>
              </tr>
            </thead>
            <tbody>
              ${chapters.length ? chapters.map(c => `
                <tr class="border-b border-slate-100 dark:border-slate-800/70">
                  <td class="py-2 px-2 font-mono">#${c.chapterNo}</td>
                  <td class="py-2 px-2 font-medium">${esc(c.title)}</td>
                  <td class="py-2 px-2 font-mono">${c.netChars}</td>
                  <td class="py-2 px-2 font-mono">${c.qaScore || '-'}</td>
                  <td class="py-2 px-2">
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${c.status === 'ready' || c.status === 'published' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' : c.status === 'qa_failed' ? 'bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300' : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'}">${esc(c.status)}</span>
                  </td>
                  <td class="py-2 px-2 text-right space-x-1 whitespace-nowrap">
                    <button data-ch-edit="${c.chapterNo}" type="button" class="dt-ch-edit px-2 py-1 rounded bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-300 font-medium">去写作台精修</button>
                    <button data-ch-qa="${c.chapterNo}" type="button" class="dt-ch-qa px-2 py-1 rounded bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 font-medium">复检</button>
                  </td>
                </tr>
              `).join('') : '<tr><td colspan="6" class="py-8 text-center text-slate-400">暂无章节，先启动开书或批产队列。</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderBibleTab(detail) {
    const { entities, latestWorldState } = detail;
    const wsJson = JSON.stringify((latestWorldState && latestWorldState.state) || {}, null, 2);
    return `
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div class="lg:col-span-5 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 shadow-xs">
          <h4 class="font-bold text-sm">角色卡与世界观实体（共 ${entities.length} 条）</h4>
          <div class="space-y-2 max-h-96 overflow-y-auto custom-scroll">
            ${entities.length ? entities.map(e => `
              <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
                <div class="flex items-center justify-between">
                  <span class="font-bold">${esc(e.name)}</span>
                  <span class="text-[10px] px-2 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-300">${esc(e.kind)}</span>
                </div>
                <p class="text-[11px] text-slate-500">${esc(e.content)}</p>
              </div>
            `).join('') : '<div class="text-xs text-slate-400 py-6 text-center">暂无实体，运行「一键开书」自动生成。</div>'}
          </div>
        </div>
        <div class="lg:col-span-7 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-3 shadow-xs">
          <div class="flex items-center justify-between">
            <h4 class="font-bold text-sm">结构化世界状态账本 (world_state.json · 第 ${latestWorldState ? latestWorldState.chapterNo : 0} 章快照)</h4>
            <button id="dt-btn-save-ws" type="button" class="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold">保存修订</button>
          </div>
          <textarea id="dt-ws-editor" rows="15" class="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-950 text-emerald-300 font-mono text-[11px] p-3">${esc(wsJson)}</textarea>
        </div>
      </div>
    `;
  }

  function renderCalendarTab(detail) {
    const { calendarSummary, book } = detail;
    const today = new Date().toISOString().slice(0, 10);
    return `
      <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div class="lg:col-span-6 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xs">
          <h4 class="font-bold text-sm">全勤打卡 & 存稿缓冲水位</h4>
          <div class="grid grid-cols-3 gap-2 text-center font-mono">
            <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div class="text-lg font-bold ${calendarSummary.lowBufferAlert ? 'text-rose-500' : 'text-emerald-500'}">${calendarSummary.bufferDays}天</div>
              <div class="text-[10px] text-slate-500">存稿缓冲(${calendarSummary.readyChapters}章)</div>
            </div>
            <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div class="text-lg font-bold">${calendarSummary.qualifiedDaysThisMonth}天</div>
              <div class="text-[10px] text-slate-500">本月≥4000字达标</div>
            </div>
            <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div class="text-lg font-bold">${calendarSummary.leaveDaysUsed}/${calendarSummary.leaveDaysLimit}</div>
              <div class="text-[10px] text-slate-500">本月请假额度</div>
            </div>
          </div>
          <div class="flex flex-wrap gap-2 text-xs items-center">
            <input id="dt-cal-date" type="date" value="${today}" class="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950" />
            <button id="dt-btn-checkin-leave" type="button" class="px-3 py-1.5 rounded-xl bg-amber-100 hover:bg-amber-200 dark:bg-amber-950 text-amber-800 dark:text-amber-300 font-semibold">登记本月请假(限1天)</button>
          </div>
          <div class="space-y-1.5 text-xs max-h-48 overflow-y-auto custom-scroll">
            ${(calendarSummary.days || []).map(d => `
              <div class="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <span class="font-mono">${esc(d.date)}</span>
                <span class="${d.type === 'leave' ? 'text-amber-600 font-semibold' : 'text-emerald-600 font-semibold'}">${d.type === 'leave' ? '请假' : `已发 ${d.netChars} 字`}</span>
                <span class="text-slate-400 truncate max-w-[160px]">${esc(d.note)}</span>
              </div>
            `).join('') || '<div class="text-slate-400">本月尚无打卡记录。</div>'}
          </div>
        </div>

        <div class="lg:col-span-6 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xs">
          <h4 class="font-bold text-sm">平台纯净导出 & 14 天定时草稿排期</h4>
          <p class="text-xs text-slate-500">自动清除所有 Markdown 残渣，按七猫每日双更 ≥4300 净汉字切片，或生成 Playwright 隔离浏览器排期计划。</p>
          <div class="flex flex-wrap gap-2 text-xs">
            <button data-export-mode="qimao_daily" type="button" class="dt-export-btn px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-semibold">导出七猫每日双更包</button>
            <button data-export-mode="fanqie_chapters" type="button" class="dt-export-btn px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-semibold">导出纯净分章 TXT</button>
            <button data-export-mode="full_txt" type="button" class="dt-export-btn px-3 py-2 rounded-xl bg-slate-700 hover:bg-slate-800 text-white font-semibold">全本合并 TXT</button>
            <button data-export-mode="json_backup" type="button" class="dt-export-btn px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 font-semibold">整书 JSON 备份</button>
          </div>
          <div class="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div class="flex items-center gap-2 text-xs">
              <label class="text-slate-500">排期天数</label>
              <input id="dt-sched-days" type="number" min="1" max="30" value="14" class="w-16 px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono" />
              <button id="dt-btn-make-schedule" type="button" class="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold">生成定时草稿箱排期计划</button>
            </div>
            ${dtState.lastSchedule ? `
              <div class="p-3 rounded-xl bg-slate-950 text-emerald-300 font-mono text-[11px] space-y-1.5">
                <div>已排期 ${dtState.lastSchedule.plan.totalScheduledChapters} 章 → ${esc(dtState.lastSchedule.planPath)}</div>
                <div class="text-slate-400"># 先干跑校验：</div>
                <div class="break-all">${esc(dtState.lastSchedule.cliDryRun)}</div>
                <div class="text-slate-400"># 启动持久化 Profile（${esc(book.platform)}）填表：</div>
                <div class="break-all">${esc(dtState.lastSchedule.cliCommand)}</div>
              </div>
            ` : ''}
            ${dtState.lastExport ? `
              <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-[11px] space-y-1">
                <div class="font-bold text-emerald-600">已导出 ${dtState.lastExport.files.length} 个文件至：</div>
                <div class="font-mono break-all text-slate-500">${esc(dtState.lastExport.exportDir)}</div>
              </div>
            ` : ''}
          </div>
        </div>
      </div>
    `;
  }

  function renderGatewaySettingsTab() {
    const gw = (dtState.settings && dtState.settings.gateway) || {
      provider: 'antigravity',
      baseUrl: 'http://127.0.0.1:8080/v1/chat/completions',
      apiKeys: [],
      models: { strong: 'gemini-2.5-pro', body: 'gemini-2.5-flash', fast: 'gemini-2.5-flash' }
    };
    return `
      <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-5 space-y-4 shadow-xs text-xs">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h4 class="font-bold text-sm">本地引擎大模型分级路由配置（默认本地 Antigravity 网关）</h4>
          <div class="flex gap-1.5">
            <button data-gw-preset="antigravity" type="button" class="dt-gw-preset px-2.5 py-1 rounded-lg bg-violet-100 dark:bg-violet-950 text-violet-700 dark:text-violet-300 font-bold">Antigravity 推荐</button>
            <button data-gw-preset="deepseek" type="button" class="dt-gw-preset px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 font-semibold">DeepSeek</button>
            <button data-gw-preset="gemini" type="button" class="dt-gw-preset px-2.5 py-1 rounded-lg bg-sky-100 dark:bg-sky-950 text-sky-700 dark:text-sky-300 font-semibold">Gemini</button>
          </div>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label class="text-slate-500">网关 Base URL</label>
            <input id="dt-gw-url" type="text" value="${esc(gw.baseUrl)}" class="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono" />
          </div>
          <div>
            <label class="text-slate-500">API Keys（逗号分隔多Key轮询；本地免密网关可留空）</label>
            <input id="dt-gw-keys" type="password" value="${esc((gw.apiKeys || []).join(','))}" placeholder="sk-... 或留空" class="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono" />
          </div>
          <div>
            <label class="text-slate-500">强模型 Strong（开书 / 前12章 / 番茄精修）</label>
            <input id="dt-gw-strong" type="text" value="${esc(gw.models.strong)}" class="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono" />
          </div>
          <div>
            <label class="text-slate-500">正文模型 Body（七猫中后期批产）</label>
            <input id="dt-gw-body" type="text" value="${esc(gw.models.body)}" class="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono" />
          </div>
          <div>
            <label class="text-slate-500">轻量模型 Fast（状态账本 / 摘要 / Critic）</label>
            <input id="dt-gw-fast" type="text" value="${esc(gw.models.fast)}" class="w-full mt-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 font-mono" />
          </div>
        </div>
        <div class="flex flex-wrap gap-2 justify-end">
          <button id="dt-btn-test-gw" type="button" class="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 font-semibold">测试网关连通性</button>
          <button id="dt-btn-save-gw" type="button" class="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold">保存路由配置</button>
        </div>
      </div>
    `;
  }

  function render() {
    const root = document.getElementById('factory-root');
    if (!root) return;

    const statusBadge = dtState.online
      ? `<span class="px-2.5 py-1 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-1.5"><span class="w-2 h-2 rounded-full bg-emerald-500"></span>本地双轨引擎已连接 (SQLite${dtState.health && dtState.health.mockMode ? ' · MOCK' : ''})</span>`
      : `<span class="px-2.5 py-1 rounded-full bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 text-xs font-bold flex items-center gap-1.5"><span class="w-2 h-2 rounded-full bg-amber-500"></span>纯网页离线模式</span>`;

    root.innerHTML = `
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
        <div>
          <h2 class="text-lg font-bold flex items-center gap-2">
            <i data-lucide="factory" class="w-5 h-5 text-indigo-500"></i>
            鱼镜 FishMirror · 双轨批产与全勤工厂
          </h2>
          <p class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">轨道 A（七猫 22 万字全勤全自动）与轨道 B（番茄精品人机协写 + TTS/签约体检）严格隔离并行。</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          ${statusBadge}
          <button id="dt-btn-refresh" type="button" class="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 text-xs font-semibold">刷新状态</button>
        </div>
      </div>

      ${dtState.online ? renderOnlineWorkspace() : renderOfflineMode()}
    `;

    bindRenderedEvents();
    refreshIcons();
  }

  function bindJobCancel() {
    const btn = document.getElementById('dt-btn-cancel-job');
    if (btn && dtState.activeJob) {
      btn.onclick = async () => {
        try {
          await api(`/api/jobs/${dtState.activeJob.id}/cancel`, { method: 'POST' });
          toast('已发送停止指令', 'warning');
          await refreshAllData();
        } catch (err) {
          toast(err.message, 'warning');
        }
      };
    }
  }

  function bindRenderedEvents() {
    const btnRefresh = document.getElementById('dt-btn-refresh');
    if (btnRefresh) btnRefresh.onclick = () => probeEngine(false);

    // Offline events
    const btnReconnect = document.getElementById('dt-btn-reconnect');
    if (btnReconnect) {
      btnReconnect.onclick = () => {
        const val = (document.getElementById('dt-engine-url-input').value || '').trim();
        if (val) {
          dtState.engineUrl = val;
          localStorage.setItem(ENGINE_URL_KEY, val);
        }
        probeEngine(false);
      };
    }
    const btnLoadEd = document.getElementById('dt-btn-load-active-editor');
    if (btnLoadEd) {
      btnLoadEd.onclick = () => {
        const active = window.FishMirrorBridge && window.FishMirrorBridge.getActiveFile();
        if (active && active.content) {
          document.getElementById('dt-offline-qa-text').value = active.content;
          toast(`已载入「${active.title}」正文`, 'success');
        } else {
          toast('写作台当前文档为空', 'warning');
        }
      };
    }
    const btnOffQa = document.getElementById('dt-btn-run-offline-qa');
    if (btnOffQa) {
      btnOffQa.onclick = () => {
        const txt = document.getElementById('dt-offline-qa-text').value;
        const track = document.getElementById('dt-offline-track').value;
        dtState.offlineQaResult = runLocalOfflineQa(txt, track);
        document.getElementById('dt-offline-qa-out').innerHTML = renderQaReportCard(dtState.offlineQaResult);
      };
    }

    // Online sidebar events
    const btnToggleNew = document.getElementById('dt-btn-toggle-new-book');
    if (btnToggleNew) {
      btnToggleNew.onclick = () => {
        const f = document.getElementById('dt-new-book-form');
        if (f) f.classList.toggle('hidden');
      };
    }
    document.querySelectorAll('.dt-filter-btn').forEach(btn => {
      btn.onclick = () => {
        dtState.trackFilter = btn.dataset.trackFilter;
        render();
      };
    });
    const btnCreateBook = document.getElementById('dt-btn-create-book');
    if (btnCreateBook) {
      btnCreateBook.onclick = async () => {
        try {
          const track = document.getElementById('dt-nb-track').value;
          const title = document.getElementById('dt-nb-title').value.trim();
          const genre = document.getElementById('dt-nb-genre').value.trim() || '现代都市';
          const premise = document.getElementById('dt-nb-premise').value.trim();
          const styleSample = document.getElementById('dt-nb-style').value.trim();
          if (!title) return toast('请先输入书名', 'warning');
          const res = await api('/api/books', {
            method: 'POST',
            body: JSON.stringify({ track, title, genre, premise, styleSample })
          });
          dtState.selectedBookId = res.book.id;
          dtState.activeSubTab = 'ops';
          dtState.fanqieBeats = null;
          dtState.fanqieExpandResult = null;
          dtState.fanqieReadiness = null;
          await refreshAllData();
          toast(`已创建《${res.book.title}》`, 'success');
        } catch (err) {
          toast(err.message, 'warning');
        }
      };
    }
    document.querySelectorAll('.dt-book-item').forEach(btn => {
      btn.onclick = async () => {
        dtState.selectedBookId = btn.dataset.selectBook;
        dtState.fanqieBeats = null;
        dtState.fanqieExpandResult = null;
        dtState.fanqieReadiness = null;
        dtState.lastSchedule = null;
        dtState.lastExport = null;
        await loadBookDetail(dtState.selectedBookId);
        render();
      };
    });
    document.querySelectorAll('.dt-subtab-btn').forEach(btn => {
      btn.onclick = () => {
        dtState.activeSubTab = btn.dataset.dtSubtab;
        render();
      };
    });

    bindJobCancel();

    const bookId = dtState.selectedBookId;
    if (!bookId) return;

    // Track A buttons
    const btnBoot = document.getElementById('dt-btn-bootstrap');
    if (btnBoot) {
      btnBoot.onclick = async () => {
        try {
          const openingChapters = Number(document.getElementById('dt-boot-opening').value) || 0;
          const res = await api(`/api/books/${bookId}/bootstrap`, {
            method: 'POST',
            body: JSON.stringify({ openingChapters, totalPlannedChapters: 100 })
          });
          dtState.activeJob = res.job;
          attachJobStream(res.job.id);
          toast('一键开书流水线已启动', 'success');
        } catch (err) {
          toast(err.message, 'warning');
        }
      };
    }

    const startBatch = async (fromChapter, count, autoRewrite) => {
      try {
        const res = await api(`/api/books/${bookId}/batch-chapters`, {
          method: 'POST',
          body: JSON.stringify({ fromChapter, count, autoRewrite, maxRewrites: 2, runCritic: true })
        });
        dtState.activeJob = res.job;
        attachJobStream(res.job.id);
        toast(`已启动连续批产 ${count} 章队列`, 'success');
      } catch (err) {
        toast(err.message, 'warning');
      }
    };

    const btnBatch = document.getElementById('dt-btn-batch');
    if (btnBatch) {
      btnBatch.onclick = () => {
        const from = Number(document.getElementById('dt-batch-from').value) || 1;
        const count = Number(document.getElementById('dt-batch-count').value) || 5;
        const autoRewrite = document.getElementById('dt-batch-rewrite').checked;
        startBatch(from, count, autoRewrite);
      };
    }
    const btnRefill = document.getElementById('dt-btn-quick-refill');
    if (btnRefill) {
      btnRefill.onclick = () => {
        const chapters = (dtState.bookDetail && dtState.bookDetail.chapters) || [];
        const nextCh = chapters.reduce((m, c) => Math.max(m, c.chapterNo), 0) + 1;
        startBatch(nextCh, 14, true);
      };
    }

    // Track B buttons
    const btnFqBeats = document.getElementById('dt-btn-fq-beats');
    if (btnFqBeats) {
      btnFqBeats.onclick = async () => {
        try {
          btnFqBeats.disabled = true;
          const chapterNo = Number(document.getElementById('dt-fq-chno').value) || 1;
          const authorIdea = document.getElementById('dt-fq-idea').value.trim();
          const keyLines = document.getElementById('dt-fq-draft').value.trim();
          dtState.fanqieBeats = await api(`/api/books/${bookId}/fanqie/beats`, {
            method: 'POST',
            body: JSON.stringify({ chapterNo, authorIdea, keyLines })
          });
          dtState.fanqieSelectedBeatIdx = 0;
          render();
          toast('已生成 3 套差异化番茄细纲', 'success');
        } catch (err) {
          toast(err.message, 'warning');
        } finally {
          btnFqBeats.disabled = false;
        }
      };
    }
    document.querySelectorAll('input[name="dt-fq-variant"]').forEach(el => {
      el.onchange = () => {
        dtState.fanqieSelectedBeatIdx = Number(el.value) || 0;
      };
    });
    const btnFqExpand = document.getElementById('dt-btn-fq-expand');
    if (btnFqExpand) {
      btnFqExpand.onclick = async () => {
        try {
          btnFqExpand.disabled = true;
          const chapterNo = Number(document.getElementById('dt-fq-chno').value) || 1;
          const authorDraft = document.getElementById('dt-fq-draft').value.trim();
          const variants = (dtState.fanqieBeats && dtState.fanqieBeats.variants) || [];
          const selectedBeat = variants[dtState.fanqieSelectedBeatIdx] || document.getElementById('dt-fq-idea').value.trim();
          dtState.fanqieExpandResult = await api(`/api/books/${bookId}/fanqie/expand`, {
            method: 'POST',
            body: JSON.stringify({ chapterNo, selectedBeat, authorDraft })
          });
          await refreshAllData();
          toast('已完成可控扩写并存为草稿（未自动发布）', 'success');
        } catch (err) {
          toast(err.message, 'warning');
        } finally {
          btnFqExpand.disabled = false;
        }
      };
    }
    const btnFqToWs = document.getElementById('dt-btn-fq-to-workspace');
    if (btnFqToWs && dtState.fanqieExpandResult && window.FishMirrorBridge) {
      btnFqToWs.onclick = () => {
        const ch = dtState.fanqieExpandResult.chapter;
        const b = dtState.bookDetail.book;
        window.FishMirrorBridge.loadChapterIntoWorkspace({
          bookTitle: b.title,
          genre: b.genre,
          title: ch.title,
          content: dtState.fanqieExpandResult.content,
          chapterNo: ch.chapterNo
        });
        toast(`已送入写作台精修《${ch.title}》`, 'success');
      };
    }
    const btnFqReady = document.getElementById('dt-btn-fq-readiness');
    if (btnFqReady) {
      btnFqReady.onclick = async () => {
        try {
          dtState.fanqieReadiness = await api(`/api/books/${bookId}/fanqie/readiness`, { method: 'POST', body: '{}' });
          render();
          toast('番茄签约与书测体检完成', 'success');
        } catch (err) {
          toast(err.message, 'warning');
        }
      };
    }

    // Chapters tab
    document.querySelectorAll('.dt-ch-edit').forEach(btn => {
      btn.onclick = () => {
        const chNo = Number(btn.dataset.chEdit);
        const ch = dtState.bookDetail.chapters.find(c => c.chapterNo === chNo);
        if (ch && window.FishMirrorBridge) {
          window.FishMirrorBridge.loadChapterIntoWorkspace({
            bookTitle: dtState.bookDetail.book.title,
            genre: dtState.bookDetail.book.genre,
            title: ch.title,
            content: ch.contentClean || ch.content,
            chapterNo: ch.chapterNo
          });
        }
      };
    });
    document.querySelectorAll('.dt-ch-qa').forEach(btn => {
      btn.onclick = async () => {
        try {
          const chNo = Number(btn.dataset.chQa);
          const res = await api(`/api/books/${bookId}/chapters/${chNo}/qa`, { method: 'POST', body: JSON.stringify({ runCritic: true }) });
          await refreshAllData();
          toast(`第${chNo}章复检：${res.qaReport.score}分 (${res.qaReport.passed ? '通过' : '拦截'})`, res.qaReport.passed ? 'success' : 'warning');
        } catch (err) {
          toast(err.message, 'warning');
        }
      };
    });
    const btnPushWs = document.getElementById('dt-btn-push-from-workspace');
    if (btnPushWs) {
      btnPushWs.onclick = async () => {
        try {
          const active = window.FishMirrorBridge && window.FishMirrorBridge.getActiveFile();
          if (!active || !active.content.trim()) return toast('写作台当前正文为空', 'warning');
          const m = String(active.title || '').match(/(\d+)/);
          const chNo = m ? Number(m[1]) : (dtState.bookDetail.chapters.length + 1);
          await api(`/api/books/${bookId}/chapters/${chNo}`, {
            method: 'PUT',
            body: JSON.stringify({ title: active.title, content: active.content })
          });
          await api(`/api/books/${bookId}/chapters/${chNo}/qa`, { method: 'POST', body: JSON.stringify({ runCritic: false }) });
          await refreshAllData();
          toast(`已将写作台《${active.title}》入库为第 ${chNo} 章并完成质检`, 'success');
        } catch (err) {
          toast(err.message, 'warning');
        }
      };
    }

    // World State editor
    const btnSaveWs = document.getElementById('dt-btn-save-ws');
    if (btnSaveWs) {
      btnSaveWs.onclick = async () => {
        try {
          const parsed = JSON.parse(document.getElementById('dt-ws-editor').value);
          const chNo = (dtState.bookDetail.latestWorldState && dtState.bookDetail.latestWorldState.chapterNo) || 0;
          await api(`/api/books/${bookId}/world-state`, { method: 'PUT', body: JSON.stringify({ chapterNo: chNo, state: parsed }) });
          await refreshAllData();
          toast('世界状态账本已更新', 'success');
        } catch (err) {
          toast(`JSON 解析或保存失败：${err.message}`, 'warning');
        }
      };
    }

    // Calendar & Export & Schedule
    const btnLeave = document.getElementById('dt-btn-checkin-leave');
    if (btnLeave) {
      btnLeave.onclick = async () => {
        try {
          const date = document.getElementById('dt-cal-date').value;
          await api(`/api/books/${bookId}/calendar/checkin`, {
            method: 'POST',
            body: JSON.stringify({ date, type: 'leave' })
          });
          await refreshAllData();
          toast(`已登记 ${date} 请假（请珍惜本月唯一额度）`, 'success');
        } catch (err) {
          toast(err.message, 'warning');
        }
      };
    }
    document.querySelectorAll('.dt-export-btn').forEach(btn => {
      btn.onclick = async () => {
        try {
          const mode = btn.dataset.exportMode;
          dtState.lastExport = await api(`/api/books/${bookId}/export`, { method: 'POST', body: JSON.stringify({ mode, days: 14 }) });
          render();
          toast(`导出完成：共 ${dtState.lastExport.files.length} 个文件`, 'success');
        } catch (err) {
          toast(err.message, 'warning');
        }
      };
    });
    const btnSched = document.getElementById('dt-btn-make-schedule');
    if (btnSched) {
      btnSched.onclick = async () => {
        try {
          const days = Number(document.getElementById('dt-sched-days').value) || 14;
          dtState.lastSchedule = await api(`/api/books/${bookId}/schedule-drafts`, {
            method: 'POST',
            body: JSON.stringify({ days, chaptersPerDay: 2, publishTimes: ['08:00', '18:00'] })
          });
          await refreshAllData();
          toast(`已生成 ${dtState.lastSchedule.plan.totalScheduledChapters} 章定时草稿箱排期计划`, 'success');
        } catch (err) {
          toast(err.message, 'warning');
        }
      };
    }

    // Gateway Settings
    document.querySelectorAll('.dt-gw-preset').forEach(btn => {
      btn.onclick = () => {
        const p = btn.dataset.gwPreset;
        const presets = (dtState.settings && dtState.settings.presets) || {};
        const cfg = presets[p];
        if (!cfg) return;
        document.getElementById('dt-gw-url').value = cfg.baseUrl;
        document.getElementById('dt-gw-strong').value = cfg.models.strong;
        document.getElementById('dt-gw-body').value = cfg.models.body;
        document.getElementById('dt-gw-fast').value = cfg.models.fast;
        toast(`已填入 ${cfg.label}`, 'info');
      };
    });
    const btnSaveGw = document.getElementById('dt-btn-save-gw');
    if (btnSaveGw) {
      btnSaveGw.onclick = async () => {
        try {
          const baseUrl = document.getElementById('dt-gw-url').value.trim();
          const apiKeys = document.getElementById('dt-gw-keys').value.split(',').map(s => s.trim()).filter(Boolean);
          const strong = document.getElementById('dt-gw-strong').value.trim();
          const body = document.getElementById('dt-gw-body').value.trim();
          const fast = document.getElementById('dt-gw-fast').value.trim();
          const provider = /127\.0\.0\.1|localhost/i.test(baseUrl) ? 'antigravity' : /deepseek/i.test(baseUrl) ? 'deepseek' : /googleapis/i.test(baseUrl) ? 'gemini' : 'openai';
          dtState.settings = await api('/api/settings', {
            method: 'PUT',
            body: JSON.stringify({ gateway: { provider, baseUrl, apiKeys, models: { strong, body, fast } } })
          });
          toast('网关与分级路由配置已保存到 SQLite', 'success');
        } catch (err) {
          toast(err.message, 'warning');
        }
      };
    }
    const btnTestGw = document.getElementById('dt-btn-test-gw');
    if (btnTestGw) {
      btnTestGw.onclick = async () => {
        try {
          const res = await api('/api/llm/test', { method: 'POST', body: '{}' });
          toast(res.ok ? `网关连通成功 (${res.latencyMs}ms · ${res.model})` : `连通失败：${res.error}`, res.ok ? 'success' : 'warning');
        } catch (err) {
          toast(err.message, 'warning');
        }
      };
    }
  }

  // Bind Workspace quick QA button (#btn-editor-qa)
  function bindWorkspaceQaButton() {
    const btn = document.getElementById('btn-editor-qa');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      const active = window.FishMirrorBridge && window.FishMirrorBridge.getActiveFile();
      const content = active ? active.content : '';
      if (!content || !content.trim()) {
        toast('当前编辑器正文为空，先写一点内容再体检吧', 'warning');
        return;
      }
      const track = (dtState.bookDetail && dtState.bookDetail.book && dtState.bookDetail.book.track) || 'fanqie_boutique';
      let report;
      try {
        if (dtState.online) {
          report = await api('/api/qa/check', {
            method: 'POST',
            body: JSON.stringify({ track, content })
          });
        } else {
          report = runLocalOfflineQa(content, track);
        }
      } catch {
        report = runLocalOfflineQa(content, track);
      }

      let modal = document.getElementById('dt-qa-modal');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'dt-qa-modal';
        modal.className = 'fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-xs';
        document.body.appendChild(modal);
      }
      modal.innerHTML = `
        <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 w-full max-w-lg shadow-2xl overflow-hidden animate-in">
          <div class="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 class="font-bold text-sm">双轨实时质检报告 · 《${esc(active.title)}》</h3>
            <button id="dt-qa-close" type="button" class="px-2 py-1 rounded-lg text-xs text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">关闭</button>
          </div>
          <div class="p-5 space-y-3">
            ${renderQaReportCard(report)}
            <div class="flex justify-end gap-2">
              <button id="dt-qa-apply-clean" type="button" class="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold">一键清洗 Markdown 并格式化缩进</button>
            </div>
          </div>
        </div>
      `;
      modal.classList.remove('hidden');
      document.getElementById('dt-qa-close').onclick = () => modal.classList.add('hidden');
      document.getElementById('dt-qa-apply-clean').onclick = () => {
        const ta = document.getElementById('editor-textarea');
        if (ta && report.cleanContent) {
          ta.value = report.cleanContent;
          ta.dispatchEvent(new Event('input', { bubbles: true }));
          toast('已应用纯净排版（去除 Markdown 符号并规范缩进）', 'success');
        }
        modal.classList.add('hidden');
      };
    });
  }

  window.FishMirrorDualTrack = {
    isEngineOnline: () => dtState.online,
    callEngineLlm: (payload) => api('/api/llm/chat', { method: 'POST', body: JSON.stringify(payload) }),
    probeEngine,
    render
  };

  bindWorkspaceQaButton();
  probeEngine(true);
})();
