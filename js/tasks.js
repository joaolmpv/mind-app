// Aba Hoje: timeline do dia, formulário de nova tarefa (e seus dois modos especiais —
// classificar item da captura rápida / agendar próximo passo de meta), edição inline,
// recorrência/âncora, subtarefas, foco do dia. Calendário e Revisão reaproveitam boa
// parte disto (addTask, opções avançadas, renderTimeline) pelos próprios formulários.
import { uid, todayStr, tasksForDate, effectiveTime, createTask } from './pure.js';
import {
  getTask, getTasks, getTasksById, getCompletionsSet, getGoal,
  addTask as storeAddTask, updateTask, removeTask, setCompletionState, subscribe
} from './store.js';
import { escapeHtml, switchToHoje } from './ui.js';

const PRIORITIES = ['alta','media','baixa','lembrete'];

let editingTaskId = null;
let subtasksOpenId = null;
let firstStepTaskId = null;
let firstStepOccurrence = null;
let focusMode = localStorage.getItem('agenda-focus-mode');
focusMode = focusMode === null ? true : focusMode === 'on';
// { type: 'classify', taskId } | { type: 'goal-link', goalId }
let formMode = null;

function isRecurring(t){ return !!(t.frequency && t.frequency !== 'none'); }

function timeColumnHtml(t){
  const recurIcon = isRecurring(t) ? '<span class="recur-icon" title="Recorrente">↻</span>' : '';
  if(t.anchor_task_id){
    return `<span class="anchor-marker">→</span>${recurIcon}`;
  }
  return `${t.time}${recurIcon}`;
}

function anchorNoteHtml(t){
  if(!t.anchor_task_id) return '';
  const anchor = getTasksById().get(t.anchor_task_id);
  const label = anchor ? escapeHtml(anchor.text) : 'tarefa removida';
  return `<div class="anchor-note">depois de ${label}</div>`;
}

// ---- Opções avançadas (repetição / âncora / difícil) ----
// Bloco reaproveitado nos 4 formulários de tarefa (Hoje, Calendário, Revisão, edição
// inline). Gerado uma vez por formulário estático (via placeholder) ou a cada render
// no caso do formulário de edição inline, que é reconstruído a cada vez.
export function advancedOptionsHtml(prefix){
  const weekdayLabels = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
  return `
    <div class="adv-toggle-wrap"><a href="#" class="adv-toggle" data-prefix="${prefix}">mais opções</a></div>
    <div class="adv-options" id="${prefix}-adv" style="display:none;">
      <div class="adv-row">
        <label for="${prefix}-freq">Repetir</label>
        <select id="${prefix}-freq">
          <option value="none">Nunca</option>
          <option value="daily">Todo dia</option>
          <option value="weekly">Dias específicos</option>
        </select>
      </div>
      <div class="adv-row adv-days" id="${prefix}-days-row" style="display:none;">
        ${weekdayLabels.map((label,i)=>`<label class="day-check"><input type="checkbox" class="${prefix}-day" value="${i}">${label}</label>`).join('')}
      </div>
      <div class="adv-row">
        <label for="${prefix}-anchor">Ancorar em</label>
        <select id="${prefix}-anchor"><option value="">Nenhuma</option></select>
      </div>
      <div class="adv-row">
        <label class="dificil-check"><input type="checkbox" id="${prefix}-dificil"> Tarefa difícil</label>
      </div>
    </div>
  `;
}

export function wireAdvancedOptions(prefix){
  const toggle = document.querySelector(`.adv-toggle[data-prefix="${prefix}"]`);
  const panel = document.getElementById(`${prefix}-adv`);
  if(!toggle || !panel || toggle.dataset.wired) return;
  toggle.dataset.wired = '1';
  toggle.addEventListener('click', e=>{
    e.preventDefault();
    const open = panel.style.display !== 'none';
    panel.style.display = open ? 'none' : 'block';
    toggle.textContent = open ? 'mais opções' : 'menos opções';
  });
  document.getElementById(`${prefix}-freq`).addEventListener('change', e=>{
    document.getElementById(`${prefix}-days-row`).style.display = e.target.value === 'weekly' ? 'flex' : 'none';
  });
}

export function populateAnchorSelect(prefix, dateStr, excludeId){
  const sel = document.getElementById(`${prefix}-anchor`);
  if(!sel) return;
  const current = sel.value;
  sel.innerHTML = '<option value="">Nenhuma</option>';
  tasksForDate(getTasks(), dateStr || todayStr(), getCompletionsSet()).filter(t => t.id !== excludeId && !t.anchor_task_id).forEach(t=>{
    const opt = document.createElement('option');
    opt.value = t.id;
    opt.textContent = `${t.time} · ${t.text}`;
    sel.appendChild(opt);
  });
  if([...sel.options].some(o=>o.value===current)) sel.value = current;
}

export function readAdvancedOptions(prefix){
  const freq = document.getElementById(`${prefix}-freq`).value;
  const days = freq === 'weekly'
    ? Array.from(document.querySelectorAll(`.${prefix}-day:checked`)).map(el=>Number(el.value))
    : [];
  const anchorTaskId = document.getElementById(`${prefix}-anchor`).value || null;
  const dificil = document.getElementById(`${prefix}-dificil`).checked;
  return { frequency: freq, days, anchorTaskId, dificil };
}

export function resetAdvancedOptions(prefix){
  document.getElementById(`${prefix}-freq`).value = 'none';
  document.getElementById(`${prefix}-days-row`).style.display = 'none';
  document.querySelectorAll(`.${prefix}-day`).forEach(el=>{ el.checked = false; });
  document.getElementById(`${prefix}-anchor`).value = '';
  document.getElementById(`${prefix}-dificil`).checked = false;
  document.getElementById(`${prefix}-adv`).style.display = 'none';
  const toggle = document.querySelector(`.adv-toggle[data-prefix="${prefix}"]`);
  if(toggle) toggle.textContent = 'mais opções';
}

export function setAdvancedOptions(prefix, t){
  document.getElementById(`${prefix}-freq`).value = t.frequency || 'none';
  document.getElementById(`${prefix}-days-row`).style.display = (t.frequency === 'weekly') ? 'flex' : 'none';
  document.querySelectorAll(`.${prefix}-day`).forEach(el=>{ el.checked = (t.days||[]).includes(Number(el.value)); });
  document.getElementById(`${prefix}-anchor`).value = t.anchor_task_id || '';
  document.getElementById(`${prefix}-dificil`).checked = !!t.dificil;
}

// Painel de subtarefas embutido no card (checklist simples, até 5 itens).
function subtasksPanelHtml(t){
  const subtasks = t.subtasks || [];
  const rows = subtasks.map(s=>`
    <div class="subtask-row">
      <input type="checkbox" ${s.done?'checked':''} class="subtask-check" data-task-id="${t.id}" data-sub-id="${s.id}">
      <span class="subtask-txt ${s.done?'done':''}">${escapeHtml(s.text)}</span>
      <button class="subtask-del" data-task-id="${t.id}" data-sub-id="${s.id}" aria-label="Excluir passo">×</button>
    </div>
  `).join('');
  const canAddMore = subtasks.length < 5;
  return `
    <div class="subtasks-panel">
      ${rows || '<div class="empty-subtasks">Nenhum passo ainda.</div>'}
      ${canAddMore ? `
        <div class="subtask-add">
          <input type="text" class="subtask-input" data-task-id="${t.id}" placeholder="Novo passo..." aria-label="Novo passo">
          <button type="button" class="subtask-add-btn" data-task-id="${t.id}" aria-label="Adicionar passo">+</button>
        </div>
      ` : ''}
    </div>
  `;
}

// Markup de um task-card isolado, reaproveitado tanto na spine normal quanto no card de foco.
function taskCardMarkup(t){
  if(editingTaskId === t.id){
    return `
      <div class="task-card editing" data-id="${t.id}">
        <div class="task-edit-form">
          <input type="time" class="edit-time" value="${t.time}" aria-label="Horário">
          <select class="edit-priority" aria-label="Prioridade">
            ${PRIORITIES.map(p=>`<option value="${p}" ${p===t.priority?'selected':''}>${p.charAt(0).toUpperCase()+p.slice(1)}</option>`).join('')}
          </select>
          <input type="text" class="edit-text" value="${escapeHtml(t.text)}" aria-label="Descrição da tarefa">
          <button class="save-edit">Salvar</button>
          <button type="button" class="cancel cancel-edit">Cancelar</button>
          ${advancedOptionsHtml('edit')}
        </div>
      </div>
    `;
  }
  const subtasks = t.subtasks || [];
  const doneCount = subtasks.filter(s=>s.done).length;
  const showFirstStepBtn = t.dificil && subtasks.length > 0;
  return `
    <div class="task-card-wrap">
      <div class="task-card p-${t.priority} ${t.done?'done':''}" data-id="${t.id}" data-occurrence="${t._occurrence || t.date}">
        <input type="checkbox" ${t.done?'checked':''} class="task-check">
        <div class="task-body">
          <span class="txt">${escapeHtml(t.text)}</span>
          ${anchorNoteHtml(t)}
        </div>
        <span class="tag">${t.priority}</span>
        <button class="edit task-edit" aria-label="Editar tarefa">✎</button>
        <button class="del task-del" aria-label="Excluir tarefa">×</button>
      </div>
      <div class="task-extra">
        <button type="button" class="subtasks-toggle" data-id="${t.id}">${subtasks.length ? `Passos (${doneCount}/${subtasks.length})` : 'Quebrar em passos'}</button>
        ${showFirstStepBtn ? `<button type="button" class="first-step-btn" data-id="${t.id}" data-occurrence="${t._occurrence || t.date}">Só o primeiro passo</button>` : ''}
      </div>
      ${subtasksOpenId === t.id ? subtasksPanelHtml(t) : ''}
    </div>
  `;
}

function renderSpineInto(container, sortedTasks){
  const spine = document.createElement('div');
  spine.className = 'spine-line';
  container.appendChild(spine);
  sortedTasks.forEach(t=>{
    const slot = document.createElement('div');
    slot.className = 'slot';
    slot.innerHTML = `
      <div class="time">${timeColumnHtml(t)}</div>
      <div class="tick"></div>
      ${taskCardMarkup(t)}
    `;
    container.appendChild(slot);
  });
}

// Escolhe a tarefa em destaque no modo Foco: a próxima pendente por horário efetivo (ou,
// se todas as pendentes já passaram do horário atual, a mais recente entre as atrasadas).
function getFocusTask(dateStr){
  const tasks = getTasks();
  const tasksById = getTasksById();
  const completions = getCompletionsSet();
  const now = `${String(new Date().getHours()).padStart(2,'0')}:${String(new Date().getMinutes()).padStart(2,'0')}`;
  const undone = tasksForDate(tasks, dateStr, completions).filter(t => !t.done && t.time);
  if(undone.length === 0) return null;
  const byEffTime = (a,b)=> effectiveTime(tasksById,a).localeCompare(effectiveTime(tasksById,b));
  const upcoming = undone.filter(t => effectiveTime(tasksById,t) >= now).sort(byEffTime);
  if(upcoming.length) return upcoming[0];
  return [...undone].sort((a,b)=> effectiveTime(tasksById,b).localeCompare(effectiveTime(tasksById,a)))[0];
}

export function renderTimeline(containerId, dateStr){
  const wrap = document.getElementById(containerId);
  wrap.innerHTML = '';

  const isHojeFocusable = containerId === 'timeline' && dateStr === todayStr();
  const toggleWrap = document.getElementById('focus-toggle-wrap');
  if(toggleWrap){
    toggleWrap.style.display = isHojeFocusable ? 'block' : 'none';
    if(isHojeFocusable){
      document.getElementById('focus-toggle').textContent = focusMode ? 'ver dia completo' : 'voltar ao foco';
    }
  }
  if(containerId === 'timeline'){
    const isClassifyOrLink = formMode && (formMode.type === 'classify' || formMode.type === 'goal-link');
    const activeDate = isClassifyOrLink ? (document.getElementById('new-date').value || todayStr()) : todayStr();
    populateAnchorSelect('new', activeDate, formMode && formMode.type === 'classify' ? formMode.taskId : null);
  }

  const tasks = getTasks();
  const completions = getCompletionsSet();
  const tasksById = getTasksById();
  const dayTasks = tasksForDate(tasks, dateStr, completions);
  if(dayTasks.length === 0){
    wrap.innerHTML = '<div class="empty-slot">Nada anotado para este dia ainda.</div>';
    return;
  }
  const sorted = [...dayTasks].sort((a,b)=> effectiveTime(tasksById,a).localeCompare(effectiveTime(tasksById,b)));

  const focusTask = (isHojeFocusable && focusMode) ? getFocusTask(dateStr) : null;

  if(focusTask){
    const focusWrap = document.createElement('div');
    focusWrap.className = 'focus-card';
    focusWrap.innerHTML = `
      <div class="focus-label">Foco agora <span class="focus-time">${timeColumnHtml(focusTask)}</span></div>
      ${taskCardMarkup(focusTask)}
    `;
    wrap.appendChild(focusWrap);

    const rest = sorted.filter(t => t.id !== focusTask.id);
    if(rest.length){
      const restWrap = document.createElement('div');
      restWrap.className = 'timeline-rest';
      wrap.appendChild(restWrap);
      renderSpineInto(restWrap, rest);
    }
  }else{
    renderSpineInto(wrap, sorted);
  }

  wrap.querySelectorAll('.task-check').forEach(cb=>{
    cb.addEventListener('change', e=>{
      const card = e.target.closest('.task-card');
      const id = card.dataset.id;
      const occ = card.dataset.occurrence;
      const task = getTask(id);
      if(!task) return;
      if(isRecurring(task)) setCompletionState(id, occ, e.target.checked);
      else updateTask(id, { done: e.target.checked });
    });
  });
  wrap.querySelectorAll('.task-del').forEach(btn=>{
    btn.addEventListener('click', e=>{
      const id = e.target.closest('.task-card').dataset.id;
      removeTask(id);
    });
  });
  wrap.querySelectorAll('.task-edit').forEach(btn=>{
    btn.addEventListener('click', e=>{
      editingTaskId = e.target.closest('.task-card').dataset.id;
      renderTimeline(containerId, dateStr);
    });
  });
  wrap.querySelectorAll('.edit-text').forEach(inp=>{
    inp.addEventListener('keydown', e=>{
      if(e.key === 'Enter') e.target.closest('.task-card').querySelector('.save-edit').click();
      if(e.key === 'Escape') e.target.closest('.task-card').querySelector('.cancel-edit').click();
    });
  });
  wrap.querySelectorAll('.cancel-edit').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      editingTaskId = null;
      renderTimeline(containerId, dateStr);
    });
  });
  wrap.querySelectorAll('.save-edit').forEach(btn=>{
    btn.addEventListener('click', e=>{
      const card = e.target.closest('.task-card');
      const id = card.dataset.id;
      const task = getTask(id);
      const newTime = card.querySelector('.edit-time').value;
      const newText = card.querySelector('.edit-text').value.trim();
      const newPriority = card.querySelector('.edit-priority').value;
      if(task && newText && newTime){
        const adv = readAdvancedOptions('edit');
        updateTask(id, {
          time: newTime, text: newText, priority: newPriority,
          frequency: adv.frequency, days: adv.days,
          anchor_task_id: adv.anchorTaskId, dificil: adv.dificil
        });
      }
      editingTaskId = null;
      renderTimeline(containerId, dateStr);
    });
  });

  // Opções avançadas do formulário de edição inline: reconstruído a cada render, então
  // precisa ser religado e repopulado toda vez que a tarefa em edição está nesta timeline.
  if(editingTaskId && document.getElementById('edit-freq')){
    const et = getTask(editingTaskId);
    if(et){
      wireAdvancedOptions('edit');
      setAdvancedOptions('edit', et);
      populateAnchorSelect('edit', et.date, et.id);
    }
  }

  // ---- Quebra em passos ----
  wrap.querySelectorAll('.subtasks-toggle').forEach(btn=>{
    btn.addEventListener('click', e=>{
      const id = e.target.dataset.id;
      subtasksOpenId = subtasksOpenId === id ? null : id;
      renderTimeline(containerId, dateStr);
    });
  });
  wrap.querySelectorAll('.first-step-btn').forEach(btn=>{
    btn.addEventListener('click', e=>{
      openFirstStep(e.target.dataset.id, e.target.dataset.occurrence);
    });
  });
  wrap.querySelectorAll('.subtask-check').forEach(cb=>{
    cb.addEventListener('change', e=>{
      const { taskId, subId } = e.target.dataset;
      const task = getTask(taskId);
      const sub = task && (task.subtasks||[]).find(s=>s.id===subId);
      if(!sub) return;
      const newSubtasks = task.subtasks.map(s => s.id===subId ? { ...s, done: e.target.checked } : s);
      updateTask(taskId, { subtasks: newSubtasks });
      if(newSubtasks.length && newSubtasks.every(s=>s.done)){
        // marca concluída a ocorrência sendo vista (recorrente -> completions; não-recorrente -> done)
        if(isRecurring(task)) setCompletionState(taskId, dateStr, true);
        else updateTask(taskId, { done: true });
      }
    });
  });
  wrap.querySelectorAll('.subtask-del').forEach(btn=>{
    btn.addEventListener('click', e=>{
      const { taskId, subId } = e.target.dataset;
      const task = getTask(taskId);
      if(task){
        updateTask(taskId, { subtasks: (task.subtasks||[]).filter(s=>s.id!==subId) });
      }
    });
  });
  wrap.querySelectorAll('.subtask-add-btn').forEach(btn=>{
    btn.addEventListener('click', e=>{
      const taskId = e.target.dataset.taskId;
      const input = wrap.querySelector(`.subtask-input[data-task-id="${taskId}"]`);
      const text = input.value.trim();
      const task = getTask(taskId);
      if(!text || !task) return;
      const subtasks = task.subtasks || [];
      if(subtasks.length >= 5) return;
      updateTask(taskId, { subtasks: [...subtasks, { id: uid(), text, done:false }] });
    });
  });
  wrap.querySelectorAll('.subtask-input').forEach(inp=>{
    inp.addEventListener('keydown', e=>{
      if(e.key === 'Enter') wrap.querySelector(`.subtask-add-btn[data-task-id="${inp.dataset.taskId}"]`).click();
    });
  });
}

export function addTask(dateStr, time, priority, text, opts){
  if(!text || !time || !dateStr) return;
  opts = opts || {};
  const task = createTask({
    id: crypto.randomUUID(),
    date: dateStr, time, priority, text,
    goal_id: opts.goalId || null,
    frequency: opts.frequency || 'none',
    days: opts.days || [],
    anchor_task_id: opts.anchorTaskId || null,
    dificil: !!opts.dificil
  });
  storeAddTask(task);
}

// ---- Não classificado (captura rápida) + vínculo de meta: ambos reaproveitam o add-form
// da aba Hoje, alternando seu modo via `formMode` em vez de duplicar formulários.
function exitFormMode(){
  formMode = null;
  document.getElementById('new-date').style.display = 'none';
  document.getElementById('add-task-btn').textContent = 'Adicionar';
  document.getElementById('cancel-form-mode').style.display = 'none';
  document.getElementById('form-context').style.display = 'none';
  document.getElementById('form-context').textContent = '';
  document.getElementById('new-text').placeholder = 'O que precisa fazer?';
  resetAdvancedOptions('new');
}

export function startClassify(taskId){
  const t = getTask(taskId);
  if(!t) return;
  formMode = { type:'classify', taskId };
  document.getElementById('new-date').style.display = 'inline-block';
  document.getElementById('new-date').value = todayStr();
  document.getElementById('new-time').value = '08:00';
  document.getElementById('new-priority').value = 'media';
  document.getElementById('new-text').value = t.text;
  document.getElementById('add-task-btn').textContent = 'Salvar classificação';
  document.getElementById('cancel-form-mode').style.display = 'inline-block';
  const ctx = document.getElementById('form-context');
  ctx.textContent = 'Classificando item da captura rápida.';
  ctx.style.display = 'block';
  populateAnchorSelect('new', todayStr(), taskId);
  document.getElementById('new-text').focus();
}

export function startGoalLink(goalId){
  const goal = getGoal(goalId);
  formMode = { type:'goal-link', goalId };
  switchToHoje();
  document.getElementById('new-date').style.display = 'inline-block';
  document.getElementById('new-date').value = todayStr();
  document.getElementById('new-time').value = '08:00';
  document.getElementById('new-priority').value = 'media';
  document.getElementById('new-text').value = '';
  document.getElementById('new-text').placeholder = 'Próximo passo...';
  document.getElementById('add-task-btn').textContent = 'Salvar próximo passo';
  document.getElementById('cancel-form-mode').style.display = 'inline-block';
  const ctx = document.getElementById('form-context');
  ctx.textContent = goal ? `Agendando próximo passo para: "${goal.text}"` : 'Agendando próximo passo';
  ctx.style.display = 'block';
  populateAnchorSelect('new', todayStr(), null);
  document.getElementById('new-text').focus();
}

// ---- Só o primeiro passo ----
// Visão isolada: mostra só o próximo subtask não concluído, nada mais na tela, pra
// reduzir a carga de decisão. Fecha depois de marcar "Feito" (não encadeia pro próximo).
function openFirstStep(taskId, occurrence){
  const task = getTask(taskId);
  if(!task) return;
  const next = (task.subtasks||[]).find(s=>!s.done);
  if(!next) return;
  firstStepTaskId = taskId;
  firstStepOccurrence = occurrence || task.date;
  document.getElementById('first-step-text').textContent = next.text;
  document.getElementById('first-step-overlay').classList.add('open');
}

export function initTasks(){
  document.getElementById('cancel-form-mode').addEventListener('click', ()=>{
    exitFormMode();
  });

  document.getElementById('add-task-btn').addEventListener('click', ()=>{
    const time = document.getElementById('new-time').value;
    const priority = document.getElementById('new-priority').value;
    const textEl = document.getElementById('new-text');
    const text = textEl.value.trim();

    if(formMode && formMode.type === 'classify'){
      const dateVal = document.getElementById('new-date').value || todayStr();
      const t = getTask(formMode.taskId);
      if(t && text && time){
        const adv = readAdvancedOptions('new');
        updateTask(formMode.taskId, {
          date: dateVal, time, priority, text,
          frequency: adv.frequency, days: adv.days,
          anchor_task_id: adv.anchorTaskId, dificil: adv.dificil
        });
        exitFormMode();
      }
      return;
    }
    if(formMode && formMode.type === 'goal-link'){
      const dateVal = document.getElementById('new-date').value || todayStr();
      if(text && time){
        const adv = readAdvancedOptions('new');
        addTask(dateVal, time, priority, text, Object.assign({ goalId: formMode.goalId }, adv));
        exitFormMode();
      }
      return;
    }

    addTask(todayStr(), time, priority, text, readAdvancedOptions('new'));
    textEl.value = '';
    resetAdvancedOptions('new');
  });
  document.getElementById('new-text').addEventListener('keydown', e=>{
    if(e.key === 'Enter') document.getElementById('add-task-btn').click();
  });

  // ---- Foco do dia ----
  document.getElementById('focus-toggle').addEventListener('click', e=>{
    e.preventDefault();
    focusMode = !focusMode;
    localStorage.setItem('agenda-focus-mode', focusMode ? 'on' : 'off');
    renderTimeline('timeline', todayStr());
  });

  document.getElementById('first-step-done').addEventListener('click', ()=>{
    const task = getTask(firstStepTaskId);
    if(task){
      const next = (task.subtasks||[]).find(s=>!s.done);
      if(next){
        const newSubtasks = task.subtasks.map(s => s.id===next.id ? { ...s, done:true } : s);
        updateTask(firstStepTaskId, { subtasks: newSubtasks });
        if(newSubtasks.length && newSubtasks.every(s=>s.done)){
          if(isRecurring(task)) setCompletionState(firstStepTaskId, firstStepOccurrence, true);
          else updateTask(firstStepTaskId, { done: true });
        }
      }
    }
    document.getElementById('first-step-overlay').classList.remove('open');
    firstStepTaskId = null;
    firstStepOccurrence = null;
  });
  document.getElementById('first-step-close').addEventListener('click', ()=>{
    document.getElementById('first-step-overlay').classList.remove('open');
    firstStepTaskId = null;
  });
  document.addEventListener('keydown', e=>{
    if(e.key !== 'Escape') return;
    const firstStepOverlay = document.getElementById('first-step-overlay');
    if(firstStepOverlay.classList.contains('open')){
      firstStepOverlay.classList.remove('open');
      firstStepTaskId = null;
    }
  });

  // Injeta o bloco de opções avançadas (repetição/âncora/difícil) no formulário estático
  // da aba Hoje. Calendário e Revisão injetam o próprio, nos respectivos módulos.
  const placeholder = document.getElementById('new-adv-placeholder');
  placeholder.outerHTML = advancedOptionsHtml('new');
  wireAdvancedOptions('new');

  subscribe(()=> renderTimeline('timeline', todayStr()));
  renderTimeline('timeline', todayStr());
}
