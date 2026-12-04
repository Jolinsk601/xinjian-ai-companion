// 各页面渲染
const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const grad = c => "linear-gradient(135deg," + c.color[0] + "," + c.color[1] + ")";
const avatar = (c, size = "") => '<div class="avatar ' + size + '" style="background:' + grad(c) + '">' + esc(c.name[0]) + "</div>";
const fmtDate = ts => { const d = new Date(ts); return (d.getMonth() + 1) + "月" + d.getDate() + "日"; };

const Views = {
  // ---------- 年龄门槛 ----------
  ageGate() {
    return `
      <div class="card" style="margin-top:40px">
        <h1>欢迎来到心笺</h1>
        <p class="soft">这里的每个角色都由 AI 扮演，故事和人设来自创作者。</p>
        <div class="pill-note" style="margin:16px 0">本服务仅面向 18 周岁以上的成年人。角色均为 AI，不是真人；请不要把它当作专业心理或医疗帮助。</div>
        <button class="btn block" data-act="age-yes">我已年满 18 岁，进入</button>
        <p class="muted" style="text-align:center;margin-top:12px">未满 18 岁请离开本页面</p>
      </div>`;
  },

  // ---------- 广场 ----------
  home(params, query) {
    const tag = query.tag || "";
    const all = Store.characters();
    const tags = [...new Set(all.flatMap(c => c.tags))];
    const list = tag ? all.filter(c => c.tags.includes(tag)) : all;
    return `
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
            <div class="cover" style="background:${grad(c)}">${esc(c.name)}</div>
            <div class="muted">${esc(c.tagline)}</div>
            <div>${c.tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>
            <div class="muted">✍️ ${esc(cr ? cr.name : "")} · ${chs.length} 章</div>
          </a>`;
        }).join("")}
      </div>`;
  },

  // ---------- 角色主页 ----------
  character([id]) {
    const c = Store.character(id);
    if (!c) return `<p>角色不存在。</p>`;
    const cr = Store.creator(c.creatorId);
    const chs = Store.chapters(id);
    const supporting = Store.isSupporting(c.creatorId);
    return `
      <div class="card" style="text-align:center">
        <div style="display:flex;justify-content:center">${avatar(c, "lg")}</div>
        <h1 style="margin-top:12px">${esc(c.name)}</h1>
        <p class="soft">${esc(c.tagline)}</p>
        <div>${c.tags.map(t => `<span class="tag">${esc(t)}</span>`).join("")}</div>
        <div class="row" style="justify-content:center;margin-top:8px">
          <a class="btn" href="#/chat/${c.id}">自由聊天</a>
          <a class="btn ghost" href="#/memory/${c.id}">TA 记得的事</a>
        </div>
      </div>

      <h2>主线章节</h2>
      <div class="card">
        ${chs.map(ch => {
          const unlocked = Store.isUnlocked(ch);
          const done = Store.state.completed[ch.id];
          const status = done ? '<span class="done">已达标</span>' : unlocked ? '<span class="done">可阅读</span>' : `<span class="lock">🪙 ${ch.price} 解锁</span>`;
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
        <div class="pill-note" style="margin:12px 0">应援会把 ${Math.round(SEED.pricing.split.support * 100)}% 的金额分给创作者，支持 TA 继续更新故事。应援不会改变角色对你的态度。</div>
        ${supporting
          ? `<button class="btn block dark" disabled>本月已应援 · 有效期至 ${fmtDate(Store.state.supports[c.creatorId])}</button>`
          : `<button class="btn block" data-act="support" data-id="${cr.id}">月度应援 TA（🪙 ${SEED.pricing.support.coins}）</button>`}
      </div>`;
  },

  // ---------- 章节阅读 ----------
  chapter([id]) {
    const ch = Store.chapter(id);
    if (!ch) return `<p>章节不存在。</p>`;
    const c = Store.character(ch.charId);
    if (!Store.isUnlocked(ch)) return `<p>该章节尚未解锁。</p><a class="btn" href="#/character/${c.id}">返回</a>`;
    const progress = Store.progress(ch.id);
    const minRead = RuntimeConfig.values.minReadSeconds;
    const readReady = progress.readSeconds >= minRead;
    return `
      <a class="muted" href="#/character/${c.id}">← ${esc(c.name)}</a>
      <h1>第 ${ch.no} 章 · ${esc(ch.title)}</h1>
      ${ch.scenes.map(s => s.who === "char"
        ? `<div class="scene char"><b>${esc(c.name)}：</b>${esc(s.text)}</div>`
        : `<div class="scene narration">${esc(s.text)}</div>`).join("")}
      <div class="card tint" style="margin-top:16px">
        <p><b>章末互动目标：</b>${esc(ch.goal ? ch.goal.prompt : "与角色完成有效互动")}</p>
        <p class="muted" id="readProgress">有效阅读 ${Math.min(progress.readSeconds, minRead)} / ${minRead} 秒${readReady ? " · 已达标" : ""}</p>
        <button class="btn block" id="enterChapterChat" data-act="finish-chapter" data-id="${ch.id}" ${readReady ? "" : "disabled"}>${readReady ? `进入这一幕，和 ${esc(c.name)} 对话` : `继续阅读，还需 ${minRead - progress.readSeconds} 秒`}</button>
      </div>`;
  },

  // ---------- 聊天 ----------
  chat([id]) {
    const c = Store.character(id);
    if (!c) return `<p>角色不存在。</p>`;
    const msgs = Store.chat(id);
    if (!msgs.some(m => m.role === "char")) Store.addMessage(id, "char", c.greeting);
    const chId = Store.state.currentChapter[id];
    const ch = chId ? Store.chapter(chId) : null;
    const connection = AI.connection();
    const remaining = Store.demoRemaining(id);
    const canSend = !!connection || remaining > 0;
    const provider = connection ? AI.provider(connection.provider) : null;
    const mode = connection ? provider.label + " · " + connection.model : "演示模式 · 剩余 " + remaining + " 轮";
    const progress = ch ? Store.progress(ch.id) : null;
    const targetTurns = RuntimeConfig.values.minValidTurns;
    return `
      <div class="chat-wrap">
        <div class="chat-head">
          <a href="#/character/${c.id}">${avatar(c, "sm")}</a>
          <div style="flex:1">
            <b>${esc(c.name)}</b><span class="ai-badge">AI 角色</span>
            <div class="muted">${ch ? "当前剧情：第 " + ch.no + " 章《" + esc(ch.title) + "》" : "自由聊天"} · ${mode}</div>
          </div>
          <a class="btn sm ghost" href="#/memory/${c.id}">记忆</a>
        </div>
        ${ch && progress && !progress.eligible ? `<div class="pill-note" style="margin:8px 0"><b>本章目标：</b>${esc(ch.goal ? ch.goal.prompt : "完成有效互动")}<br>有效对话 ${progress.validTurns}/${targetTurns}${progress.goalMet ? " · 目标已达成" : ""}</div>` : ""}
        ${ch && progress && progress.eligible ? `<div class="pill-note" style="margin:8px 0;color:var(--ok)"><b>本章已达标</b>，下一章现已可以解锁。</div>` : ""}
        <div class="msgs" id="msgs">${Store.chat(id).map(m => this.msgHtml(m)).join("")}</div>
        <form class="composer" data-act="send" data-id="${c.id}">
          <input id="chatInput" autocomplete="off" placeholder="${canSend ? "说点什么……" : "本角色的演示体验已结束"}" ${canSend ? "" : "disabled"}>
          <button class="btn" type="submit" ${canSend ? "" : "disabled"}>发送</button>
        </form>
        <div class="quota">${connection
          ? `使用自有 API Key · 每日服务端上限 ${RuntimeConfig.values.dailyRequestLimit} 次 · <a href="#/settings?focus=ai" style="color:var(--accent)">模型设置</a>`
          : remaining > 0
            ? `预设演示回复 · 剩余 ${remaining} 轮 · <a href="#/settings?focus=ai" style="color:var(--accent)">添加 API Key</a>`
            : `<b>${Store.demoLimit()} 轮演示已结束</b> · <a href="#/settings?focus=ai" style="color:var(--accent)">添加 API Key 继续</a>`}</div>
      </div>`;
  },

  msgHtml(m) {
    if (m.role === "help") return `<div class="msg help">${m.text}</div>`;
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
    const list = Store.memories(id);
    return `
      <a class="muted" href="#/chat/${id}">← 返回聊天</a>
      <h1>${esc(c.name)} 记得的事</h1>
      <p class="muted">聊天中你主动说出的信息（如“我叫……”“我喜欢……”）会被记住，用于让角色更懂你。你可以随时删除。容量：${list.length}/${Store.memorySlots()}${Store.isMember() ? "（会员）" : "，开通会员可扩容到 " + Store.memberMemorySlots() + " 条"}。</p>
      <div class="card">
        ${list.map(m => `<div class="mem"><div>${esc(m.text)}<div class="muted">${fmtDate(m.ts)}</div></div>
          <button class="btn sm ghost" data-act="del-mem" data-char="${id}" data-id="${m.id}">删除</button></div>`).join("") || '<p class="muted">还没有记住任何事。试着告诉 TA“我叫……”或“我喜欢……”。</p>'}
      </div>
      <form class="card" data-act="add-mem" data-id="${id}">
        <label>手动添加一条让 TA 记住的事</label>
        <div class="row"><input class="field" name="text" maxlength="40" placeholder="例如：我在做产品经理"><button class="btn sm" type="submit">添加</button></div>
      </form>
      <button class="btn ghost block" data-act="export-chat" data-id="${id}">导出与 ${esc(c.name)} 的聊天记录</button>`;
  },

  // ---------- 钱包 ----------
  wallet() {
    const p = SEED.pricing, st = Store.state;
    return `
      <h1>钱包</h1>
      <div class="card tint">
        <div class="muted">金币余额</div>
        <div style="font-size:32px;font-weight:700">🪙 ${st.coins}</div>
        <div class="muted">10 金币 = 1 元 · 用于解锁章节和应援创作者 · 本 MVP 为模拟支付，不会真实扣款</div>
      </div>
      <h2>充值</h2>
      <div class="grid" style="grid-template-columns:1fr 1fr 1fr">
        ${p.packs.map((k, i) => `<button class="card" data-act="recharge" data-i="${i}" style="text-align:center">
          <div style="font-size:20px;font-weight:700">🪙 ${k.coins}</div><div class="muted">¥${k.rmb}</div></button>`).join("")}
      </div>
      <h2>${p.subscription.name}</h2>
      <div class="card">
        <div class="row between"><b>¥${p.subscription.rmb} / 月</b>${Store.isMember() ? `<span class="done">已开通 · 至 ${fmtDate(st.sub.until)}</span>` : ""}</div>
        <ul class="soft" style="padding-left:20px;margin:8px 0">${p.subscription.perks.map(x => `<li>${esc(x)}</li>`).join("")}</ul>
        ${Store.isMember()
          ? st.sub.autoRenew !== false
            ? `<button class="btn ghost block" data-act="unsub">取消自动续费</button>`
            : `<div class="pill-note">已取消自动续费，当期权益保留至 ${fmtDate(st.sub.until)}</div>`
          : `<button class="btn block" data-act="subscribe">开通会员（模拟）</button>`}
        <p class="muted" style="margin-top:8px">随时可取消，取消后当期权益保留到到期日。</p>
      </div>`;
  },

  // ---------- 创作者后台 ----------
  studio(params, query) {
    const cid = query.creator || SEED.creators[0].id;
    const cr = Store.creator(cid);
    const e = Store.creatorEarnings(cid);
    const myChars = Store.characters().filter(c => c.creatorId === cid);
    return `
      <h1>创作者后台</h1>
      <label>切换创作者账号（演示用）</label>
      <select class="field" data-act="switch-creator">
        ${SEED.creators.map(c => `<option value="${c.id}" ${c.id === cid ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
      </select>
      <h2>收入</h2>
      <div class="grid">
        <div class="kpi"><div class="v">¥${e.rmb.toFixed(1)}</div><div class="k">我的分成收入</div></div>
        <div class="kpi"><div class="v">${e.unlocks}</div><div class="k">章节解锁次数</div></div>
        <div class="kpi"><div class="v">${e.supporters}</div><div class="k">应援人次</div></div>
        <div class="kpi"><div class="v">${Math.round(SEED.pricing.split.chapter * 100)}% / ${Math.round(SEED.pricing.split.support * 100)}%</div><div class="k">章节 / 应援分成比例</div></div>
      </div>
      <h2>我的角色</h2>
      <div class="card">
        ${myChars.map(c => `<div class="chapter"><div class="row">${avatar(c, "sm")}<div><b>${esc(c.name)}</b><div class="muted">${Store.chapters(c.id).length} 章</div></div></div>
          <a class="btn sm ghost" href="#/character/${c.id}">查看</a></div>`).join("") || '<p class="muted">还没有角色。</p>'}
      </div>
      <h2>新建角色</h2>
      <form class="card" data-act="new-char" data-creator="${cid}">
        <label>角色名</label><input class="field" name="name" required maxlength="12">
        <label>一句话介绍</label><input class="field" name="tagline" required maxlength="40">
        <label>标签（用逗号分隔）</label><input class="field" name="tags" placeholder="治愈,都市">
        <label>人设（会作为 AI 的系统提示词）</label><textarea class="field" name="persona" required placeholder="你是……，性格……，说话风格……"></textarea>
        <label>开场白</label><input class="field" name="greeting" required>
        <label>首章互动目标提示（展示给读者）</label><input class="field" name="goalPrompt" required maxlength="60" value="向 TA 打个招呼，聊聊你今天的状态">
        <label>首章目标关键词（用逗号分隔）</label><input class="field" name="goalKeywords" required maxlength="120" value="你好,初次见面,今天,名字,聊聊">
        <button class="btn block" type="submit" style="margin-top:12px">发布角色</button>
      </form>
      ${myChars.length ? `
      <h2>发布章节</h2>
      <form class="card" data-act="new-chapter">
        <label>角色</label><select class="field" name="charId">${myChars.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join("")}</select>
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
      <h1>MVP 数据面板</h1>
      <p class="muted">本机记录的行为数据，对应报告里 MVP 要验证的指标。正式测试时需要接入服务端埋点，汇总所有用户。</p>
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

  // ---------- 设置 ----------
  settings() {
    const s = Store.state.settings;
    const connection = AI.connection();
    const selectedProvider = connection && AI.providers.some(item => item.id === connection.provider)
      ? connection.provider
      : (AI.providers[0] ? AI.providers[0].id : "deepseek");
    const selectedModel = connection ? connection.model : ((AI.provider(selectedProvider).models || [])[0] || "");
    return `
      <h1>设置</h1>
      <form class="card" id="ai-settings" data-act="save-ai-settings">
        <div class="row between"><h3>真实 AI 连接</h3><span class="${connection ? "done" : "muted"}">${connection ? "已连接" : "未配置"}</span></div>
        <label>模型供应商</label>
        <select class="field" name="provider" data-act="provider-select">
          ${AI.providers.map(item => `<option value="${item.id}" ${item.id === selectedProvider ? "selected" : ""}>${esc(item.label)}</option>`).join("")}
        </select>
        <label>模型名称</label>
        <input class="field" name="model" value="${esc(selectedModel)}" list="model-options" maxlength="120" required>
        <datalist id="model-options">${AI.providers.flatMap(item => item.models).map(model => `<option value="${esc(model)}"></option>`).join("")}</datalist>
        <label>API Key</label>
        <input class="field" name="apiKey" type="password" value="" placeholder="${connection ? "已配置；留空则保持当前 Key" : "请输入你自己的 API Key"}" autocomplete="off">
        <div class="pill-note" style="margin-top:10px">Key 仅保存在当前浏览器标签页，关闭后自动清除。请求通过心笺同源服务转发，Key 不写入日志、事件或文件。模型费用由对应服务商收取。</div>
        <button class="btn block" type="submit" style="margin-top:12px">测试连接并保存</button>
        ${connection ? `<button class="btn ghost block" type="button" data-act="clear-ai" style="margin-top:8px">清除当前 API Key</button>` : ""}
        <p class="muted" style="margin-top:8px">如不清楚如何配置，请联系管理员获取帮助。</p>
      </form>
      <form class="card" data-act="save-preferences">
        <h3>使用偏好</h3>
        <label>估算推理成本：每条消息（美元，假设值）</label>
        <input class="field" name="costPerMsg" type="number" step="0.0001" min="0" value="${s.costPerMsg}">
        <label>连续使用提醒（分钟）</label>
        <input class="field" name="remindMinutes" type="number" min="1" value="${s.remindMinutes}">
        <button class="btn block" type="submit" style="margin-top:12px">保存偏好</button>
      </form>
      <div class="card">
        <h3>数据</h3>
        <p class="muted">所有数据只存在本机浏览器。</p>
        <button class="btn ghost block" data-act="reset">清空所有数据，重新开始</button>
      </div>`;
  }
};
