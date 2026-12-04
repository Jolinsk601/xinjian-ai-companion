const GOALS = {
  "lin-1": ["心情", "累", "开心", "难过", "咖啡", "拿铁", "美式", "热可可", "喝"],
  "lin-2": ["睡不着", "失眠", "睡眠", "晚上", "夜里", "会睡", "能睡"],
  "lin-3": ["叫", "名字", "命名", "可以叫", "我想叫"],
  "shen-1": ["灯", "邻人", "声音", "卷宗", "失踪", "线索", "调查", "先查"],
  "shen-2": ["旧窑", "城外", "红泥", "去查", "调查", "追踪"],
  "xia-1": ["去", "一起", "午饭", "吃", "拉面", "有约", "没约"],
  "xia-2": ["我负责", "负责", "我来", "需求", "测试", "文档", "开发", "设计"]
};

const SEED_CHAPTER_CHAR = {
  "lin-1": "lin",
  "lin-2": "lin",
  "lin-3": "lin",
  "shen-1": "shen",
  "shen-2": "shen",
  "xia-1": "xia",
  "xia-2": "xia"
};

function normalize(text) {
  return String(text || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function validTexts(turns) {
  const unique = [];
  for (const value of Array.isArray(turns) ? turns : []) {
    const text = normalize(value);
    if (text.length < 4 || !/[\p{L}\p{N}]/u.test(text) || unique.includes(text)) continue;
    unique.push(text);
  }
  return unique.slice(0, 100);
}

function evaluateChapter({ chapterId, readSeconds, userTurns }, config, customKeywords = null) {
  const texts = validTexts(userTurns);
  const keywords = GOALS[chapterId] || (Array.isArray(customKeywords) && customKeywords.length ? customKeywords : null);
  if (!keywords) throw Object.assign(new Error("章节目标不存在"), { status: 400, code: "unknown_chapter" });
  const joined = texts.join(" ");
  const goalMet = keywords.some(keyword => joined.includes(normalize(keyword)));
  const validTurns = texts.length;
  const seconds = Math.max(0, Math.min(3600, Number(readSeconds) || 0));
  const readMet = seconds >= config.minReadSeconds;
  const eligible = readMet && (goalMet || validTurns >= config.minValidTurns);
  return { eligible, readMet, goalMet, validTurns, readSeconds: seconds };
}

module.exports = { GOALS, SEED_CHAPTER_CHAR, evaluateChapter, validTexts };
