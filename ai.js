// AI 回复：由同源服务端统一托管模型与密钥；仅在模型服务不可用时回退到本地演示回复并明确标注。
const AI = {
  isCrisis(text) {
    const raw = String(text || "");
    if (!raw.trim()) return false;
    const squeezed = raw.replace(/[\s\u200b-\u200d\ufeff]+/g, "");
    if (SEED.crisisWords.some(word => raw.includes(word) || squeezed.includes(word))) return true;
    return /(?:自\s*杀|轻\s*生|自\s*残|割\s*腕|跳\s*楼|上\s*吊|吞\s*药|烧\s*炭)/.test(raw)
      || /不想(?:再)?活|活不下去|活着(?:没意思|没意义|好累|太累)|想死|去死|不如死|死了算了|想结束(?:生命|自己)|一了百了/.test(raw)
      || /想从此消失|不想存在|不想出现在这个世界/.test(raw);
  },

  extractMemories(text) {
    const pattern = /(我叫[^，。！？,.!?\s]{1,10}|我是[^，。！？,.!?]{2,16}|我(?:很|最|超)?喜欢[^，。！？,.!?]{1,16}|我(?:不喜欢|讨厌|怕)[^，。！？,.!?]{1,16}|我在[^，。！？,.!?]{2,16}(?:工作|上班|读书|上学)|我的生日是[^，。！？,.!?]{2,10})/g;
    const found = [];
    let match;
    while ((match = pattern.exec(String(text || ""))) !== null) {
      if (match[0] && !found.includes(match[0])) found.push(match[0]);
    }
    return found;
  },

  extractMemory(text) {
    return this.extractMemories(text)[0] || null;
  },

  systemPrompt(char, chapter, memories) {
    const lines = [
      char.persona, "", "【规则】",
      "1. 你是 AI 扮演的虚构角色。若用户问你是不是真人，要如实说明你是 AI。",
      "2. 不要诱导用户依赖你、不要阻止用户离开、不要用感情换取用户付费。适当鼓励用户珍惜现实中的人际关系。",
      "3. 不生成色情、暴力或违法内容。如果用户表达自伤或轻生的想法，停止角色扮演，温和地建议对方联系身边的人或专业求助热线。",
      "4. 每次回复简短自然，一般不超过 80 个字，用中文。"
    ];
    if (chapter) lines.push("", "【当前剧情】第 " + chapter.no + " 章《" + chapter.title + "》：" + chapter.summary);
    if (memories.length) lines.push("", "【你记得关于用户的事】", ...memories.map(memory => "- " + memory.text));
    return lines.join("\n");
  },

  demoReply(char, text) {
    const pick = items => items[Math.floor(Math.random() * items.length)];
    for (const rule of char.demo || []) {
      if (rule.k.some(keyword => text.includes(keyword))) return pick(rule.r);
    }
    if (/你是(真人|人类|AI|机器人)|是不是真人/.test(text)) return "我是 AI 扮演的角色哦。不过陪你聊天这件事，是认真的。";
    return pick(char.fallback || ["嗯嗯，我在听。"]);
  },

  async reply(char, history, userText) {
    const chapterId = Store.state.currentChapter[char.id];
    const chapter = chapterId ? Store.chapter(chapterId) : null;
    const messages = [];
    const relevantHistory = char.id === "lin" ? history.filter(message => (message.chapterId || "") === (chapterId || "")) : history;
    relevantHistory.slice(-80).forEach(message => {
      if (message.role === "user") messages.push({ role: "user", content: message.text });
      if (message.role === "char") messages.push({ role: "assistant", content: message.text });
    });
    const isSeedCharacter = SEED.characters.some(item => item && item.id === char.id);
    const isSeedChapter = chapter && SEED.chapters.some(item => item && item.id === chapter.id);
    const payload = {
      charId: char.id,
      chapterId: chapter ? chapter.id : "",
      messages
    };
    if (!isSeedCharacter) payload.character = { name: char.name, persona: char.persona };
    if (chapter && !isSeedChapter) {
      payload.chapter = {
        no: chapter.no,
        title: chapter.title,
        summary: chapter.summary,
        goal: chapter.goal ? { prompt: chapter.goal.prompt } : undefined
      };
    }
    if (chapter) {
      const progress = Store.progress(chapter.id);
      payload.chapterState = {
        goalMet: Boolean(progress && (progress.goalMet || progress.eligible)),
        eligible: Boolean(progress && progress.eligible)
      };
    }

    let response;
    try {
      response = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json", "x-client-id": Store.state.clientId },
        body: JSON.stringify(payload)
      });
    } catch (networkError) {
      await new Promise(resolve => setTimeout(resolve, 250));
      return {
        text: this.demoReply(char, userText),
        source: "demo",
        fallback: true,
        fallbackReason: "network_error",
        fallbackStatus: 0
      };
    }

    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (response.status === 429) {
        const err = new Error(
          body.error === "global_limit_reached"
            ? "今日平台总对话额度已达上限，请明天再试"
            : (body.isMember ? "今日会员对话额度已达上限，明天自动恢复" : "今日免费对话额度已用完")
        );
        err.code = body.error || "daily_limit_reached";
        err.limit = body.limit;
        err.isMember = Boolean(body.isMember);
        throw err;
      }
      if (response.status === 422) {
        const err = new Error(body.message || "该消息需要显示危机支持信息");
        err.code = body.error || "crisis_blocked";
        throw err;
      }
      if (response.status >= 500 || body.error === "ai_service_unavailable") {
        await new Promise(resolve => setTimeout(resolve, 250));
        return {
          text: this.demoReply(char, userText),
          source: "demo",
          fallback: true,
          fallbackReason: body.error || "service_unavailable",
          fallbackStatus: response.status
        };
      }
      throw new Error(body.message || "对话请求失败，请稍后重试");
    }

    if (body.quota && typeof Store.updateQuota === "function") {
      Store.updateQuota(body.quota);
    }
    return {
      text: body.text,
      storyProposal: body.storyProposal || null,
      suggestions: Array.isArray(body.suggestions) ? body.suggestions : [],
      source: body.provider || "server",
      usage: body.usage,
      model: body.model,
      quota: body.quota || null,
      fallback: false
    };
  }
};
