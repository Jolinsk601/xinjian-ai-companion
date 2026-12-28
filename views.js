// 各页面渲染
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const grad = c => "linear-gradient(135deg," + c.color[0] + "," + c.color[1] + ")";
const avatar = (c, size = "") => c.cover ? '<div class="avatar ' + size + ' has-img"><img src="' + esc(c.cover) + '" alt="' + esc(c.name) + '"></div>' : '<div class="avatar ' + size + '" style="background:' + grad(c) + '">' + esc(c.name[0]) + "</div>";
const fmtDate = ts => { const d = new Date(ts); return (d.getMonth() + 1) + "月" + d.getDate() + "日"; };

const Views = {
  // ---------- 雨夜准入欢迎页 ----------
  ageGate() {
    return `
      <div class="card welcome-card">
        <div class="welcome-hero">
          <img src="assets/welcome-rain.jpg" alt="心笺雨夜台灯与信笺">
          <div class="welcome-hero-mask">
            <div class="welcome-title">心笺</div>
            <div class="welcome-sub">给深夜里还在醒着的人 · AI 角色剧场</div>
          </div>
        </div>
        <div class="welcome-body">
          <p class="soft serif" style="font-size:15px">这里的每个角色都由 AI 扮演，故事和人设来自创作者。</p>
          <div class="pill-note" style="margin:12px 0 16px">
            <b>封闭内测须知：</b><br>
            1. 仅面向 <b>18 周岁以上</b>成年人；角色均为 AI 虚构形象，非真人，不提供心理咨询或医疗服务。<br>
            2. AI 对话由平台统一提供，每日享免费体验额度，开通会员可获得更高额度。<br>
            3. 站内金币、体验币与会员均为<b>内测体验数据</b>，不涉及任何真实扣款、退款或提现。
          </div>
          <button class="btn block" data-act="age-yes">我已年满 18 岁并知悉说明 · 拆信进入</button>
          <p class="muted" style="text-align:center;margin-top:10px">未满 18 岁请离开本页面</p>
        </div>
      </div>`;
  },

  // ---------- 发现（广场） ----------
  home(params, query) {
    const tag = query.tag || "";
    const all = Store.publicCharacters();
    const tags = [...new Set(all.flatMap(c => c.tags))];
    const list = tag ? all.filter(c => c.tags.includes(tag)) : all;
    return `
      <a class="discover-banner" href="#/character/lin">
        <img src="assets/welcome-rain.jpg" alt="深夜来信">
        <div class="discover-banner-mask">
          <span class="discover-banner-kicker">深夜来信 · 今日推荐</span>
          <div class="discover-banner-title">雨夜灯下，总有人在等你拆开下一封信</div>
          <div class="discover-banner-sub">林晏 · 深夜咖啡馆第 1 章已备好 →</div>
        </div>
      </a>
      <h1>今天想和谁见面？</h1>
      <div class="row wrap" style="gap:0;margin-bottom:8px">
        <a class="tag ${tag ? "" : "on"}" href="#/">全部</a>
        ${tags.map(t => `<a class="tag ${t === tag ? "on" : ""}" href="#/?tag=${encodeURIComponent(t)}">${esc(t)}</a>`).join("")}
      </div>
      <div class="grid">
        ${list.map(c => {
          const cr = Store.creator(c.creatorId);
          const chs = Store.chapters(c.id);
          return `<a class="card char-card" href="#/character/${c.id}">
            ${c.cover ? `<div class="cover has-img"><img src="${esc(c.cover)}" alt="${esc(c.name)}"><div class="cover-mask">${esc(c.name)}</div></div>` : `<div class="cover" style="background:${grad(c)}">${esc(c.name)}</div>`}
            <div class="muted">${esc(c.tagline)}</div>
            <div>${c.tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>
            <div class="muted">✍️ ${esc(cr ? cr.name : "")} · ${chs.length} 章</div>
          </a>`;
        }).join("")}
      </div>`;
  },

  // ---------- 消息 ----------
  messages() {
    const list = Store.recentConversations();
    return `
      <h1>消息</h1>
      ${list.length ? list.map(item => {
        const c = item.character;
        const dailyLast = c.id === "lin" ? Store.chat(c.id).filter(m => !m.chapterId && (m.role === "user" || m.role === "char")).at(-1) : null;
        const preview = c.id === "lin" ? (dailyLast?.text || "看看林晏的日常") : item.lastMsg ? item.lastMsg.text : "点击开始对话";
        const timeStr = item.lastTs ? fmtDate(item.lastTs) : "";
        const chLabel = c.id === "lin" ? "日常消息" : item.currentChapter ? `第 ${item.currentChapter.no} 章 · ${esc(item.currentChapter.title)}` : "自由聊天";
        const progressText = item.totalChapters ? `已通 ${item.completedCount}/${item.totalChapters} 章` : "";
        return `<a class="card msg-item" href="#/chat/${c.id}${c.id === "lin" ? "?mode=daily" : ""}">
          ${avatar(c)}
          <div class="msg-meta">
            <div class="row between">
              <div><b>${esc(c.name)}</b>${item.isPrivate ? '<span class="badge-pill">私密</span>' : ""}${item.unread ? '<span class="unread-dot" title="有新消息"></span>' : ""}</div>
              <span class="muted">${timeStr}</span>
            </div>
            <div class="muted" style="font-size:12px">${chLabel}${progressText ? " · " + progressText : ""}</div>
            <div class="msg-preview">${esc(preview)}</div>
          </div>
        </a>`;
      }).join("") : `
        <div class="card" style="text-align:center;padding:32px 16px">
          <p class="soft">还没有聊过天的角色</p>
          <p class="muted" style="margin-bottom:16px">去「发现」挑一位角色打个招呼，之后就能在这里快速续聊。</p>
          <a class="btn" href="#/">去「发现」看看</a>
        </div>`}`;
  },

  // ---------- 角色主页 ----------
  character([id]) {
    const c = Store.character(id);
    if (!c) return `<p>角色不存在。</p>`;
    const cr = Store.creator(c.creatorId);
    const chs = Store.chapters(id);
    const supporting = Store.isSupporting(c.creatorId);
    return `
      <a class="back-link" href="#/">← 返回发现</a>
      <div class="card" style="text-align:center">
        <div style="display:flex;justify-content:center">${avatar(c, "lg")}</div>
        <h1 style="margin-top:12px">${esc(c.name)}</h1>
        <p class="soft">${esc(c.tagline)}</p>
        <div>${c.tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>
        <div class="row" style="justify-content:center;margin-top:8px">
          <a class="btn" href="#/chat/${c.id}${id === "lin" ? "?mode=daily" : ""}">${id === "lin" ? "发条日常消息" : "自由聊天"}</a>
          <a class="btn ghost" href="#/memory/${c.id}">TA 记得的事</a>
        </div>
      </div>

      ${id === "lin" && Store.state.legacyLinChat ? '<div class="pill-note">旧内测剧情与对话已保留在“导出聊天记录”中；新故事从第一次真实相遇重新开始，不继承旧饮品与遗信样板。</div>' : ""}
      ${id === "lin" ? `<h2>这家店的近况</h2><div class="card"><b>${esc(Store.state.world?.status || "林晏有自己的营业与休息时间")}</b><p class="muted">白天周禾照看咖啡馆，夜里林晏做热饭。</p>${(Store.state.world?.events || []).slice(-2).map(event => `<p>${esc(event.text)}</p>`).join("") || '<p class="muted">目前没有新的店内事件。</p>'}</div>` : ""}
      <h2>主线章节</h2>
      <div class="card">
        ${chs.map(ch => {
          const unlocked = Store.isUnlocked(ch);
          const done = Store.state.completed[ch.id];
          const previous = Store.previousChapter(ch);
          const ready = !Store.isLinStoryChapter(ch) || !previous || Store.state.completed[previous.id];
          const status = done ? '<span class="done">已达标</span>' : !ready ? '<span class="lock">先完成上一章</span>' : unlocked ? '<span class="done">可阅读</span>' : `<span class="lock">🪙 ${ch.price} 解锁</span>`;
          return `<div class="chapter" data-act="open-chapter" data-id="${ch.id}" style="cursor:pointer">
            <div><b>第 ${ch.no} 章 · ${esc(ch.title)}</b><div class="muted">${ch.price === 0 ? "免费" : "付费章节"}</div></div>
            ${status}
          </div>`;
        }).join("") || '<p class="muted">创作者还没有发布章节。</p>'}
      </div>

      <h2>创作者</h2>
      <div class="card">
        <div class="row between">
          <div><b>✍️ ${esc(cr.name)}</b><div class="muted">${esc(cr.bio)}</div></div>
        </div>
        ${id === "lin" ? '<p class="muted">林晏前三章免费体验，不提供应援或付费关系进度。</p>' : `<div class="pill-note" style="margin:12px 0">应援会把 ${Math.round(SEED.pricing.split.support * 100)}% 的金额分给创作者。应援不会改变角色对你的态度。</div>${supporting ? `<button class="btn block dark" disabled>本月已应援 · 有效期至 ${fmtDate(Store.state.supports[c.creatorId])}</button>` : `<button class="btn block" data-act="support" data-id="${cr.id}">月度应援 TA（🪙 ${SEED.pricing.support.coins}）</button>`}`}
      </div>`;
  },

  // ---------- 章节阅读 ----------
  chapter([id]) {
    const ch = Store.chapter(id);
    if (!ch) return `<p>章节不存在。</p>`;
    const c = Store.character(ch.charId);
    const previous = Store.previousChapter(ch);
    if (Store.isLinStoryChapter(ch) && previous && !Store.state.completed[previous.id]) return `<p>请先完成上一章，再来体验这一次相遇。</p><a class="btn" href="#/character/${c.id}">返回</a>`;
    if (!Store.isUnlocked(ch)) return `<p>该章节尚未解锁。</p><a class="btn" href="#/character/${c.id}">返回</a>`;
    const progress = Store.progress(ch.id);
    const minRead = RuntimeConfig.values.minReadSeconds;
    const readReady = Store.isLinStoryChapter(ch) || progress.readSeconds >= minRead;
    return `
      <a class="muted" href="#/character/${c.id}">← ${esc(c.name)}</a>
      <h1>第 ${ch.no} 章 · ${esc(ch.title)}</h1>
      ${ch.id === "lin-2" && Store.state.story["lin-1"]?.decisions.includes("borrow_umbrella") ? '<p class="pill-note">第一次雨夜，你确实借走一把伞；他不会催还。</p>' : ""}
      ${ch.scenes.map(s => s.who === "char"
        ? `<div class="scene char"><b>${esc(c.name)}：</b>${esc(s.text)}</div>`
        : `<div class="scene narration">${esc(s.text)}</div>`).join("")}
      <div class="card tint" style="margin-top:16px">
        <p><b>章末互动目标：</b>${esc(ch.goal ? ch.goal.prompt : "与角色完成有效互动")}</p>
        ${Store.isLinStoryChapter(ch) ? '<p class="muted">读完即可进入互动；安静、拒绝和离开都是有效选择。</p>' : `<p class="muted" id="readProgress">有效阅读 ${Math.min(progress.readSeconds, minRead)} / ${minRead} 秒${readReady ? " · 已达标" : ""}</p><div class="read-bar"><span id="readBarFill" style="width:${Math.min(100, Math.round((Math.min(progress.readSeconds, minRead) / Math.max(1, minRead)) * 100))}%"></span></div>`}
        <button class="btn block" id="enterChapterChat" data-act="finish-chapter" data-id="${ch.id}" ${readReady ? "" : "disabled"}>${readReady ? `进入这一幕，和 ${esc(c.name)} 对话` : `继续阅读，还需 ${minRead - progress.readSeconds} 秒`}</button>
      </div>`;
  },

  // ---------- 聊天 ----------
  chat([id]) {
    const c = Store.character(id);
    if (!c) return `<p>角色不存在。</p>`;
    const chId = Store.state.currentChapter[id];
    const ch = chId ? Store.chapter(chId) : null;
    if (ch && ch.openingLine) Store.startChapterScene(ch);
    const allMsgs = Store.chat(id);
    if (!allMsgs.some(m => m.role === "char" && (id !== "lin" || (m.chapterId || "") === (chId || ""))) && !(ch && ch.openingLine)) Store.addMessage(id, "char", c.greeting, chId || "", true);
    const oldGreetings = allMsgs.filter(m => m.role === "char" && m.text === c.greeting && !m.opening);
    if (oldGreetings.length) {
      oldGreetings.forEach(m => { m.opening = true; });
      Store.save();
    }
    const msgs = id === "lin" ? allMsgs.filter(m => (m.chapterId || "") === (chId || "")) : allMsgs;
    const quota = Store.quotaInfo();
    const canSend = quota.remaining > 0;
    const lastCharMsg = [...msgs].reverse().find(m => m.role === "char" || m.role === "fallback");
    const isFallbackDemo = Boolean(lastCharMsg && lastCharMsg.role === "fallback");
    const progress = ch ? Store.progress(ch.id) : null;
    const nextCh = ch ? Store.chapters(id).find(item => item.no === ch.no + 1) : null;
    const targetTurns = RuntimeConfig.values.minValidTurns;
    const story = ch && Store.state.story[ch.id];
    const storyChoices = story && !story.completed ? story.options || [] : [];
    const suggestionState = ch ? Store.chatSuggestionState(id, ch.id) : { pending: false, replies: [] };
    const suggestionsPending = Boolean(ch && suggestionState.pending);
    const suggestions = suggestionsPending
      ? []
      : (suggestionState.replies.length ? suggestionState.replies : (ch ? Store.chapterSuggestions(id, ch) : []));
    const showFold = Boolean(ch && progress && progress.eligible && !Store.isFoldDismissed(ch.id));
    const chatBody = msgs.map(m => this.msgHtml(m)).join("") + (showFold ? this.foldCard(ch, nextCh) : "");
    return `
      <div class="chat-wrap">
        <div class="chat-head">
          <button class="chat-back" type="button" data-act="go-back" data-fallback="#/" aria-label="返回上一页">←</button>
          <a href="#/character/${c.id}">${avatar(c, "sm")}</a>
          <div style="flex:1">
            <b>${esc(c.name)}</b><span class="ai-badge">AI 角色</span>
            <div class="muted">${ch ? "第 " + ch.no + " 章 · 《" + esc(ch.title) + "》" : "自由聊天"}</div>
          </div>
          <a class="btn sm ghost" href="#/memory/${c.id}">记忆</a>
        </div>
        ${ch && progress && !progress.eligible ? `<div class="chat-goal-note">本章目标：${esc(ch.goal ? ch.goal.prompt : "完成有效互动")}${story ? ` · 剧情节点 ${Math.min(story.stage + 1, 2)}/2` : ` · 有效对话 ${progress.validTurns}/${targetTurns}`}</div>` : ""}
        <div class="msgs" id="msgs">${chatBody}</div>
        ${ch && storyChoices.length && Store.state.storyProposal[id]?.chapterId === ch.id ? `<div class="pill-note">把刚才的话记为“${esc(Store.state.storyProposal[id].label)}”吗？这会影响后续剧情。<div class="row"><button class="btn sm" data-act="confirm-story-intent" data-id="${ch.id}" data-choice="${esc(Store.state.storyProposal[id].choiceId)}">确认这个选择</button><button class="btn sm ghost" data-act="dismiss-story-intent" data-id="${id}">只是聊聊</button></div></div>` : ""}
        ${storyChoices.length ? `<div class="suggest-row" aria-label="剧情选择">${storyChoices.map(option => `<button class="suggest-chip" type="button" data-act="story-choice" data-id="${ch.id}" data-choice="${esc(option.id)}">${esc(option.label)}</button>`).join("")}</div>` : ""}
        ${ch && Store.state.storyRefusals[id] ? `<div class="suggest-row">想暂时离开这一幕？<button class="suggest-chip" type="button" data-act="free-chat" data-id="${id}">转为自由聊天</button><button class="suggest-chip" type="button" data-act="keep-story" data-id="${id}">继续剧情</button></div>` : ""}
        ${suggestionsPending
          ? `<div class="suggest-waiting">正在等 TA 回应……</div>`
          : suggestions.length
            ? `<div class="suggest-row">${suggestions.map(reply => `<button class="suggest-chip" type="button" data-act="suggest-reply" data-id="${c.id}" data-text="${esc(reply)}" ${canSend ? "" : "disabled"}>${esc(reply)}</button>`).join("")}</div>`
            : ""}
        <form class="composer" data-act="send" data-id="${c.id}">
          <input id="chatInput" autocomplete="off" placeholder="${canSend ? "说点什么……" : "今日对话额度已用完"}" ${canSend ? "" : "disabled"}>
          <button class="btn" type="submit" ${canSend ? "" : "disabled"}>发送</button>
        </form>
        <div class="quota">${isFallbackDemo
          ? `<b>演示回复</b>（模型服务暂不可用，已自动切换兜底）`
          : quota.remaining > 0
            ? `平台托管 AI · 今日剩余 ${quota.remaining}/${quota.limit} 条${quota.isMember ? "（会员专享）" : ` · <a href="#/wallet" style="color:var(--accent)">开通会员提升额度</a>`}`
            : `<b>今日对话额度已用完</b>${quota.isMember ? " · 明天自动恢复" : ` · <a href="#/wallet" style="color:var(--accent)">开通会员每日 ${RuntimeConfig.values.memberDailyRequestLimit || 80} 条</a>`}`}</div>
      </div>`;
  },

  foldCard(ch, nextCh) {
    return `<div class="fold-card">
      <div class="fold-kicker">本章收束 · 折笺</div>
      <div class="fold-title">这一幕可翻页</div>
      <p class="fold-text">这一幕的故事已足够完整。你可以继续留在这里多聊几句，或翻开下一封信。</p>
      <div class="fold-actions">
        <button class="btn sm ghost" type="button" data-act="stay-chapter" data-id="${ch.id}">继续留在这幕</button>
        ${nextCh && Store.isLinStoryChapter(ch)
          ? `<a class="btn sm" href="#/character/${ch.charId}">结束这次来店，下次再见</a>`
          : nextCh
            ? `<button class="btn sm" type="button" data-act="open-chapter" data-id="${nextCh.id}">前往第 ${nextCh.no} 章 →</button>`
            : `<a class="btn sm ghost" href="#/character/${ch.charId}">返回角色主页</a>`}
      </div>
    </div>`;
  },

  theaterHtml(text) {
    return esc(text).replace(/（[^（）\n]{1,120}）/g, match => `<span class="stage-action">${match}</span>`);
  },

  msgHtml(m) {
    if (m.role === "help") return `<div class="msg help">${m.text}</div>`;
    if (m.role === "stage") {
      return `<div class="stage-card">
        <div class="stage-kicker">第 ${esc(m.no || "?")} 章 · 本章定场</div>
        <div class="stage-title">《${esc(m.title || "")}》</div>
        ${m.text ? `<div class="stage-scene">${esc(m.text)}</div>` : ""}
      </div>`;
    }
    if (m.role === "fallback") return `<div class="msg char"><div class="muted" style="font-size:11px;margin-bottom:4px">演示回复（模型服务暂不可用兜底）</div>${this.theaterHtml(m.text)}</div>`;
    if (m.role === "char") return `<div class="msg char">${m.opening ? "" : `<div class="muted" style="font-size:11px;margin-bottom:4px">模型回复</div>`}${this.theaterHtml(m.text)}</div>`;
    if (m.role === "story") return `<div class="msg char"><div class="muted" style="font-size:11px;margin-bottom:4px">剧情节点</div>${this.theaterHtml(m.text)}</div>`;
    return `<div class="msg ${m.role}">${esc(m.text)}</div>`;
  },

  helpHtml() {
    return `<b>你现在可能很难受，谢谢你愿意说出来。</b><br>
      我是 AI，没办法像真人那样陪在你身边。请联系你信任的人，或拨打心理援助热线：<br>
      · 全国心理援助热线 <b>12356</b><br>
      · 如果有立即的危险，请拨打 <b>120</b> 或 <b>110</b>。<br>
      <span class="muted">你也可以先停下来，喝口水，和身边的人待一会儿。</span>`;
  },

  // ---------- 记忆 ----------
  memory([id]) {
    const c = Store.character(id);
    if (!c) return `<p>角色不存在。</p>`;
    const list = Store.memories(id);
    const core = Store.memoryCore(id) || {};
    const coreValue = entry => entry && entry.value !== undefined && entry.value !== null ? entry.value : "";
    const facts = core.facts || {};
    const taboos = Array.isArray(facts.taboos && facts.taboos.value) ? facts.taboos.value : [];
    const dates = Array.isArray(core.importantDates) ? core.importantDates : [];
    const datesText = dates.map(item => `${item.label || "日期"}=${item.date || ""}`).join("\n");
    const categoryOptions = Object.entries(Store.memoryCategoryLabels)
      .map(([value, label]) => `<option value="${value}" ${value === "manual" ? "selected" : ""}>${esc(label)}</option>`)
      .join("");
    const eventLabels = {
      relationship_milestone: "关系里程碑",
      shared_event: "共同经历",
      festival: "纪念日",
      preference: "喜好",
      manual: "手动记录"
    };
    const coreSummary = [
      coreValue(core.nickname) ? `<div><span class="tag">昵称</span> ${esc(coreValue(core.nickname))}</div>` : "",
      coreValue(core.preferredCall) ? `<div><span class="tag">称呼</span> ${esc(coreValue(core.preferredCall))}</div>` : "",
      coreValue(core.relationshipStage) ? `<div><span class="tag">关系阶段</span> ${esc(coreValue(core.relationshipStage))}</div>` : "",
      coreValue(facts.city) ? `<div><span class="tag">城市</span> ${esc(coreValue(facts.city))}</div>` : "",
      coreValue(facts.occupation) ? `<div><span class="tag">职业</span> ${esc(coreValue(facts.occupation))}</div>` : "",
      taboos.length ? `<div><span class="tag">禁忌/不喜欢</span> ${esc(taboos.join("、"))}</div>` : "",
      dates.length ? `<div><span class="tag">重要日期</span> ${esc(dates.map(item => `${item.label || "日期"}:${item.date || ""}`).join("、"))}</div>` : ""
    ].filter(Boolean).join("") || '<p class="muted">还没有核心画像。你手动填写的内容会优先保留，不会被对话自动更新覆盖。</p>';
    const rolling = Store.rollingSummaryText(id);
    return `
      <a class="back-link" href="#/">← 返回发现</a>
      <h1>${esc(c.name)} 记得的事</h1>
      <p class="muted">聊天中你主动说出的信息（如“我叫……”“我喜欢……”）会被记住，你可以随时编辑或删除（删除后后续对话不再召回）。情景回忆容量：${list.length}/${Store.memorySlots()}（核心画像常驻不占名额）${Store.isMember() ? "（会员）" : "，开通会员可扩容到 " + Store.memberMemorySlots() + " 条"}</p>

      <h2>核心画像（常驻）</h2>
      <div class="card">
        ${coreSummary}
        <details style="margin-top:10px">
          <summary class="muted">手动编辑核心画像</summary>
          <form data-act="save-core-profile" data-id="${id}" style="margin-top:10px">
            <label>昵称</label>
            <input class="field" name="nickname" maxlength="80" value="${esc(coreValue(core.nickname))}" placeholder="例如：阿雪">
            <label>希望被称呼</label>
            <input class="field" name="preferredCall" maxlength="80" value="${esc(coreValue(core.preferredCall))}" placeholder="例如：小雪">
            <label>关系阶段</label>
            <input class="field" name="relationshipStage" maxlength="80" value="${esc(coreValue(core.relationshipStage))}" placeholder="例如：熟悉的常客">
            <label>城市</label>
            <input class="field" name="city" maxlength="80" value="${esc(coreValue(facts.city))}" placeholder="例如：上海">
            <label>职业</label>
            <input class="field" name="occupation" maxlength="80" value="${esc(coreValue(facts.occupation))}" placeholder="例如：产品经理">
            <label>禁忌 / 不喜欢（用顿号或逗号分隔）</label>
            <input class="field" name="taboos" maxlength="300" value="${esc(taboos.join("、"))}" placeholder="例如：香菜、吵闹">
            <label>重要日期（每行一个，格式：生日=1995-06-01）</label>
            <textarea class="field" name="importantDates" rows="2" placeholder="生日=1995-06-01">${esc(datesText)}</textarea>
            <button class="btn sm" type="submit" style="margin-top:10px">保存核心画像</button>
          </form>
        </details>
      </div>

      <h2>情景回忆</h2>
      <div class="card">
        ${list.map(m => {
          const edited = m.updatedAt && m.createdAt && m.updatedAt > m.createdAt;
          const typeLabel = eventLabels[m.eventType] || Store.memoryCategoryLabel(m.category);
          const importance = Number.isFinite(Number(m.importance)) ? ` · 重要度 ${Number(m.importance).toFixed(1)}` : "";
          const manual = m.source === "manual" ? " · 手动" : " · 自动";
          return `<div class="mem">
            <div style="flex:1;min-width:0;padding-right:8px">
              <div>${esc(m.text || m.summary)}</div>
              <div class="muted" style="margin-top:4px"><span class="tag" style="margin:0 6px 0 0">${esc(typeLabel)}</span>${fmtDate(m.updatedAt || m.createdAt || m.ts)}${importance}${manual}${edited ? " · 已编辑" : ""}</div>
            </div>
            <div class="row" style="gap:6px">
              <button class="btn sm ghost" data-act="edit-mem" data-char="${id}" data-id="${m.id}">编辑</button>
              <button class="btn sm ghost" data-act="del-mem" data-char="${id}" data-id="${m.id}">删除</button>
            </div>
          </div>`;
        }).join("") || '<p class="muted">还没有情景回忆。试着和 TA 聊聊最近发生的事。</p>'}
      </div>
      <form class="card" data-act="add-mem" data-id="${id}">
        <label>手动添加一条让 TA 记住的事</label>
        <select class="field" name="category" style="margin-bottom:8px">${categoryOptions}</select>
        <div class="row"><input class="field" name="text" maxlength="80" required placeholder="例如：我在做产品经理"><button class="btn sm" type="submit">添加</button></div>
      </form>
      ${rolling ? `<h2>近期剧情摘要（滑出窗口）</h2><div class="card"><p class="soft" style="margin:0">${esc(rolling)}</p></div>` : ""}
      <button class="btn ghost block" data-act="export-chat" data-id="${id}">导出与 ${esc(c.name)} 的聊天记录</button>`;
  },

  // ---------- 钱包与会员（二级页） ----------
  wallet() {
    const p = SEED.pricing, st = Store.state;
    const canClaim = Store.canClaimDailyBetaCoins();
    return `
      <a class="back-link" href="#/me">← 返回我的</a>
      <h1>钱包与会员</h1>
      <div class="card tint">
        <div class="muted">金币余额</div>
        <div style="font-size:32px;font-weight:700">🪙 ${st.coins}</div>
        <div class="muted">用于解锁章节与应援创作者 · 内测期间免费体验</div>
      </div>

      <h2>内测体验币领取</h2>
      <div class="card">
        <button class="btn block" data-act="claim-beta-coins" ${canClaim ? "" : "disabled"}>
          ${canClaim ? "领取今日内测体验币（+50 🪙）" : "今日体验币已领取 · 明天再来"}
        </button>
        <form data-act="redeem-code" style="margin-top:12px">
          <label>内测兑换码</label>
          <div class="row">
            <input class="field" name="code" maxlength="24" placeholder="输入兑换码（如 XINJIAN2026）" required>
            <button class="btn sm ghost" type="submit">兑换</button>
          </div>
        </form>
      </div>

      <h2>体验充值档位（内测意向统计）</h2>
      <div class="grid" style="grid-template-columns:1fr 1fr 1fr">
        ${p.packs.map((k, i) => `<button class="card" data-act="pay-intent" data-i="${i}" style="text-align:center">
          <div style="font-size:20px;font-weight:700">🪙 ${k.coins}</div>
          <div class="muted">¥${k.rmb}</div>
          <div class="muted" style="font-size:11px;margin-top:4px">点击反馈意向</div>
        </button>`).join("")}
      </div>

      <h2>${p.subscription.name}</h2>
      <div class="card">
        <div class="row between"><b>¥${p.subscription.rmb} / 月（内测资格）</b>${Store.isMember() ? `<span class="done">已开通 · 至 ${fmtDate(st.sub.until)}</span>` : ""}</div>
        <ul class="soft" style="padding-left:20px;margin:8px 0">${p.subscription.perks.map(x => `<li>${esc(x)}</li>`).join("")}</ul>
        ${Store.isMember()
          ? st.sub.autoRenew !== false
            ? `<button class="btn ghost block" data-act="unsub">取消自动续费</button>`
            : `<div class="pill-note">已取消自动续费，当期权益保留至 ${fmtDate(st.sub.until)}</div>`
          : `<button class="btn block" data-act="open-member-code">使用内测会员兑换码</button>`}
        <p class="muted" style="margin-top:8px">会员资格由服务端白名单或内测兑换码发放，可在服务端控制对话额度与记忆扩容；不涉及真实扣款。</p>
      </div>`;
  },

  // ---------- 创作者中心（二级页） ----------
  studio() {
    const cp = Store.state.creatorProfile || { status: "none" };
    const isApproved = cp.status === "approved";
    const isPending = cp.status === "pending";
    const cid = isApproved && cp.creatorId ? cp.creatorId : "local_private";
    const e = isApproved && cp.creatorId ? Store.creatorEarnings(cp.creatorId) : { rmb: 0, unlocks: 0, supporters: 0 };
    const myCustomChars = (Store.state.customCharacters || []);
    const creatorChars = isApproved && cp.creatorId
      ? Store.characters().filter(c => c.creatorId === cp.creatorId)
      : myCustomChars;

    return `
      <a class="back-link" href="#/me">← 返回我的</a>
      <h1>创作者中心</h1>

      ${isApproved ? `
        <div class="card tint">
          <div class="row between">
            <b>✍️ ${esc(cp.penName || "认证创作者")}</b>
            <span class="badge-pill ok">已认证 · 可公开上架</span>
          </div>
          <p class="muted" style="margin-top:6px">你发布并设为公开的角色会展示在「发现」广场，并参与章节解锁与应援分成。</p>
        </div>
        <h2>分成收入</h2>
        <div class="grid">
          <div class="kpi"><div class="v">¥${e.rmb.toFixed(1)}</div><div class="k">我的分成收入</div></div>
          <div class="kpi"><div class="v">${e.unlocks}</div><div class="k">章节解锁次数</div></div>
          <div class="kpi"><div class="v">${e.supporters}</div><div class="k">应援人次</div></div>
          <div class="kpi"><div class="v">${Math.round(SEED.pricing.split.chapter * 100)}% / ${Math.round(SEED.pricing.split.support * 100)}%</div><div class="k">章节 / 应援分成比例</div></div>
        </div>
      ` : isPending ? `
        <div class="card tint">
          <div class="row between">
            <b>✍️ ${esc(cp.penName || "创作者申请")}</b>
            <span class="badge-pill">审核中</span>
          </div>
          <p class="muted" style="margin-top:6px">你的创作者申请已提交，审核通过后将解锁公开上架与分成结算。在此期间，你仍可创建仅自己可见的私密角色体验剧情。</p>
        </div>
      ` : `
        <form class="card" data-act="apply-creator">
          <h3>申请成为创作者</h3>
          <p class="muted">通过审核后可公开上架角色到「发现」广场并获得分成；普通用户也可先在下方创建<b>仅自己可见的私密角色</b>。</p>
          <label>笔名</label><input class="field" name="penName" required maxlength="20" placeholder="例如：雾岛千夏">
          <label>创作方向 / 简介</label><input class="field" name="bio" required maxlength="80" placeholder="擅长治愈系、都市悬疑等角色创作">
          <button class="btn block" type="submit" style="margin-top:12px">提交创作者申请</button>
        </form>
      `}

      <h2>${isApproved ? "我的角色" : "我的私密角色（仅自己可见）"}</h2>
      <div class="card">
        ${creatorChars.map(c => {
          const isPriv = Store.isPrivateCharacter(c);
          return `<div class="chapter"><div class="row">${avatar(c, "sm")}<div><b>${esc(c.name)}</b><span class="badge-pill ${isPriv ? "" : "ok"}">${isPriv ? "私密" : "已公开"}</span><div class="muted">${Store.chapters(c.id).length} 章</div></div></div>
            <a class="btn sm ghost" href="#/character/${c.id}">查看</a></div>`;
        }).join("") || '<p class="muted">还没有创建过角色。</p>'}
      </div>

      <h2>${isApproved ? "新建角色" : "新建私密角色"}</h2>
      <form class="card" data-act="new-char" data-creator="${esc(cid)}">
        <label>角色名</label><input class="field" name="name" required maxlength="12">
        <label>一句话介绍</label><input class="field" name="tagline" required maxlength="40">
        <label>标签（用逗号分隔）</label><input class="field" name="tags" placeholder="治愈,都市">
        <label>人设（会作为 AI 的系统提示词）</label><textarea class="field" name="persona" required placeholder="你是……，性格……，说话风格……"></textarea>
        <label>开场白</label><input class="field" name="greeting" required>
        <label>首章互动目标提示（展示给读者）</label><input class="field" name="goalPrompt" required maxlength="60" value="向 TA 打个招呼，聊聊你今天的状态">
        <label>首章目标关键词（用逗号分隔）</label><input class="field" name="goalKeywords" required maxlength="120" value="你好,初次见面,今天,名字,聊聊">
        ${isApproved ? `<label>可见范围</label><select class="field" name="visibility"><option value="public">公开到「发现」广场</option><option value="private">仅自己可见（私密）</option></select>` : `<div class="pill-note" style="margin-top:10px">普通用户自建角色仅自己可见，不会进入公共「发现」广场。</div>`}
        <button class="btn block" type="submit" style="margin-top:12px">${isApproved ? "发布角色" : "创建私密角色"}</button>
      </form>

      ${creatorChars.length ? `
      <h2>发布章节</h2>
      <form class="card" data-act="new-chapter">
        <label>角色</label><select class="field" name="charId">${creatorChars.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select>
        <label>章节标题</label><input class="field" name="title" required maxlength="20">
        <label>价格（金币，0 为免费）</label><input class="field" name="price" type="number" min="0" value="30">
        <label>剧情摘要（AI 会据此进入这一幕）</label><input class="field" name="summary" required>
        <label>章末互动目标提示（展示给读者）</label><input class="field" name="goalPrompt" required maxlength="60" placeholder="例如：回应 TA 的提议并说出你的决定">
        <label>目标关键词（用逗号分隔，命中任一或完成有效轮次即达标）</label><input class="field" name="goalKeywords" required maxlength="120" placeholder="例如：好呀,一起,答应,出发">
        <label>正文（每行一段；以“角色：”开头的行是角色台词，其余为旁白）</label>
        <textarea class="field" name="body" required placeholder="夜色渐深……&#10;角色：你来了。"></textarea>
        <button class="btn block" type="submit" style="margin-top:12px">发布章节</button>
      </form>` : ""}`;
  },

  // ---------- 数据面板 ----------
  dashboard() {
    const ev = Store.state.events;
    const count = t => ev.filter(e => e.type === t).length;
    const dayKey = ts => { const d = new Date(ts); return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate(); };
    const days = new Set(ev.filter(e => e.type === "visit").map(e => dayKey(e.ts)));
    const first = ev.length ? ev[0].ts : Date.now();
    const daysSince = Math.floor((Date.now() - first) / 86400000);
    const msgs = count("message");
    const coinsSpent = ev.filter(e => e.type === "unlock" || e.type === "support").reduce((s, e) => s + e.coins, 0);
    const rmbPaid = ev.filter(e => e.type === "recharge" || e.type === "subscribe").reduce((s, e) => s + e.rmb, 0);
    const costUsd = msgs * Store.state.settings.costPerMsg;
    const realMsgs = ev.filter(e => e.type === "message" && e.source && e.source !== "demo" && e.source !== "crisis");
    const tokens = realMsgs.reduce((s, e) => s + (Number(e.tokens) || 0), 0);
    const byChar = {};
    ev.filter(e => e.type === "message").forEach(e => { byChar[e.charId] = (byChar[e.charId] || 0) + 1; });
    const main = Object.entries(byChar).sort((a, b) => b[1] - a[1])[0];
    return `
      <h1>我的本机体验记录</h1>
      <p class="muted">仅展示你当前浏览器的个人体验统计，不会公开给其他用户。</p>
      <div class="grid">
        <div class="kpi"><div class="v">${days.size}</div><div class="k">活跃天数（首次使用距今 ${daysSince} 天）</div></div>
        <div class="kpi"><div class="v">${msgs}</div><div class="k">发送消息数</div></div>
        <div class="kpi"><div class="v">${count("chapter_complete")}</div><div class="k">读完章节数</div></div>
        <div class="kpi"><div class="v">${main ? esc((Store.character(main[0]) || {}).name || "-") : "-"}</div><div class="k">主角色（消息占比 ${main && msgs ? Math.round(main[1] / msgs * 100) : 0}%）</div></div>
        <div class="kpi"><div class="v">¥${rmbPaid}</div><div class="k">付费金额（充值 + 会员）</div></div>
        <div class="kpi"><div class="v">${coinsSpent}</div><div class="k">消耗金币（解锁 + 应援）</div></div>
        <div class="kpi"><div class="v">$${costUsd.toFixed(3)}</div><div class="k">估算推理成本（每条 $${Store.state.settings.costPerMsg}，假设值）</div></div>
        <div class="kpi"><div class="v">${tokens}</div><div class="k">真实模型实际消耗 tokens</div></div>
      </div>
      <h2>付费结构</h2>
      <div class="card"><table>
        <tr><th>类型</th><th>次数</th></tr>
        <tr><td>章节解锁</td><td>${count("unlock")}</td></tr>
        <tr><td>创作者应援</td><td>${count("support")}</td></tr>
        <tr><td>会员订阅</td><td>${count("subscribe")}</td></tr>
        <tr><td>金币充值</td><td>${count("recharge")}</td></tr>
      </table></div>
      <h2>最近事件</h2>
      <div class="card"><table>
        ${ev.slice(-12).reverse().map(e => `<tr><td>${new Date(e.ts).toLocaleString("zh-CN")}</td><td>${esc(e.type)}</td></tr>`).join("")}
      </table></div>`;
  },

  // ---------- 我的（个人中心） ----------
  me() {
    const s = Store.state.settings;
    const quota = Store.quotaInfo();
    const cp = Store.state.creatorProfile || { status: "none" };
    const profile = Store.state.profile || { nickname: "旅人" };
    const remindChoices = [30, 60, 120, 180];
    const currentRemind = remindChoices.includes(Number(s.remindMinutes)) ? Number(s.remindMinutes) : 120;
    const creatorHint = cp.status === "approved"
      ? `已认证创作者 · ${esc(cp.penName || "查看分成与上架")}`
      : cp.status === "pending"
        ? "创作者申请审核中 · 管理私密角色"
        : "申请成为创作者 / 管理私密角色";

    return `
      <h1>我的</h1>
      <div class="card tint">
        <div class="row between">
          <div class="row">
            <div class="avatar" style="background:linear-gradient(135deg,#C4562B,#E8875C)">${esc((profile.nickname || "我")[0])}</div>
            <div>
              <div style="font-size:18px;font-weight:700">${esc(profile.nickname || "旅人")}</div>
              <div class="muted">UID: ${esc(Store.uid())}</div>
            </div>
          </div>
          <span class="badge-pill ${quota.isMember ? "ok" : ""}">${quota.isMember ? "会员" : "免费版"}</span>
        </div>
        <div style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line)">
          <div class="muted" style="margin-bottom:6px">当前权益与对话额度</div>
          <div class="grid">
            <div class="kpi"><div class="v">${quota.remaining}/${quota.limit}</div><div class="k">今日对话额度</div></div>
            <div class="kpi"><div class="v">🪙 ${Store.state.coins}</div><div class="k">金币余额</div></div>
          </div>
        </div>
      </div>

      <div class="card" style="padding:4px 16px">
        <a class="entry-row" href="#/wallet">
          <div>
            <b>钱包与会员</b>
            <div class="muted">${quota.isMember ? "会员权益管理 · 领取内测体验币" : "领取体验币 · 查看记忆容量×5等会员权益"}</div>
          </div>
          <span class="entry-arrow">›</span>
        </a>
        <a class="entry-row" href="#/studio">
          <div>
            <b>创作者中心</b>
            <div class="muted">${creatorHint}</div>
          </div>
          <span class="entry-arrow">›</span>
        </a>
      </div>

      <form class="card" data-act="save-preferences">
        <h3>休息提醒</h3>
        <label>连续使用提醒</label>
        <select class="field" name="remindMinutes">
          ${remindChoices.map(m => `<option value="${m}" ${m === currentRemind ? "selected" : ""}>每连续使用 ${m} 分钟提醒一次</option>`).join("")}
        </select>
        <button class="btn ghost block" type="submit" style="margin-top:12px">保存提醒设置</button>
      </form>

      <div class="card">
        <h3>隐私与体验管理</h3>
        <div class="pill-note" style="margin-bottom:12px">
          · <b>AI 服务</b>：角色均由 AI 扮演，对话由平台统一提供，无需自备密钥。<br>
          · <b>隐私边界</b>：完整聊天记录仅存于本机浏览器；你添加的记忆支持随时编辑或删除（删除后不再召回）。<br>
          · <b>内测说明</b>：当前内测期间，金币、体验币与会员均不会产生真实扣款。
        </div>
        <button class="btn ghost block" data-act="reset">删除本机及服务端体验数据</button>
        ${RuntimeConfig.values.accessGateEnabled ? `<button class="btn ghost block" data-act="logout-access" style="margin-top:8px">退出内测访问</button>` : ""}
      </div>`;
  },

  settings() {
    return this.me();
  },

  // ---------- 管理员全局看板（普通界面无入口，需后端管理员口令校验） ----------
  admin() {
    const data = typeof App !== "undefined" && App.adminDashboard ? App.adminDashboard : null;
    if (!data) {
      return `
        <h1>管理员全局看板</h1>
        <p class="muted">该视图受服务端独立管理员口令保护，口令不会保存在本地存储或日志中。</p>
        <form class="card" data-act="admin-login">
          <label>管理员口令</label>
          <input class="field" type="password" name="adminCode" required autocomplete="off" placeholder="请输入服务端 ADMIN_ACCESS_CODE">
          <button class="btn block" type="submit" style="margin-top:12px">验证并加载全局漏斗</button>
        </form>`;
    }
    const f = data.funnel, q = data.quotaAndCost, m = data.models, mem = data.memory, mon = data.monetization, s = data.safety;
    return `
      <div class="row between">
        <h1>全局内测验证看板</h1>
        <div class="row">
          <button class="btn sm ghost" data-act="admin-refresh">刷新</button>
          <button class="btn sm dark" data-act="admin-logout">退出</button>
        </div>
      </div>
      <p class="muted">基于服务端脱敏事件流实时复算 · 累计事件 ${data.totalEvents} 条</p>
      <div class="grid">
        <div class="kpi"><div class="v">${f.visitors}</div><div class="k">1. 访问用户数</div></div>
        <div class="kpi"><div class="v">${q.freeQuotaExhaustedUsers}</div><div class="k">10. 免费额度用完人数（${q.freeQuotaExhaustedRate}%）</div></div>
        <div class="kpi"><div class="v">${q.quotaToMemberRate}%</div><div class="k">11. 额度引导转会员（${q.quotaToMemberUsers}/${q.freeQuotaExhaustedUsers}）</div></div>
        <div class="kpi"><div class="v">¥${q.avgCostPerUserRmb.toFixed(4)}</div><div class="k">单用户估算模型成本（共 ¥${q.estimatedTotalCostRmb.toFixed(4)} · ${q.avgTokensPerUser} tok/人）</div></div>
      </div>

      <h2>核心转化漏斗（1–9）</h2>
      <div class="card"><table>
        <tr><th>阶段</th><th>去重人数</th><th>占访问用户比</th></tr>
        <tr><td>1. 访问用户</td><td>${f.visitors}</td><td>100%</td></tr>
        <tr><td>2. 进入角色主页</td><td>${f.characterViewUsers}</td><td>${f.characterViewRate}%</td></tr>
        <tr><td>3. 开始阅读章节</td><td>${f.readStartUsers}</td><td>${f.readStartRate}%</td></tr>
        <tr><td>4. 阅读达到 5 秒</td><td>${f.read45sUsers}</td><td>${f.read45sRate}%</td></tr>
        <tr><td>5. 进入角色聊天</td><td>${f.chatEnterUsers}</td><td>${f.chatEnterRate}%</td></tr>
        <tr><td>6. 章节目标达成</td><td>${f.goalMetUsers}</td><td>${f.goalMetRate}%</td></tr>
        <tr><td>7. 三轮有效对话达成</td><td>${f.threeValidTurnsUsers}</td><td>${f.threeValidTurnsRate}%</td></tr>
        <tr><td>8. 有效章节完成</td><td>${f.validChapterCompleteUsers}</td><td>${f.validChapterCompleteRate}%</td></tr>
        <tr><td>9. 下一章有效模拟解锁</td><td>${f.nextChapterUnlockUsers}</td><td>${f.nextChapterUnlockRate}%</td></tr>
      </table></div>

      <h2>模型调用质量与成本（12）</h2>
      <div class="grid">
        <div class="kpi"><div class="v">${m.successRate}%</div><div class="k">调用成功率（${m.successCalls}/${m.totalCalls}，错误率 ${m.errorRate}%）</div></div>
        <div class="kpi"><div class="v">${m.avgLatencyMs}ms</div><div class="k">平均耗时（P95 ${m.p95LatencyMs}ms）</div></div>
        <div class="kpi"><div class="v">${m.totalTokens}</div><div class="k">总消耗 Tokens（限流 ${m.rateLimitedCalls} 次）</div></div>
        <div class="kpi"><div class="v">${data.chapters.validCompletions}/${data.chapters.invalidAttempts}</div><div class="k">有效完成次数 / 未达标校验次数</div></div>
      </div>
      ${m.byProviderModel.length ? `<div class="card" style="margin-top:12px"><table>
        <tr><th>供应商 / 模型</th><th>成功/总数</th><th>平均耗时</th><th>Tokens</th></tr>
        ${m.byProviderModel.map(row => `<tr><td>${esc(row.provider)} · ${esc(row.model)}</td><td>${row.successes}/${row.calls} (${row.successRate}%)</td><td>${row.avgLatencyMs}ms</td><td>${row.totalTokens}</td></tr>`).join("")}
      </table></div>` : ""}

      <h2>记忆操作、模拟商业化与安全（13–14）</h2>
      <div class="card"><table>
        <tr><th>指标项</th><th>数值</th></tr>
        <tr><td>13. 记忆新增 / 编辑 / 删除次数</td><td>${mem.additions} / ${mem.edits} / ${mem.deletions}</td></tr>
        <tr><td>14a. 模拟会员开通用户率</td><td>${mon.membershipUsers} 人（${mon.membershipRate}%，共 ${mon.membershipEvents} 次）</td></tr>
        <tr><td>14b. 有效章节解锁用户率</td><td>${mon.chapterUnlockUsers} 人（${mon.chapterUnlockRate}%，有效 ${mon.validUnlocks} 次 / 无效拦截 ${mon.invalidUnlocks} 次）</td></tr>
        <tr><td>14c. 创作者应援用户率</td><td>${mon.supportUsers} 人（${mon.supportRate}%，共 ${mon.supportEvents} 次）</td></tr>
        <tr><td>危机保护触发（服务端 + 客户端）</td><td>${s.totalCrisisTriggers} 次（不记录原文）</td></tr>
      </table></div>

      <h2>创作者有效分成明细（仅统计有效解锁）</h2>
      <div class="card"><table>
        <tr><th>创作者</th><th>有效解锁</th><th>应援次数</th><th>折算分成</th></tr>
        ${mon.creatorEarnings.map(row => {
          const cr = Store.creator(row.creatorId);
          return `<tr><td>${esc(cr ? cr.name : row.creatorId)}</td><td>${row.validUnlocks}（🪙 ${row.chapterCoins}）</td><td>${row.supportCount}（🪙 ${row.supportCoins}）</td><td>¥${row.shareRmb.toFixed(2)}</td></tr>`;
        }).join("") || '<tr><td colspan="4" class="muted">暂无有效解锁或应援记录</td></tr>'}
      </table></div>

      <h2>创作者演示与审核（仅管理员后台）</h2>
      <div class="card">
        <p class="muted">当前浏览器身份：<b>${esc((Store.state.creatorProfile && Store.state.creatorProfile.status) || "none")}</b></p>
        <label>切换为认证创作者视角</label>
        <div class="row">
          <select class="field" id="adminCreatorSelect">
            ${SEED.creators.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}
          </select>
          <button class="btn sm" type="button" data-act="admin-approve-creator">设为已认证</button>
        </div>
        <button class="btn sm ghost" type="button" data-act="admin-reset-creator" style="margin-top:10px">恢复普通用户身份</button>
      </div>`;
  }
};
