#!/usr/bin/env node
/**
 * 鱼镜 FishMirror — 七猫 / 番茄作家后台持久化登录态定时草稿箱排期脚本
 *
 * 特点：
 * 1. 严格隔离浏览器持久化 Profile：
 *    - 轨道 A（七猫）：data/profiles/qimao
 *    - 轨道 B（番茄）：data/profiles/fanqie
 * 2. 支持 --dry-run（无需安装 Playwright 即可完整校验排期文件、净字数红线与 Markdown 残渣）。
 * 3. 实跑模式复用登录态批量填入定时发布草稿箱；遇到登录过期或验证时自动暂停等待人工操作。
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const PLATFORM_ADAPTERS = {
  qimao: {
    name: '七猫中文网作家专区',
    dashboardUrl: 'https://zuozhe.qimao.com/',
    selectors: {
      newChapterBtn: 'button:has-text("新建章节"), a:has-text("新建章节")',
      titleInput: 'input[placeholder*="章节名"], input[placeholder*="标题"]',
      contentEditor: 'textarea[placeholder*="正文"], [contenteditable="true"]',
      scheduleToggle: 'label:has-text("定时发布"), input[type="checkbox"]',
      scheduleTimeInput: 'input[placeholder*="选择日期"], input[placeholder*="定时"]',
      saveDraftBtn: 'button:has-text("定时发布"), button:has-text("存草稿")'
    }
  },
  fanqie: {
    name: '番茄小说作家专区',
    dashboardUrl: 'https://fanqienovel.com/main/writer/',
    selectors: {
      newChapterBtn: 'button:has-text("新建章节"), a:has-text("新建章节")',
      titleInput: 'input[placeholder*="章节名称"], input[placeholder*="章节标题"]',
      contentEditor: '.ProseMirror, [contenteditable="true"], textarea',
      scheduleToggle: 'label:has-text("定时发布")',
      scheduleTimeInput: 'input[placeholder*="发布时间"]',
      saveDraftBtn: 'button:has-text("存草稿")'
    }
  }
};

function parseArgs(argv) {
  const args = { plan: '', dryRun: false, help: false, headless: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--help' || a === '-h') args.help = true;
    else if (a === '--dry-run') args.dryRun = true;
    else if (a === '--headless') args.headless = true;
    else if (a === '--plan' && argv[i + 1]) {
      args.plan = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

function printHelp() {
  console.log(`
鱼镜 FishMirror — 定时草稿箱排期发布器

用法:
  node scripts/schedule-publish.mjs --plan <schedule-plan.json> [--dry-run] [--headless]

参数:
  --plan <path>   由双轨工厂 POST /api/books/:id/schedule-drafts 生成的排期计划 JSON
  --dry-run       干跑校验模式：核对所有章节文件、净字数(每日≥4000)与 Markdown 残渣，不启动浏览器
  --headless      无头模式（首次登录或遇验证码请勿开启）
  --help, -h      显示帮助信息
`);
}

function countNetChars(text) {
  const matches = String(text || '').match(/[\u4e00-\u9fffA-Za-z0-9]/g);
  return matches ? matches.length : 0;
}

function waitForEnter(promptText) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(promptText, () => {
      rl.close();
      resolve();
    });
  });
}

function validatePlan(planPath) {
  if (!planPath || !fs.existsSync(planPath)) {
    throw new Error(`找不到排期计划文件：${planPath || '(未提供 --plan)'}`);
  }
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  const adapter = PLATFORM_ADAPTERS[plan.platform] || PLATFORM_ADAPTERS.qimao;
  const issues = [];
  const dailyMap = new Map();

  for (const item of plan.items || []) {
    if (!fs.existsSync(item.filePath)) {
      issues.push(`第 ${item.chapterNo} 章正文文件缺失: ${item.filePath}`);
      continue;
    }
    const content = fs.readFileSync(item.filePath, 'utf8');
    const netChars = countNetChars(content);
    if (/(^|\n)\s*#{1,6}\s|\*\*[^*\n]+\*\*/m.test(content)) {
      issues.push(`第 ${item.chapterNo} 章残留 Markdown 符号，请先重新清洗导出`);
    }
    if (netChars < 2000) {
      issues.push(`第 ${item.chapterNo} 章净字数偏少（${netChars}字），存在日更不足风险`);
    }
    dailyMap.set(item.publishDate, (dailyMap.get(item.publishDate) || 0) + netChars);
  }

  for (const [date, chars] of dailyMap.entries()) {
    if (chars < 4000) {
      issues.push(`${date} 当日排期总净字数仅 ${chars} 字（低于 4000 字全勤红线）`);
    }
  }

  return { plan, adapter, issues, dailyMap };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    process.exit(0);
  }
  if (!args.plan) {
    if (args.dryRun) {
      console.log('[FishMirror Scheduler] --dry-run 模式需要配合 --plan <schedule-plan.json> 使用。');
      printHelp();
      process.exit(0);
    }
    printHelp();
    process.exit(1);
  }

  const { plan, adapter, issues, dailyMap } = validatePlan(path.resolve(args.plan));
  console.log(`\n=== 鱼镜 FishMirror 排期发布检查 ===`);
  console.log(`作品：《${plan.bookTitle}》 | 轨道：${plan.track} | 目标平台：${adapter.name}`);
  console.log(`隔离浏览器目录：${plan.profileDir}`);
  console.log(`计划排期章数：${(plan.items || []).length} 章 | 覆盖天数：${dailyMap.size} 天`);
  for (const [date, chars] of dailyMap.entries()) {
    console.log(`  - ${date}: ${chars} 净字 ${chars >= 4000 ? '[全勤达标]' : '[⚠️ 不足4000]'}`);
  }

  if (issues.length > 0) {
    console.warn('\n⚠️ 校验发现以下问题：');
    issues.forEach((x) => console.warn(`  * ${x}`));
  } else {
    console.log('\n✅ 全部章节净字数、纯净格式与全勤红线校验通过！');
  }

  if (args.dryRun) {
    console.log('\n[DRY-RUN] 已完成预演，未操作真实浏览器。');
    process.exit(issues.length > 0 ? 2 : 0);
  }

  let playwright;
  try {
    playwright = await import('playwright');
  } catch {
    console.error('\n❌ 未检测到 playwright 依赖。如需启用浏览器自动填表，请先执行：');
    console.error('   npm install -D playwright && npx playwright install chromium');
    process.exit(1);
  }

  fs.mkdirSync(plan.profileDir, { recursive: true });
  const context = await playwright.chromium.launchPersistentContext(plan.profileDir, {
    headless: args.headless,
    viewport: { width: 1366, height: 860 }
  });
  const page = context.pages()[0] || (await context.newPage());
  await page.goto(adapter.dashboardUrl, { waitUntil: 'domcontentloaded' });

  console.log(`\n已打开 ${adapter.name}。请确认已登录并进入《${plan.bookTitle}》的章节管理页。`);
  await waitForEnter('确认就绪后按回车开始批量填入定时草稿（按 Ctrl+C 取消）...');

  for (const item of plan.items || []) {
    const bodyText = fs.readFileSync(item.filePath, 'utf8');
    console.log(`正在填入：第 ${item.chapterNo} 章《${item.title}》 → 定时 ${item.scheduledAt} (${item.netChars}净字)`);
    try {
      const btn = page.locator(adapter.selectors.newChapterBtn).first();
      if (await btn.isVisible({ timeout: 4000 }).catch(() => false)) {
        await btn.click();
      }
      await page.locator(adapter.selectors.titleInput).first().fill(item.title, { timeout: 8000 });
      const editor = page.locator(adapter.selectors.contentEditor).first();
      await editor.click({ timeout: 8000 });
      await editor.fill(bodyText);
      const timeInput = page.locator(adapter.selectors.scheduleTimeInput).first();
      if (await timeInput.isVisible({ timeout: 2000 }).catch(() => false)) {
        await timeInput.fill(item.scheduledAt);
      }
      console.log(`  ↳ 已填充正文，请在页面确认定时时间或直接点击保存。`);
      await waitForEnter('  确认本章已存草稿/定时后按回车继续下一章...');
    } catch (err) {
      console.warn(`  ⚠️ 自动定位元素失败（可能遇到登录态失效、改版或验证码）：${err.message}`);
      await waitForEnter('  请手工处理当前章后按回车继续下一章...');
    }
  }

  console.log('\n🎉 排期队列处理完毕！');
  await context.close();
}

main().catch((err) => {
  console.error(`[FishMirror Scheduler Error] ${err.message}`);
  process.exit(1);
});
