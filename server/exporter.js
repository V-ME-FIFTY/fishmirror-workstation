'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { EXPORTS_DIR, TRACK_DEFAULTS } = require('./config');
const { cleanNovelText, countNetChars } = require('./qa');

function formatDateYmd(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function addDaysYmd(startYmd, offsetDays) {
  const base = startYmd ? new Date(`${startYmd}T00:00:00`) : new Date();
  base.setDate(base.getDate() + offsetDays);
  return formatDateYmd(base);
}

function sanitizeFileName(name) {
  return String(name || 'untitled').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 60);
}

function getCalendarSummary(db, bookId, monthKey = null) {
  const book = db.getBook(bookId);
  if (!book) throw new Error('书目不存在');
  const settings = db.getSettings();
  const trackCfg = settings.tracks[book.track] || TRACK_DEFAULTS[book.track];
  const targetMonth = monthKey || formatDateYmd(new Date()).slice(0, 7);

  const chapters = db.listChapters(bookId);
  const readyChapters = chapters.filter((c) => c.status === 'ready' || c.status === 'scheduled');
  const readyNetWords = readyChapters.reduce((s, c) => s + (c.netChars || 0), 0);
  const dailyQuota = book.dailyQuota || trackCfg.dailyQuota || 4300;
  const bufferDays = Number((readyNetWords / dailyQuota).toFixed(1));
  const bufferAlertDays = trackCfg.bufferAlertDays ?? 7;

  const monthEntries = db.listCalendarEntries(bookId, targetMonth);
  const leaveDaysUsed = monthEntries.filter((e) => e.type === 'leave').length;
  const publishedEntries = monthEntries.filter((e) => e.type === 'published');
  const publishedDaysThisMonth = publishedEntries.length;
  const publishedWordsThisMonth = publishedEntries.reduce((s, e) => s + (e.netChars || 0), 0);
  const qualifiedDaysThisMonth = publishedEntries.filter((e) => (e.netChars || 0) >= 4000).length;

  return {
    bookId,
    track: book.track,
    platform: book.platform,
    dailyQuota,
    readyChapters: readyChapters.length,
    readyNetWords,
    bufferDays,
    bufferAlertDays,
    bufferTargetDays: trackCfg.bufferTargetDays ?? 14,
    lowBufferAlert: bufferDays < bufferAlertDays,
    monthKey: targetMonth,
    leaveDaysUsed,
    leaveDaysLimit: trackCfg.monthlyLeaveLimit ?? 1,
    publishedDaysThisMonth,
    qualifiedDaysThisMonth,
    publishedWordsThisMonth,
    days: monthEntries
  };
}

function recordCheckin(db, bookId, { date, type = 'published', chapterNos = [], note = '' }) {
  const book = db.getBook(bookId);
  if (!book) throw new Error('书目不存在');
  const pubDate = date || formatDateYmd(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(pubDate)) {
    throw new Error('日期格式必须为 YYYY-MM-DD');
  }
  const monthKey = pubDate.slice(0, 7);
  const summary = getCalendarSummary(db, bookId, monthKey);

  if (type === 'leave') {
    const existingSameDay = summary.days.find((d) => d.date === pubDate && d.type === 'leave');
    if (!existingSameDay && summary.leaveDaysUsed >= summary.leaveDaysLimit) {
      throw new Error(`本月已使用 ${summary.leaveDaysUsed}/${summary.leaveDaysLimit} 天请假额度，超过平台全勤请假红线，严禁再次请假！`);
    }
    const entry = db.upsertCalendarEntry(bookId, {
      date: pubDate,
      type: 'leave',
      chapterNos: [],
      netChars: 0,
      note: note || '当月全勤请假（限1天）'
    });
    return { entry, calendarSummary: getCalendarSummary(db, bookId, monthKey) };
  }

  let totalNet = 0;
  const nums = Array.isArray(chapterNos) ? chapterNos.map(Number).filter(Boolean) : [];
  for (const chNo of nums) {
    const ch = db.getChapter(bookId, chNo);
    if (ch) {
      totalNet += ch.netChars || countNetChars(ch.contentClean || ch.content);
      db.upsertChapter(bookId, chNo, {
        status: 'published',
        publishedAt: new Date().toISOString()
      });
    }
  }
  const entry = db.upsertCalendarEntry(bookId, {
    date: pubDate,
    type: 'published',
    chapterNos: nums,
    netChars: totalNet,
    note: note || (totalNet >= 4000 ? '全勤达标打卡' : '当日更新未满4000字，请尽快补更！')
  });
  return { entry, calendarSummary: getCalendarSummary(db, bookId, monthKey) };
}

function exportBookFiles(db, bookId, { mode = 'qimao_daily', days = 14 } = {}) {
  const book = db.getBook(bookId);
  if (!book) throw new Error('书目不存在');
  const bookDir = path.join(EXPORTS_DIR, `${sanitizeFileName(book.title)}_${book.id}`);
  fs.mkdirSync(bookDir, { recursive: true });

  const chapters = db.listChapters(bookId);
  const files = [];

  if (mode === 'json_backup') {
    const backup = db.exportBookBackup(bookId);
    const outPath = path.join(bookDir, `${sanitizeFileName(book.title)}_backup.json`);
    const content = JSON.stringify(backup, null, 2);
    fs.writeFileSync(outPath, content, 'utf8');
    files.push({ name: path.basename(outPath), path: outPath, netChars: backup.chapters.reduce((s, c) => s + c.netChars, 0), chapterNos: backup.chapters.map((c) => c.chapterNo) });
    return { ok: true, mode, exportDir: bookDir, files, previewText: content.slice(0, 1500) };
  }

  if (mode === 'full_txt' || mode === 'full_md') {
    const isMd = mode === 'full_md';
    const compiled = (isMd ? `# 《${book.title}》\n\n` : `《${book.title}》\n\n`) +
      chapters
        .map((c) => {
          const clean = cleanNovelText(c.contentClean || c.content);
          return isMd ? `## ${c.title}\n\n${clean}` : `${c.title}\n\n${clean}`;
        })
        .join(isMd ? '\n\n---\n\n' : '\n\n====================\n\n');
    const ext = isMd ? 'md' : 'txt';
    const outPath = path.join(bookDir, `${sanitizeFileName(book.title)}_全本合并.${ext}`);
    fs.writeFileSync(outPath, compiled, 'utf8');
    files.push({
      name: path.basename(outPath),
      path: outPath,
      netChars: chapters.reduce((s, c) => s + (c.netChars || 0), 0),
      chapterNos: chapters.map((c) => c.chapterNo)
    });
    return { ok: true, mode, exportDir: bookDir, files, previewText: compiled.slice(0, 1800) };
  }

  if (mode === 'qimao_daily') {
    const eligible = chapters.filter((c) => c.status === 'ready' || c.status === 'scheduled' || c.status === 'draft');
    const dailyDir = path.join(bookDir, 'qimao_daily');
    fs.mkdirSync(dailyDir, { recursive: true });
    let dayIdx = 0;
    for (let i = 0; i < eligible.length && dayIdx < days; i += 2) {
      dayIdx += 1;
      const pair = eligible.slice(i, i + 2);
      const dayNetChars = pair.reduce((s, c) => s + (c.netChars || countNetChars(c.contentClean || c.content)), 0);
      const body = pair
        .map((c) => `${c.title}\n\n${cleanNovelText(c.contentClean || c.content)}`)
        .join('\n\n\n');
      const fname = `Day${String(dayIdx).padStart(2, '0')}_Ch${pair[0].chapterNo}-${pair[pair.length - 1].chapterNo}_${dayNetChars}字.txt`;
      const outPath = path.join(dailyDir, fname);
      fs.writeFileSync(outPath, body, 'utf8');
      files.push({
        name: fname,
        path: outPath,
        netChars: dayNetChars,
        meets4000Quota: dayNetChars >= 4000,
        chapterNos: pair.map((c) => c.chapterNo)
      });
    }
    return { ok: true, mode, exportDir: dailyDir, files };
  }

  // Default: fanqie_chapters (clean single chapter files)
  const chDir = path.join(bookDir, 'chapters_clean');
  fs.mkdirSync(chDir, { recursive: true });
  for (const c of chapters) {
    const clean = cleanNovelText(c.contentClean || c.content);
    const fname = `Ch${String(c.chapterNo).padStart(4, '0')}_${sanitizeFileName(c.title)}.txt`;
    const outPath = path.join(chDir, fname);
    fs.writeFileSync(outPath, `${c.title}\n\n${clean}\n`, 'utf8');
    files.push({
      name: fname,
      path: outPath,
      netChars: c.netChars || countNetChars(clean),
      chapterNos: [c.chapterNo]
    });
  }
  return { ok: true, mode: 'fanqie_chapters', exportDir: chDir, files };
}

function createSchedulePlan(db, bookId, { days = 14, startDate = null, chaptersPerDay = 2, publishTimes = ['08:00', '18:00'], markScheduled = true } = {}) {
  const book = db.getBook(bookId);
  if (!book) throw new Error('书目不存在');
  const startYmd = startDate || addDaysYmd(null, 1);
  const bookDir = path.join(EXPORTS_DIR, `${sanitizeFileName(book.title)}_${book.id}`);
  const chaptersDir = path.join(bookDir, 'scheduled_chapters');
  fs.mkdirSync(chaptersDir, { recursive: true });

  const candidates = db
    .listChapters(bookId)
    .filter((c) => c.status === 'ready' || c.status === 'scheduled');
  const maxItems = Math.min(candidates.length, Math.max(1, days) * Math.max(1, chaptersPerDay));
  const items = [];
  const dailyTotals = {};

  for (let idx = 0; idx < maxItems; idx += 1) {
    const ch = candidates[idx];
    const dayOffset = Math.floor(idx / chaptersPerDay);
    const slotIdx = idx % chaptersPerDay;
    const pubDate = addDaysYmd(startYmd, dayOffset);
    const pubTime = publishTimes[slotIdx] || publishTimes[publishTimes.length - 1] || '18:00';
    const scheduledAt = `${pubDate} ${pubTime}`;

    const clean = cleanNovelText(ch.contentClean || ch.content);
    const netChars = ch.netChars || countNetChars(clean);
    const filePath = path.join(chaptersDir, `Ch${String(ch.chapterNo).padStart(4, '0')}.txt`);
    fs.writeFileSync(filePath, clean, 'utf8');

    dailyTotals[pubDate] = (dailyTotals[pubDate] || 0) + netChars;
    items.push({
      chapterNo: ch.chapterNo,
      title: ch.title,
      publishDate: pubDate,
      publishTime: pubTime,
      scheduledAt,
      netChars,
      filePath
    });

    if (markScheduled && book.track === 'qimao_auto') {
      db.upsertChapter(bookId, ch.chapterNo, { status: 'scheduled', scheduledAt });
    }
  }

  const plan = {
    version: '2.0.0',
    generatedAt: new Date().toISOString(),
    bookId: book.id,
    bookTitle: book.title,
    track: book.track,
    platform: book.platform,
    profileDir: path.join(path.dirname(EXPORTS_DIR), 'profiles', book.platform),
    dailyQuota: book.dailyQuota,
    startDate: startYmd,
    totalScheduledChapters: items.length,
    dailySummary: Object.entries(dailyTotals).map(([date, netChars]) => ({
      date,
      netChars,
      meetsQuota: netChars >= 4000
    })),
    items
  };

  const planPath = path.join(bookDir, 'schedule-plan.json');
  fs.writeFileSync(planPath, JSON.stringify(plan, null, 2), 'utf8');

  return {
    planPath,
    plan,
    cliDryRun: `node scripts/schedule-publish.mjs --plan "${planPath}" --dry-run`,
    cliCommand: `node scripts/schedule-publish.mjs --plan "${planPath}"`
  };
}

module.exports = {
  formatDateYmd,
  getCalendarSummary,
  recordCheckin,
  exportBookFiles,
  createSchedulePlan
};
