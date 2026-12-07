(() => {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const uid = () => Math.random().toString(36).slice(2, 10);
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const now = () => Date.now();

  /* ---------------- 房间 / 存储 ---------------- */

  function readRoom() {
    let r = "";
    try { r = decodeURIComponent(location.hash.slice(1)); } catch (e) { r = location.hash.slice(1); }
    if (!/^[A-Za-z0-9_-]{4,40}$/.test(r)) {
      r = uid() + uid().slice(0, 4);
      try { history.replaceState(null, "", "#" + r); } catch (e) {}
    }
    return r;
  }
  const ROOM = readRoom();
  const KEY = "packlist:" + ROOM;
  const TOPIC = "packlist/v1/" + ROOM + "/state";
  const CID = (() => {
    let c = sessionStorage.getItem("cid");
    if (!c) { c = uid() + uid(); sessionStorage.setItem("cid", c); }
    return c;
  })();
  const ME = {
    get() { return localStorage.getItem("me") || "m1"; },
    set(v) { localStorage.setItem("me", v); },
  };

  function seedDoc() {
    const t = now();
    const cats = [
      { id: "c1", name: "证件", emoji: "🪪", at: t },
      { id: "c2", name: "洗漱用品", emoji: "🧴", at: t },
      { id: "c3", name: "化妆护肤", emoji: "💄", at: t },
      { id: "c4", name: "其他", emoji: "🧳", at: t },
    ];
    const raw = [
      ["c1", "身份证", "1"], ["c1", "学生证", "1"], ["c1", "少量现金", "500"],
      ["c2", "牙刷 / 牙膏", "1"], ["c2", "洗面奶", "1"], ["c2", "一次性毛巾浴巾", "10"],
      ["c3", "卸妆产品", "1"], ["c3", "水乳 / 精华", "1"], ["c3", "面膜", "12"],
      ["c4", "充电器 / 充电宝", "1"], ["c4", "雨伞", "1"], ["c4", "感冒药 / 创口贴", "1"],
    ];
    return {
      v: 1,
      title: "出行清单",
      titleAt: t,
      members: [
        { id: "m1", name: "我", at: t },
        { id: "m2", name: "他", at: t },
      ],
      cats,
      items: raw.map(([catId, name, qty]) => ({
        id: uid(), catId, name, qty, done: false, notes: { m1: "", m2: "" }, at: t,
      })),
    };
  }

  function loadLocal() {
    try {
      const d = JSON.parse(localStorage.getItem(KEY) || "null");
      if (d && d.v === 1 && Array.isArray(d.items) && Array.isArray(d.cats)) return d;
    } catch (e) {}
    return null;
  }

  function saveLocal() {
    try { localStorage.setItem(KEY, JSON.stringify(doc)); } catch (e) {}
  }

  /* ---------------- 合并（按字段时间戳，后写覆盖） ---------------- */

  function mergeList(a, b) {
    const m = new Map();
    for (const x of a || []) if (x && x.id) m.set(x.id, x);
    for (const x of b || []) {
      if (!x || !x.id) continue;
      const cur = m.get(x.id);
      if (!cur || (x.at || 0) > (cur.at || 0)) m.set(x.id, x);
    }
    return Array.from(m.values());
  }

  function mergeDoc(base, inc) {
    const out = structuredClone(base);
    if (inc && (inc.titleAt || 0) > (out.titleAt || 0)) {
      out.title = inc.title || "出行清单";
      out.titleAt = inc.titleAt;
    }
    out.members = mergeList(out.members, inc && inc.members);
    out.cats = mergeList(out.cats, inc && inc.cats);
    out.items = mergeList(out.items, inc && inc.items).map((i) => ({
      ...i,
      notes: {
        m1: (i.notes && i.notes.m1) || i.m1 || "",
        m2: (i.notes && i.notes.m2) || i.m2 || "",
      },
    }));
    return out;
  }

  function sortById(arr) {
    return (arr || []).filter((x) => x && x.id).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  function canon(d) {
    return JSON.stringify({
      v: 1,
      title: d.title || "",
      titleAt: d.titleAt || 0,
      members: sortById(d.members).map((m) => ({ id: m.id, name: m.name || "", at: m.at || 0 })),
      cats: sortById(d.cats).map((c) => ({ id: c.id, name: c.name || "", emoji: c.emoji || "", at: c.at || 0 })),
      items: sortById(d.items).map((i) => ({
        id: i.id, catId: i.catId || "", name: i.name || "", qty: i.qty || "",
        done: !!i.done,
        notes: { m1: (i.notes && i.notes.m1) || "", m2: (i.notes && i.notes.m2) || "" },
        at: i.at || 0, del: i.del ? 1 : 0,
      })),
    });
  }

  /* ---------------- 状态 ---------------- */

  const S = { client: null, retry: 0, publishTimer: null, gotRemote: false };
  let doc = loadLocal() || seedDoc();
  saveLocal();

  function purgeTombstones() {
    const cutoff = now() - 30 * 24 * 3600 * 1000;
    doc.items = doc.items.filter((i) => !(i.del && (i.at || 0) < cutoff));
  }

  function schedulePublish(immediate) {
    clearTimeout(S.publishTimer);
    S.publishTimer = setTimeout(publishNow, immediate ? 30 : 180);
  }

  function publishNow() {
    purgeTombstones();
    saveLocal();
    if (!S.client) return;
    S.client.publish(TOPIC, canon(doc), true);
  }

  /* ---------------- 渲染 ---------------- */

  const me = () => doc.members.find((m) => m.id === ME.get()) || doc.members[0];

  function chipHTML(m, i) {
    const active = m.id === ME.get();
    const av = i === 0 ? "👩" : i === 1 ? "🧑" : "🙂";
    return `<button class="chip ${active ? "active" : ""}" data-me="${m.id}">
      <span class="av">${av}</span><b>${esc(m.name)}</b><span class="dot"></span>
    </button>`;
  }

  function itemHTML(it) {
    const m1 = doc.members[0], m2 = doc.members[1] || doc.members[0];
    const nt = it.notes || {};
    return `<div class="item ${it.done ? "done" : ""}" data-id="${it.id}">
      <label class="chk"><input type="checkbox" data-act="toggle" ${it.done ? "checked" : ""}><span></span></label>
      <div class="body">
        <div class="line1">
          <input class="nm" data-f="name" value="${esc(it.name)}" placeholder="物品名" maxlength="60">
          <input class="qty" data-f="qty" value="${esc(it.qty)}" placeholder="数量" maxlength="12">
        </div>
        <div class="line2">
          <input class="note n-m1" data-f="m1" value="${esc(nt.m1)}" placeholder="${esc(m1.name)}这边…" maxlength="200">
          <input class="note n-m2" data-f="m2" value="${esc(nt.m2)}" placeholder="${esc(m2.name)}这边…" maxlength="200">
        </div>
      </div>
      <button class="del" data-act="del" aria-label="删除">×</button>
    </div>`;
  }

  function sectionHTML(c) {
    const items = doc.items.filter((i) => i.catId === c.id && !i.del);
    const done = items.filter((i) => i.done).length;
    return `<section class="sec" data-cat="${c.id}">
      <div class="sec-head">
        <button class="emoji" data-act="cat-emoji" aria-label="改图标">${esc(c.emoji)}</button>
        <input class="catname" data-f="catname" value="${esc(c.name)}" maxlength="20">
        <span class="cnt">${done}/${items.length}</span>
        <button class="addbtn" data-act="add" aria-label="添加">＋</button>
      </div>
      ${items.map(itemHTML).join("") || '<div class="empty">还没有东西，点 ＋ 添加</div>'}
    </section>`;
  }

  function render() {
    const f = captureFocus();
    document.title = doc.title || "出行清单";
    $("#title").textContent = doc.title || "出行清单";
    $("#members").innerHTML = doc.members.map(chipHTML).join("");
    $("#list").innerHTML = doc.cats.filter((c) => !c.del).map(sectionHTML).join("");
    updateProgress();
    restoreFocus(f);
  }

  function updateProgress() {
    const live = doc.items.filter((i) => !i.del);
    const total = live.length;
    const done = live.filter((i) => i.done).length;
    $("#bar").style.width = total ? (done / total) * 100 + "%" : "0%";
    $("#progTxt").textContent = `已装 ${done} / ${total}`;
  }

  function renderMembers() {
    $("#members").innerHTML = doc.members.map(chipHTML).join("");
  }

  function captureFocus() {
    const el = document.activeElement;
    if (!el || !el.dataset || !el.dataset.f) return null;
    return {
      key: el.dataset.f,
      id: el.closest(".item")?.dataset.id || el.closest(".sec")?.dataset.cat,
      s: el.selectionStart,
      e: el.selectionEnd,
    };
  }

  function restoreFocus(f) {
    if (!f || !f.id) return;
    const scope = document.querySelector(`[data-id="${f.id}"],[data-cat="${f.id}"]`);
    const el = scope && scope.querySelector(`[data-f="${f.key}"]`);
    if (!el) return;
    el.focus({ preventScroll: true });
    try { el.setSelectionRange(f.s, f.e); } catch (e) {}
  }

  /* ---------------- 修改 ---------------- */

  function touch(fn) {
    fn();
    saveLocal();
    schedulePublish();
  }

  function itemById(id) { return doc.items.find((x) => x.id === id); }
  function catById(id) { return doc.cats.find((x) => x.id === id); }

  $("#list").addEventListener("input", (e) => {
    const el = e.target;
    const f = el.dataset && el.dataset.f;
    if (!f) return;

    if (f === "catname") {
      const c = catById(el.closest(".sec").dataset.cat);
      if (!c) return;
      touch(() => { c.name = el.value; c.at = now(); });
      return;
    }

    const it = itemById(el.closest(".item")?.dataset.id);
    if (!it) return;
    if (f === "name" || f === "qty") {
      touch(() => { it[f] = el.value; it.at = now(); });
    } else if (f === "m1" || f === "m2") {
      touch(() => { it.notes = { ...it.notes, [f]: el.value }; it.at = now(); });
    }
  });

  $("#list").addEventListener("change", (e) => {
    if (e.target.dataset.act !== "toggle") return;
    const it = itemById(e.target.closest(".item").dataset.id);
    if (!it) return;
    const checked = e.target.checked;
    touch(() => { it.done = checked; it.at = now(); });
    e.target.closest(".item").classList.toggle("done", checked);
    updateProgress();
    const sec = e.target.closest(".sec");
    if (sec) {
      const items = doc.items.filter((i) => i.catId === sec.dataset.cat && !i.del);
      sec.querySelector(".cnt").textContent = `${items.filter((i) => i.done).length}/${items.length}`;
    }
  });

  $("#list").addEventListener("click", (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act;
    if (!act) return;

    if (act === "add") {
      addItem(e.target.closest(".sec").dataset.cat);
    } else if (act === "del") {
      deleteItem(e.target.closest(".item").dataset.id);
    } else if (act === "cat-emoji") {
      const c = catById(e.target.closest(".sec").dataset.cat);
      if (!c) return;
      const v = prompt("换个图标（一个 emoji）：", c.emoji || "");
      if (v != null) {
        const val = v.trim().slice(0, 4) || c.emoji;
        touch(() => { c.emoji = val; c.at = now(); });
        render();
      }
    }
  });

  function addItem(catId) {
    const item = { id: uid(), catId, name: "", qty: "1", notes: { m1: "", m2: "" }, done: false, at: now() };
    touch(() => { doc.items.push(item); });
    render();
    const el = document.querySelector(`[data-id="${item.id}"] [data-f="name"]`);
    if (el) { el.focus({ preventScroll: true }); el.scrollIntoView({ block: "center", behavior: "smooth" }); }
  }

  function deleteItem(id) {
    const it = itemById(id);
    if (!it) return;
    const snapshot = structuredClone(it);
    touch(() => { it.del = 1; it.at = now(); });
    render();
    toast(`已删除「${snapshot.name || "未命名"}」 · 点这里撤销`, () => {
      touch(() => {
        const cur = itemById(id);
        if (cur) Object.assign(cur, { ...snapshot, del: 0, at: now() });
        else doc.items.push({ ...snapshot, del: 0, at: now() });
      });
      render();
    }, 6000);
  }

  $("#addCat").addEventListener("click", () => {
    const name = prompt("新分类名称：", "");
    if (!name || !name.trim()) return;
    const emojis = ["📦", "🧳", "🎒", "👕", "👟", "💊", "📷", "🍫"];
    touch(() => {
      doc.cats.push({ id: uid(), name: name.trim().slice(0, 20), emoji: emojis[doc.cats.length % emojis.length], at: now() });
    });
    render();
  });

  $("#members").addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    const id = chip.dataset.me;
    if (ME.get() === id) {
      const cur = doc.members.find((m) => m.id === id);
      const v = prompt("你的名字：", cur?.name || "");
      if (v && v.trim() && cur) {
        touch(() => { cur.name = v.trim().slice(0, 12); cur.at = now(); });
        renderMembers();
        refreshPlaceholders();
      }
      return;
    }
    ME.set(id);
    renderMembers();
    refreshPlaceholders();
  });

  function refreshPlaceholders() {
    const m1 = doc.members[0], m2 = doc.members[1] || doc.members[0];
    document.querySelectorAll('[data-f="m1"]').forEach((el) => (el.placeholder = `${m1.name}这边…`));
    document.querySelectorAll('[data-f="m2"]').forEach((el) => (el.placeholder = `${m2.name}这边…`));
  }

  /* ---------------- toast ---------------- */

  let toastTimer = null;
  function toast(msg, action, ms = 2600) {
    const el = $("#toast");
    el.textContent = msg;
    el.hidden = false;
    el.classList.add("show");
    el.onclick = action ? () => { action(); hideToast(); } : null;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, ms);
  }
  function hideToast() {
    const el = $("#toast");
    el.classList.remove("show");
    setTimeout(() => { el.hidden = true; }, 200);
  }

  /* ---------------- 分享链接 ---------------- */

  $("#share")?.addEventListener("click", async () => {
    const url = location.origin + location.pathname + location.hash;
    try {
      await navigator.clipboard.writeText(url);
      toast("链接已复制，发给 TA 就能一起改");
    } catch (e) {
      prompt("复制这个链接发给 TA：", url);
    }
  });

  /* ---------------- 连接 ---------------- */

  function setConn(ok) {
    const el = $("#conn");
    el.className = "conn " + (ok ? "online" : "offline");
    el.querySelector("span").textContent = ok ? "已同步" : "重连中";
  }

  function connect() {
    const client = new MqttLite({
      urls: [
        "wss://test.mosquitto.org:8081/",
        "wss://broker.emqx.io:8084/mqtt",
        "wss://broker-cn.emqx.io:8084/mqtt",
      ],
      clientId: "pl_" + CID,
      topic: TOPIC,
      onConnect() {
        S.retry = 0;
        S.gotRemote = false;
        setConn(true);
        // 等 2 秒：先收服务端留存的清单，再决定要不要把本地这份推上去（合并按时间戳，不会覆盖对方的更新）
        setTimeout(() => publishNow(), 2000);
      },
      onSuback() { setConn(true); },
      onClose() {
        setConn(false);
        S.retry = Math.min(S.retry + 1, 6);
      },
      onMessage(topic, payload) {
        if (topic !== TOPIC) return;
        let remote;
        try { remote = JSON.parse(payload); } catch (e) { return; }
        if (!remote || !Array.isArray(remote.items)) return;
        S.gotRemote = true;
        const merged = mergeDoc(doc, remote);
        const mergedC = canon(merged);
        if (mergedC !== canon(remote)) {
          doc = merged;
          saveLocal();
          render();
          schedulePublish(true);
        } else if (mergedC !== canon(doc)) {
          doc = merged;
          saveLocal();
          render();
        }
      },
    });
    S.client = client;
  }

  window.addEventListener("hashchange", () => location.reload());
  window.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && S.client && !S.client.connected) {
      S.client.urlIndex = 0;
      S.client.connect();
    }
  });

  render();
  connect();
  window.__packlist = { ROOM, TOPIC, S, get doc() { return doc; } };
})();
