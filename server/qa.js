'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { TRACK_DEFAULTS } = require('./config');

const SENSITIVE_DICT_PATH = path.join(__dirname, 'sensitive-words.json');
let cachedSensitiveDict = null;

function loadSensitiveDict() {
  if (!cachedSensitiveDict) {
    cachedSensitiveDict = JSON.parse(fs.readFileSync(SENSITIVE_DICT_PATH, 'utf8'));
  }
  return cachedSensitiveDict;
}

const AI_CLICHE_PATTERNS = [
  '仿佛',
  '不禁',
  '不由得',
  '眼中闪过一丝',
  '眼神中闪过一丝',
  '嘴角勾起',
  '嘴角微微上扬',
  '空气仿佛凝固',
  '深吸一口气',
  '一时间',
  '令人窒息',
  '难以置信',
  '不可思议',
  '心中暗道',
  '话音未落',
  '瞳孔猛地一缩',
  '冷笑一声',
  '淡淡一笑',
  '眉头微皱',
  '若有所思',
  '神色复杂',
  '面色大变',
  '脸色骤变',
  '缓缓开口',
  '静静地看着',
  '一股寒意',
  '背脊发凉',
  '倒吸一口凉气',
  '电光石火',
  '势如破竹',
  '丝毫没有',
  '毫无疑问',
  '总而言之',
  '换句话说',
  '值得一提的是',
  '与此同时',
  '然而就在这时',
  '宛如'
];

// Rare / archaic characters that often mispronounce in TTS audiobooks (Fanqie听书)
const RARE_TTS_CHAR_REGEX = /[饕餮魑魅魍魉耄耋皴踯躅踟蹰氤氲葳蕤怄瘛疭觳觫鼗戆靁龘龖爨羼麤]/g;

function cleanNovelText(raw) {
  if (!raw) return '';
  let text = String(raw).replace(/\r\n/g, '\n');
  // Strip markdown code fences, headings, quotes, rules, emphasis
  text = text.replace(/```[\s\S]*?```/g, (m) => m.replace(/```[a-zA-Z0-9_-]*\n?/g, '').replace(/```/g, ''));
  const lines = text.split('\n');
  const cleanedLines = [];
  for (let line of lines) {
    line = line.trim();
    if (!line) continue;
    if (/^[-=*_]{3,}$/.test(line)) continue;
    if (/^>\s*💡/.test(line)) continue;
    line = line.replace(/^#{1,6}\s+/, '');
    line = line.replace(/^>\s*/, '');
    line = line.replace(/\*\*(.+?)\*\*/g, '$1');
    line = line.replace(/__(.+?)__/g, '$1');
    line = line.replace(/`([^`]+)`/g, '$1');
    // Skip redundant chapter heading line if it's purely "第X章 ..." at top
    if (cleanedLines.length === 0 && /^第[0-9一二三四五六七八九十百千万]+章/.test(line) && line.length <= 40) {
      continue;
    }
    cleanedLines.push(`　　${line.replace(/^[\u3000\s]+/, '')}`);
  }
  return cleanedLines.join('\n\n');
}

function countNetChars(text) {
  if (!text) return 0;
  // Count Chinese chars, letters, and digits only (exclude whitespace & punctuation)
  const matches = String(text).match(/[\u4e00-\u9fffA-Za-z0-9]/g);
  return matches ? matches.length : 0;
}

function extractNGrams(text, n = 8) {
  const compact = String(text || '').replace(/[\s\p{P}]/gu, '');
  const set = new Set();
  if (compact.length < n) return set;
  for (let i = 0; i <= compact.length - n; i += 1) {
    set.add(compact.slice(i, i + n));
  }
  return set;
}

function compute8GramOverlap(textA, textB) {
  const setA = extractNGrams(textA, 8);
  const setB = extractNGrams(textB, 8);
  if (setA.size === 0 || setB.size === 0) return 0;
  let shared = 0;
  for (const g of setA) {
    if (setB.has(g)) shared += 1;
  }
  return shared / setA.size;
}

function computeIntraChapterRepeat(text) {
  const compact = String(text || '').replace(/[\s\p{P}]/gu, '');
  const n = 10;
  if (compact.length < n * 2) return 0;
  const seen = new Set();
  let dup = 0;
  const total = compact.length - n + 1;
  for (let i = 0; i < total; i += 1) {
    const g = compact.slice(i, i + n);
    if (seen.has(g)) dup += 1;
    else seen.add(g);
  }
  return dup / total;
}

function scanAiCliches(text, netChars) {
  const hits = [];
  let totalCount = 0;
  for (const phrase of AI_CLICHE_PATTERNS) {
    const re = new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
    const matches = String(text).match(re);
    if (matches && matches.length > 0) {
      totalCount += matches.length;
      hits.push({ phrase, count: matches.length });
    }
  }
  hits.sort((a, b) => b.count - a.count);
  const densityPer1k = netChars > 0 ? Number(((totalCount / netChars) * 1000).toFixed(2)) : 0;
  return { totalCount, densityPer1k, hits };
}

function scanFanqieTts(cleanText) {
  const paragraphs = cleanText.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const rareMatches = cleanText.match(RARE_TTS_CHAR_REGEX) || [];
  const parensMatches = cleanText.match(/[（(][^）)\n]{2,}[）)]/g) || [];
  const longBreathless = cleanText
    .split(/[。！？!?\n]+/)
    .map((s) => s.trim())
    .filter((s) => s.replace(/[\s\p{P}]/gu, '').length > 48);

  // Detect 4+ consecutive dialogue paragraphs with no speaker/action attribution
  let consecutiveUnattributed = 0;
  let maxUnattributedRun = 0;
  for (const p of paragraphs) {
    const pureQuote = /^[“"「].+[”"」]$/.test(p) && !/(说道|问道|笑道|冷道|喊道|回道|低声|开口|摇头|抬头|盯着|转身)/.test(p);
    if (pureQuote) {
      consecutiveUnattributed += 1;
      if (consecutiveUnattributed > maxUnattributedRun) maxUnattributedRun = consecutiveUnattributed;
    } else {
      consecutiveUnattributed = 0;
    }
  }

  const issues = [];
  let ttsScore = 100;
  if (rareMatches.length > 0) {
    ttsScore -= Math.min(25, rareMatches.length * 8);
    issues.push(`含 ${rareMatches.length} 个易读错生僻字（${Array.from(new Set(rareMatches)).slice(0, 6).join('、')}）`);
  }
  if (parensMatches.length > 2) {
    ttsScore -= Math.min(25, (parensMatches.length - 2) * 6);
    issues.push(`括号内心戏/注释过多（${parensMatches.length} 处），影响番茄听书连贯性`);
  }
  if (maxUnattributedRun >= 4) {
    ttsScore -= 18;
    issues.push(`存在连续 ${maxUnattributedRun} 段无说话人归属的纯对话，听书模式易串角`);
  }
  if (longBreathless.length > 3) {
    ttsScore -= Math.min(20, (longBreathless.length - 3) * 4);
    issues.push(`存在 ${longBreathless.length} 处超长无断句（>48字），听书播报换气感差`);
  }

  ttsScore = Math.max(0, ttsScore);
  return {
    passed: ttsScore >= 75,
    score: ttsScore,
    rareCharsCount: rareMatches.length,
    parentheticalCount: parensMatches.length,
    maxUnattributedDialogueRun: maxUnattributedRun,
    longSentenceCount: longBreathless.length,
    issues
  };
}

function scanSensitiveWords(text, customForbiddenWords = []) {
  const dict = loadSensitiveDict();
  const hits = [];
  for (const [category, cfg] of Object.entries(dict.categories || {})) {
    for (const word of cfg.words || []) {
      if (!word) continue;
      const idx = text.indexOf(word);
      if (idx !== -1) {
        hits.push({
          word,
          category,
          severity: cfg.severity || 'high',
          hint: cfg.replacementHint || '请替换或改写',
          snippet: text.slice(Math.max(0, idx - 12), Math.min(text.length, idx + word.length + 12))
        });
      }
    }
  }
  for (const word of customForbiddenWords || []) {
    const w = String(word || '').trim();
    if (!w) continue;
    const idx = text.indexOf(w);
    if (idx !== -1) {
      hits.push({
        word: w,
        category: 'custom_forbidden',
        severity: 'high',
        hint: '命中本书自定义禁用词',
        snippet: text.slice(Math.max(0, idx - 12), Math.min(text.length, idx + w.length + 12))
      });
    }
  }
  return {
    passed: hits.length === 0,
    hitCount: hits.length,
    hits
  };
}

function extractJsonBlock(text) {
  const s = String(text || '').trim();
  try {
    return JSON.parse(s);
  } catch {
    const match = s.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]);
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function runQualityGates({
  text,
  track = 'qimao_auto',
  trackConfig = null,
  previousChapters = [],
  customForbiddenWords = [],
  worldState = null,
  runCritic = false,
  llmRouter = null,
  chapterNo = 1
}) {
  const cfg = trackConfig || TRACK_DEFAULTS[track] || TRACK_DEFAULTS.qimao_auto;
  const rawStr = String(text || '');
  const hadMarkdownArtifacts = /(^|\n)\s*(#{1,6}\s|[-=*_]{3,}\s*($|\n)|\*\*[^*\n]+\*\*)/m.test(rawStr);
  const cleanContent = cleanNovelText(rawStr);
  const netChars = countNetChars(cleanContent);
  const paragraphs = cleanContent.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const overlongParagraphs = paragraphs.filter((p) => countNetChars(p) > cfg.maxParagraphChars);

  const defects = [];
  let score = 100;

  // Gate A: Format & Net Word Count
  const wordCountOk = netChars >= cfg.chapterMinChars && netChars <= cfg.chapterMaxChars + 800;
  const paragraphRatioOk = paragraphs.length === 0 || (overlongParagraphs.length / paragraphs.length) <= 0.25;
  const gateAPassed = wordCountOk && paragraphRatioOk;
  if (netChars < cfg.chapterMinChars) {
    defects.push(`净字数不足：当前 ${netChars} 字，低于${cfg.label}下限 ${cfg.chapterMinChars} 字`);
    score -= Math.min(35, Math.ceil((cfg.chapterMinChars - netChars) / 40));
  } else if (netChars > cfg.chapterMaxChars + 800) {
    defects.push(`净字数偏长：当前 ${netChars} 字，超出建议上限 ${cfg.chapterMaxChars + 800} 字`);
    score -= 8;
  }
  if (!paragraphRatioOk) {
    defects.push(`手机端超长段落过多：${overlongParagraphs.length}/${paragraphs.length} 段超过 ${cfg.maxParagraphChars} 字`);
    score -= 10;
  }
  const formatGate = {
    passed: gateAPassed,
    netChars,
    minChars: cfg.chapterMinChars,
    maxChars: cfg.chapterMaxChars,
    paragraphCount: paragraphs.length,
    overlongParagraphCount: overlongParagraphs.length,
    hadMarkdownArtifacts
  };

  // Gate B: AI Clichés + Cross/Intra N-gram Dedup + Optional Fanqie TTS
  const aiScan = scanAiCliches(cleanContent, netChars);
  const intraRepeat = Number(computeIntraChapterRepeat(cleanContent).toFixed(4));
  let maxCrossOverlap = 0;
  let mostSimilarIdx = -1;
  (previousChapters || []).forEach((prevText, idx) => {
    const ov = compute8GramOverlap(cleanContent, prevText);
    if (ov > maxCrossOverlap) {
      maxCrossOverlap = ov;
      mostSimilarIdx = idx;
    }
  });
  maxCrossOverlap = Number(maxCrossOverlap.toFixed(4));

  const aiOk = aiScan.densityPer1k <= cfg.maxAiClichePer1k;
  const dedupOk = maxCrossOverlap <= cfg.maxDedupOverlap && intraRepeat <= 0.08;
  if (!aiOk) {
    const topWords = aiScan.hits.slice(0, 5).map((h) => `${h.phrase}(${h.count})`).join('、');
    defects.push(`AI套话密度超标：${aiScan.densityPer1k}/千字（上限 ${cfg.maxAiClichePer1k}），高频词：${topWords}`);
    score -= Math.min(28, Math.ceil((aiScan.densityPer1k - cfg.maxAiClichePer1k) * 8));
  }
  if (!dedupOk) {
    defects.push(`查重/复读率超标：跨章8-gram重叠 ${(maxCrossOverlap * 100).toFixed(1)}%（上限 ${(cfg.maxDedupOverlap * 100).toFixed(1)}%），章内复读 ${(intraRepeat * 100).toFixed(1)}%`);
    score -= 22;
  }

  let ttsGate = null;
  if (cfg.enableTtsCheck) {
    ttsGate = scanFanqieTts(cleanContent);
    if (!ttsGate.passed) {
      defects.push(`番茄TTS听书体检未过（${ttsGate.score}分）：${ttsGate.issues.join('；')}`);
      score -= Math.min(20, Math.ceil((100 - ttsGate.score) * 0.6));
    }
  }

  const aiAndDedupGate = {
    passed: aiOk && dedupOk && (!ttsGate || ttsGate.passed),
    aiDensityPer1k: aiScan.densityPer1k,
    maxAiClichePer1k: cfg.maxAiClichePer1k,
    aiHits: aiScan.hits.slice(0, 10),
    maxCrossOverlap,
    mostSimilarPrevIndex: mostSimilarIdx,
    intraRepeat
  };

  // Gate C: Sensitive Words Pre-Check
  const sensitiveGate = scanSensitiveWords(cleanContent, customForbiddenWords);
  if (!sensitiveGate.passed) {
    const words = sensitiveGate.hits.map((h) => h.word).join('、');
    defects.push(`命中敏感/禁用词 ${sensitiveGate.hitCount} 处：${words}`);
    score -= 40;
  }

  // Gate D: Optional LLM Critic (World-State Consistency & Hook Score)
  let criticGate = null;
  if (runCritic && llmRouter) {
    try {
      const criticRes = await llmRouter.chat({
        tier: track === 'fanqie_boutique' ? 'strong' : 'fast',
        taskType: 'critic_qa',
        meta: { chapterNo },
        temperature: 0.2,
        maxTokens: 600,
        systemPrompt:
          '你是资深中文网文质检主编。请对照世界状态账本，从开篇300字冲突、章尾断章钩子、设定一致性三方面给本章打分，并严格只返回 JSON：{"score":0-100,"openingHookScore":0-100,"cliffhangerScore":0-100,"consistencyOk":true/false,"defects":[]}',
        userPrompt: `【当前世界状态账本】\n${JSON.stringify(worldState || {}, null, 2)}\n\n【待检正文（前2600字）】\n${cleanContent.slice(0, 2600)}`
      });
      const parsed = extractJsonBlock(criticRes.content);
      if (parsed && typeof parsed.score === 'number') {
        const criticPassed = parsed.score >= (track === 'fanqie_boutique' ? 80 : 72) && parsed.consistencyOk !== false;
        criticGate = {
          passed: criticPassed,
          score: parsed.score,
          openingHookScore: parsed.openingHookScore ?? parsed.score,
          cliffhangerScore: parsed.cliffhangerScore ?? parsed.score,
          consistencyOk: parsed.consistencyOk !== false,
          defects: Array.isArray(parsed.defects) ? parsed.defects : []
        };
        if (!criticPassed) {
          defects.push(`剧情质检 Critic 未达标（${parsed.score}分）：${criticGate.defects.join('；') || '节奏或设定存在冲突'}`);
          score = Math.min(score, parsed.score);
        }
      }
    } catch (err) {
      criticGate = { passed: true, skipped: true, reason: `Critic 调用异常已跳过：${err.message}` };
    }
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  const passed =
    formatGate.passed &&
    aiAndDedupGate.passed &&
    sensitiveGate.passed &&
    (!criticGate || criticGate.passed);

  return {
    passed,
    score,
    netChars,
    cleanContent,
    gates: {
      format: formatGate,
      aiAndDedup: aiAndDedupGate,
      sensitive: sensitiveGate,
      ...(ttsGate ? { tts: ttsGate } : {}),
      ...(criticGate ? { critic: criticGate } : {})
    },
    defects
  };
}

module.exports = {
  AI_CLICHE_PATTERNS,
  cleanNovelText,
  countNetChars,
  compute8GramOverlap,
  computeIntraChapterRepeat,
  scanAiCliches,
  scanFanqieTts,
  scanSensitiveWords,
  extractJsonBlock,
  runQualityGates
};
