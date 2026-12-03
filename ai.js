// AI 回复：演示模式（本地剧本）或真实模式（DeepSeek API）
const AI = {
  isCrisis(text) { return SEED.crisisWords.some(w => text.includes(w)); },

  // 简单的记忆抽取：用户主动说出的个人信息
  extractMemory(text) {
    const m = text.match(/(我叫[^，。！？,.!?\s]{1,10}|我是[^，。！？,.!?]{2,16}|我(?:很|最|超)?喜欢[^，。！？,.!?]{1,16}|我(?:不喜欢|讨厌|怕)[^，。！？,.!?]{1,16}|我在[^，。！？,.!?]{2,16}(?:工作|上班|读书|上学)|我的生日是[^，。！？,.!?]{2,10})/);
    return m ? m[0] : null;
  },

  systemPrompt(char, chapter, memories) {
    const lines = [
      char.persona,
      "",
      "【规则】",
      "1. 你是 AI 扮演的虚构角色。若用户问你是不是真人，要如实说明你是 AI。",
      "2. 不要诱导用户依赖你、不要阻止用户离开、不要用感情换取用户付费。适当鼓励用户珍惜现实中的人际关系。",
      "3. 不生成色情、暴力或违法内容。如果用户表达自伤或轻生的想法，停止角色扮演，温和地建议对方联系身边的人或专业求助热线。",
      "4. 每次回复简短自然，一般不超过 80 个字，用中文。"
    ];
    if (chapter) lines.push("", "【当前剧情】第 " + chapter.no + " 章《" + chapter.title + "》：" + chapter.summary);
    if (memories.length) lines.push("", "【你记得关于用户的事】", ...memories.map(m => "- " + m.text));
    return lines.join("\n");
  },

  demoReply(char, text) {
    const pick = arr => arr[Math.floor(Math.random() * arr.length)];
    for (const rule of char.demo || []) {
      if (rule.k.some(k => text.includes(k))) return pick(rule.r);
    }
    if (/你是(真人|人类|AI|机器人)|是不是真人/.test(text)) return "我是 AI 扮演的角色哦。不过陪你聊天这件事，是认真的。";
    return pick(char.fallback || ["嗯嗯，我在听。"]);
  },

  async reply(char, history, userText) {
    const s = Store.state.settings;
    const chapterId = Store.state.currentChapter[char.id];
    const chapter = chapterId ? Store.chapter(chapterId) : null;
    const memories = Store.memories(char.id);

    if (s.mode !== "real" || !s.apiKey) {
      await new Promise(r => setTimeout(r, 500 + Math.random() * 600));
      return { text: this.demoReply(char, userText), source: "demo" };
    }

    const messages = [{ role: "system", content: this.systemPrompt(char, chapter, memories) }];
    history.slice(-12).forEach(m => {
      if (m.role === "user") messages.push({ role: "user", content: m.text });
      if (m.role === "char") messages.push({ role: "assistant", content: m.text });
    });

    try {
      const res = await fetch(s.baseUrl.replace(/\/$/, "") + "/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Authorization": "Bearer " + s.apiKey },
        body: JSON.stringify({ model: s.model, messages, temperature: 0.9, max_tokens: 300 })
      });
      if (!res.ok) throw new Error("HTTP " + res.status + " " + (await res.text()).slice(0, 120));
      const data = await res.json();
      const text = data.choices && data.choices[0] && data.choices[0].message.content;
      if (!text) throw new Error("返回内容为空");
      return { text: text.trim(), source: "deepseek", usage: data.usage };
    } catch (e) {
      return { text: this.demoReply(char, userText), source: "demo", error: e.message };
    }
  }
};
