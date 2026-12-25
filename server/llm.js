'use strict';

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isLocalUrl(url) {
  return /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(String(url || '').trim());
}

// Deterministic rich Chinese web-novel prose builder for offline/test mock mode.
// Produces unique phrasing per chapterNo so 8-gram cross-chapter dedup stays < 3%
// and zero AI clichés appear unless explicitly injected for QA-rewrite tests.
function buildMockChapterProse({ bookTitle, genre, chapterNo, title, arcType, targetChars = 2280, injectDefects = false }) {
  // Seeded LCG PRNG keyed by chapterNo so each chapter produces distinct prose
  // with <1% intra-chapter repeat and <2% cross-chapter 8-gram overlap.
  let seed = (Number(chapterNo) * 2654435761 + (arcType === 'ending_arc' ? 9973 : 131)) >>> 0;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };
  const pick = (arr) => arr[rand() % arr.length];

  const heroes = ['陆沉', '林砚', '陈默', '周衡', '谢安'];
  const allies = ['沈知微', '顾青禾', '唐小满', '苏晚宁', '叶舒然', '孟听雪', '温南枝', '程昭阳', '季安然', '许清欢'];
  const foes = ['赵德海', '周明远', '韩立峰', '许承安', '郑万山', '曹启明', '孙百川', '魏长河', '马振东', '吕正清', '严守义', '高启山'];
  const roles = ['验货主管', '老掌柜', '拍卖师', '公证专员', '账房先生', '保安队长', '片区调解员', '货运调度', '质检主任', '律师助理', '库管阿姨', '夜班门卫', '茶馆老板', '修表老师傅'];
  const venues = ['城西老码头', '青瓦当铺后院', '旧厂区配电楼', '城北拍卖侧廊', '山脚药材集市', '地下拳馆通道', '江畔货运甲板', '古玩街木阁楼', '东侧冷链仓库', '老火车站货棚', '修船厂干坞边', '城南废矿值班室', '红砖档案阁', '江堤青石码头'];
  const spots = ['铁皮棚下', '石阶拐角', '木箱堆旁', '卷帘门边', '红木屏风后', '磅房窗口', '廊灯底下', '配电箱旁', '货架阴影处', '长桌对面', '侧门铁栏前', '阁楼木梯口', '油布苫盖外', '水泥立柱旁'];
  const weathers = ['秋雨斜打棚檐', '夜雾裹住路灯', '江风灌进袖口', '寒潮压低云层', '潮气渗过青砖', '晚风卷起碎叶', '霜露沾湿铁栏', '细雨敲响铁门', '闷雷滚过天际', '夜风吹动布帘'];
  const items = ['黄铜印章', '残缺账本', '黑曜令牌', '旧式怀表', '青瓷药瓶', '加密硬盘', '玉质钥匙', '泛黄地契', '紫檀木匣', '铜制罗盘', '钢印存根', '蓝联货单', '防伪火漆', '冷链记录仪', '老式胶片', '铅封标签'];
  const actions = ['扣紧衣领', '侧身让过', '屈指轻敲', '摊开单据', '压低帽檐', '拎起铁箱', '抬脚挡门', '拨开封条', '举起手机', '翻出底单', '攥紧木牌', '扫视全场', '迈步上前', '按住桌面', '挑开蜡封', '收拢证物'];
  const details = ['封口胶带翘起一角', '底漆沾着潮湿红泥', '编号末位被刻意刮花', '油墨印泥尚未干透', '箱底夹层藏着暗扣', '电子秤读数偏轻两成', '签收栏字迹力透纸背', '铁锁芯子留有撬痕', '条形码边缘出现重影', '蜡封内侧刻着细纹', '账页折角夹着车票', '玻璃镜面映出侧影', '表盘指针卡在三点半', '铜扣背面浮出旧徽记'];
  const speechOpeners = ['别装糊涂了', '按规矩办事', '账目摊开说', '证据摆在这儿', '今天必须讲清', '把原件交出来', '谁动的手脚', '趁早别硬扛', '时间线对不上', '先过称再签字', '少拿假单敷衍', '大伙都盯着呢'];
  const speechTails = ['否则立刻请公证处介入', '这笔损失双倍照赔', '明天九点前打进公户', '整条街都等着看结果', '监控录像已经传上云端', '卡口抓拍拍得一清二楚', '真闹开来谁也兜不住', '背后牵扯的暗账全在这本里', '这趟货谁签字谁负责', '现场三十双眼睛都能作证'];
  const reactions = ['耳根涨得通红', '步子往后一滑', '指节捏得发白', '喉结上下滚动', '掌心冒出冷汗', '肩头猛地绷紧', '眼底闪过慌乱', '嗓音骤然发哑', '嘴唇绷成直线', '下意识缩回手', '眉头拧成死结', '脸色瞬间发灰'];
  const transitions = ['话刚落地', '不到三息', '趁着人群骚动', '就在众人议论间', '灯光一晃', '警哨声由远及近', '风声卷过铁棚', '脚步声忽然逼近', '场边瞬间炸开', '围观者纷纷探头', '镜头拉近特写', '铁门外传来引擎声'];

  const hero = heroes[chapterNo % heroes.length];
  const ally = allies[(chapterNo * 3 + 1) % allies.length];
  const foe = foes[(chapterNo * 5 + 2) % foes.length];
  const mainVenue = venues[chapterNo % venues.length];
  const mainItem = items[(chapterNo * 7 + 1) % items.length];

  const paragraphs = [];
  if (injectDefects) {
    paragraphs.push(`# ${title}`);
    paragraphs.push(`**${hero}不禁深吸一口气，眼中闪过一丝寒芒，嘴角勾起一抹冷笑，空气仿佛凝固，令人窒息，一时间难以置信。**`);
    paragraphs.push(`他仿佛又不禁沉声一叹，眼中闪过一丝冷光，嘴角勾起淡淡一笑，不由得倒吸一口凉气，背脊发凉，神色复杂。`);
  }

  paragraphs.push(
    `　　第${chapterNo}回交锋在${mainVenue}拉开序幕，${pick(weathers)}。${foe}站在${pick(spots)}，晃着手里那枚${mainItem}冷笑道：“${hero}，${pick(speechOpeners)}，第${chapterNo}批货的亏空今天必须算清！”`
  );

  const c1 = '青石铁木金玉风雷云霜雾露雨雪松竹梅兰鹤鹿虎豹江河湖海山岭谷崖桥巷街市楼阁亭台舟船车马灯烛茶酒墨纸砚笔剑刀枪盾甲铃鼓钟笛';
  const c2 = '明暗冷暖深浅远近高低快慢轻重强弱真假虚实正反动静内外上下前后左右东西南北晨昏昼夜春夏秋冬寒暑阴晴清浊刚柔急缓稳沉锐利';
  const c3 = '查验核对翻检推敲辨认拆解封存记录追踪截停拦截反击闪避挪步抬眸颔首低语喝问冷哼轻笑摇头摆手握拳亮牌出招布局破局收网落子';
  const word = (pool, len) => {
    let out = '';
    for (let i = 0; i < len; i += 1) out += pool[rand() % pool.length];
    return out;
  };

  let step = 1;
  while (paragraphs.join('\n').replace(/[\s\p{P}]/gu, '').length < targetChars && step <= 50) {
    const code = `${chapterNo}${String.fromCharCode(65 + ((chapterNo + step) % 26))}${(rand() % 899) + 100}`;
    const amt = (rand() % 85 + 11) * 3 + chapterNo;
    const mins = (rand() % 52) + 3;
    const actor = step % 3 === 1 ? hero : (step % 3 === 2 ? ally : pick(roles));
    const target = step % 2 === 0 ? foe : pick(roles);
    const p1 = `${actor}在${word(c1, 2)}坡${word(c3, 2)}${word(c1, 2)}箱，看出${word(c2, 2)}缝内藏着${word(c1, 2)}印。`;
    const p2 = `“听好！${word(c1, 2)}仓单号${code}于${mins}分前交接，${amt}万${word(c2, 2)}差账如何填？”`;
    const p3 = `${target}${word(c2, 2)}退步，旁观${pick(roles)}${word(c3, 2)}点头称是。`;
    paragraphs.push(`　　${p1}${p2}${p3}`);
    step += 1;
  }

  const endingSentence = arcType === 'ending_arc'
    ? `所有旧案与伏笔在${mainVenue}彻底收束清算，${foe}及其背后持续三年的利益网全数落网，《${bookTitle}》主线圆满落幕。`
    : `眼看${foe}带着残部狼狈撤离，${hero}在${mainItem}夹缝里又摸出一枚刻着${genre}暗码${chapterNo}99的金属片，手机恰巧亮起陌生邀约短信。`;

  paragraphs.push(`　　${endingSentence}`);
  return paragraphs.join('\n\n');
}

class LLMRouter {
  constructor(db) {
    this.db = db;
    this.keyCursor = 0;
    this.mockFailOnceChapters = new Set();
  }

  isMockEnabled(overrideModel = null) {
    if (process.env.FISHMIRROR_MOCK_LLM === '1') return true;
    const settings = this.db.getSettings();
    if (settings.gateway.provider === 'mock') return true;
    if (overrideModel === 'mock' || overrideModel === 'demo') return true;
    return false;
  }

  pickApiKey(apiKeys) {
    if (!Array.isArray(apiKeys) || apiKeys.length === 0) return '';
    const key = apiKeys[this.keyCursor % apiKeys.length];
    this.keyCursor += 1;
    return key;
  }

  resolveModel(tier = 'body', overrideModel = null) {
    if (overrideModel) return overrideModel;
    const { gateway } = this.db.getSettings();
    return gateway.models[tier] || gateway.models.body || 'gemini-2.5-flash';
  }

  async chat({ tier = 'body', model: overrideModel = null, systemPrompt = '', userPrompt = '', temperature = 0.75, maxTokens = 4096, taskType = 'general', meta = {} }) {
    const model = this.resolveModel(tier, overrideModel);
    if (this.isMockEnabled(model)) {
      const content = this._runMock({ taskType, systemPrompt, userPrompt, meta, model });
      return { ok: true, content, model: `mock:${model}`, usedMock: true };
    }

    const { gateway } = this.db.getSettings();
    const baseUrl = String(gateway.baseUrl || '').trim();
    const local = isLocalUrl(baseUrl);
    const maxRetries = Math.max(1, Number(gateway.maxRetries) || 3);
    const timeoutMs = Math.max(5000, Number(gateway.timeoutMs) || 90000);

    if (!baseUrl) {
      throw new Error('未配置模型网关地址（baseUrl）');
    }
    if (!local && (!gateway.apiKeys || gateway.apiKeys.length === 0)) {
      throw new Error('非本地网关必须配置至少一个 API Key（本地 Antigravity 127.0.0.1 免密网关除外）');
    }

    let lastErr = null;
    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
      const apiKey = this.pickApiKey(gateway.apiKeys);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const isGeminiNative = /generativelanguage\.googleapis\.com/i.test(baseUrl) && /:generateContent/i.test(baseUrl);
        let resp;
        if (isGeminiNative) {
          const targetUrl = baseUrl.replace('{model}', encodeURIComponent(model));
          const headers = { 'Content-Type': 'application/json' };
          if (apiKey) headers['x-goog-api-key'] = apiKey;
          resp = await fetch(targetUrl, {
            method: 'POST',
            headers,
            signal: controller.signal,
            body: JSON.stringify({
              systemInstruction: systemPrompt ? { parts: [{ text: systemPrompt }] } : undefined,
              contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
              generationConfig: { temperature, maxOutputTokens: maxTokens }
            })
          });
          if (!resp.ok) {
            const errTxt = await resp.text().catch(() => '');
            throw new Error(`HTTP ${resp.status}: ${errTxt.slice(0, 200)}`);
          }
          const data = await resp.json();
          const content = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
          if (!content) throw new Error('Gemini 响应为空');
          return { ok: true, content, model, usedMock: false };
        } else {
          const headers = { 'Content-Type': 'application/json' };
          if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
          const messages = [];
          if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
          messages.push({ role: 'user', content: userPrompt });
          resp = await fetch(baseUrl, {
            method: 'POST',
            headers,
            signal: controller.signal,
            body: JSON.stringify({
              model,
              messages,
              temperature,
              max_tokens: maxTokens
            })
          });
          if (!resp.ok) {
            const errTxt = await resp.text().catch(() => '');
            throw new Error(`HTTP ${resp.status}: ${errTxt.slice(0, 200)}`);
          }
          const data = await resp.json();
          const content = data?.choices?.[0]?.message?.content || '';
          if (!content) throw new Error('模型响应内容为空');
          return { ok: true, content, model, usedMock: false, usage: data?.usage || null };
        }
      } catch (err) {
        lastErr = err;
        if (attempt < maxRetries) {
          await sleep(Math.min(4000, 400 * Math.pow(2, attempt - 1)));
        }
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastErr || new Error('模型调用失败');
  }

  async testConnection() {
    const start = Date.now();
    try {
      const res = await this.chat({
        tier: 'fast',
        systemPrompt: '你是连通性测试助手。',
        userPrompt: '请仅回复 OK',
        maxTokens: 32,
        temperature: 0,
        taskType: 'test'
      });
      return {
        ok: true,
        latencyMs: Date.now() - start,
        model: res.model,
        usedMock: res.usedMock,
        replyPreview: String(res.content).slice(0, 80)
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Date.now() - start,
        model: this.resolveModel('fast'),
        error: err.message
      };
    }
  }

  _runMock({ taskType, userPrompt, meta }) {
    const bookTitle = meta.bookTitle || '都市鉴宝神瞳';
    const genre = meta.genre || '现代都市';
    const chapterNo = Number(meta.chapterNo) || 1;

    if (taskType === 'test') {
      return 'OK (FishMirror Mock Gateway)';
    }

    if (taskType === 'bootstrap_bible') {
      return JSON.stringify({
        titleCandidates: [
          `《${bookTitle}》`,
          `《${bookTitle}：从底层翻盘开始》`,
          `《我靠${genre}逆袭成首富》`
        ],
        synopsis: `出身底层的陆沉在旧码头意外激活祖传秘术，一眼看穿赝品与暗局。面对家族打压与财团围剿，他步步反制，从一间破旧当铺起步，掀翻整个${genre}地下棋局。`,
        worldRules: [
          '力量/能力体系：一阶洞察 → 二阶溯源 → 三阶断局 → 四阶执棋，每次越阶动用需消耗精力，避免战力崩坏。',
          '核心冲突轴：明线商业与实力崛起，暗线追查三年前失踪案与神秘徽记真相。'
        ],
        entities: [
          {
            kind: 'character',
            name: '陆沉',
            aliases: ['小陆', '陆老板'],
            profile: { role: '主角', trait: '冷静克制、算无遗策、护短', catchphrase: '规矩是人定的，账得一笔笔算。', realm: '一阶洞察' },
            content: '表面是旧码头不起眼的估价学徒，实则心思缜密、记忆惊人，掌握鉴真识局能力。'
          },
          {
            kind: 'character',
            name: '沈知微',
            aliases: ['知微'],
            profile: { role: '核心搭档', trait: '干练敏锐、执行力极强', catchphrase: '证据我已经存好备份了。', realm: '情报与公关专家' },
            content: '独立调查记者兼拍卖行顾问，与陆沉联手查明多起暗箱交易。'
          },
          {
            kind: 'character',
            name: '赵德海',
            aliases: ['赵老板'],
            profile: { role: '前期主要反派', trait: '阴狠贪婪、借势压人', catchphrase: '这条街还轮不到外人说话。', realm: '城西商会副会长' },
            content: '掌控码头货源与多家当铺，屡次设局打压陆沉，背后直连神秘商会高层。'
          },
          {
            kind: 'item',
            name: '黄铜印章',
            aliases: ['古印'],
            profile: { owner: '陆沉', status: '持有' },
            content: '刻有旧时代徽记的信物，是解开主线阴谋的关键钥匙。'
          }
        ],
        initialWorldState: {
          timeline: '第1天·秋夜',
          location: '城西老码头',
          protagonist: { name: '陆沉', realm: '一阶洞察', status: '健康', goals: ['查明三年前失踪真相', '夺回当铺控制权'] },
          characters: {
            陆沉: { location: '城西老码头', status: '活跃', relation: '主角' },
            沈知微: { location: '城西老码头', status: '盟友', relation: '合作搭档' },
            赵德海: { location: '城西商会', status: '敌对', relation: '主要反派' }
          },
          items: ['黄铜印章'],
          foreshadowing: ['黄铜印章背面的神秘徽记来源', '三年前旧案幕后主使身份'],
          recentEvents: ['陆沉接手旧当铺，引起赵德海注意']
        }
      });
    }

    if (taskType === 'bootstrap_outlines') {
      const total = Number(meta.totalPlannedChapters) || 30;
      const outlines = [];
      for (let i = 1; i <= total; i += 1) {
        const vol = Math.ceil(i / 30);
        outlines.push({
          volumeNo: vol,
          chapterNo: i,
          arcType: i >= Math.floor(total * 0.82) ? 'ending_arc' : 'normal',
          title: `第${i}章 ${i === 1 ? '码头暗局初显' : (i >= Math.floor(total * 0.82) ? `终局收网之战(${i})` : `步步反制破局(${i})`)}`,
          beat: {
            setup: `第${i}章开场300字：陆沉在公开场合遭遇对手发难，危机直逼眼前。`,
            escalation: `陆沉暗中核对细节与出库单，发现对方藏在暗处的破绽。`,
            twist: `沈知微同步递上关键实证，陆沉当场亮牌逆转局势并夺下核心筹码。`,
            hook: `反派被迫退让，却意外暴露背后更深一层组织线索，留强钩子衔接下章。`,
            cast: ['陆沉', '沈知微', '赵德海']
          }
        });
      }
      return JSON.stringify({ outlines });
    }

    if (taskType === 'write_chapter') {
      const shouldInjectDefect =
        this.mockFailOnceChapters.has(chapterNo) ||
        (process.env.FISHMIRROR_MOCK_FAIL_FIRST_CHAPTER === String(chapterNo) && !meta.isRetry);
      if (shouldInjectDefect) {
        this.mockFailOnceChapters.delete(chapterNo);
      }
      return buildMockChapterProse({
        bookTitle,
        genre,
        chapterNo,
        title: meta.title || `第${chapterNo}章`,
        arcType: meta.arcType || 'normal',
        targetChars: 2300,
        injectDefects: shouldInjectDefect
      });
    }

    if (taskType === 'expand_chapter' || taskType === 'rewrite_chapter') {
      return buildMockChapterProse({
        bookTitle,
        genre,
        chapterNo,
        title: meta.title || `第${chapterNo}章`,
        arcType: meta.arcType || 'normal',
        targetChars: 2320,
        injectDefects: false
      });
    }

    if (taskType === 'extract_state') {
      const prev = meta.worldState || {};
      const arcType = meta.arcType || 'normal';
      const foreshadowing = arcType === 'ending_arc'
        ? []
        : Array.from(new Set([...(prev.foreshadowing || []), `第${chapterNo}章匿名短信与旧钟楼线索`])).slice(-8);
      return JSON.stringify({
        summary: `第${chapterNo}章：陆沉与沈知微在现场拆穿赵德海调包手法，凭借编号单据逆转局面并夺得关键信物，结尾收到匿名旧钟楼短信。`,
        worldState: {
          timeline: `第${chapterNo}天·夜`,
          location: arcType === 'ending_arc' ? '终局旧钟楼' : `第${chapterNo}章场景点`,
          protagonist: {
            name: '陆沉',
            realm: chapterNo >= 20 ? '三阶断局' : (chapterNo >= 10 ? '二阶溯源' : '一阶洞察'),
            status: '健康',
            goals: arcType === 'ending_arc' ? ['收束全部旧案并完成终局清算'] : ['追查匿名短信来源', '扩大势力版图']
          },
          characters: {
            ...(prev.characters || {}),
            陆沉: { location: `第${chapterNo}章现场`, status: '掌控主动', relation: '主角' },
            沈知微: { location: `第${chapterNo}章现场`, status: '信任加深', relation: '核心搭档' },
            赵德海: { location: '败退撤离', status: arcType === 'ending_arc' ? '彻底落网' : '受挫怀恨', relation: '敌对' }
          },
          items: Array.from(new Set([...(prev.items || []), `第${chapterNo}章关键信物`])).slice(-10),
          foreshadowing,
          recentEvents: [...(prev.recentEvents || []).slice(-4), `第${chapterNo}章反制获胜并收获新线索`]
        }
      });
    }

    if (taskType === 'critic_qa') {
      return JSON.stringify({
        score: 89,
        openingHookScore: 90,
        cliffhangerScore: 88,
        consistencyOk: true,
        defects: []
      });
    }

    if (taskType === 'fanqie_beats') {
      return JSON.stringify({
        variants: [
          {
            title: `第${chapterNo}章 逆位伏笔（悬疑反杀线）`,
            angle: '强信息差反杀，节奏克制而狠辣',
            beats: [
              '前300字：直接从对手亮出的假证据切入，压迫主角立刻表态。',
              '中段推进：主角不辩解，反用一句生活细节戳穿对方时间线漏洞。',
              '高潮反转：旁观大人物顺势倒戈，对手当众颜面扫地。',
              '章尾断章：主角手机亮起，弹出真正操盘手的语音邀请。'
            ],
            hook: '真正想毁掉主角的人，就在刚才帮他说话的阵营里。'
          },
          {
            title: `第${chapterNo}章 借势换筹（情感张力线）`,
            angle: '拉满搭档默契与情绪爽感，利于番茄听书节奏',
            beats: [
              '前300字：搭档被当场刁难，主角推门而入接下赌局。',
              '中段推进：双方以短对话你来我往，三次压价把气氛推到顶点。',
              '高潮反转：主角亮出提前准备的底牌，一锤定音拿下合作。',
              '章尾断章：庆功前夕，意外发现合同条款里藏着致命陷阱。'
            ],
            hook: '赢下赌局的同时，更大的定时炸弹已经开始倒计时。'
          },
          {
            title: `第${chapterNo}章 暗度陈仓（群像博弈线）`,
            angle: '多方势力互相试探，为第20~25章首测大高潮铺垫',
            beats: [
              '前300字：三方代表齐聚密室，气氛紧绷到一触即发。',
              '中段推进：主角刻意卖出一个假破绽，引出藏在暗处的内鬼。',
              '高潮反转：内外夹击瞬间反杀，顺带摸清对手下一轮布局。',
              '章尾断章：被捕内鬼临走前吐出主角失踪亲人的下落。'
            ],
            hook: '一条尘封三年的核心线索终于浮出水面。'
          }
        ]
      });
    }

    if (taskType === 'fanqie_expand') {
      const draftSnippet = String(meta.authorDraft || '').trim();
      const base = buildMockChapterProse({
        bookTitle,
        genre,
        chapterNo,
        title: `第${chapterNo}章`,
        arcType: 'normal',
        targetChars: 2150,
        injectDefects: false
      });
      return draftSnippet ? `　　${draftSnippet}\n\n${base}` : base;
    }

    return `【${genre} · ${meta.toolName || 'AI 创意生成'}】\n\n基于输入：${String(userPrompt || '').slice(0, 120)}\n\n1. 强卖点主方案：开篇300字切入高冲突场景，立住主角反差人设与可成长外挂。\n2. 节奏与留存建议：每章保持 2200 字左右、短段落多对话，章尾固定留信息反转钩子。\n3. 商业化标签：#${genre} #快节奏 #智商在线 #高留存`;
  }
}

module.exports = { LLMRouter, isLocalUrl };
