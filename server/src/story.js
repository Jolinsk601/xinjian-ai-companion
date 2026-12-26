const STORY_OPTIONS = {
  "lin-1": [
    [{ id: "mood_tired", label: "今天有点累，想暖一暖" }, { id: "mood_quiet", label: "我不想解释，能安静坐会儿吗" }],
    [{ id: "drink_cocoa", label: "那给我做一杯热可可吧" }, { id: "drink_latte", label: "我想喝一杯燕麦拿铁" }]
  ],
  "lin-2": [
    [{ id: "photo_ask", label: "照片里的人是谁？" }, { id: "photo_wait", label: "你不想说的话，我可以不问" }],
    [{ id: "letter_help", label: "如果是外婆留下的信，我愿意陪你找" }, { id: "letter_respect", label: "这封信是你的，我会尊重你的决定" }]
  ]
};

function storyView(chapterId, state = {}) {
  const stages = STORY_OPTIONS[chapterId];
  if (!stages) return null;
  const chapter = state[chapterId] || { stage: 0, decisions: [], completed: false };
  return { ...chapter, options: chapter.completed ? [] : stages[chapter.stage] || [] };
}

function chooseStory(state, chapterId, choiceId) {
  const chapter = storyView(chapterId, state);
  if (!chapter || chapter.completed || !chapter.options.some(option => option.id === choiceId)) {
    throw Object.assign(new Error("此选项不属于当前剧情节点"), { status: 409, code: "invalid_story_choice" });
  }
  if (chapterId === "lin-2" && !state["lin-1"]?.completed) {
    throw Object.assign(new Error("请先完成上一章的故事"), { status: 409, code: "previous_story_required" });
  }
  const decisions = [...chapter.decisions, choiceId];
  const stage = chapter.stage + 1;
  const completed = stage === STORY_OPTIONS[chapterId].length;
  const drink = decisions.includes("drink_cocoa") ? "热可可" : "燕麦拿铁";
  const lines = {
    mood_tired: "（把台灯调暗一格）那今晚不用赶时间。我可以给你做点热的，你自己挑，热可可还是燕麦拿铁？",
    mood_quiet: "（把干毛巾放在你手边）可以，不用解释。我去温个杯子，你要热可可，还是燕麦拿铁？",
    drink_cocoa: "（热可可的香气在杯沿散开，他把杯子推向你）这杯是你的。我会记住：第一次雨夜，你选了热可可。窗外忽然有人敲门，却在他回头前走开了。",
    drink_latte: "（他在燕麦拿铁上画了一个小小的雨滴，把杯子推向你）这杯是你的。我会记住：第一次雨夜，你选了燕麦拿铁。窗外忽然有人敲门，却在他回头前走开了。",
    photo_ask: "（顺着你的目光望向照片）那是我外婆。昨晚敲门的人留下一张纸条，说她把一封信藏在店里；我还没敢找。",
    photo_wait: "（他收起照片，又轻轻放回桌上）谢谢你没追问。其实昨晚有人留了纸条，说外婆藏了一封信在店里。我不知道该不该找。",
    letter_help: "（他把纸条摊在你们之间）那就一起找。外婆写着：‘午夜过后，去看那盏从没关过的灯。’他把吧台灯拨亮，门外却传来第二次敲门声。",
    letter_respect: "（他把纸条收进口袋）谢谢你把决定留给我。外婆写着：‘午夜过后，去看那盏从没关过的灯。’他刚伸手去碰灯，门外又响起敲门声。"
  };
  return {
    chapter: { stage, decisions, completed, ...(chapterId === "lin-1" && completed ? { drink } : {}) },
    reply: lines[choiceId]
  };
}

module.exports = { STORY_OPTIONS, storyView, chooseStory };
