const STORY_VERSION = 2;
const STORY_OPTIONS = {
  "lin-1": [
    [
      { id: "talk_today", label: "想说说今天" },
      { id: "sit_quietly", label: "想安静坐会儿" },
      { id: "change_subject", label: "先聊点别的" },
      { id: "leave_early", label: "今天先走了" }
    ],
    [
      { id: "borrow_umbrella", label: "借把伞" },
      { id: "decline_umbrella", label: "不用伞，谢谢" },
      { id: "defer_umbrella", label: "我再看看" },
      { id: "leave_without_umbrella", label: "我先走了" }
    ]
  ],
  "lin-2": [
    [
      { id: "ask_cooking", label: "你为什么学做饭？" },
      { id: "share_my_day", label: "先说说我今天" },
      { id: "see_menu", label: "我先看看菜单" },
      { id: "avoid_menu", label: "我不想参与这件事" },
      { id: "leave_before_menu", label: "今天先走了" }
    ],
    [
      { id: "order_noodles", label: "我想试试鸡汤面" },
      { id: "order_beef", label: "我想试试牛腩饭" },
      { id: "order_mushroom", label: "我想试试蘑菇土豆饼" },
      { id: "no_food", label: "什么都不点，坐一会儿" },
      { id: "leave_after_menu", label: "聊完了，先走了" }
    ]
  ],
  "lin-3": [
    [
      { id: "stay_ten_minutes", label: "我再坐十分钟" },
      { id: "come_another_day", label: "改天再聊" },
      { id: "leave_at_closing", label: "今天先走了" }
    ],
    [
      { id: "ask_dish", label: "想听听你试的菜" },
      { id: "ask_grandma", label: "想听听外婆的事" },
      { id: "share_after_hours", label: "我想说说自己的事" },
      { id: "share_silence", label: "安静坐一会儿" },
      { id: "leave_after_staying", label: "我先走了" }
    ]
  ]
};

const REPLIES = {
  talk_today: "（把炉火调小）我听着。先说你愿意说的部分。雨还没停，门口有把旧伞；走时想借就告诉我，不借也行。",
  sit_quietly: "（把音乐关小）好，不用解释。雨还没停，门口有把旧伞；要借吗？不借也没事。",
  change_subject: "行。周禾今天又说我的黑板字太小。雨还没停，走时门口那把旧伞要借吗？",
  leave_early: "（把门推开一点）路上当心。今天不想留下也没关系。",
  borrow_umbrella: "（取下门口的旧伞）拿着吧；下次路过再说，不是催你来。雨还在，路灯照着巷口。",
  decline_umbrella: "好，我替你把门推一下。路上慢点，雨还在。",
  defer_umbrella: "那就先放在这儿，你自己决定。今天到这里也好。",
  leave_without_umbrella: "好，门口台阶有点滑，慢走。",
  ask_cooking: "我在别人的后厨做过几年，从切菜开始。外婆把店交给我，白天周禾做咖啡，我想让夜里的人吃一顿热的。今晚吃不吃都由你。",
  share_my_day: "你说你的。我这张黑板先放着，今天不急着改。要吃点什么，还是只坐会儿？",
  see_menu: "鸡汤面、番茄炖牛腩饭、蘑菇土豆饼。没有非点不可的东西；你想试哪道？",
  avoid_menu: "好，这是我自己该决定的事。你不参与也能在这儿坐会儿。",
  order_noodles: "鸡汤面？好，我先记下来。吃之前我会再问问你要避开什么；如果现在只是想听听菜单，也不用勉强。",
  order_beef: "牛腩饭，好。我先记下你选了它；如果有需要避开的食材，我们再确认。黑板明晚也许还会改，但这是我该做的决定。",
  order_mushroom: "蘑菇土豆饼，好。你选的我记着；不吃肉也不用向谁解释。夜食我还会继续试。",
  no_food: "好，坐着就行。我会继续试夜食菜单，不用你替我定。",
  leave_after_menu: "今天就聊到这里。菜单我会慢慢改，路上小心。",
  leave_before_menu: "今天先到这里。菜单我自己慢慢改，路上小心。",
  leave_after_staying: "好，今天就到这里。夜里路上慢些。",
  stay_ten_minutes: "（把音乐放小）那就再坐十分钟。白天的招牌会留着，夜里的三道菜我也想继续做。想聊试菜、外婆，还是说说你的事？安静也行。",
  come_another_day: "好，下次路过再聊。我不会替你留座位，但你再来仍可以坐。",
  leave_at_closing: "晚安，门口台阶小心。不想留就不用留。",
  ask_dish: "汤里姜味还没到我想要的样子，我下次再试。今天不需要你替我做决定。十分钟到了，路上慢些。",
  ask_grandma: "这店是外婆交给我的。她说招牌能留下，做法可以慢慢变。十分钟到了，下次再聊。",
  share_after_hours: "（把试菜卡收起来）你说吧，明天再写卡也可以。谢谢你愿意待这十分钟。",
  share_silence: "好，就安静坐着。十分钟到了，外面比刚才静了些。"
};

function freshChapter() {
  return { version: STORY_VERSION, stage: 0, decisions: [], completed: false, startedAt: null, completedAt: null };
}

function normalizedChapter(state, chapterId) {
  const saved = state && state[chapterId];
  return saved && saved.version === STORY_VERSION ? saved : freshChapter();
}

function storyView(chapterId, state = {}) {
  const stages = STORY_OPTIONS[chapterId];
  if (!stages) return null;
  const chapter = normalizedChapter(state, chapterId);
  return { ...chapter, options: chapter.completed || !chapter.startedAt ? [] : stages[chapter.stage] || [] };
}

function startStory(state, chapterId, now = Date.now()) {
  if (!STORY_OPTIONS[chapterId]) throw Object.assign(new Error("剧情章节不存在"), { status: 400, code: "invalid_story_chapter" });
  const index = Number(chapterId.split("-")[1]);
  const previous = index > 1 ? normalizedChapter(state, `lin-${index - 1}`) : null;
  if (previous && !previous.completed) throw Object.assign(new Error("请先完成上一章"), { status: 409, code: "previous_story_required" });
  const current = normalizedChapter(state, chapterId);
  return current.startedAt ? current : { ...current, startedAt: now, visitOrdinal: index };
}

function chooseStory(state, chapterId, choiceId, now = Date.now()) {
  const current = storyView(chapterId, state);
  if (!current || !current.startedAt || current.completed || !current.options.some(option => option.id === choiceId)) {
    throw Object.assign(new Error("此选项不属于当前剧情节点"), { status: 409, code: "invalid_story_choice" });
  }
  const decisions = [...current.decisions, choiceId];
  const completed = ["leave_early", "leave_before_menu", "leave_after_staying", "come_another_day", "leave_at_closing"].includes(choiceId)
    || current.stage === STORY_OPTIONS[chapterId].length - 1;
  const chapter = {
    version: STORY_VERSION,
    startedAt: current.startedAt,
    visitOrdinal: current.visitOrdinal,
    stage: completed ? STORY_OPTIONS[chapterId].length : current.stage + 1,
    decisions,
    completed,
    completedAt: completed ? now : null
  };
  return { chapter, reply: REPLIES[choiceId] };
}

function shopLocalDate(timestamp) {
  return new Date(timestamp + 8 * 3600000);
}

function shopTimeLabel(timestamp) {
  return shopLocalDate(timestamp).toISOString().slice(0, 16).replace("T", " ");
}

function servesNightFood(weekday) {
  return weekday !== 1 && weekday !== 2;
}

function nightOpeningAfter(timestamp) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
  const day = shopLocalDate(timestamp);
  const next = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + 1, 8, 0, 0);
  for (let i = 0; i < 7; i += 1) {
    const candidate = next + i * 86400000;
    if (servesNightFood(shopLocalDate(candidate).getUTCDay())) return candidate;
  }
  return null;
}

function shopClock(now) {
  const local = shopLocalDate(now);
  const weekday = local.getUTCDay();
  const hour = local.getUTCHours() + local.getUTCMinutes() / 60;
  const nightWeekday = hour < 0.5 ? (weekday + 6) % 7 : weekday;
  const status = servesNightFood(nightWeekday) && (hour >= 19 || hour < 0.5)
    ? "夜食营业中 · 林晏掌勺"
    : weekday !== 1 && hour >= 11 && hour < 17
      ? "白天咖啡营业中 · 周禾照看"
      : "店面休息或备餐中";
  const tonight = servesNightFood(weekday) ? "今晚夜食时段为19:00至次日00:30" : "今晚夜食休息";
  const tomorrow = servesNightFood((weekday + 1) % 7) ? "明晚夜食营业" : "明晚夜食休息";
  let nextNight = null;
  for (let offset = 0; offset <= 7; offset += 1) {
    const opening = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + offset, 11);
    if (opening > now && servesNightFood(shopLocalDate(opening).getUTCDay())) {
      nextNight = shopTimeLabel(opening);
      break;
    }
  }
  return { status, tonight, tomorrow, nextNight, previousNight: hour < 0.5 && servesNightFood(nightWeekday) };
}

function worldView(state = {}, now = Date.now()) {
  const { status } = shopClock(now);
  const first = normalizedChapter(state, "lin-1");
  if (!first.completedAt) return { status, events: [] };
  const marketAt = nightOpeningAfter(first.completedAt);
  const menuAt = nightOpeningAfter(marketAt);
  const events = [];
  if (marketAt && now >= marketAt) events.push({ id: "market_ingredients", occurredAt: marketAt, text: "林晏独自去市场挑了夜食用的新姜和食材。" });
  if (menuAt && now >= menuAt) events.push({ id: "menu_revision", occurredAt: menuAt, text: "林晏试了一版鸡汤面，并重新写了夜食菜单。" });
  return { status, events };
}

function proposeStoryChoice(state, chapterId, text) {
  const chapter = storyView(chapterId, state);
  if (!chapter || !chapter.options.length || typeof text !== "string" || text.length > 160) return null;
  const value = text.trim();
  const rules = {
    "lin-1": [
      [
        ["leave_early", /^(?:我|今天)?(?:先走|走了|要走|离开)/],
        ["sit_quietly", /(?:安静|不想解释|不想说话|不愿说话)/],
        ["change_subject", /(?:聊点别的|聊些别的|换个话题)/],
        ["talk_today", /(?:想说说今天|想聊聊今天|今天有点|今天很)/]
      ],
      [
        ["decline_umbrella", /(?:不(?:想|要|用)?借(?:我|把)?伞|(?:不用|不要|不想要|不需要).{0,3}伞|别.{0,2}借(?:把)?伞)/],
        ["borrow_umbrella", /(?:想借(?:把)?伞|借(?:我|把)?伞|我要借伞)/],
        ["defer_umbrella", /(?:再看看|再想想|先不决定)/],
        ["leave_without_umbrella", /^(?:我|今天)?(?:先走|走了|要走)/]
      ]
    ],
    "lin-2": [
      [
        ["leave_before_menu", /^(?:我|今天)?(?:先走|走了|要走|离开)/],
        ["avoid_menu", /(?:不想参与|不想管店|你自己决定)/],
        ["ask_cooking", /(?:为什么学做饭|为什么做夜食|怎么学做饭)/],
        ["share_my_day", /(?:先说说我今天|先聊聊我|聊聊我的事)/],
        ["see_menu", /(?:看看菜单|菜单有什么|有什么菜)/]
      ],
      [
        ["no_food", /(?:什么都不点|不想吃|不要吃|不点餐|不喝酒|不喝东西)/],
        ["leave_after_menu", /^(?:我|今天)?(?:先走|走了|要走)/],
        ["order_noodles", /(?:想吃|想试|我要|来一碗|点一份).{0,6}(?:鸡汤面|姜丝面)/],
        ["order_beef", /(?:想吃|想试|我要|来一份|点一份).{0,6}牛腩饭/],
        ["order_mushroom", /(?:想吃|想试|我要|来一份|点一份).{0,6}(?:蘑菇土豆饼|土豆饼)/]
      ]
    ],
    "lin-3": [
      [
        ["come_another_day", /(?:改天再聊|下次再聊)/],
        ["leave_at_closing", /(?:不想再坐(?:十分钟|一会儿)|别再坐|今天不留)|^(?:我|今天)?(?:先走|走了|要走)/],
        ["stay_ten_minutes", /(?:再坐十分钟|坐一会儿|我留下)/]
      ],
      [
        ["leave_after_staying", /^(?:我|今天)?(?:先走|走了|要走|离开)/],
        ["ask_dish", /(?:试的菜|说说菜|聊聊试菜)/],
        ["ask_grandma", /(?:外婆的事|外婆怎么样|外婆的店)/],
        ["share_after_hours", /(?:说说我的事|我想说|聊聊我)/],
        ["share_silence", /(?:安静坐|不说话|安静待)/]
      ]
    ]
  };
  const match = rules[chapterId]?.[chapter.stage]?.find(([id, pattern]) =>
    chapter.options.some(option => option.id === id) && pattern.test(value));
  if (!match) return null;
  const option = chapter.options.find(item => item.id === match[0]);
  return { choiceId: option.id, label: option.label };
}

function enforceBoundary(userText, reply) {
  const text = String(userText || "");
  if (!/(?:不想|不要|不用|不需要|别|不愿|不喝|不吃|不点).{0,12}(?:喝|吃|点|饮品|酒|咖啡|热可可|食物|菜|汤)|(?:不喝|不吃|不点)(?:了|东西|任何东西)?/.test(text)) return null;
  if (!/(?:端|递|送|盛|做好|推到|拿来|给|放到|放在.{0,6}面前).{0,18}(?:杯|热可可|咖啡|酒|汤|菜|面|饮品|食物)/.test(String(reply || ""))) return null;
  return "（停下手里的动作）好，不替你安排。想坐着、聊别的或先走，都由你。";
}

module.exports = { STORY_VERSION, STORY_OPTIONS, storyView, startStory, chooseStory, worldView, shopClock, shopTimeLabel, enforceBoundary, proposeStoryChoice };
