'use strict';

const $ = id => document.getElementById(id);
const DAY_MS = 86400000;
const ranks = ['低', '中', '高'];
const directory = location.pathname.replace(/[^/]*$/, '');
const storageKey = 'riliang:v1:' + directory;
const dialog = $('dialog');

function localDay(date = new Date()) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, index) => String(part).padStart(index ? 2 : 4, '0')).join('-');
}

function nextDay(day) {
  return new Date(Date.parse(day) + DAY_MS).toISOString().slice(0, 10);
}

function dateLabel(day) {
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric', month: 'long', day: 'numeric', weekday: 'long', timeZone: 'UTC'
  }).format(new Date(day));
}

function seed(day) {
  const data = { version: 1, next: 1, budgets: { [day]: 300 }, tasks: [], adjustments: [], demoDay: day };
  const samples = [
    ['晨间同步', 30, 1, false], ['完善客户方案', 90, 2, true], ['提交项目周报', 45, 1, true],
    ['核对活动数据', 60, 2, false], ['整理访谈笔记', 45, 1, false], ['更新素材库', 60, 0, false]
  ];
  for (const [name, minutes, rank, must] of samples) {
    const id = data.next++;
    data.tasks.push({ id, name, minutes, rank, must, day, via: null,
      done: id === 1 ? { day, minutes } : null, demo: true });
  }
  return data;
}

const integer = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;
const string = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const boolean = value => typeof value === 'boolean';
function isDay(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    value >= '0001-01-01' && value <= '9999-12-30' &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
function record(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    keys.split(' ').length === Object.keys(value).length &&
    keys.split(' ').every(key => Object.hasOwn(value, key));
}

function valid(data) {
  if (!record(data, 'version next budgets tasks adjustments demoDay') || data.version !== 1 ||
      !integer(data.next, 1, Number.MAX_SAFE_INTEGER - 100000) ||
      !(data.demoDay === null || isDay(data.demoDay)) ||
      !data.budgets || typeof data.budgets !== 'object' || Array.isArray(data.budgets) ||
      !Array.isArray(data.tasks) || !Array.isArray(data.adjustments)) return false;
  const budgetPairs = Object.entries(data.budgets);
  if (!budgetPairs.every(([day, minutes]) => isDay(day) && integer(minutes, 0, 1440)) ||
      (data.demoDay !== null && data.budgets[data.demoDay] !== 300)) return false;
  const id = value => integer(value, 1, data.next - 1);
  const taken = new Set();
  const unique = value => {
    if (!id(value) || taken.has(value)) return false;
    taken.add(value);
    return true;
  };
  const moves = new Map();
  const inserted = new Set();
  let last = 0;
  for (const adj of data.adjustments) {
    if (!record(adj, 'id day urgent title reason moved undone') || !unique(adj.id) ||
        adj.id <= last || !isDay(adj.day) || adj.day === '9999-12-30' ||
        adj.urgent !== adj.id + 1 || !id(adj.urgent) || inserted.has(adj.urgent) ||
        !string(adj.title, 100) || !string(adj.reason, 500) || !boolean(adj.undone) ||
        !Array.isArray(adj.moved)) return false;
    last = adj.id;
    inserted.add(adj.urgent);
    const current = new Map();
    for (const move of adj.moved) {
      if (!record(move, 'id day via name') || !id(move.id) || move.id >= adj.id ||
          current.has(move.id) || move.day !== adj.day || !string(move.name, 100) ||
          !(move.via === null || (moves.get(move.via)?.items.has(move.id) &&
            moves.get(move.via).target === move.day))) return false;
      current.set(move.id, move);
    }
    moves.set(adj.id, { target: nextDay(adj.day), items: current, undone: adj.undone });
  }
  for (const adj of data.adjustments) {
    if (taken.has(adj.urgent) || adj.moved.some(move => taken.has(move.id))) return false;
  }
  for (const task of data.tasks) {
    if (!record(task, 'id name minutes rank must day via done demo') || !unique(task.id) ||
        !string(task.name, 100) || !integer(task.minutes, 1, 1440) ||
        !integer(task.rank, 0, 2) || !boolean(task.must) || !isDay(task.day) ||
        !boolean(task.demo) || (task.demo && inserted.has(task.id)) ||
        !(task.via === null || (moves.get(task.via)?.items.has(task.id) &&
          moves.get(task.via).target === task.day && !moves.get(task.via).undone)) ||
        !(task.done === null || (record(task.done, 'day minutes') && isDay(task.done.day) &&
          integer(task.done.minutes, 1, 1440)))) return false;
  }
  const taskIds = new Set(data.tasks.map(task => task.id));
  return data.adjustments.every(adj => adj.undone !== taskIds.has(adj.urgent));
}

let today = localDay();
let view = today;
let state;
let loadMessage = '';
try {
  const saved = localStorage.getItem(storageKey);
  state = saved === null ? seed(today) : JSON.parse(saved);
  if (!valid(state)) throw new Error('invalid');
  if (saved === null) localStorage.setItem(storageKey, JSON.stringify(state));
} catch {
  state = { version: 1, next: 1, budgets: {}, tasks: [], adjustments: [], demoDay: null };
  loadMessage = '无法读取或初始化本地数据，可通过备份恢复。';
}

const sum = items => items.reduce((total, item) => total + item.minutes, 0);
function plan(data, day) {
  const budget = data.budgets[day];
  const done = data.tasks.filter(task => task.done?.day === day).sort((a, b) => a.id - b.id);
  const pending = data.tasks.filter(task => task.day === day && !task.done)
    .sort((a, b) => Number(b.must) - Number(a.must) || b.rank - a.rank || a.id - b.id);
  const used = sum(done.map(task => task.done));
  const work = sum(pending);
  const remaining = budget === undefined ? null : budget - used;
  const fit = [], blocked = [], later = [];
  let room = remaining;
  for (const task of pending) {
    if (remaining === null) later.push(task);
    else if (task.minutes <= room) {
      fit.push(task);
      room -= task.minutes;
    } else (task.must ? blocked : later).push(task);
  }
  const mustMinutes = sum(pending.filter(task => task.must));
  return { budget, done, pending, used, work, remaining, fit, blocked, later,
    over: remaining === null ? null : Math.max(0, work - remaining),
    conflict: remaining !== null && mustMinutes > Math.max(0, remaining),
    mustGap: remaining === null ? 0 : Math.max(0, mustMinutes - Math.max(0, remaining)) };
}

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}
function button(label, action, className) {
  const node = element('button', className, label);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}
let noticeTimer;
function notify(message) {
  $('notice').textContent = message;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => { $('notice').textContent = ''; }, 4800);
}
function commit(change, message, onError = notify) {
  const draft = JSON.parse(JSON.stringify(state));
  change(draft);
  try {
    localStorage.setItem(storageKey, JSON.stringify(draft));
  } catch {
    onError('保存失败。浏览器无法写入本地数据，请检查剩余空间或存储设置。');
    return false;
  }
  state = draft;
  render();
  notify(message);
  return true;
}
function show(day) {
  view = day;
  render();
}
function renderMetrics(result) {
  const { remaining, used, over, budget, fit, work } = result;
  $('metrics').replaceChildren();
  for (const [label, value, className] of [
    ['剩余工时', remaining], ['已完成用时', used], ['预计超时', over, over > 0 ? 'over' : '']
  ]) {
    const metric = element('div', 'metric ' + (className || ''));
    metric.append(element('span', '', label), element('strong', '', value ?? '—'));
    if (value !== null) metric.append(element('small', '', '分钟'));
    $('metrics').append(metric);
  }
  $('meter').replaceChildren();
  $('legend').replaceChildren();
  if (budget === undefined) {
    $('legend').append(element('span', '', '设置可用工时后查看排程'));
    return;
  }
  const fitMinutes = sum(fit);
  const total = Math.max(1, used + work + Math.max(0, remaining - fitMinutes));
  for (const [style, label, value] of [
    ['used', '已用', used], ['fits', '排得下', fitMinutes],
    ['capacity', '未分配', Math.max(0, remaining - fitMinutes)],
    ['overflow', '待安排', work - fitMinutes]
  ]) {
    if (!value) continue;
    const part = element('i', style);
    part.style.width = (value / total * 100) + '%';
    $('meter').append(part);
    const key = element('span');
    key.append(element('i', style), document.createTextNode(label + ' ' + value + ' 分钟'));
    $('legend').append(key);
  }
  if (!$('legend').childElementCount) $('legend').append(element('span', '', '可用工时 0 分钟'));
}

function renderTasks(result) {
  $('tasks').replaceChildren();
  for (const [label, style, items] of [
    ['必做待处理', 'conflict', result.blocked], ['工时内可安排', '', result.fit],
    [result.budget === undefined ? '待安排' : '工时外待安排', 'later', result.later],
    ['已完成', 'done', result.done]
  ]) {
    if (!items.length) continue;
    const group = element('section', 'group');
    const heading = element('h3', 'group-title ' + style, label);
    heading.append(element('small', '', items.length + ' 项 · ' + sum(items.map(task => task.done || task)) + ' 分钟'));
    group.append(heading);
    for (const task of items) {
      const row = element('div', 'task' + (task.done ? ' done' : ''));
      const future = view > today;
      const status = task.done ? '重新打开' : '标为完成';
      const check = button('', () => commit(draft => {
        const item = draft.tasks.find(target => target.id === task.id);
        if (item.done) item.done = null;
        else item.done = { day: view, minutes: item.minutes };
      }, task.done ? '事项已重新打开' + (task.day === view ? '' : ' · ' + task.day)
        : '已记入 ' + task.minutes + ' 分钟'), 'check');
      check.append(element('span', '', task.done ? '✓' : ''));
      check.setAttribute('aria-label', status + ' · ' + task.name);
      check.title = future && !task.done ? '到计划日后可标为完成' : status;
      check.disabled = future && !task.done;
      const description = element('div');
      const meta = element('div', 'task-meta');
      if (task.must) meta.append(element('span', 'tag must', '必做'));
      meta.append(element('span', 'tag', ranks[task.rank] + '重要'));
      if (task.demo) meta.append(element('span', '', '演示'));
      if (task.done && task.day !== task.done.day) {
        meta.append(element('span', '', '原计划 ' + task.day.slice(5)));
      }
      if (task.via !== null && !task.done) {
        const origin = state.adjustments.find(adj => adj.id === task.via);
        const label = element('span', '', '从 ' + origin.day.slice(5) + ' 延期');
        label.title = origin.reason;
        meta.append(label);
      }
      description.append(element('div', 'task-name', task.name), meta);
      const duration = element('span', 'minutes', (task.done?.minutes ?? task.minutes) + ' ');
      duration.append(element('small', '', '分钟'));
      row.append(check, description, duration, button('编辑', () => editTask(task), 'edit'));
      group.append(row);
    }
    $('tasks').append(group);
  }
  if (!$('tasks').childElementCount) {
    $('tasks').append(element('p', 'empty', '这一天还没有事项。用「新增事项」开始安排。'));
  }
}

function undo(id) {
  const action = state.adjustments.find(entry => entry.id === id);
  if (!action || action.undone) return;
  if (state.tasks.find(task => task.id === action.urgent)?.done &&
      !confirm('紧急事项已完成。撤销会移除该事项及其完成用时，是否继续？')) return;
  commit(draft => {
    draft.tasks = draft.tasks.filter(task => task.id !== action.urgent);
    draft.adjustments.find(entry => entry.id === id).undone = true;
    for (const move of action.moved) {
      const task = draft.tasks.find(item => item.id === move.id);
      if (task?.via !== id) continue;
      let previous = move;
      while (previous.via !== null) {
        const earlier = draft.adjustments.find(entry => entry.id === previous.via);
        if (!earlier.undone) break;
        previous = earlier.moved.find(item => item.id === move.id);
      }
      task.day = previous.day;
      task.via = previous.via;
    }
  }, '已撤销「' + action.title + '」的调整');
}
function renderHistory() {
  const history = $('history');
  history.replaceChildren();
  const entries = state.adjustments.filter(adj => adj.day === view || nextDay(adj.day) === view).reverse();
  if (!entries.length) history.append(element('p', '', '这一天还没有紧急调整。'));
  for (const adj of entries) {
    const row = element('div', 'history-row');
    row.append(element('strong', '', adj.title),
      element('p', '', adj.day.slice(5) + ' · ' + (adj.undone ? '已撤销' : '已插单') +
      ' · ' + adj.moved.length + ' 项延期'),
      element('p', '', adj.reason));
    if (adj.moved.length) row.append(element('p', '', '延期事项：' + adj.moved.map(move => move.name).join('、')));
    if (!adj.undone) row.append(button('撤销调整', () => undo(adj.id)));
    history.append(row);
  }
}

function render() {
  const tomorrow = nextDay(today);
  const label = view === today ? '今日计划' : view === tomorrow ? '明日计划' : '当日计划';
  $('day-title').textContent = label;
  $('date-label').textContent = dateLabel(view);
  $('today').setAttribute('aria-current', String(view === today));
  $('tomorrow').setAttribute('aria-current', String(view === tomorrow));
  $('date').value = view;
  $('urgent').hidden = view !== today;
  const result = plan(state, view);
  $('budget').textContent = result.budget === undefined ? '设置可用工时' : '可用 ' + result.budget + ' 分钟 · 修改';
  $('list-caption').textContent = result.pending.length + ' 项待做 · 预计 ' + result.work + ' 分钟';
  $('alerts').replaceChildren();
  if (result.conflict) $('alerts').append(element('div', 'alert', '必做冲突 · 当前工时还差 ' + result.mustGap + ' 分钟才能覆盖全部必做事项。'));
  const past = state.tasks.filter(task => !task.done && task.day < today);
  if (view === today && past.length) {
    const days = [...new Set(past.map(task => task.day))].sort();
    const alert = element('div', 'alert past', past.length + ' 项历史事项待处理，仍在原计划日。');
    if (days.length === 1) {
      alert.append(button('查看 ' + days[0].slice(5) + ' 的计划', () => show(days[0])));
    } else {
      const picker = element('select', 'past-picker');
      picker.setAttribute('aria-label', '选择有积压事项的日期');
      picker.append(new Option('查看积压日期', ''));
      for (const day of days) picker.append(new Option(day, day));
      picker.addEventListener('change', () => { if (picker.value) show(picker.value); });
      alert.append(picker);
    }
    $('alerts').append(alert);
  }
  renderMetrics(result);
  renderTasks(result);
  renderHistory();
  const demo = $('demo');
  demo.hidden = !state.tasks.some(task => task.demo) && state.demoDay === null;
  demo.replaceChildren();
  if (!demo.hidden) demo.append(element('strong', '', '演示计划'),
    element('p', '', '带「演示」标记的事项可一次清理。'),
    button('清理演示', () => {
      if (!confirm('清理演示事项和演示工时？你新增的事项和手动设置的工时会保留。')) return;
      commit(draft => {
        draft.tasks = draft.tasks.filter(task => !task.demo);
        if (draft.demoDay !== null) delete draft.budgets[draft.demoDay];
        draft.demoDay = null;
      }, '演示计划已清理');
    }));
}

function open(title, content) {
  $('dialog-title').textContent = title;
  $('dialog-body').replaceChildren(content);
  if (!dialog.open) dialog.showModal();
}

function formFor(label, fields, onSubmit) {
  const form = element('form', 'form');
  form.innerHTML = fields;
  const error = element('p', 'error');
  error.setAttribute('role', 'alert');
  const actions = element('div', 'dialog-actions');
  const submit = element('button', 'primary', label);
  actions.append(button('取消', () => dialog.close()), submit);
  form.append(error, actions);
  form.addEventListener('submit', event => {
    event.preventDefault();
    error.textContent = '';
    if (onSubmit(form, message => { error.textContent = message; })) dialog.close();
  });
  return { form, actions };
}

const taskFields = `
  <label class="field">事项名称<input id="name" name="title" maxlength="100" required placeholder="例如：发送报价单" autofocus></label>
  <div class="pair">
    <label class="field">预计分钟<input id="minutes" name="minutes" type="number" inputmode="numeric" min="1" max="1440" required value="30"></label>
    <label class="field">重要程度<select id="rank" name="rank"><option value="2">高</option><option value="1" selected>中</option><option value="0">低</option></select></label>
  </div>
  <label class="checkbox"><input id="must" name="must" type="checkbox">在计划日必须完成</label>`;

function fieldsOf(form) {
  const data = new FormData(form);
  return { name: data.get('title').trim(), minutes: Number(data.get('minutes')),
    rank: Number(data.get('rank')), must: data.has('must') };
}

function editTask(task) {
  const day = view;
  const fields = taskFields + (task?.done ? '<p class="hint">已完成用时按完成时的预计分钟保留。</p>' : '');
  const { form, actions } = formFor('保存事项', fields, (current, error) => {
    const values = fieldsOf(current);
    if (!values.name) return error('请输入事项名称。');
    return commit(draft => {
      if (task) Object.assign(draft.tasks.find(item => item.id === task.id), values);
      else draft.tasks.push({ ...values, id: draft.next++, day, via: null, done: null, demo: false });
    }, task ? '事项已更新，工时已重算' : '事项已加入计划', error);
  });
  if (task) {
    form.elements.title.value = task.name;
    form.elements.minutes.value = task.minutes;
    form.elements.rank.value = task.rank;
    form.elements.must.checked = task.must;
    if (!task.done && day < today) {
      actions.prepend(button('移到今天', () => {
        if (!form.reportValidity()) return;
        const values = fieldsOf(form);
        if (!values.name) {
          form.querySelector('.error').textContent = '请输入事项名称。';
          return;
        }
        const moved = commit(draft => {
          const item = draft.tasks.find(entry => entry.id === task.id);
          Object.assign(item, values, { day: today, via: null });
        }, '事项已移到今天');
        if (moved) { dialog.close(); show(today); }
      }));
    }
  }
  open(task ? '编辑事项' : '新增事项', form);
}

function editBudget() {
  const day = view;
  const { form } = formFor('保存工时', `
    <label class="field">可用分钟<input id="available" name="available" type="number" inputmode="numeric" min="0" max="1440" required autofocus></label>
    <p class="hint">填写这一天实际能用于工作的总分钟数，包含已经完成的工作。</p>`,
  (current, error) => commit(draft => {
    draft.budgets[day] = Number(current.elements.available.value);
    if (draft.demoDay === day) draft.demoDay = null;
  }, '可用工时已更新', error));
  form.elements.available.value = state.budgets[day] ?? '';
  open('设置可用工时', form);
}

function adjust() {
  const day = today;
  const tomorrow = nextDay(day);
  const baseline = plan(state, day);
  const { form } = formFor('保存调整', taskFields + `
    <div class="field">延期到明天 <div class="choices" id="choices"></div></div>
    <label class="field">变动原因<textarea id="reason" name="reason" rows="2" maxlength="500" required placeholder="例如：客户当天需要确认报价"></textarea></label>
    <p class="preview" id="impact" aria-live="polite"></p>`, (current, error) => {
    if (day !== today) return error('日期已更新，请关闭后重新打开紧急调整。');
    const values = fieldsOf(current);
    const reason = current.elements.reason.value.trim();
    if (!values.name || !reason) return error('请填写事项名称和变动原因。');
    const selected = selectedIds();
    const moved = baseline.pending.filter(task => selected.has(task.id))
      .map(task => ({ id: task.id, day: task.day, via: task.via, name: task.name }));
    return commit(draft => {
      const id = draft.next++;
      const urgent = draft.next++;
      draft.tasks.push({ ...values, id: urgent, day, via: null, done: null, demo: false });
      for (const task of draft.tasks) {
        if (selected.has(task.id)) Object.assign(task, { day: tomorrow, via: id });
      }
      draft.adjustments.push({ id, day, urgent, title: values.name, reason, moved, undone: false });
    }, moved.length ? '紧急事项已加入，' + moved.length + ' 项已移到明天' : '紧急事项已加入今天', error);
  });
  form.elements.rank.value = '2';
  form.elements.must.checked = true;
  const choices = form.querySelector('#choices');
  for (const task of baseline.pending) {
    const label = element('label', 'checkbox');
    const checkbox = element('input');
    checkbox.type = 'checkbox';
    checkbox.name = 'defer';
    checkbox.value = task.id;
    label.append(checkbox, element('span', '', task.name + ' · ' + task.minutes +
      ' 分钟' + (task.must ? ' · 必做' : '')));
    choices.append(label);
  }
  if (!baseline.pending.length) choices.append(element('p', 'hint', '今天没有可延期的事项。'));
  function selectedIds() {
    return new Set(new FormData(form).getAll('defer').map(Number));
  }
  function preview() {
    const selected = selectedIds();
    const values = fieldsOf(form);
    const deferred = baseline.pending.filter(task => selected.has(task.id));
    const data = { ...state, tasks: state.tasks.filter(task => !selected.has(task.id)) };
    if (integer(values.minutes, 1, 1440)) data.tasks.push({ ...values, id: state.next, day, done: null });
    const result = plan(data, day);
    const change = result.over === null ? '今日尚未设置可用工时' :
      '今日预计超时：' + baseline.over + ' → ' + result.over + ' 分钟';
    form.querySelector('#impact').textContent = change + ' · 明日增加 ' + sum(deferred) +
      ' 分钟' + (result.conflict ? ' · 有必做冲突' : '');
  }
  form.addEventListener('input', preview);
  preview();
  open('紧急调整', form);
}

function backup() {
  const content = element('div', 'form');
  const actions = element('div', 'dialog-actions');
  const file = element('input');
  file.id = 'backup-file';
  file.type = 'file';
  file.accept = '.json,application/json';
  const label = element('label', 'field', '选择要恢复的 JSON 备份');
  label.append(file);
  const message = element('p', 'error');
  message.setAttribute('role', 'alert');
  const exportButton = button('导出 JSON', () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' }));
    const link = element('a');
    link.href = url;
    link.download = 'riliang-' + today + '.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    notify('已生成 JSON 备份');
  });
  file.addEventListener('change', async () => {
    message.textContent = '';
    const selected = file.files[0];
    file.value = '';
    if (!selected) return;
    let incoming;
    try {
      incoming = JSON.parse(await selected.text());
      if (!valid(incoming)) throw new Error('invalid');
    } catch {
      message.textContent = '读不到有效的日量备份。请选择由日量导出的完整 JSON 文件。';
      return;
    }
    if (!dialog.open || !dialog.contains(content)) return;
    if (!confirm('备份含 ' + incoming.tasks.length + ' 项事项。确认替换当前浏览器内的全部日量数据？')) return;
    if (commit(draft => Object.assign(draft, incoming), '备份已恢复',
      text => { message.textContent = text; })) dialog.close();
  });
  actions.append(exportButton);
  content.append(element('p', 'hint', '将工时、事项和调整记录保存为备份。恢复会替换此处的计划，文件只在本机读取。'),
    label, message, actions);
  open('数据备份', content);
}

$('close').onclick = () => dialog.close();
$('today').onclick = () => show(today);
$('tomorrow').onclick = () => show(nextDay(today));
$('date').min = '0001-01-01';
$('date').max = '9999-12-30';
$('date').onchange = event => {
  if (isDay(event.target.value)) show(event.target.value);
  else event.target.value = view;
};
$('budget').onclick = editBudget;
$('add').onclick = () => editTask();
$('urgent').onclick = adjust;
$('backup').onclick = backup;
function updateDay() {
  const current = localDay();
  if (current === today) return;
  const followedToday = view === today;
  today = current;
  if (followedToday) {
    if (dialog.open) dialog.close();
    view = today;
  }
  render();
}
setInterval(updateDay, 1000);
document.addEventListener('visibilitychange', updateDay);
window.addEventListener('focus', updateDay);
render();
if (loadMessage) notify(loadMessage);
