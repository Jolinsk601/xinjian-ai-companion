// AI 回复：5 轮本地演示，或通过同源薄服务使用用户自己的 API Key。
const AI_SESSION_KEY = "xinjian_ai_connection_v1";

const AI = {
  providers: [
    { id: "deepseek", label: "DeepSeek", models: ["deepseek-chat", "deepseek-reasoner"] },
    { id: "openai", label: "OpenAI（官方兼容接口）", models: ["gpt-4.1-mini", "gpt-4o-mini"] },
    { id: "siliconflow", label: "SiliconFlow（硅基流动）", models: ["deepseek-ai/DeepSeek-V3", "Qwen/Qwen2.5-72B-Instruct"] }
  ],

  async loadProviders() {
    try {
      const response = await fetch("/api/providers", { cache: "no-store" });
      if (!response.ok) return this.providers;
      const body = await response.json();
      if (body && Array.isArray(body.providers) && body.providers.length) {
        this.providers = body.providers;
      }
    } catch (error) { /* 使用本地预设供应商列表 */ }
    return this.providers;
  },

  isCrisis(text) { return SEED.crisisWords.some(word => text.includes(word)); },

  connection() {
    try {
      const value = JSON.parse(sessionStorage.getItem(AI_SESSION_KEY) || "null");
      if (value && value.apiKey && value.provider && value.model) return value;
    } catch (error) { /* 无效会话配置按未连接处理 */ }
    return null;
  },

  hasConnection() { return !!this.connection(); },

  saveConnection(connection) {
    sessionStorage.setItem(AI_SESSION_KEY, JSON.stringify({
      provider: connection.provider,
      model: connection.model,
      apiKey: connection.apiKey
    }));
  },

  clearConnection() { sessionStorage.removeItem(AI_SESSION_KEY); },
  provider(id) { return this.providers.find(item => item.id === id) || this.providers[0]; },

  async testConnection(connection) {
    const response = await fetch("/api/provider/test", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(connection)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.message || "连接测试失败");
    return body;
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
    const connection = this.connection();
    if (!connection) {
      if (Store.demoRemaining(char.id) <= 0) throw new Error(`本角色的 ${Store.demoLimit()} 轮演示体验已结束`);
      await new Promise(resolve => setTimeout(resolve, 350 + Math.random() * 350));
      Store.completeDemoTurn(char.id);
      return { text: this.demoReply(char, userText), source: "demo" };
    }

    const chapterId = Store.state.currentChapter[char.id];
    const chapter = chapterId ? Store.chapter(chapterId) : null;
    const messages = [{ role: "system", content: this.systemPrompt(char, chapter, Store.memories(char.id)) }];
    history.slice(-16).forEach(message => {
      if (message.role === "user") messages.push({ role: "user", content: message.text });
      if (message.role === "char") messages.push({ role: "assistant", content: message.text });
    });

    const response = await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", "x-client-id": Store.state.clientId },
      body: JSON.stringify({ ...connection, charId: char.id, messages })
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      if (body.error === "daily_limit_reached") throw new Error("今日真实模型请求已达到服务端上限");
      throw new Error(body.message || "真实模型请求失败，请检查配置后重试");
    }
    return { text: body.text, source: body.provider, usage: body.usage, model: body.model };
  }
};
