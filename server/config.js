'use strict';

const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = process.env.FISHMIRROR_DATA_DIR || path.join(ROOT_DIR, 'data');
const DB_PATH = process.env.FISHMIRROR_DB_PATH || path.join(DATA_DIR, 'fishmirror.db');
const EXPORTS_DIR = path.join(DATA_DIR, 'exports');
const PROFILES_DIR = path.join(DATA_DIR, 'profiles');

const GATEWAY_PRESETS = {
  antigravity: {
    provider: 'antigravity',
    label: '本地 Antigravity 网关（免密推荐）',
    baseUrl: 'http://127.0.0.1:8080/v1/chat/completions',
    models: {
      strong: 'gemini-2.5-pro',
      body: 'gemini-2.5-flash',
      fast: 'gemini-2.5-flash'
    }
  },
  deepseek: {
    provider: 'deepseek',
    label: 'DeepSeek 官方（批量高性价比）',
    baseUrl: 'https://api.deepseek.com/v1/chat/completions',
    models: {
      strong: 'deepseek-reasoner',
      body: 'deepseek-chat',
      fast: 'deepseek-chat'
    }
  },
  gemini: {
    provider: 'gemini',
    label: 'Gemini 官方（OpenAI 兼容端点）',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
    models: {
      strong: 'gemini-2.5-pro',
      body: 'gemini-2.5-flash',
      fast: 'gemini-2.5-flash'
    }
  },
  openai: {
    provider: 'openai',
    label: 'OpenAI / 聚合兼容接口',
    baseUrl: 'https://api.openai.com/v1/chat/completions',
    models: {
      strong: 'gpt-4o',
      body: 'gpt-4o-mini',
      fast: 'gpt-4o-mini'
    }
  }
};

const TRACK_DEFAULTS = {
  qimao_auto: {
    track: 'qimao_auto',
    label: '轨道 A · 七猫全勤全自动工厂',
    platform: 'qimao',
    targetWords: 220000,
    endingLockWords: 180000,
    dailyQuota: 4300,
    chapterMinChars: 2150,
    chapterMaxChars: 2600,
    maxParagraphChars: 110,
    maxAiClichePer1k: 3.0,
    maxDedupOverlap: 0.05,
    enableTtsCheck: false,
    bufferAlertDays: 7,
    bufferTargetDays: 14,
    monthlyLeaveLimit: 1,
    allowAutoPublishQueue: true,
    defaultStyleGuide:
      '七猫快节奏免费爽文风格：开篇300字直给冲突，情绪起伏明快，人物立场鲜明，章尾留强钩子，短段落易读，杜绝说教与水字数。'
  },
  fanqie_boutique: {
    track: 'fanqie_boutique',
    label: '轨道 B · 番茄精品养号协作台',
    platform: 'fanqie',
    targetWords: 300000,
    endingLockWords: null,
    dailyQuota: 4200,
    chapterMinChars: 2050,
    chapterMaxChars: 2500,
    maxParagraphChars: 100,
    maxAiClichePer1k: 1.0,
    maxDedupOverlap: 0.03,
    enableTtsCheck: true,
    signReadinessMinScore: 85,
    bufferAlertDays: 5,
    bufferTargetDays: 10,
    monthlyLeaveLimit: 1,
    allowAutoPublishQueue: false,
    defaultStyleGuide:
      '番茄精品高留存风格：严格贴合作者设定与样章笔风，多用具体动作、细节和自然口语对话推动剧情，严禁套用廉价爽文模板与AI高频套话，兼顾TTS听书流畅度。'
  }
};

function parseEnvApiKeys() {
  const raw = process.env.FISHMIRROR_API_KEYS || process.env.FISHMIRROR_API_KEY || '';
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function getDefaultSettings() {
  return {
    gateway: {
      provider: process.env.FISHMIRROR_PROVIDER || 'antigravity',
      baseUrl: process.env.FISHMIRROR_GATEWAY_URL || GATEWAY_PRESETS.antigravity.baseUrl,
      apiKeys: parseEnvApiKeys(),
      models: {
        strong: process.env.FISHMIRROR_MODEL_STRONG || GATEWAY_PRESETS.antigravity.models.strong,
        body: process.env.FISHMIRROR_MODEL_BODY || GATEWAY_PRESETS.antigravity.models.body,
        fast: process.env.FISHMIRROR_MODEL_FAST || GATEWAY_PRESETS.antigravity.models.fast
      },
      timeoutMs: Number(process.env.FISHMIRROR_TIMEOUT_MS) || 90000,
      maxRetries: Number(process.env.FISHMIRROR_MAX_RETRIES) || 3
    },
    tracks: {
      qimao_auto: { ...TRACK_DEFAULTS.qimao_auto },
      fanqie_boutique: { ...TRACK_DEFAULTS.fanqie_boutique }
    }
  };
}

function mergeSettings(base, patch) {
  if (!patch || typeof patch !== 'object') return base;
  const next = {
    gateway: {
      ...base.gateway,
      ...(patch.gateway || {}),
      models: {
        ...base.gateway.models,
        ...((patch.gateway && patch.gateway.models) || {})
      }
    },
    tracks: {
      qimao_auto: {
        ...base.tracks.qimao_auto,
        ...((patch.tracks && patch.tracks.qimao_auto) || {})
      },
      fanqie_boutique: {
        ...base.tracks.fanqie_boutique,
        ...((patch.tracks && patch.tracks.fanqie_boutique) || {})
      }
    }
  };
  if (patch.gateway && Array.isArray(patch.gateway.apiKeys)) {
    next.gateway.apiKeys = patch.gateway.apiKeys.map((k) => String(k).trim()).filter(Boolean);
  }
  return next;
}

module.exports = {
  ROOT_DIR,
  DATA_DIR,
  DB_PATH,
  EXPORTS_DIR,
  PROFILES_DIR,
  GATEWAY_PRESETS,
  TRACK_DEFAULTS,
  getDefaultSettings,
  mergeSettings
};
