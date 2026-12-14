'use strict';

const $ = selector => document.querySelector(selector);
const storageKey = 'rike.workspace.v1:' + location.pathname.replace(/[^/]*$/, '');
const dateFormat = new Intl.DateTimeFormat('zh-CN', {month:'long', day:'numeric', weekday:'long'});
const shortDateFormat = new Intl.DateTimeFormat('zh-CN', {month:'long', day:'numeric'});
const timeFormat = new Intl.DateTimeFormat('zh-CN', {hour:'2-digit', minute:'2-digit', hourCycle:'h23'});

function localDay(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part,index) => String(part).padStart(index ? 2 : 4, '0')).join('-');
}

function dateOf(day) {
  return new Date(day + 'T12:00:00');
}

function shift(day, days) {
  const date = dateOf(day);
  date.setDate(date.getDate() + days);
  return localDay(date);
}

const isDay = day => typeof day === 'string' && /^[2-9]\d{3}-\d{2}-\d{2}$/.test(day) && shift(day, 0) === day;
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
const prose = (value, max) => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= max;
const isId = value => typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);
const uniqueIds = items => new Set(items.map(item => item.id)).size === items.length;

function id() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

function fields(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function validTask(task) {
  return fields(task, ['id','day','name','minutes','importance','must','done','demo','lastMove']) &&
    isId(task.id) && isDay(task.day) && prose(task.name, 100) &&
    integer(task.minutes, 1, 1440) && integer(task.importance, 0, 2) &&
    [task.must, task.done, task.demo].every(flag => typeof flag === 'boolean') &&
    (task.lastMove === null || isId(task.lastMove));
}

function validMove(move) {
  return fields(move, ['id','from','to','when','reason','items','undone']) &&
    isId(move.id) && isDay(move.from) && isDay(move.to) && shift(move.from, 1) === move.to &&
    integer(move.when, 0, 8640000000000000) && prose(move.reason, 200) && typeof move.undone === 'boolean' &&
    Array.isArray(move.items) && move.items.length > 0 &&
    move.items.every(item => fields(item, ['id','name','demo']) && isId(item.id) &&
      prose(item.name, 100) && typeof item.demo === 'boolean') && uniqueIds(move.items);
}

function parseBackup(raw) {
  const imported = JSON.parse(raw);
  if (!fields(imported, ['version','budgets','tasks','moves']) || imported.version !== 1 ||
    !imported.budgets || typeof imported.budgets !== 'object' || Array.isArray(imported.budgets) ||
    !Object.entries(imported.budgets).every(([day, n]) => isDay(day) && integer(n, 0, 1440)) ||
    !Array.isArray(imported.tasks) || !imported.tasks.every(validTask) || !uniqueIds(imported.tasks) ||
    !Array.isArray(imported.moves) || !imported.moves.every(validMove) || !uniqueIds(imported.moves)) {
    throw new Error('invalid backup');
  }
  const moves = new Map(imported.moves.map(move => [move.id, move]));
  if (!imported.tasks.every(task => {
    if (task.lastMove === null) return true;
    const move = moves.get(task.lastMove);
    return move && !move.undone && move.to === task.day &&
      move.items.some(item => item.id === task.id && item.demo === task.demo);
  })) throw new Error('invalid move reference');
  return imported;
}

let today = localDay();
let selectedDay = today;
let knownStorage = null;
let recoveryNeeded = false;
let data = emptyData();
let editingId = null;
let urgentEdit = false;
let incomingBackup = null;
let importAttempt = 0;

function emptyData() {
  return {version:1, budgets:{}, tasks:[], moves:[]};
}

function demoData() {
  const tasks = [
    ['确认本周交付清单', 75, 2, true, false],
    ['完善方案初稿', 55, 2, false, false],
    ['整理访谈笔记', 45, 1, false, false],
    ['归档项目素材', 60, 0, false, false],
    ['回复邮件和消息', 40, 1, false, true]
  ].map(([name, minutes, importance, must, done]) =>
    ({id:id(), day:today, name, minutes, importance, must, done, demo:true, lastMove:null}));
  return {...emptyData(), tasks};
}

function setAlert(message) {
  $('#save-alert').textContent = message;
}

function loadData() {
  try {
    knownStorage = localStorage.getItem(storageKey);
  } catch {
    data = demoData();
    setAlert('本地存储不可用，请导出备份。');
    return;
  }
  if (knownStorage === null) {
    data = demoData();
    try {
      const serialized = JSON.stringify(data);
      localStorage.setItem(storageKey, serialized);
      knownStorage = serialized;
    } catch {
      setAlert('本地存储不可用，请导出备份。');
    }
    return;
  }
  try {
    data = parseBackup(knownStorage);
  } catch {
    recoveryNeeded = true;
    setAlert('当前数据无法读取，可通过有效备份恢复。');
  }
}

function receiveStorage(raw) {
  knownStorage = raw;
  try {
    data = raw === null ? emptyData() : parseBackup(raw);
    recoveryNeeded = false;
    setAlert('已读取其他窗口的更新，请重新操作。');
  } catch {
    recoveryNeeded = true;
    setAlert('当前数据无法读取，可通过有效备份恢复。');
  }
  document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
  render();
}

function change(update, restoring = false) {
  if (recoveryNeeded && !restoring) {
    setAlert('请先从数据备份恢复当前计划。');
    return false;
  }
  const candidate = structuredClone(data);
  update(candidate);
  try {
    const actual = localStorage.getItem(storageKey);
    if (actual !== knownStorage) {
      receiveStorage(actual);
      return false;
    }
    const serialized = JSON.stringify(candidate);
    localStorage.setItem(storageKey, serialized);
    knownStorage = serialized;
    recoveryNeeded = false;
    setAlert('');
  } catch {
    if (restoring) {
      $('#file-status').textContent = '无法写入本地存储，原计划已保留。';
      return false;
    }
    setAlert('本次改动只保留在当前页面，请导出备份。');
  }
  data = candidate;
  render();
  return true;
}

function element(parent, tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  parent.append(node);
  return node;
}

function icon(parent, name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  const use = document.createElementNS(ns, 'use');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  parent.append(svg);
}

function button(parent, text, className, action) {
  const node = element(parent, 'button', text, className);
  node.type = 'button';
  node.onclick = action;
  return node;
}

const scheduleOrder = (a, b) => Number(b.must) - Number(a.must) || b.importance - a.importance;
const sumMinutes = tasks => tasks.reduce((sum, task) => sum + task.minutes, 0);

function plan(day = selectedDay) {
  const available = data.budgets[day] ?? 240;
  const tasks = data.tasks.filter(task => task.day === day);
  const done = tasks.filter(task => task.done);
  const pending = tasks.filter(task => !task.done).sort(scheduleOrder);
  const doneTime = sumMinutes(done);
  const total = doneTime + sumMinutes(pending);
  const fit = [];
  const overflow = [];
  let running = doneTime;
  for (const task of pending) {
    running += task.minutes;
    (running <= available ? fit : overflow).push(task);
  }
  return {available, done, fit, overflow, total, doneTime, balance:available - total, count:tasks.length};
}

function renderDate() {
  const tomorrow = shift(today, 1);
  const relative = selectedDay === today ? '今天' : selectedDay === tomorrow ? '明天' : shortDateFormat.format(dateOf(selectedDay));
  $('#date').textContent = dateFormat.format(dateOf(selectedDay));
  $('#page-title').textContent = relative + '的安排';
  $('#other').hidden = selectedDay === today || selectedDay === tomorrow;
  $('#other').textContent = shortDateFormat.format(dateOf(selectedDay));
  const active = $('#other').hidden ? (selectedDay === today ? 'today' : 'tomorrow') : 'other';
  for (const tab of $('#date-tabs').querySelectorAll('[role=tab]')) {
    const selected = tab.id === active;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
  }
  $('#day-view').setAttribute('aria-labelledby', active);
  $('#prev').disabled = !isDay(shift(selectedDay, -1));
  $('#next').disabled = !isDay(shift(selectedDay, 1));
}

function renderBudget(dayPlan) {
  const {available, total, doneTime, balance, fit, overflow} = dayPlan;
  const exceeded = balance < 0;
  $('.capacity').classList.toggle('over', exceeded);
  $('#balance-label').textContent = exceeded ? '超出' : '余量';
  $('#balance-number').textContent = Math.abs(balance);
  $('#summary').textContent = fit.length + ' 项可排进当天，' + overflow.length + ' 项超出预算。';
  $('#budget').value = available;
  $('#budget-error').textContent = '';
  $('#budget').removeAttribute('aria-invalid');
  $('#planned').textContent = total;
  $('#done-minutes').textContent = doneTime;
  const scale = Math.max(available, total, 1);
  const withinDone = Math.min(doneTime, available);
  const withinPending = Math.max(0, Math.min(total, available) - withinDone);
  $('#time-done').style.width = withinDone / scale * 100 + '%';
  $('#time-fit').style.width = withinPending / scale * 100 + '%';
  $('#time-free').style.width = Math.max(0, balance) / scale * 100 + '%';
  $('#time-over').style.width = Math.max(0, -balance) / scale * 100 + '%';
}

function taskRow(parent, task) {
  const row = element(parent, 'div', '', task.done ? 'task-row done-row' : 'task-row');
  const target = element(row, 'label', '', 'check-target');
  const input = element(target, 'input', '', 'square');
  input.type = 'checkbox';
  input.checked = task.done;
  input.id = 'done-' + task.id;
  input.setAttribute('aria-label', '完成 ' + task.name);
  input.onchange = () => {
    const checked = input.checked;
    const saved = change(next => {
      const current = next.tasks.find(item => item.id === task.id);
      current.done = checked;
      if (checked) current.lastMove = null;
    });
    if (!saved) input.checked = task.done;
    document.getElementById(input.id)?.focus({preventScroll:true});
  };
  const copy = element(row, 'div', '', 'task-copy');
  element(copy, 'span', task.name, 'task-name');
  if (task.must) element(copy, 'span', '必做', 'badge must');
  element(copy, 'span', ['低重要','普通','高重要'][task.importance], task.importance === 2 ? 'badge high' : 'badge');
  if (task.demo) element(copy, 'span', '演示', 'badge demo');
  element(row, 'span', task.minutes + ' 分钟', 'duration');
  const editButton = button(row, '', 'icon-btn row-edit', () => openEditor(task));
  editButton.id = 'edit-' + task.id;
  editButton.setAttribute('aria-label', '编辑 ' + task.name);
  icon(editButton, 'edit');
}

function renderTasks({fit, overflow, done, count}) {
  $('#task-count').textContent = count + ' 项事项 · ' + done.length + ' 项已完成';
  $('#demo-strip').hidden = !data.tasks.some(task => task.demo);
  const list = $('#tasks-list');
  list.replaceChildren();
  if (!count) element(list, 'p', '这一天还没有事项。', 'empty');
  const groups = [
    {name:'排得下', tasks:fit, className:''},
    {name:'超出预算', tasks:overflow, className:'over-heading'},
    {name:'已完成', tasks:done, className:''}
  ];
  for (const group of groups) {
    if (!group.tasks.length) continue;
    const section = element(list, 'section', '', 'task-group');
    const header = element(section, 'h3', '', 'group-heading ' + group.className);
    element(header, 'span', group.name);
    element(header, 'span', group.tasks.length + ' 项');
    group.tasks.forEach(task => taskRow(section, task));
  }
}

function canUndo(move) {
  if (move.undone) return false;
  return move.items.every(item => data.tasks.some(task =>
    task.id === item.id && task.day === move.to && !task.done && task.lastMove === move.id));
}

function renderHistory() {
  const list = $('#history-list');
  const moves = data.moves.filter(move => move.from === selectedDay || move.to === selectedDay).reverse();
  $('#history-count').textContent = moves.length ? moves.length + ' 条' : '';
  list.replaceChildren();
  if (!moves.length) {
    const empty = element(list, 'p', '暂无变动记录', 'empty history-empty');
    icon(empty, 'inbox');
    return;
  }
  for (const move of moves) {
    const entry = element(list, 'article', '', 'history-entry');
    element(entry, 'strong', '延后 ' + move.items.length + ' 项');
    const from = shortDateFormat.format(dateOf(move.from));
    const to = shortDateFormat.format(dateOf(move.to));
    element(entry, 'small', from + ' → ' + to + ' · ' + timeFormat.format(move.when));
    element(entry, 'p', move.items.map(item => item.name).join('、'), 'history-names');
    element(entry, 'p', move.reason);
    if (canUndo(move)) {
      button(entry, '撤销', 'link-btn', () => {
        if (!canUndo(move)) return;
        if (change(next => {
          const ids = new Set(move.items.map(item => item.id));
          for (const task of next.tasks) {
            if (!ids.has(task.id)) continue;
            task.day = move.from;
            task.lastMove = null;
          }
          next.moves.find(item => item.id === move.id).undone = true;
        })) $('#add').focus({preventScroll:true});
      });
    } else {
      element(entry, 'small', move.undone ? '已撤销' : '事项状态已变动，无法撤销');
    }
  }
}

function render() {
  const current = plan();
  renderDate();
  renderBudget(current);
  renderTasks(current);
  renderHistory();
  $('#adjust-note').textContent = current.balance < 0 ?
    '还差 ' + (-current.balance) + ' 分钟。可将部分待办移到次日。' :
    '需要腾出时间时，可以把部分待办移到次日。';
  $('#adjust').disabled = !isDay(shift(selectedDay, 1));
  $('#mobile-adjust').disabled = $('#adjust').disabled;
  $('#urgent').disabled = $('#adjust').disabled;
}

function view(day) {
  if (!isDay(day)) return;
  selectedDay = day;
  render();
}

function refreshCalendar() {
  const current = localDay();
  if (today === current || document.querySelector('dialog[open]')) return;
  if (selectedDay === today) selectedDay = current;
  today = current;
  render();
}

function openEditor(task = null, rush = false) {
  editingId = task?.id ?? null;
  urgentEdit = rush;
  $('#editor-title').textContent = task ? '编辑事项' : rush ? '加入急事' : '添加事项';
  $('#editor-caption').textContent = dateFormat.format(dateOf(selectedDay)) +
    (rush ? ' · 保存后可挑选要延后的待办。' : '');
  $('#save-task').textContent = rush ? '保存并调整' : '保存事项';
  $('#delete').hidden = !task;
  $('#name').value = task?.name ?? '';
  $('#name').setCustomValidity('');
  $('#minutes').value = task?.minutes ?? 30;
  $('#importance').value = task?.importance ?? (rush ? 2 : 1);
  $('#must').checked = task?.must ?? rush;
  $('#editor').showModal();
  $('#name').focus();
}

function closeEditor() {
  $('#editor').close();
  if (editingId) document.getElementById('edit-' + editingId)?.focus({preventScroll:true});
}

function trimmedValue(input, message) {
  const value = input.value.trim();
  input.setCustomValidity(value ? '' : message);
  return input.reportValidity() ? value : '';
}

function picked() {
  return Array.from($('#choices').querySelectorAll('input:checked'), input => input.value);
}

function movePreview() {
  const ids = new Set(picked());
  const freed = sumMinutes(data.tasks.filter(task => ids.has(task.id)));
  const remaining = plan().balance + freed;
  $('#freed').textContent = '腾出 ' + freed + ' 分钟';
  $('#move-balance').textContent = '调整后' + (remaining < 0 ? '超出 ' : '余量 ') + Math.abs(remaining) + ' 分钟';
  $('.move-preview').classList.toggle('over', remaining < 0);
  $('#commit').disabled = ids.size === 0;
}

function openMove() {
  const to = shift(selectedDay, 1);
  if (!isDay(to)) return;
  $('#move-caption').textContent = '勾选事项后，将移到 ' + shortDateFormat.format(dateOf(to)) + '。';
  const choices = $('#choices');
  choices.replaceChildren();
  const candidates = data.tasks.filter(task => task.day === selectedDay && !task.done && !task.must).sort(scheduleOrder);
  for (const task of candidates) {
    const row = element(choices, 'label', '', 'choice');
    const input = element(row, 'input', '', 'square');
    input.type = 'checkbox';
    input.value = task.id;
    element(row, 'span', task.name, 'choice-name');
    if (task.demo) element(row, 'span', '演示', 'badge demo');
    element(row, 'span', task.minutes + ' 分钟', 'duration');
  }
  if (!candidates.length) element(choices, 'p', '当天没有可延后的待办。', 'empty');
  $('#reason-field').hidden = !candidates.length;
  $('#reason').disabled = !candidates.length;
  $('#reason').value = '';
  $('#reason').setCustomValidity('');
  movePreview();
  $('#move').showModal();
}

function exportBackup() {
  if (recoveryNeeded) {
    $('#file-status').textContent = '当前计划无法读取，请先恢复有效备份。';
    return;
  }
  const file = new Blob([JSON.stringify(data, null, 2)], {type:'application/json'});
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'rike-' + localDay() + '.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  $('#file-status').textContent = '备份已导出。';
}

function resetImport() {
  importAttempt++;
  incomingBackup = null;
  $('#restore').hidden = true;
  $('#import').value = '';
}

async function readImport(event) {
  const attempt = ++importAttempt;
  const file = event.target.files[0];
  incomingBackup = null;
  $('#restore').hidden = true;
  if (!file) return;
  $('#file-status').textContent = '正在校验备份…';
  try {
    if (file.size > 8 * 1024 * 1024) throw new Error('file too large');
    const imported = parseBackup(await file.text());
    if (attempt !== importAttempt) return;
    incomingBackup = imported;
    $('#file-status').textContent = '找到 ' + imported.tasks.length + ' 项事项、' + imported.moves.length +
      ' 条变动记录。确认后会替换此目录的全部计划。';
    $('#restore').hidden = false;
  } catch {
    if (attempt !== importAttempt) return;
    $('#file-status').textContent = '备份格式无效或文件过大，原计划已保留。';
  }
  event.target.value = '';
}

$('#budget').onchange = event => {
  const input = event.target;
  if (!input.validity.valid || !integer(input.valueAsNumber, 0, 1440)) {
    $('#budget-error').textContent = '请输入 0–1440 内的整数';
    input.setAttribute('aria-invalid','true');
    return;
  }
  const value = input.valueAsNumber;
  change(next => { next.budgets[selectedDay] = value; });
};
$('#budget').onkeydown = event => {
  if (event.key === 'Enter') event.target.blur();
};
$('#today').onclick = () => { refreshCalendar(); view(today); };
$('#tomorrow').onclick = () => { refreshCalendar(); view(shift(today, 1)); };
$('#prev').onclick = () => view(shift(selectedDay, -1));
$('#next').onclick = () => view(shift(selectedDay, 1));
$('#date-tabs').onkeydown = event => {
  const tabs = Array.from($('#date-tabs').querySelectorAll('[role=tab]:not([hidden])'));
  const index = tabs.indexOf(event.target);
  if (index < 0 || !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
  event.preventDefault();
  const next = {Home:0, End:tabs.length - 1, ArrowLeft:(index + tabs.length - 1) % tabs.length,
    ArrowRight:(index + 1) % tabs.length}[event.key];
  tabs[next].click();
  tabs[next].focus();
};

$('#add').onclick = () => openEditor();
$('#urgent').onclick = () => openEditor(null, true);
$('#task-form').onsubmit = event => {
  event.preventDefault();
  const name = trimmedValue($('#name'), '请输入事项名称。');
  if (!name) return;
  const metadata = {name, minutes:$('#minutes').valueAsNumber, importance:Number($('#importance').value), must:$('#must').checked};
  const saved = change(next => {
    if (editingId) Object.assign(next.tasks.find(task => task.id === editingId), metadata);
    else next.tasks.push({id:id(), day:selectedDay, ...metadata, demo:false, done:false, lastMove:null});
  });
  if (!saved) return;
  closeEditor();
  if (urgentEdit) openMove();
};
$('#delete').onclick = () => {
  if (!confirm('删除这项事项？此操作无法撤销。')) return;
  if (change(next => { next.tasks = next.tasks.filter(task => task.id !== editingId); })) {
    closeEditor();
    $('#add').focus({preventScroll:true});
  }
};
$('#clear-demo').onclick = () => {
  if (!confirm('清除所有日期的演示事项？你添加的事项会保留。')) return;
  if (change(next => {
    next.tasks = next.tasks.filter(task => !task.demo);
    next.moves = next.moves.map(move => ({...move, items:move.items.filter(item => !item.demo)}))
      .filter(move => move.items.length > 0);
  })) $('#add').focus({preventScroll:true});
};
$('#adjust').onclick = openMove;
$('#mobile-adjust').onclick = openMove;
$('#choices').onchange = movePreview;
$('#move-form').onsubmit = event => {
  event.preventDefault();
  const selected = new Set(picked());
  const reason = trimmedValue($('#reason'), '请填写变动原因。');
  if (!selected.size || !reason) return;
  const from = selectedDay;
  const to = shift(from, 1);
  const moveId = id();
  if (change(next => {
    const items = [];
    for (const task of next.tasks) {
      if (!selected.has(task.id)) continue;
      items.push({id:task.id, name:task.name, demo:task.demo});
      task.day = to;
      task.lastMove = moveId;
    }
    next.moves.push({id:moveId, from, to, reason, items, when:Date.now(), undone:false});
  })) $('#move').close();
};

$('#backup').onclick = () => { $('#file-status').textContent = ''; $('#files').showModal(); };
$('#export').onclick = exportBackup;
$('#import').onchange = readImport;
$('#files').addEventListener('close', resetImport);
$('#restore').onclick = () => {
  if (!incomingBackup) return;
  if (change(next => Object.assign(next, incomingBackup), true)) {
    resetImport();
    $('#file-status').textContent = '备份已恢复。';
    $('#import').focus();
  }
};
for (const selector of ['#name','#reason']) $(selector).oninput = event => event.target.setCustomValidity('');
document.querySelectorAll('[data-close]').forEach(control => {
  control.onclick = () => control.closest('dialog').close();
});

window.addEventListener('storage', event => {
  if (event.key === storageKey || event.key === null) {
    receiveStorage(event.newValue);
  }
});
window.addEventListener('focus', refreshCalendar);
document.addEventListener('visibilitychange', refreshCalendar);
setInterval(refreshCalendar, 30000);
loadData();
render();
