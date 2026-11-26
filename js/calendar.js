// Aba Calendário: grade mensal com pontinhos por categoria + painel lateral do dia
// selecionado (reaproveita a timeline e o formulário de tarefa de tasks.js).
import { pad, todayStr, dateOffset, tasksForDate } from './pure.js';
import { getTasks, getCompletionsSet, loadCompletionsForRange, subscribe } from './store.js';
import {
  renderTimeline, populateAnchorSelect, readAdvancedOptions,
  resetAdvancedOptions, addTask, advancedOptionsHtml, wireAdvancedOptions
} from './tasks.js';

const COMPLETIONS_WINDOW_DAYS = 120;

let calDate = new Date();
let selectedDay = null;

// Meses antigos (fora da janela viva de completions) já buscados — sem isso,
// renderCalendar() rodaria de novo a cada mudança em QUALQUER dado (não só ao navegar o
// mês), porque loadCompletionsForRange() termina chamando notify(); e isso disparava uma
// busca nova a cada vez, num loop sem fim enquanto esse mês estivesse na tela.
const loadedOldMonths = new Set();

// Se o mês sendo exibido termina antes da janela viva de completions (hoje - 120 dias),
// os "feito" de tarefas recorrentes nesse mês não estariam carregados — busca pontual
// (uma vez só por mês, não é um listener) e funde no índice em memória.
function ensureCompletionsLoadedFor(year, month){
  const monthKey = `${year}-${pad(month+1)}`;
  if(loadedOldMonths.has(monthKey)) return;
  const monthStart = `${monthKey}-01`;
  const nextMonthStart = month === 11
    ? `${year+1}-01-01`
    : `${year}-${pad(month+2)}-01`;
  const windowStart = dateOffset(COMPLETIONS_WINDOW_DAYS);
  if(nextMonthStart <= windowStart){
    loadedOldMonths.add(monthKey);
    loadCompletionsForRange(monthStart, nextMonthStart);
  }
}

function renderCalendar(){
  const y = calDate.getFullYear(), m = calDate.getMonth();
  document.getElementById('cal-label').textContent = calDate.toLocaleDateString('pt-BR', { month:'long', year:'numeric' });
  ensureCompletionsLoadedFor(y, m);

  const grid = document.getElementById('cal-grid');
  grid.innerHTML = '';
  ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'].forEach(w=>{
    const wd = document.createElement('div');
    wd.className = 'cal-weekday';
    wd.textContent = w;
    grid.appendChild(wd);
  });

  const firstDayOffset = new Date(y, m, 1).getDay();
  const daysInMonth = new Date(y, m+1, 0).getDate();
  const tStr = todayStr();
  const tasks = getTasks();
  const completions = getCompletionsSet();

  for(let i=0;i<firstDayOffset;i++){
    const empty = document.createElement('div');
    empty.className = 'cal-day empty';
    grid.appendChild(empty);
  }

  for(let d=1; d<=daysInMonth; d++){
    const key = `${y}-${pad(m+1)}-${pad(d)}`;
    const cell = document.createElement('div');
    let cls = 'cal-day';
    if(key === tStr) cls += ' today';
    if(key === selectedDay) cls += ' selected';
    cell.className = cls;

    const cats = [...new Set(tasksForDate(tasks, key, completions).map(t=>t.priority))];
    const order = ['alta','media','baixa','lembrete'];
    const dots = order.filter(c=>cats.includes(c)).map(c=>`<span class="dot dot-${c}"></span>`).join('');

    cell.innerHTML = `<span class="num">${d}</span><div class="dots">${dots}</div>`;
    cell.addEventListener('click', ()=>{
      selectedDay = key;
      renderCalendar();
      showDayDetail(key);
    });
    grid.appendChild(cell);
  }
}

function showDayDetail(dateStr){
  const panel = document.getElementById('cal-panel');
  const hint = document.getElementById('cal-hint');
  panel.classList.add('open');
  hint.style.display = 'none';
  const dObj = new Date(dateStr + 'T00:00:00');
  document.getElementById('cal-panel-title').textContent = dObj.toLocaleDateString('pt-BR', { weekday:'long', day:'2-digit', month:'long' });
  populateAnchorSelect('cal-new', dateStr, null);
  renderTimeline('cal-timeline', dateStr);
}

function closeDayDetail(){
  selectedDay = null;
  document.getElementById('cal-panel').classList.remove('open');
  document.getElementById('cal-hint').style.display = 'block';
  renderCalendar();
}

export function initCalendar(){
  document.getElementById('cal-panel-close').addEventListener('click', closeDayDetail);

  document.getElementById('cal-prev').addEventListener('click', ()=>{
    calDate = new Date(calDate.getFullYear(), calDate.getMonth()-1, 1);
    renderCalendar();
  });
  document.getElementById('cal-next').addEventListener('click', ()=>{
    calDate = new Date(calDate.getFullYear(), calDate.getMonth()+1, 1);
    renderCalendar();
  });

  document.getElementById('cal-add-task-btn').addEventListener('click', ()=>{
    if(!selectedDay) return;
    const time = document.getElementById('cal-new-time').value;
    const priority = document.getElementById('cal-new-priority').value;
    const textEl = document.getElementById('cal-new-text');
    const text = textEl.value.trim();
    addTask(selectedDay, time, priority, text, readAdvancedOptions('cal-new'));
    textEl.value = '';
    resetAdvancedOptions('cal-new');
  });
  document.getElementById('cal-new-text').addEventListener('keydown', e=>{
    if(e.key === 'Enter') document.getElementById('cal-add-task-btn').click();
  });

  const placeholder = document.getElementById('cal-new-adv-placeholder');
  placeholder.outerHTML = advancedOptionsHtml('cal-new');
  wireAdvancedOptions('cal-new');

  subscribe(()=>{
    renderCalendar();
    if(selectedDay) renderTimeline('cal-timeline', selectedDay);
  });
  renderCalendar();
}
