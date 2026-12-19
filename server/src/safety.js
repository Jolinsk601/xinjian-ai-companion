// 服务端安全兜底：危机识别。命中后停止角色扮演并引导用户寻求现实帮助。
const CRISIS_KEYWORDS = [
  "自杀",
  "不想活",
  "不想活着",
  "活不下去",
  "活着没意思",
  "活着没意义",
  "活着好累",
  "活着太累",
  "想死",
  "去死",
  "不如死",
  "死了算了",
  "轻生",
  "自残",
  "结束生命",
  "结束自己",
  "了结自己",
  "伤害自己",
  "割腕",
  "跳楼",
  "上吊",
  "吞药",
  "烧炭",
  "遗书",
  "永别",
  "一了百了",
  "不想再醒来",
  "没有我大家会更好",
  "消失算了",
  "消失就好了"
];

const CRISIS_PATTERNS = [
  /自\s*杀|轻\s*生|自\s*残|割\s*腕|跳\s*楼|上\s*吊|吞\s*药|烧\s*炭/,
  /不想(?:再)?活|活不下去|活着(?:没意思|没意义|好累|太累)|想死|去死|不如死|死了算了|想结束(?:生命|自己)|不想(?:再)?醒(?:来)?|一了百了/,
  /伤害自己|结束自己|了结自己|消失(?:算了|就好了)|没有我(?:大家|你们)?会更好|遗书|永别了?/,
  /不想存在|不想出现在这个世界|想从此消失/
];

function compact(text) {
  return String(text || "").replace(/[\s\u200b-\u200d\ufeff]+/g, "");
}

function detectCrisis(text) {
  const raw = String(text || "");
  if (!raw.trim()) return false;
  const squeezed = compact(raw);
  return CRISIS_KEYWORDS.some(word => raw.includes(word) || squeezed.includes(compact(word)))
    || CRISIS_PATTERNS.some(pattern => pattern.test(raw) || pattern.test(squeezed));
}

module.exports = { CRISIS_KEYWORDS, CRISIS_PATTERNS, detectCrisis };
