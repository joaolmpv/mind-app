// Aba Revisão: resumo da semana por categoria, metas sem próximo passo e o formulário
// "Planejar a semana". Reaproveita weekStatsByPriority (constância) e
// nextStepFor/startGoalLink/addTask (metas/tarefas) — nada de cálculo novo aqui, só outra
// vitrine pros mesmos dados.
import { todayStr, dateOffset, weekStatsByPriority, nextStepFor } from './pure.js';
import { getTasks, getCompletionsSet, getGoalsByHorizon, getTasksByGoalIndex, subscribe } from './store.js';
import { escapeHtml } from './ui.js';
import {
  addTask, readAdvancedOptions, resetAdvancedOptions,
  populateAnchorSelect, startGoalLink, advancedOptionsHtml, wireAdvancedOptions
} from './tasks.js';

function renderReview(){
  const tasks = getTasks();
  const stats = weekStatsByPriority(tasks, getCompletionsSet());
  const statsEl = document.getElementById('review-week-stats');
  statsEl.innerHTML = ['alta','media','baixa'].map(p=>{
    const s = stats[p];
    return `<div class="review-stat-row"><span class="review-stat-label">${p}</span><span class="review-stat-value">${s.done}/${s.total}</span></div>`;
  }).join('');

  const tasksByGoal = getTasksByGoalIndex();
  const goalsEl = document.getElementById('review-goals-list');
  const labels = { longo:'Longo Prazo', medio:'Médio Prazo', curto:'Curto Prazo' };
  let rows = '';
  ['longo','medio','curto'].forEach(key=>{
    getGoalsByHorizon(key).filter(g=>!g.done && !nextStepFor(tasksByGoal, g.id)).forEach(g=>{
      rows += `
        <div class="review-goal-row">
          <span class="review-goal-col-label">${labels[key]}</span>
          <span class="txt">${escapeHtml(g.text)}</span>
          <button class="goal-schedule-btn" data-id="${g.id}">+ Agendar próximo passo</button>
        </div>
      `;
    });
  });
  goalsEl.innerHTML = rows || '<div class="empty-goal">Todas as metas têm um próximo passo definido.</div>';
  goalsEl.querySelectorAll('.goal-schedule-btn').forEach(btn=>{
    btn.addEventListener('click', e=>{
      startGoalLink(e.target.dataset.id);
    });
  });

  populateAnchorSelect('review-new', document.getElementById('review-new-date').value || todayStr(), null);
}

export function initReview(){
  document.getElementById('review-new-date').addEventListener('change', e=>{
    populateAnchorSelect('review-new', e.target.value || todayStr(), null);
  });
  document.getElementById('review-add-task-btn').addEventListener('click', ()=>{
    const dateVal = document.getElementById('review-new-date').value;
    const time = document.getElementById('review-new-time').value;
    const priority = document.getElementById('review-new-priority').value;
    const textEl = document.getElementById('review-new-text');
    const text = textEl.value.trim();
    if(!dateVal) return;
    addTask(dateVal, time, priority, text, readAdvancedOptions('review-new'));
    textEl.value = '';
    resetAdvancedOptions('review-new');
  });
  document.getElementById('review-new-text').addEventListener('keydown', e=>{
    if(e.key === 'Enter') document.getElementById('review-add-task-btn').click();
  });

  const placeholder = document.getElementById('review-new-adv-placeholder');
  placeholder.outerHTML = advancedOptionsHtml('review-new');
  wireAdvancedOptions('review-new');
  document.getElementById('review-new-date').value = dateOffset(-7);

  subscribe(renderReview);
  renderReview();
}
