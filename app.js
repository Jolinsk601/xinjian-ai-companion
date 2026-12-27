// 路由、交互与启动
const $ = s => document.querySelector(s);

const CLIENT_REPORTABLE_EVENTS = new Set([
  "visit", "age_confirm", "character_view", "chapter_read_start", "chapter_read_met",
  "chat_enter", "fallback_demo_turn", "message_source", "quota_to_member_click", "unlock", "chapter_unlock",
  "support", "creator_support", "subscribe", "unsubscribe", "recharge",
  "crisis_shown", "time_reminder",
  "creator_publish_character", "creator_publish_chapter"
]);

const App = {
  adminCode: "",
  adminDashboard: null,
  chatReturnHash: "#/",

  postEvent(entry) {
    if (!entry || !CLIENT_REPORTABLE_EVENTS.has(entry.type)) return;
    fetch("/api/events", {
      method: "POST",
      headers: { "content-type": "application/json", "x-client-id": Store.state.clientId },
      body: JSON.stringify(entry)
    }).catch(() => {});
  },

  async loadAdminDashboard(code) {
    const response = await fetch("/api/dashboard", {
      cache: "no-store",
      headers: { "x-admin-code": code }
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.message || "无法加载全局看板");
    this.adminCode = code;
    this.adminDashboard = body;
    return body;
  },

  route() {
    const openModal = $("#modal");
    if (openModal && !openModal.classList.contains("hidden")) this.closeModal();
    const hash = location.hash.replace(/^#\/?/, "");
    const [path, qs] = hash.split("?");
    const parts = path.split("/").filter(Boolean);
    const query = Object.fromEntries(new URLSearchParams(qs || ""));
    const name = parts[0] || "home";
    const view = $("#view");
    if (name === "home" || name === "messages" || name === "character") {
      this.chatReturnHash = (location.hash && location.hash !== "#") ? location.hash : "#/";
    }

    if (!Store.state.ageOk && name !== "admin") { view.innerHTML = Views.ageGate(); this.chrome("none"); return; }
    if (name === "chat" && parts[1] === "lin" && query.mode === "daily" && Store.state.currentChapter.lin) {
      Store.state.currentChapter.lin = "";
      Store.save();
    }
    const fn = Views[name] || Views.home;
    view.innerHTML = fn.call(Views, parts.slice(1), query);
    this.chrome(name);
    window.scrollTo(0, 0);
    if (this._lastRouteTrack !== hash) {
      this._lastRouteTrack = hash;
      if (name === "character" && Store.character(parts[1])) {
        const targetChar = Store.character(parts[1]);
        Store.track("character_view", { charId: targetChar.id, creatorId: targetChar.creatorId });
      } else if (name === "chapter" && Store.chapter(parts[1]) && Store.isUnlocked(Store.chapter(parts[1]))) {
        const targetChapter = Store.chapter(parts[1]);
        Store.track("chapter_read_start", { chapterId: targetChapter.id, charId: targetChapter.charId, no: targetChapter.no });
      } else if (name === "chat" && Store.character(parts[1])) {
        Store.track("chat_enter", { charId: parts[1], chapterId: Store.state.currentChapter[parts[1]] || "" });
      }
    }
    if (name === "chat") {
      if (parts[1]) Store.markChatRead(parts[1]);
      this.scrollChat();
    }
    if (name === "character" && parts[1] === "lin" && Date.now() - (this._worldRefreshAt || 0) > 60000) {
      this._worldRefreshAt = Date.now();
      this.syncStory().then(() => {
        if (location.hash === "#/character/lin") this.route();
      }).catch(() => {});
    }
    if (name === "memory" && parts[1]) {
      const now = Date.now();
      const last = (this._memoryRefreshAt && this._memoryRefreshAt[parts[1]]) || 0;
      if (now - last > 1000) {
        this._memoryRefreshAt = Object.assign({}, this._memoryRefreshAt, { [parts[1]]: now });
        this.refreshCharMemories(parts[1]).then(() => {
          if (location.hash.startsWith("#/memory/" + parts[1])) this.route();
        }).catch(() => {});
      }
    }

  },

  chrome(name) {
    $("#coinBadge").textContent = "🪙 " + Store.state.coins;
    const activeTab = (name === "home" || name === "character" || name === "chapter") ? "home"
      : name === "messages" ? "messages"
      : (name === "me" || name === "settings" || name === "wallet" || name === "studio") ? "me"
      : "";
    document.querySelectorAll(".tabbar a").forEach(a => {
      a.classList.toggle("active", a.dataset.tab === activeTab);
    });
    document.querySelector(".tabbar").style.display = (name === "none" || name === "chat") ? "none" : "flex";
  },

  scrollChat() { const m = $("#msgs"); if (m) m.scrollTop = m.scrollHeight; },

  tickRead() {
    if (document.visibilityState !== "visible") return;
    const match = location.hash.match(/^#\/chapter\/([^?]+)/);
    if (!match) return;
    const ch = Store.chapter(match[1]);
    if (!ch || !Store.isUnlocked(ch)) return;
    const progress = Store.progress(ch.id);
    const wasReady = progress.readSeconds >= RuntimeConfig.values.minReadSeconds;
    const seconds = Store.addReadSecond(ch.id);
    const minRead = RuntimeConfig.values.minReadSeconds;
    if (!wasReady && seconds >= minRead && !progress.readMetReported) {
      progress.readMetReported = true;
      Store.track("chapter_read_met", { chapterId: ch.id, charId: ch.charId, readSeconds: seconds });
    }
    const label = $("#readProgress");
    const bar = $("#readBarFill");
    const button = $("#enterChapterChat");
    if (label) label.textContent = `有效阅读 ${Math.min(seconds, minRead)} / ${minRead} 秒${seconds >= minRead ? " · 已达标" : ""}`;
    if (bar) bar.style.width = `${Math.min(100, Math.round((Math.min(seconds, minRead) / Math.max(1, minRead)) * 100))}%`;
    if (button && !Store.isLinStoryChapter(ch)) {
      button.disabled = seconds < minRead;
      button.textContent = seconds >= minRead ? `进入这一幕，和 ${Store.character(ch.charId).name} 对话` : `继续阅读，还需 ${minRead - seconds} 秒`;
    }
  },

  toast(text) {
    const t = $("#toast"); t.textContent = text; t.classList.remove("hidden");
    clearTimeout(this._t); this._t = setTimeout(() => t.classList.add("hidden"), 2200);
  },

  modal(html) { const m = $("#modal"); m.innerHTML = `<div class="box">${html}</div>`; m.classList.remove("hidden"); },
  closeModal() { $("#modal").classList.add("hidden"); },

  // ---------- 聊天 ----------
  async send(charId, text) {
    const c = Store.character(charId);
    if (!text.trim() || this._busy) return;
    this._busy = true;
    const pendingChapterId = Store.state.currentChapter[charId] || "";
    Store.addMessage(charId, "user", text, pendingChapterId);
    delete Store.state.storyProposal[charId];
    if (Store.state.currentChapter[charId] && /(?:只想|不想|不愿|别再|不要).{0,14}(?:聊剧情|聊这章|聊心情|喝东西|选饮品|继续剧情)|(?:自由聊天|换个话题)/.test(text)) {
      Store.state.storyRefusals[charId] = true;
      Store.save();
    }
    if (pendingChapterId) Store.setChatSuggestionsPending(charId, pendingChapterId);

    if (AI.isCrisis(text)) {
      Store.addMessage(charId, "help", Views.helpHtml());
      Store.clearChatSuggestions(charId);
      Store.track("message", { charId, source: "crisis" });
      Store.track("crisis_shown", { charId });
      this._busy = false; this.route(); return;
    }

    this.route();
    const box = $("#msgs");
    box.insertAdjacentHTML("beforeend", `<div class="typing" id="typing">${c.name} 正在输入……</div>`);
    this.scrollChat();

    try {
      const r = await AI.reply(c, Store.chat(charId), text);
      Store.addMessage(charId, r.fallback ? "fallback" : "char", r.text, pendingChapterId);
      const chapterId = pendingChapterId;
      const chapter = chapterId ? Store.chapter(chapterId) : null;
      const suggestions = Array.isArray(r.suggestions) && r.suggestions.length
        ? r.suggestions
        : (chapter ? Store.chapterSuggestions(charId, chapter) : []);
      Store.setChatSuggestions(charId, chapterId, suggestions);
      if (chapter && !r.fallback && r.storyProposal && !Store.state.storyRefusals[charId]) {
        Store.state.storyProposal[charId] = { chapterId, ...r.storyProposal };
        Store.save();
      }
      const tokens = r.usage
        ? (r.usage.total_tokens ?? ((r.usage.prompt_tokens || 0) + (r.usage.completion_tokens || 0)))
        : 0;
      Store.track("message", { charId, source: r.source, model: r.model || "demo", tokens, fallback: Boolean(r.fallback) });
      Store.track("message_source", {
        charId, chapterId, source: r.source, model: r.model || "demo",
        fallback: Boolean(r.fallback), status: r.fallbackStatus || (r.fallback ? 0 : 200),
        errorCode: r.fallback ? r.fallbackReason : ""
      });
      if (r.fallback) Store.track("fallback_demo_turn", { charId, chapterId, source: r.fallbackReason || "unknown" });
      // 服务端在回复后异步抽取记忆；稍后刷新本地展示，不阻塞首字/回复。
      setTimeout(() => { this.refreshCharMemories(charId).catch(() => {}); }, 600);
      if (chapter && (!r.fallback || !Store.isLinStoryChapter(chapter))) {
        Store.recordChapterTurn(chapter, text);
        await this.verifyChapter(chapter);
      }
    } catch (error) {
      Store.clearChatSuggestions(charId);
      if (error && error.code === "daily_limit_reached") {
        Store.markQuotaExhausted();
        const memberLimit = RuntimeConfig.values.memberDailyRequestLimit || 80;
        if (!Store.isMember()) {
          this.modal(`<h3>今日免费对话额度已用完</h3>
            <p class="soft">普通用户每日可免费对话 ${error.limit || Store.dailyQuotaLimit()} 条。开通会员后可提升至每日 ${memberLimit} 条。</p>
            <div class="row" style="margin-top:16px">
              <a class="btn" href="#/wallet" data-act="quota-upgrade">去开通会员</a>
              <button class="btn ghost" data-act="close">明天再来</button>
            </div>`);
        } else {
          Store.addMessage(charId, "system", error.message, pendingChapterId);
        }
      } else {
        Store.addMessage(charId, "system", "对话请求失败：" + error.message, pendingChapterId);
      }
      Store.track("message_error", { charId, reason: error.message });
    }
    this._busy = false;
    if (location.hash.startsWith("#/chat/" + charId)) { this.route(); const i = $("#chatInput"); if (i) i.focus(); }
  },

  async syncCustomChapter(chapter) {
    if (!chapter || SEED.chapters.some(item => item.id === chapter.id)) return;
    try {
      await fetch("/api/custom-chapters", {
        method: "POST",
        headers: { "content-type": "application/json", "x-client-id": Store.state.clientId },
        body: JSON.stringify({
          chapterId: chapter.id,
          charId: chapter.charId,
          no: chapter.no,
          title: chapter.title,
          price: chapter.price,
          goal: Store.parseGoal(chapter.goal && chapter.goal.prompt, chapter.goal && chapter.goal.keywords)
        })
      });
    } catch (error) { /* 离线或本机模式时保留本地目标，后续验证时自动补同步 */ }
  },

  async syncAllCustomChapters() {
    const list = Store.state.customChapters || [];
    for (const chapter of list) {
      await this.syncCustomChapter(chapter);
    }
  },

  async syncAllMemories() {
    try {
      const localMap = Store.state.memories || {};
      for (const [charId, list] of Object.entries(localMap)) {
        for (const item of Array.isArray(list) ? list : []) {
          if (!item || item.deletedAt || String(item.id || "").startsWith("mem_")) continue;
          await fetch("/api/memory", {
            method: "POST",
            headers: { "content-type": "application/json", "x-client-id": Store.state.clientId },
            body: JSON.stringify({
              charId,
              text: item.text,
              category: item.category,
              source: item.source || "manual",
              isMember: Store.isMember()
            })
          });
        }
      }
      const response = await fetch("/api/memory", {
        cache: "no-store",
        headers: { "x-client-id": Store.state.clientId }
      });
      if (!response.ok) return;
      const body = await response.json();
      if (body && body.byChar) Store.replaceAllServerMemories(body.byChar, body.states || {});
    } catch (error) { /* 离线时保持本地记忆 */ }
  },

  async refreshCharMemories(charId) {
    const response = await fetch(`/api/memory?charId=${encodeURIComponent(charId)}`, {
      cache: "no-store",
      headers: { "x-client-id": Store.state.clientId }
    });
    if (!response.ok) return;
    const body = await response.json();
    if (body && Array.isArray(body.memories)) {
      if (body.episodicEvents || body.coreProfile) Store.applyServerMemoryState(charId, body);
      else Store.replaceServerMemories(charId, body.memories);
    }
  },

  async createMemoryWithSync(charId, text, source = "manual", category = null) {
    const localEntry = Store.addMemory(charId, text, source, category);
    if (!localEntry) return null;
    try {
      const response = await fetch("/api/memory", {
        method: "POST",
        headers: { "content-type": "application/json", "x-client-id": Store.state.clientId },
        body: JSON.stringify({
          charId,
          text: localEntry.text,
          category: localEntry.category,
          source: localEntry.source,
          isMember: Store.isMember()
        })
      });
      if (response.ok) await this.refreshCharMemories(charId);
    } catch (error) { /* 离线时保留本地新增条目 */ }
    return localEntry;
  },

  async updateMemoryWithSync(charId, id, patch) {
    try {
      if (String(id || "").startsWith("mem_")) {
        const response = await fetch(`/api/memory/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: { "content-type": "application/json", "x-client-id": Store.state.clientId },
          body: JSON.stringify(patch)
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.message || "更新记忆失败");
        Store.updateMemory(charId, id, patch);
        await this.refreshCharMemories(charId);
        return true;
      }
      return Boolean(Store.updateMemory(charId, id, patch));
    } catch (error) {
      this.toast(error.message || "更新记忆失败");
      return false;
    }
  },

  async deleteMemoryWithSync(charId, id) {
    Store.deleteMemory(charId, id);
    if (String(id || "").startsWith("mem_")) {
      try {
        await fetch(`/api/memory/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: { "x-client-id": Store.state.clientId }
        });
        await this.refreshCharMemories(charId);
      } catch (error) { /* 离线时保留本地软删除状态 */ }
    }
  },

  async updateCoreProfileWithSync(charId, patch) {
    try {
      const response = await fetch("/api/memory/profile", {
        method: "PATCH",
        headers: { "content-type": "application/json", "x-client-id": Store.state.clientId },
        body: JSON.stringify({ charId, patch })
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.message || "更新核心画像失败");
      await this.refreshCharMemories(charId);
      return true;
    } catch (error) {
      this.toast(error.message || "更新核心画像失败");
      return false;
    }
  },

  openEditMemoryModal(charId, id) {
    const item = Store.memories(charId).find(m => m.id === id);
    if (!item) return;
    const options = Object.entries(Store.memoryCategoryLabels)
      .map(([value, label]) => `<option value="${value}" ${value === item.category ? "selected" : ""}>${esc(label)}</option>`)
      .join("");
    this.modal(`
      <h3>编辑记忆</h3>
      <form data-act="save-mem-edit" data-char="${esc(charId)}" data-id="${esc(id)}">
        <label>分类</label>
        <select class="field" name="category">${options}</select>
        <label>记忆内容</label>
        <input class="field" name="text" maxlength="80" required value="${esc(item.text)}">
        <div class="row" style="margin-top:16px">
          <button class="btn ghost" type="button" data-act="close">取消</button>
          <button class="btn" type="submit">保存修改</button>
        </div>
      </form>`);
  },

  async syncMembership() {
    try {
      const response = await fetch("/api/membership/status", {
        cache: "no-store",
        headers: { "x-client-id": Store.state.clientId }
      });
      if (!response.ok) return;
      const body = await response.json();
      if (body && typeof body.member === "boolean") Store.applyServerMembership(body);
    } catch (error) { /* 离线时保持本地显示 */ }
  },

  openMemberCodeModal() {
    this.modal(`
      <h3>内测会员兑换码</h3>
      <p class="soft">会员资格由服务端统一判定。输入内测邀请方发放的会员兑换码后可提升每日对话额度与记忆容量。</p>
      <form data-act="redeem-member-code">
        <label>会员兑换码</label>
        <input class="field" name="code" maxlength="80" required autocomplete="off" placeholder="请输入会员兑换码">
        <div class="row" style="margin-top:16px">
          <button class="btn ghost" type="button" data-act="close">取消</button>
          <button class="btn" type="submit">兑换会员</button>
        </div>
      </form>`);
  },

  async syncStory() {
    try {
      const response = await fetch("/api/story", { cache: "no-store" });
      if (response.ok) {
        const body = await response.json();
        const legacy = ["lin-1", "lin-2", "lin-3"].some(id => Store.state.story[id] && Store.state.story[id].version !== 2);
        if (legacy && !Store.state.legacyLinChat) {
          Store.state.legacyLinStory = Store.state.story;
          Store.state.legacyLinChat = Store.state.chats.lin || [];
          Store.state.chats.lin = [];
          Store.state.currentChapter.lin = "";
          for (const id of ["lin-1", "lin-2", "lin-3"]) delete Store.state.chapterProgress[id];
        }
        Store.state.story = body.story || {};
        Store.state.world = body.world || { events: [] };
        Store.state.storyEntitlement = body.entitlement || null;
        for (const id of ["lin-1", "lin-2", "lin-3"]) {
          let eligible = Boolean(body.completions?.[id]?.eligible);
          if (body.story?.[id]?.completed && !eligible) {
            const completion = await fetch("/api/chapter/complete", {
              method: "POST", headers: { "content-type": "application/json" },
              body: JSON.stringify({ chapterId: id, readSeconds: Store.progress(id).readSeconds || 0 })
            });
            if (completion.ok) eligible = Boolean((await completion.json()).eligible);
          }
          Store.state.completed[id] = eligible;
          Store.progress(id).eligible = eligible;
        }
        Store.save();
      }
    } catch (error) { /* Keep offline local display. */ }
  },

  async chooseStory(chapterId, choiceId, fromTyped = false) {
    if (this._busy) return;
    const chapter = Store.chapter(chapterId);
    if (!chapter || Store.state.currentChapter[chapter.charId] !== chapterId) return;
    this._busy = true;
    try {
      const response = await fetch("/api/story", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ chapterId, choiceId })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "剧情选择失败");
      const option = Store.state.story[chapterId]?.options.find(item => item.id === choiceId);
      if (!fromTyped) Store.addMessage(chapter.charId, "user", option?.label || "我做了一个选择", chapterId);
      Store.addMessage(chapter.charId, "story", result.reply, chapterId);
      Store.state.story[chapterId] = result.state;
      delete Store.state.storyProposal[chapter.charId];
      if (Store.state.storyRefusals[chapter.charId]) delete Store.state.storyRefusals[chapter.charId];
      Store.recordChapterTurn(chapter, option?.label || choiceId);
      await this.verifyChapter(chapter);
      this.route();
    } catch (error) { this.toast(error.message); }
    finally { this._busy = false; }
  },

  async syncChapterCompletions() {
    try {
      const response = await fetch("/api/chapter/completions", {
        cache: "no-store",
        headers: { "x-client-id": Store.state.clientId }
      });
      if (!response.ok) return;
      const body = await response.json();
      if (body && body.completions) Store.applyServerCompletions(body.completions);
    } catch (error) { /* 离线时保持本地达标进度 */ }
  },

  async verifyChapter(chapter) {
    const progress = Store.progress(chapter.id);
    try {
      if (!SEED.chapters.some(item => item.id === chapter.id)) {
        await this.syncCustomChapter(chapter);
      }
      const response = await fetch("/api/chapter/complete", {
        method: "POST",
        headers: { "content-type": "application/json", "x-client-id": Store.state.clientId },
        body: JSON.stringify({ chapterId: chapter.id, readSeconds: progress.readSeconds, userTurns: progress.validTexts })
      });
      const result = await response.json();
      if (response.ok && result.eligible && !progress.eligible) {
        Store.markChapterEligible(chapter, result);
        this.toast("本章互动已达标，下一章现已开放");
      } else if (response.ok) {
        Object.assign(progress, result);
        Store.save();
      }
    } catch (error) { /* 保留本地进度，下次对话重试 */ }
  },

  // ---------- 章节 ----------
  openChapter(id, forceUnlock = false) {
    const ch = Store.chapter(id);
    if (!ch) return;
    const previous = Store.previousChapter(ch);
    if (previous && !Store.state.completed[previous.id]) {
      const progress = Store.progress(previous.id);
      this.modal(`<h3>请先完成上一章互动</h3>
        <p class="soft">第 ${previous.no} 章还未完成${Store.isLinStoryChapter(previous) ? "实际剧情选择；拒绝或离开同样可以收束这一章" : `：阅读至少 ${RuntimeConfig.values.minReadSeconds} 秒，并完成章节目标或 ${RuntimeConfig.values.minValidTurns} 轮有效对话`}。</p>
        <div class="pill-note">当前：阅读 ${progress.readSeconds} 秒 · 有效对话 ${progress.validTurns} 轮${progress.goalMet ? " · 目标已达成" : ""}</div>
        <div class="row" style="margin-top:16px"><a class="btn" href="#/chapter/${previous.id}" data-act="close">继续上一章</a><button class="btn ghost" data-act="close">稍后再说</button></div>`);
      return;
    }
    if (Store.isUnlocked(ch)) { location.hash = "#/chapter/" + id; return; }
    const balance = Store.state.coins;
    const enough = balance >= ch.price;
    this.modal(`
      <h3>解锁第 ${ch.no} 章 ·《${esc(ch.title)}》</h3>
      <p class="soft">需要 🪙 ${ch.price}，当前余额 🪙 ${balance}。其中 ${Math.round(SEED.pricing.split.chapter * 100)}% 归创作者。</p>

      <div class="row" style="margin-top:16px">
        <button class="btn ghost" data-act="close">再想想</button>
        ${enough ? `<button class="btn" data-act="confirm-unlock" data-id="${id}">确认解锁</button>`
                 : `<a class="btn" href="#/wallet" data-act="close">金币不足，去充值</a>`}
      </div>`);
  },

  // ---------- 连续使用提醒 ----------
  checkReminder() {
    const s = Store.state;
    if (!s.ageOk || s.session.reminded) return;
    const mins = (Date.now() - s.session.start) / 60000;
    if (mins >= s.settings.remindMinutes) {
      s.session.reminded = true;
      Store.track("time_reminder", { minutes: Math.round(mins) });
      this.modal(`
        <h3>休息一下吧</h3>
        <p class="soft">你已经连续使用 ${Math.round(mins)} 分钟了。起来走走、喝点水，或者和身边的朋友聊聊天。</p>
        <p class="muted">角色由 AI 扮演，它们会一直在这里。</p>
        <div class="row" style="margin-top:16px"><button class="btn" data-act="close">好的</button></div>`);
    }
  },

  // ---------- 事件委托 ----------
  bind() {
    document.addEventListener("click", async e => {
      const el = e.target.closest("[data-act]");
      if (!el || el.tagName === "FORM") return;
      const act = el.dataset.act, id = el.dataset.id;
      switch (act) {
        case "age-yes": Store.state.ageOk = true; Store.track("age_confirm"); this.route(); break;
        case "go-back":
          location.hash = this.chatReturnHash || "#/";
          break;
        case "open-chapter": this.openChapter(id); break;
        case "force-unlock-prompt": this.openChapter(id, true); break;
        case "story-choice": this.chooseStory(id, el.dataset.choice); break;
        case "confirm-story-intent": {
          const proposal = Store.state.storyProposal[Store.chapter(id)?.charId];
          if (proposal?.chapterId === id && proposal.choiceId === el.dataset.choice) this.chooseStory(id, proposal.choiceId, true);
          break;
        }
        case "dismiss-story-intent": delete Store.state.storyProposal[id]; Store.save(); this.route(); break;
        case "free-chat": {
          Store.state.currentChapter[id] = "";
          delete Store.state.storyRefusals[id];
          delete Store.state.storyProposal[id];
          Store.save(); this.route(); break;
        }
        case "keep-story": {
          delete Store.state.storyRefusals[id];
          Store.save(); this.route(); break;
        }
        case "suggest-reply": {
          if (id && el.dataset.text) this.send(id, el.dataset.text);
          break;
        }
        case "stay-chapter": {
          Store.dismissChapterFold(id);
          this.toast("就留在这幕继续聊");
          this.route();
          break;
        }
        case "confirm-unlock": {
          if (Store.unlock(Store.chapter(id))) {
            this.closeModal(); this.toast("解锁成功"); location.hash = "#/chapter/" + id;
          }
          break;
        }
        case "finish-chapter": {
          const ch = Store.chapter(id);
          if (!Store.isLinStoryChapter(ch) && Store.progress(ch.id).readSeconds < RuntimeConfig.values.minReadSeconds) { this.toast("请先完成有效阅读时间"); break; }
          if (Store.isLinStoryChapter(ch)) {
            try {
              const response = await fetch("/api/story/visit", {
                method: "POST", headers: { "content-type": "application/json" },
                body: JSON.stringify({ chapterId: ch.id })
              });
              const body = await response.json();
              if (!response.ok) throw new Error(body.message || "进入剧情失败");
              Store.state.story[ch.id] = body.state;
              Store.state.world = body.world;
            } catch (error) { this.toast(error.message); break; }
          }
          Store.startChapter(ch);
          Store.startChapterScene(ch);
          location.hash = "#/chat/" + ch.charId; break;
        }
        case "support": {
          const cr = Store.creator(id);
          if (Store.state.coins < SEED.pricing.support.coins) { this.toast("金币不足"); location.hash = "#/wallet"; break; }
          this.modal(`<h3>月度应援 ${esc(cr.name)}</h3>
            <p class="soft">花费 🪙 ${SEED.pricing.support.coins}，有效期 30 天，${Math.round(SEED.pricing.split.support * 100)}% 归创作者。</p>
            <div class="row" style="margin-top:16px"><button class="btn ghost" data-act="close">再想想</button>
            <button class="btn" data-act="confirm-support" data-id="${id}">确认应援</button></div>`);
          break;
        }
        case "confirm-support": if (Store.support(id)) { this.closeModal(); this.toast("应援成功，谢谢你支持创作者！"); this.route(); } break;
        case "claim-beta-coins": {
          if (Store.claimDailyBetaCoins(50)) { this.toast("已领取今日体验币 +50 🪙"); this.route(); }
          else { this.toast("今日体验币已领取过"); }
          break;
        }
        case "pay-intent": {
          const p = SEED.pricing.packs[+el.dataset.i];
          if (!p) break;
          Store.recordPayIntent("pack", `${p.coins}coins`, p.rmb);
          this.modal(`
            <h3>感谢你的付费意向反馈</h3>
            <p class="soft">你选择了 <b>¥${p.rmb}（🪙 ${p.coins}）</b> 档位。我们已记录这次内测意向。</p>
            <div class="pill-note" style="margin:12px 0">当前为封闭内测期，暂不接入真实微信/支付宝支付，不会产生任何真实扣款。如需更多体验金币，可直接领取每日内测体验币或使用兑换码。</div>
            <div class="row" style="margin-top:16px">
              ${Store.canClaimDailyBetaCoins() ? `<button class="btn" data-act="claim-beta-coins">免费领 +50 体验币</button>` : ""}
              <button class="btn ${Store.canClaimDailyBetaCoins() ? "ghost" : ""}" data-act="close">知道了</button>
            </div>`);
          break;
        }
        case "recharge": { const p = SEED.pricing.packs[+el.dataset.i]; Store.recharge(p); this.toast("充值成功 +" + p.coins); this.route(); break; }
        case "open-member-code": this.openMemberCodeModal(); break;
        case "subscribe": Store.subscribe(); this.toast("会员已开通"); this.route(); break;
        case "unsub": Store.cancelSubscription(); this.toast("已取消自动续费"); this.route(); break;
        case "edit-mem": this.openEditMemoryModal(el.dataset.char, id); break;
        case "del-mem": this.deleteMemoryWithSync(el.dataset.char, id).then(() => { this.toast("记忆已删除"); this.route(); }); break;
        case "export-chat": {
          const c = Store.character(id);
          const messages = id === "lin" ? [...(Store.state.legacyLinChat || []), ...Store.chat(id)] : Store.chat(id);
          const text = messages.filter(m => m.role !== "help").map(m => `[${new Date(m.ts).toLocaleString("zh-CN")}] ${m.role === "user" ? "我" : m.role === "char" ? c.name : "系统"}：${m.text}`).join("\n");
          const a = document.createElement("a");
          a.href = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
          a.download = "与" + c.name + "的聊天记录.txt"; a.click(); break;
        }
        case "reset": {
          if (!confirm("确定删除本机及服务端的体验数据吗？此操作不能撤销。")) break;
          try {
            const response = await fetch("/api/account/data", { method: "DELETE" });
            if (!response.ok) throw new Error("服务端删除未完成");
            Store.reset();
            location.hash = "#/";
            location.reload();
          } catch (error) { this.toast("删除失败，请检查网络并重试；本机数据尚未清空"); }
          break;
        }
        case "logout-access": {
          fetch("/api/auth/logout", { method: "POST" }).finally(() => { location.reload(); });
          break;
        }
        case "quota-upgrade": Store.track("quota_to_member_click"); this.closeModal(); break;
        case "admin-refresh": {
          if (!this.adminCode) break;
          this.loadAdminDashboard(this.adminCode).then(() => { this.toast("看板已刷新"); this.route(); }).catch(err => this.toast(err.message));
          break;
        }
        case "admin-approve-creator": {
          const sel = $("#adminCreatorSelect");
          Store.approveCreator(sel ? sel.value : "");
          this.toast("已切换为认证创作者视角");
          this.route();
          break;
        }
        case "admin-reset-creator": {
          Store.resetCreatorRole();
          this.toast("已恢复普通用户身份");
          this.route();
          break;
        }
        case "admin-logout": this.adminCode = ""; this.adminDashboard = null; this.toast("已退出管理看板"); this.route(); break;
        case "close": this.closeModal(); break;
      }
    });

    document.addEventListener("change", () => {});

    document.addEventListener("submit", e => {
      const f = e.target; const act = f.dataset.act; if (!act) return;
      e.preventDefault();
      const d = Object.fromEntries(new FormData(f));
      if (act === "send") { const i = $("#chatInput"); const v = i.value; i.value = ""; this.send(f.dataset.id, v); }
      if (act === "add-mem") {
        if (d.text.trim()) {
          this.createMemoryWithSync(f.dataset.id, d.text.trim(), "manual", d.category || "manual")
            .then(() => { this.toast("记忆已添加"); this.route(); });
        }
      }
      if (act === "save-mem-edit") {
        this.updateMemoryWithSync(f.dataset.char, f.dataset.id, {
          text: d.text.trim(),
          category: d.category
        }).then(ok => {
          if (ok) { this.closeModal(); this.toast("记忆已更新"); this.route(); }
        });
      }
      if (act === "redeem-member-code") {
        const code = String(d.code || "").trim();
        if (!code) return;
        fetch("/api/membership/redeem", {
          method: "POST",
          headers: { "content-type": "application/json", "x-client-id": Store.state.clientId },
          body: JSON.stringify({ code })
        }).then(async response => {
          const body = await response.json().catch(() => ({}));
          if (!response.ok) throw new Error(body.message || "会员兑换失败");
          Store.applyServerMembership(body);
          this.closeModal();
          this.toast("会员资格已生效");
          this.route();
        }).catch(error => this.toast(error.message || "会员兑换失败"));
      }
      if (act === "save-core-profile") {
        const importantDates = String(d.importantDates || "").split("\n")
          .map(line => line.trim()).filter(Boolean).map(line => {
            const idx = line.indexOf("=");
            return idx > 0 ? { label: line.slice(0, idx).trim(), date: line.slice(idx + 1).trim() } : { label: "日期", date: line };
          }).filter(item => item.date);
        const taboos = String(d.taboos || "").split(/[、,，]/).map(item => item.trim()).filter(Boolean);
        const patch = {
          nickname: String(d.nickname || "").trim(),
          preferredCall: String(d.preferredCall || "").trim(),
          relationshipStage: String(d.relationshipStage || "").trim(),
          facts: {
            city: String(d.city || "").trim(),
            occupation: String(d.occupation || "").trim(),
            taboos
          },
          importantDates
        };
        this.updateCoreProfileWithSync(f.dataset.id, patch).then(ok => {
          if (ok) this.toast("核心画像已保存（manual）");
        });
      }
      if (act === "admin-login") {
        const code = String(d.adminCode || "").trim();
        const button = f.querySelector("button[type=submit]");
        button.disabled = true; button.textContent = "正在验证…";
        this.loadAdminDashboard(code).then(() => {
          this.toast("管理员验证通过");
          this.route();
        }).catch(error => {
          this.toast(error.message);
          button.disabled = false; button.textContent = "验证并加载全局漏斗";
        });
      }
      if (act === "save-preferences") {
        Object.assign(Store.state.settings, { remindMinutes: Math.max(1, +d.remindMinutes || 120) });
        Store.save();
        this.toast("提醒设置已保存");
      }
      if (act === "redeem-code") {
        const res = Store.redeemBetaCode(d.code);
        if (res.ok) { this.toast("兑换成功 +" + res.coins + " 🪙"); this.route(); }
        else { this.toast(res.reason); }
      }
      if (act === "apply-creator") {
        if (Store.applyCreator(d.penName, d.bio)) {
          this.toast("创作者申请已提交");
          this.route();
        }
      }
      if (act === "new-char") {
        const palette = [["#8A4FFF", "#C3A6FF"], ["#D9467A", "#F29BB8"], ["#2B6CB0", "#7FB3E6"], ["#B7791F", "#E9C46A"]];
        const c = { id: "u" + Date.now(), name: d.name.trim(), creatorId: f.dataset.creator, tagline: d.tagline.trim(),
          tags: d.tags.split(/[,，]/).map(s => s.trim()).filter(Boolean), persona: d.persona.trim(), greeting: d.greeting.trim(),
          visibility: d.visibility || "private",
          color: palette[Math.floor(Math.random() * palette.length)], demo: [], fallback: ["嗯，我在听。", "然后呢？", "原来是这样。"] };
        if (!c.tags.length) c.tags = ["原创"];
        const savedChar = Store.addCharacter(c);
        const firstChapter = Store.addChapter({
          id: c.id + "-1",
          charId: c.id,
          no: 1,
          title: "初次见面",
          price: 0,
          summary: "用户第一次见到" + c.name + "。",
          goal: Store.parseGoal(d.goalPrompt, d.goalKeywords),
          scenes: [{ who: "char", text: c.greeting }]
        });
        this.syncCustomChapter(firstChapter);
        this.toast(savedChar.visibility === "public" ? "角色已公开上架" : "私密角色已创建（仅自己可见）");
        location.hash = "#/character/" + c.id;
      }
      if (act === "new-chapter") {
        const c = Store.character(d.charId);
        const scenes = d.body.split("\n").map(s => s.trim()).filter(Boolean).map(s => {
          const m = s.match(/^角色[:：](.*)$/); return m ? { who: "char", text: m[1].trim() } : { who: "narration", text: s };
        });
        const no = Store.chapters(c.id).length + 1;
        const created = Store.addChapter({
          id: c.id + "-" + Date.now(),
          charId: c.id,
          no,
          title: d.title.trim(),
          price: Math.max(0, +d.price || 0),
          summary: d.summary.trim(),
          goal: Store.parseGoal(d.goalPrompt, d.goalKeywords),
          scenes
        });
        this.syncCustomChapter(created);
        this.toast("第 " + no + " 章已发布"); location.hash = "#/character/" + c.id;
      }
    });

    $("#modal").addEventListener("click", e => { if (e.target.id === "modal") this.closeModal(); });
    window.addEventListener("hashchange", () => this.route());
    setInterval(() => this.tickRead(), 1000);
    setInterval(() => this.checkReminder(), 30000);
  },

  async start() {
    Store.load();
    try {
      const response = await fetch("/api/session", { cache: "no-store" });
      if (!response.ok) throw new Error("会话服务暂不可用");
      const session = await response.json();
      if (!session.clientId) throw new Error("未获取到会话");
      if (Store.state.clientId !== session.clientId) {
        const previousId = Store.state.clientId;
        if (localStorage.getItem("xinjian_mvp_v1")) {
          localStorage.setItem("xinjian_unclaimed_" + previousId, localStorage.getItem("xinjian_mvp_v1"));
        }
        Store.state = Store.defaults();
        Store.state.clientId = session.clientId;
      }
      Store.save();
    } catch (error) {
      $("#view").textContent = "无法建立安全会话，请检查网络后刷新页面。";
      return;
    }
    Store.reporter = entry => this.postEvent(entry);
    this.postEvent({ type: "visit", ts: Date.now() });
    this.bind();
    await Promise.all([
      RuntimeConfig.load(),
      this.syncAllCustomChapters(),
      this.syncChapterCompletions(),
      this.syncStory(),
      this.syncAllMemories(),
      this.syncMembership()
    ]);
    this.route();
  }
};

App.start();
