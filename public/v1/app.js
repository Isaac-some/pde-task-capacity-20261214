"use strict";

const version = 1;
const key = "jinri-youyu:" + location.pathname.replace(/[^/]*$/, "");
const priorities = { high: "高", medium: "中", low: "低" };
const rank = { high: 0, medium: 1, low: 2 };
const app = document.querySelector("#app");
const modal = document.querySelector("#modal");
const status = document.querySelector("#status");

const blank = () => ({ version, days: {}, tasks: [], adjustments: [] });
const id = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, "0")).join("");
const dateString = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n, i) => String(n).padStart(i ? 2 : 4, "0")).join("-");
const today = () => dateString(new Date());
function near(day, offset) {
  const date = new Date(day + "T12:00:00");
  date.setDate(date.getDate() + offset);
  return dateString(date);
}
const dateLabel = day => new Intl.DateTimeFormat("zh-CN", { month:"long", day:"numeric", weekday:"short" }).format(new Date(day + "T12:00:00"));
const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]);
const esc = escapeHtml;
const capacity = day => state.days[day]?.minutes ?? 0;
const isActive = adjustment => !adjustment.undone;
const adjustmentMap = () => new Map(state.adjustments.map(item => [item.id, item]));
function plannedDay(task, adjustments) {
  for (let index = task.moves.length - 1; index >= 0; index--) {
    const move = task.moves[index];
    if (!move.by || !adjustments.get(move.by)?.undone) return move.date;
  }
  return task.date;
}
function tasksOn(day) {
  const adjustments = adjustmentMap();
  return state.tasks.filter(task =>
    (!task.createdBy || !adjustments.get(task.createdBy)?.undone) &&
    (task.done?.date ?? plannedDay(task, adjustments)) === day
  );
}
function schedule(tasks, minutes) {
  const completed = tasks.filter(task => task.done);
  const used = completed.reduce((total, task) => total + task.done.minutes, 0);
  const pending = tasks.filter(task => !task.done);
  pending.sort((a, b) => Number(b.must) - Number(a.must) || rank[a.priority] - rank[b.priority]);
  const planned = pending.reduce((total, task) => total + task.minutes, 0);
  const arranged = [], conflicts = [], overflow = [];
  let remaining = Math.max(0, minutes - used);
  for (const task of pending) {
    if (task.minutes <= remaining) {
      arranged.push(task);
      remaining -= task.minutes;
    } else {
      (task.must ? conflicts : overflow).push(task);
    }
  }
  return { completed, used, planned, arranged, conflicts, overflow, remaining, excess:Math.max(0, used + planned - minutes) };
}

const validDate = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number(value.slice(0, 4)) >= 1000 && Number.isFinite(new Date(value + "T12:00:00").getTime()) && near(value, 0) === value;
const validId = value => typeof value === "string" && /^[\da-f]{32}$/.test(value);
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const validText = (value, max) => typeof value === "string" && value.trim().length > 0 && value.length <= max;
const shape = (value, keys) => !!value && typeof value === "object" && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));

function validated(data) {
  function requireValid(test) {
    if (!test) throw new Error("备份内容有误，请选择完整的「今日有余」JSON 备份。");
  }
  requireValid(shape(data, ["version","days","tasks","adjustments"]));
  if (data.version !== version) throw new Error("这个备份版本暂不支持。");
  requireValid(data.days && typeof data.days === "object" && !Array.isArray(data.days) &&
    Array.isArray(data.tasks) && Array.isArray(data.adjustments));
  for (const [day, values] of Object.entries(data.days)) {
    requireValid(validDate(day) && shape(values, ["minutes","demo"]) &&
      integer(values.minutes, 0, 1440) && typeof values.demo === "boolean");
  }
  const taskIds = new Set(), adjustments = new Map();
  for (const entry of data.adjustments) {
    requireValid(shape(entry, ["id","date","urgent","reason","undone"]) &&
      validId(entry.id) && !adjustments.has(entry.id) && validDate(entry.date) &&
      validId(entry.urgent) && validText(entry.reason, 300) && typeof entry.undone === "boolean");
    adjustments.set(entry.id, entry);
  }
  for (const task of data.tasks) {
    requireValid(shape(task, ["id","title","minutes","priority","must","date","done","moves","createdBy","demo"]) &&
      validId(task.id) && !taskIds.has(task.id) && validText(task.title, 80) &&
      integer(task.minutes, 1, 1440) && typeof task.priority === "string" && Object.hasOwn(rank, task.priority) &&
      typeof task.must === "boolean" && validDate(task.date) && typeof task.demo === "boolean" &&
      Array.isArray(task.moves));
    taskIds.add(task.id);
    requireValid(task.done === null || (shape(task.done, ["date","minutes"]) &&
      validDate(task.done.date) && integer(task.done.minutes, 1, 1440)));
    requireValid(task.createdBy === null || (adjustments.get(task.createdBy)?.urgent === task.id &&
      adjustments.get(task.createdBy).date === task.date));
    const sources = new Set();
    for (const move of task.moves) {
      requireValid(shape(move, ["date","by"]) && validDate(move.date) &&
        (move.by === null || (adjustments.has(move.by) && !sources.has(move.by) &&
        adjustments.get(move.by).urgent !== task.id && near(adjustments.get(move.by).date, 1) === move.date)));
      if (move.by) sources.add(move.by);
    }
  }
  const tasks = new Map(data.tasks.map(task => [task.id, task]));
  for (const entry of data.adjustments) requireValid(tasks.get(entry.urgent)?.createdBy === entry.id);
  return data;
}

let state = blank();
let lastSaved = null;
let loadError = "";
let anchor = today();
let selectedDay = anchor;
try {
  lastSaved = localStorage.getItem(key);
  if (lastSaved !== null) state = validated(JSON.parse(lastSaved));
} catch {
  loadError = "无法读取此设备上的计划。导入有效备份可替换原数据。";
}
let feedbackTimer;
function notify(message) {
  clearTimeout(feedbackTimer);
  status.textContent = message;
  feedbackTimer = setTimeout(() => { status.textContent = ""; }, 6000);
}
function commit(update, message, restoring = false) {
  const errorArea = modal.open ? modal.querySelector("[data-error]") : status;
  if (loadError && !restoring) {
    errorArea.textContent = loadError;
    return false;
  }
  try {
    if (localStorage.getItem(key) !== lastSaved) {
      errorArea.textContent = "此计划已在另一个页面更新。请刷新后再修改。";
      return false;
    }
    const next = structuredClone(state);
    update(next);
    const serialized = JSON.stringify(next);
    localStorage.setItem(key, serialized);
    lastSaved = serialized;
    state = next;
    loadError = "";
    render();
    notify(message);
    return true;
  } catch {
    clearTimeout(feedbackTimer);
    errorArea.textContent = "保存失败。请检查浏览器的本地存储空间后重试。";
    return false;
  }
}
function makeTask(day, fields, extra = {}) {
  return { id:id(), ...fields, date:day, done:null, moves:[], createdBy:null, demo:false, ...extra };
}
function seed() {
  const day = selectedDay;
  if (capacity(day) || tasksOn(day).length || Object.hasOwn(state.days, day)) return;
  commit(next => {
    next.days[day] = { minutes:300, demo:true };
    const sample = [
      ["回复客户反馈",45,"medium",false], ["提交项目方案",80,"high",true],
      ["核对发版清单",60,"medium",true], ["梳理下周需求",65,"high",false],
      ["整理会议纪要",50,"high",false], ["更新项目进度",40,"medium",false],
      ["归档设计素材",25,"low",false]
    ];
    next.tasks.push(...sample.map(([title, minutes, priority, must], index) => makeTask(day,
      { title, minutes, priority, must }, { demo:true, done:index === 0 ? { date:day, minutes } : null })));
  }, "已载入演示计划。");
}
function clearDemo() {
  if (!confirm("清除所有日期的演示事项和未修改过的演示工时？")) return;
  commit(next => {
    next.tasks = next.tasks.filter(task => !task.demo);
    for (const [day, values] of Object.entries(next.days)) {
      if (values.demo) delete next.days[day];
    }
  }, "已清除演示数据。");
}
function go(day) {
  if (!validDate(day)) return;
  selectedDay = day;
  render();
}
function syncDay() {
  const current = today();
  if (current === anchor) return;
  if (selectedDay === anchor) selectedDay = current;
  anchor = current;
  render();
}
function readTask(form) {
  const title = form.elements.title.value.trim();
  if (!title) throw new Error("请填写事项名称。");
  return { title, minutes:Number(form.elements.minutes.value), priority:form.elements.priority.value, must:form.elements.must.checked };
}
function dialog(title, content, submitLabel = "") {
  modal.innerHTML = `<form id="dialog-form"><div class="dialoghead"><h2 id="dialog-title">${title}</h2>
    <button type="button" data-action="close" aria-label="关闭">关闭</button></div>
    ${content}<p data-error role="alert" class="danger"></p>
    ${submitLabel ? `<div class="actions"><button type="button" data-action="close">取消</button><button class="button primary" type="submit">${submitLabel}</button></div>` : ""}</form>`;
  modal.classList.toggle("urgent-modal", title === "紧急调整");
  const opener = document.activeElement;
  modal.addEventListener("close", () => {
    if (opener?.isConnected) opener.focus({ preventScroll:true });
    else if (opener?.dataset.action) {
      const dataId = opener.dataset.id;
      const selector = `[data-action="${opener.dataset.action}"]${dataId ? `[data-id="${dataId}"]` : ""}`;
      (app.querySelector(selector) ?? app.querySelector("#add-task"))?.focus({ preventScroll:true });
    }
  }, { once:true });
  modal.showModal();
  modal.scrollTop = 0;
  return modal.querySelector("form");
}
function submit(form, handler) {
  form.addEventListener("submit", event => {
    event.preventDefault();
    form.querySelector("[data-error]").textContent = "";
    try {
      handler();
    } catch (error) {
      form.querySelector("[data-error]").textContent = error.message;
    }
  });
}
function taskFields(task = {}) {
  return `<div class="fields"><label>事项名称<input name="title" id="task-title" autofocus maxlength="80" required value="${esc(task.title ?? "")}" placeholder="例如，提交项目方案"></label>
    <div class="fieldrow"><label>预计耗时（分钟）<input name="minutes" id="task-minutes" type="number" min="1" max="1440" step="1" required value="${task.minutes ?? ""}" inputmode="numeric"></label>
    <label>重要程度<select name="priority" id="task-priority">${Object.entries(priorities).map(([value, label]) => `<option value="${value}" ${value === (task.priority ?? "medium") ? "selected" : ""}>${label}</option>`).join("")}</select></label></div>
    <label class="check"><input name="must" id="task-must" type="checkbox" ${task.must ? "checked" : ""}>当天必须完成</label></div>`;
}
function editTask(task) {
  const day = selectedDay;
  const form = dialog(task ? "编辑事项" : "新增事项", taskFields(task) +
    (task?.done ? `<p class="muted">完成时计入 ${task.done.minutes} 分钟。修改预计耗时后，已用工时保持原值。</p>` : ""), "保存事项");
  submit(form, () => {
    const fields = readTask(form);
    if (commit(next => {
      if (task) Object.assign(next.tasks.find(item => item.id === task.id), fields);
      else next.tasks.push(makeTask(day, fields));
    }, task ? "事项已更新。" : "事项已添加。")) modal.close();
  });
}
function editCapacity() {
  const day = selectedDay;
  const form = dialog("设置可用工时", `<label>${dateLabel(day)}实际能工作的分钟数
    <input id="capacity-minutes" name="minutes" autofocus type="number" min="0" max="1440" step="1" required value="${capacity(day)}" inputmode="numeric"></label>`, "保存工时");
  submit(form, () => {
    if (commit(next => { next.days[day] = { minutes:Number(form.elements.minutes.value), demo:false }; }, "可用工时已更新。")) modal.close();
  });
}
function toggleTask(task) {
  const done = task.done ? null : { date:selectedDay, minutes:task.minutes };
  if (commit(next => { next.tasks.find(item => item.id === task.id).done = done; },
    done ? `已完成，计入 ${done.minutes} 分钟。` : "已重新列为待办。")) {
    app.querySelector(`[data-action="toggle"][data-id="${task.id}"]`)?.focus({ preventScroll:true });
  }
}
function moveTask(task) {
  const destination = selectedDay;
  if (commit(next => { next.tasks.find(item => item.id === task.id).moves.push({ date:destination, by:null }); },
    `已移到 ${dateLabel(destination)}。`)) {
    (app.querySelector(".carry-card summary") ?? app.querySelector("#add-task"))?.focus({ preventScroll:true });
  }
}
function undo(entry) {
  if (entry.undone) return;
  const logged = state.tasks.find(task => task.id === entry.urgent)?.done;
  const message = "撤销这次调整？紧急事项会移除，由这次调整延期且未另行改期的事项会回到原计划日。";
  if (!confirm(message + (logged ? `急活已计入的 ${logged.minutes} 分钟也会扣回。` : ""))) return;
  if (commit(next => { next.adjustments.find(item => item.id === entry.id).undone = true; }, "已撤销这次调整。")) {
    app.querySelector("#history")?.focus({ preventScroll:true });
  }
}
function openUrgent() {
  const day = selectedDay;
  const existing = tasksOn(day);
  const before = schedule(existing, capacity(day));
  const tomorrow = near(day, 1);
  const form = dialog("紧急调整", `<div class="impact">
    <div class="impact-output" id="impact-output" role="status"></div>
    <button type="button" id="view-comparison">看对比</button></div><p class="muted">添加急活，再选出要移到 ${dateLabel(tomorrow)} 的事项。</p>
    ${taskFields({ priority:"high", must:true })}
    <section class="defer-section" id="defer-section" tabindex="-1"><h3>选择延期事项</h3>
      <div>${[...before.arranged, ...before.conflicts, ...before.overflow].map(task => `<label class="choice">
        <input type="checkbox" name="defer" value="${task.id}"><span class="copy">${esc(task.title)}<small>${task.minutes} 分钟 · ${priorities[task.priority]}重要度${task.must ? " · 必做" : ""}</small></span></label>`).join("") || '<p class="muted">当天没有待办可延期。</p>'}</div>
    </section>
    <section id="comparison-section" tabindex="-1"><h3>调整前后</h3><div class="compare" id="comparison"></div>${before.planned ? '<button type="button" id="view-choices">返回延期选项</button>' : ""}</section>
    <label>变动原因<textarea id="adjust-reason" name="reason" rows="2" maxlength="300" required placeholder="例如，线上问题需要当天处理"></textarea></label>`, "确认调整");
  const deferred = () => new Set(Array.from(form.querySelectorAll("[name=defer]:checked"), input => input.value));
  const comparison = form.querySelector("#comparison");
  const impact = form.querySelector("#impact-output");
  function focusSection(selector) {
    const section = form.querySelector(selector);
    section.focus({ preventScroll:true });
    section.scrollIntoView({ block:"center" });
  }
  form.querySelector("#view-comparison").addEventListener("click", () => focusSection("#comparison-section"));
  form.querySelector("#view-choices")?.addEventListener("click", () => focusSection("#defer-section"));
  function preview() {
    const chosen = deferred();
    const minutes = Number(form.elements.minutes.value);
    const after = existing.filter(task => !chosen.has(task.id));
    const hasEstimate = integer(minutes, 1, 1440);
    if (hasEstimate) after.push({
      title:form.elements.title.value.trim() || "紧急事项", minutes, priority:form.elements.priority.value,
      must:form.elements.must.checked
    });
    const projected = schedule(after, capacity(day));
    const overview = `超出 ${before.excess} → ${projected.excess} 分钟<small>延期 ${chosen.size} 项 · 必做冲突 ${projected.conflicts.length} 项</small>${hasEstimate ? "" : "<small>填好预计耗时即可预览急活。</small>"}`;
    if (impact.innerHTML !== overview) impact.innerHTML = overview;
    comparison.innerHTML = comparePanel("当前计划", before) + comparePanel("调整后 · 拟提交", projected, chosen.size);
  }
  form.addEventListener("input", preview);
  form.addEventListener("change", preview);
  preview();
  submit(form, () => {
    const fields = readTask(form);
    const reason = form.elements.reason.value.trim();
    if (!reason) throw new Error("请填写变动原因。");
    const chosen = deferred();
    const adjustmentId = id();
    const urgent = makeTask(day, fields, { createdBy:adjustmentId });
    if (commit(next => {
      next.tasks.push(urgent);
      for (const task of next.tasks) {
        if (chosen.has(task.id)) task.moves.push({ date:tomorrow, by:adjustmentId });
      }
      next.adjustments.push({ id:adjustmentId, date:day, urgent:urgent.id, reason, undone:false });
    }, `调整已保存${chosen.size ? `，${chosen.size} 项已移到次日` : ""}。`)) modal.close();
  });
}
function comparePanel(label, result, moved) {
  return `<div class="box"><strong>${label}</strong><p class="${result.excess ? "danger" : ""}">${result.excess ? `超出 ${result.excess} 分钟` : "未超时"}</p>
    <p>可安排 ${result.arranged.length} 项</p>
    ${result.arranged.length ? `<ul>${result.arranged.map(task => `<li>${esc(task.title)} · ${task.minutes} 分钟</li>`).join("")}</ul>` : ""}
    ${result.conflicts.length ? `<p class="danger">必做冲突</p><ul>${result.conflicts.map(task => `<li>${esc(task.title)} · ${task.minutes} 分钟</li>`).join("")}</ul>` : ""}
    ${moved === undefined ? "" : `<small>${moved} 项将移到次日</small>`}</div>`;
}
function backup() {
  const form = dialog("数据备份", `<p>导出或恢复全部日期的工时、事项和调整记录。</p>
    <button type="button" data-action="export" id="export-data">导出 JSON</button>
    <label>选择 JSON 备份<input type="file" id="backup-file" accept=".json,application/json"></label>
    <p id="import-summary" class="muted">选择文件后先校验，再由你确认替换。</p>
    <button class="button primary" type="button" id="restore-data" disabled>确认替换本机数据</button>`);
  const input = form.querySelector("#backup-file");
  const summary = form.querySelector("#import-summary");
  const restore = form.querySelector("#restore-data");
  let parsed, selection = 0;
  input.addEventListener("change", async () => {
    const operation = ++selection;
    parsed = undefined;
    restore.disabled = true;
    summary.textContent = "选择文件后先校验，再由你确认替换。";
    const file = input.files[0];
    if (!file) return;
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error("文件超过 20 MB。");
      const raw = await file.text();
      if (operation !== selection || !modal.open || !form.isConnected) return;
      let decoded;
      try { decoded = JSON.parse(raw); } catch { throw new Error("文件不是有效的 JSON。"); }
      parsed = validated(decoded);
      summary.textContent = `校验通过。备份有 ${new Set([...Object.keys(parsed.days), ...parsed.tasks.map(task => task.date), ...parsed.tasks.flatMap(task => [...task.moves.map(move => move.date), ...(task.done ? [task.done.date] : [])])]).size} 个日期、${parsed.tasks.length} 条事项记录。`;
      restore.disabled = false;
    } catch (error) {
      if (operation === selection) summary.textContent = error.message;
    }
  });
  restore.addEventListener("click", () => {
    if (!parsed || !confirm("用此备份替换本机所有计划？此操作无法撤销。")) return;
    if (commit(next => Object.assign(next, parsed), "备份已恢复。", true)) modal.close();
  });
  submit(form, () => {});
}
function exportData() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type:"application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `jinri-youyu-${today()}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const paths = {
  add:"M12 5v14M5 12h14", bolt:"m13 2-8 12h6l-1 8 9-12h-6z",
  left:"m15 18-6-6 6-6", right:"m9 18 6-6-6-6",
  check:"m5 12 4 4L19 6", pen:"m4 16-1 5 5-1L20 8l-4-4L4 16Zm9-9 4 4",
  settings:"M4 7h16M4 17h16M8 4v6m8 4v6",
  warning:"M12 8v5m0 3h.01M10 4 3 17a2 2 0 0 0 2 3h14a2 2 0 0 0 2-3L14 4a2.3 2.3 0 0 0-4 0Z",
  calendar:"M5 6h14a2 2 0 0 1 2 2v11H3V8a2 2 0 0 1 2-2Zm3-3v6m8-6v6M3 11h18m-13 4h3m3 0h2",
  rules:"M4 6h16M4 12h12M4 18h7",
  history:"M4 11a8 8 0 1 1 2 6M4 6v5h5m3-4v5l3 2",
  close:"m6 6 12 12M6 18 18 6", clock:"M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z"
};
function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
}
function taskRow(task) {
  return `<div class="task ${task.done ? "complete" : ""}">
    <button type="button" class="check-button" data-action="toggle" data-id="${task.id}" aria-label="${task.done ? "重新打开" : "完成"} ${esc(task.title)}" title="${task.done ? "恢复为待办" : "标记完成"}">${icon("check")}</button>
    <div class="copy"><strong>${esc(task.title)}</strong>
      <div class="task-tags">${task.must ? '<span class="pill required">必做</span>' : ""}${!task.done ? `<span>${priorities[task.priority]}重要度</span>` : ""}${task.demo ? '<span class="demo-tag">演示</span>' : ""}</div>
    </div>
    <span class="task-time">${task.done ? "已用 " : ""}<b>${task.done?.minutes ?? task.minutes}</b> 分钟</span>
    <button type="button" class="icon-button edit-button" data-action="edit" data-id="${task.id}" aria-label="编辑 ${esc(task.title)}" title="编辑事项">${icon("pen")}</button>
  </div>`;
}
function group(title, items, type, hint = "") {
  if (!items.length) return "";
  return `<section class="task-group ${type}">
    <div class="group-heading"><h3><span class="group-dot"></span>${title}</h3><span>${items.length} 项</span></div>
    ${hint ? `<p class="group-hint">${hint}</p>` : ""}
    ${items.map(taskRow).join("")}
  </section>`;
}
function minutes(value) {
  return `<strong>${value}</strong><span>分钟</span>`;
}
function workload(day, result) {
  const available = capacity(day);
  const arranged = result.arranged.reduce((total, task) => total + task.minutes, 0);
  const unplaced = result.planned - arranged;
  const total = result.used + result.planned;
  const scale = Math.max(total, available, 1);
  const width = value => value / scale * 100;
  return `<section class="workload" aria-labelledby="workload-title">
    <div class="workload-head"><h2 id="workload-title">${icon("clock")}工时总览</h2><button class="button work-setting" data-action="capacity">${icon("settings")}设置工时</button></div>
    <div class="metrics">
      <div><span>可用工时</span><div class="number">${minutes(available)}</div></div>
      <div><span>待办预计</span><div class="number">${minutes(result.planned)}</div></div>
      <div class="${result.excess ? "in-excess" : ""}"><span>超出工时</span><div class="number">${minutes(result.excess)}</div></div>
    </div>
    <div class="time-track" aria-hidden="true">
      <span class="used" style="width:${width(result.used)}%"></span><span class="arranged" style="width:${width(arranged)}%"></span><span class="unplaced" style="width:${width(unplaced)}%"></span>
      ${available > 0 && total > available ? `<i style="left:${width(available)}%"></i>` : ""}
    </div>
    <div class="time-legend">
      <span><i class="used"></i>已用 <b>${result.used}</b> 分钟</span>
      <span><i class="arranged"></i>可安排 <b>${arranged}</b> 分钟</span>
      <span><i class="unplaced"></i>排不下 <b>${unplaced}</b> 分钟</span>
    </div>
  </section>`;
}
function urgentCard() {
  return `<section class="urgent-card" aria-labelledby="urgent-title">
    <svg class="urgent-art" viewBox="0 0 208 188" fill="none" aria-hidden="true">
      <circle cx="125" cy="79" r="75"/><circle cx="125" cy="79" r="61"/><circle cx="125" cy="79" r="47"/><circle cx="125" cy="79" r="33"/>
      <path d="M125 0v158M46 79h158M70 24l110 110m0-110L70 134" stroke-dasharray="2 5"/>
      <path class="orbit-dot" d="M65 79h.1m60 47h.1m45-86h.1"/>
      <path class="art-bolt" d="m132 42-30 42h22l-7 32 32-44h-23z"/>
    </svg>
    <span class="urgent-icon">${icon("bolt")}</span>
    <h2 id="urgent-title">临时来活？</h2>
    <p>先看工时缺口，再决定哪些事移到下一天。</p>
    <button class="button urgent-button" data-action="urgent">${icon("bolt")}紧急调整</button>
  </section>`;
}
function historyCard(records) {
  if (!records.length) return "";
  return `<section class="side-card history-card" id="history" tabindex="-1"><h2>${icon("history")}调整记录</h2>
    ${records.map(entry => {
      const urgent = state.tasks.find(task => task.id === entry.urgent);
      const moved = state.tasks.filter(task => task.moves.some(move => move.by === entry.id));
      return `<article class="history-entry"><div class="history-title"><strong>${esc(urgent?.title ?? "紧急事项")}</strong>
      ${entry.undone ? '<span class="pill">已撤销</span>' : ""}</div>
      <p class="source">${esc(entry.reason)}</p>
      ${moved.length ? `<p class="source">延期 ${moved.length} 项 · ${moved.map(task => esc(task.title)).join("、")}</p>` : ""}
      ${entry.undone ? "" : `<button class="button quiet" data-action="undo" data-id="${entry.id}">${icon("history")}撤销调整</button>`}</article>`;
    }).join("")}
  </section>`;
}
function rulesCard() {
  return `<section class="side-card rules-card"><h2>${icon("rules")}安排顺序</h2>
    <ol>
      <li><strong>先安排必做</strong><span>优先为必须当天完成的事留时间。</span></li>
      <li><strong>再看重要程度</strong><span>同等重要的事项，先录入的先排。</span></li>
      <li><strong>完成后记工时</strong><span>按完成当时的预计耗时计入已用。</span></li>
    </ol>
  </section>`;
}
const expandedCarry = new Set();
function carryCard(day, previous, unfinished) {
  if (!unfinished.length) return "";
  return `<details class="carry-card" data-day="${day}" ${expandedCarry.has(day) ? "open" : ""}>
    <summary><span class="carry-label">前一日未完成 <small>${unfinished.length} 项</small></span><span class="carry-control">处理事项 ${icon("right")}</span></summary>
    <div class="carry-head"><p>这些事留在 ${dateLabel(previous)}，可逐项移到这天。</p><button class="button quiet" data-action="prev">查看前一日</button></div>
    <ul>${unfinished.map(task => `<li><span>${esc(task.title)} <small>${task.minutes} 分钟</small></span><button class="button quiet" data-action="move" data-id="${task.id}" aria-label="移到当天 ${esc(task.title)}">移到当天</button></li>`).join("")}</ul>
  </details>`;
}
function render() {
  const carry = app.querySelector(".carry-card");
  if (carry?.open) expandedCarry.add(carry.dataset.day);
  else if (carry) expandedCarry.delete(carry.dataset.day);
  const day = selectedDay;
  const dailyTasks = tasksOn(day);
  const result = schedule(dailyTasks, capacity(day));
  const previous = near(day, -1);
  const unfinished = tasksOn(previous).filter(task => !task.done);
  const records = state.adjustments.filter(entry => entry.date === day).reverse();
  const hasDemo = Object.values(state.days).some(values => values.demo) || state.tasks.some(task => task.demo);
  const isToday = day === anchor, isTomorrow = day === near(anchor, 1);
  const label = isToday ? "今日计划" : isTomorrow ? "明日计划" : "当日计划";
  const pending = dailyTasks.length - result.completed.length;
  app.innerHTML = `<div class="page-head">
    <div><p class="date-line">${icon("calendar")}<time datetime="${day}">${dateLabel(day)}</time></p><h1>${label}</h1></div>
    <nav class="tabs" aria-label="计划日期">
      <button class="icon-button" data-action="prev" aria-label="前一天">${icon("left")}</button>
      <button data-action="today" ${isToday ? 'class="active" aria-current="date"' : ""}>今天</button>
      <button data-action="tomorrow" ${isTomorrow ? 'class="active" aria-current="date"' : ""}>明天</button>
      <button class="icon-button" data-action="next" aria-label="后一天">${icon("right")}</button>
    </nav>
  </div>
  ${loadError ? `<p class="notice">${loadError}</p>` : ""}
  <div class="top-grid">${workload(day, result)}${urgentCard()}</div>
  ${hasDemo ? `<div class="demo-bar"><span class="pill">演示</span><p>演示工时和事项可以随时清除。</p><button class="button quiet" data-action="clear-demo">清除演示</button></div>` : ""}
  ${carryCard(day, previous, unfinished)}
  <div class="content-grid">
    <section class="list-card" aria-labelledby="task-heading">
      <div class="list-head"><div><h2 id="task-heading">事项清单</h2><p>${pending} 项待办 · ${result.completed.length} 项完成${result.arranged.length ? ` · 排完剩 ${result.remaining} 分钟` : ""}</p></div>
        <button class="button primary" id="add-task" data-action="add">${icon("add")}新增事项</button>
      </div>
      ${records.length ? '<button class="button quiet history-link" data-action="history">查看调整记录</button>' : ""}
      ${group("必做冲突", result.conflicts, "conflict", "这些必做事项放不进当天工时。可编辑耗时，或在紧急调整里比较延期。")}
      ${group("可安排", result.arranged, "ready")}
      ${group("排不下", result.overflow, "waiting")}
      ${group("已完成", result.completed, "finished")}
      ${dailyTasks.length ? "" : `<div class="empty"><div class="empty-icon">${icon("calendar")}</div><h3>当天暂无事项</h3>
        <p>${availableInstruction(day)}</p>
        ${!Object.hasOwn(state.days, day) && !hasDemo ? '<button class="button quiet" data-action="demo">载入演示</button>' : ""}</div>`}
    </section>
    <aside class="sidebar" aria-label="计划详情">${historyCard(records)}${rulesCard()}</aside>
  </div>`;
}
function availableInstruction(day) {
  return Object.hasOwn(state.days, day) ? "新增一件想做的事，看看它能否排进当天。" : "先设置能工作的分钟数，再添加想做的事。";
}
const actions = {
  prev: () => go(near(selectedDay, -1)), next: () => go(near(selectedDay, 1)),
  today: () => go(anchor), tomorrow: () => go(near(anchor, 1)),
  capacity:editCapacity, add:() => editTask(), urgent:openUrgent,
  demo:seed, "clear-demo":clearDemo,
  history:() => {
    const target = app.querySelector("#history");
    target?.focus({ preventScroll:true });
    target?.scrollIntoView({ block:"start" });
  }, backup, export:exportData, close:() => modal.close()
};
document.addEventListener("click", event => {
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  const action = button.dataset.action;
  if (Object.hasOwn(actions, action)) {
    actions[action]();
    if (button.closest(".tabs") && !button.isConnected) {
      app.querySelector(`.tabs [data-action="${action}"]`)?.focus({ preventScroll:true });
    }
    return;
  }
  if (action === "undo") {
    const entry = state.adjustments.find(item => item.id === button.dataset.id);
    if (entry) undo(entry);
    return;
  }
  const task = state.tasks.find(item => item.id === button.dataset.id);
  if (!task) return;
  if (action === "toggle") toggleTask(task);
  if (action === "edit") editTask(task);
  if (action === "move") moveTask(task);
});
window.addEventListener("focus", syncDay);
document.addEventListener("visibilitychange", () => { if (!document.hidden) syncDay(); });
setInterval(syncDay, 30000);
render();
