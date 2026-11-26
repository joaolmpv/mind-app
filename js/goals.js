// Aba Metas: as 3 colunas (longo/médio/curto prazo), cada meta com indicador de próximo
// passo e subida automática de metas "esquecidas" (sem próximo passo há mais de 7 dias).
import { nextStepFor, needsBoost, formatDateShort } from './pure.js';
import { getGoalsByHorizon, getTasksByGoalIndex, addGoal, updateGoal, removeGoal, subscribe } from './store.js';
import { escapeHtml } from './ui.js';
import { startGoalLink } from './tasks.js';

let editingGoalId = null;

function renderGoals(){
  const tasksByGoal = getTasksByGoalIndex();
  ['longo','medio','curto'].forEach(key=>{
    const el = document.getElementById('goals-'+key);
    const list = getGoalsByHorizon(key);
    el.innerHTML = '';
    if(list.length === 0){
      el.innerHTML = '<div class="empty-goal">Nenhuma meta ainda.</div>';
      return;
    }
    // Reordenação silenciosa (só na exibição, não mexe na ordem salva): metas sem
    // próximo passo há mais de 7 dias sobem para o topo. Sort estável preserva o
    // resto da ordem original dentro de cada grupo.
    const displayList = list.slice().sort((a,b)=> (needsBoost(tasksByGoal,b)?1:0) - (needsBoost(tasksByGoal,a)?1:0));

    displayList.forEach(g=>{
      const item = document.createElement('div');
      const isEditing = editingGoalId === g.id;
      if(isEditing){
        item.className = 'goal-item editing';
        item.innerHTML = `
          <div class="goal-edit-form">
            <input type="text" class="edit-goal-text" value="${escapeHtml(g.text)}" data-id="${g.id}" aria-label="Texto da meta">
            <button class="save-goal-edit" data-id="${g.id}">Salvar</button>
            <button type="button" class="cancel cancel-goal-edit">Cancelar</button>
          </div>
        `;
      }else{
        const next = nextStepFor(tasksByGoal, g.id);
        const nextLabel = next ? `Próximo: ${formatDateShort(next.date)}` : 'Sem próximo passo';
        item.className = 'goal-item' + (g.done ? ' done':'');
        item.innerHTML = `
          <input type="checkbox" ${g.done?'checked':''} data-id="${g.id}" class="goal-check">
          <div class="goal-body">
            <span class="txt">${escapeHtml(g.text)}</span>
            <div class="goal-meta">
              <span class="goal-next">${nextLabel}</span>
              <button class="goal-schedule-btn" data-id="${g.id}">+ Agendar próximo passo</button>
            </div>
          </div>
          <button class="edit goal-edit" data-id="${g.id}" aria-label="Editar meta">✎</button>
          <button class="del goal-del" data-id="${g.id}" aria-label="Excluir meta">×</button>
        `;
      }
      el.appendChild(item);
    });
  });

  document.querySelectorAll('.goal-check').forEach(cb=>{
    cb.addEventListener('change', e=>{
      updateGoal(e.target.dataset.id, { done: e.target.checked });
    });
  });
  document.querySelectorAll('.goal-del').forEach(btn=>{
    btn.addEventListener('click', e=>{
      removeGoal(e.target.dataset.id);
    });
  });
  document.querySelectorAll('.goal-edit').forEach(btn=>{
    btn.addEventListener('click', e=>{
      editingGoalId = e.target.dataset.id;
      renderGoals();
    });
  });
  document.querySelectorAll('.goal-schedule-btn').forEach(btn=>{
    btn.addEventListener('click', e=>{
      startGoalLink(e.target.dataset.id);
    });
  });
  document.querySelectorAll('.edit-goal-text').forEach(inp=>{
    inp.addEventListener('keydown', e=>{
      if(e.key === 'Enter') e.target.closest('.goal-edit-form').querySelector('.save-goal-edit').click();
      if(e.key === 'Escape') e.target.closest('.goal-edit-form').querySelector('.cancel-goal-edit').click();
    });
  });
  document.querySelectorAll('.cancel-goal-edit').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      editingGoalId = null;
      renderGoals();
    });
  });
  document.querySelectorAll('.save-goal-edit').forEach(btn=>{
    btn.addEventListener('click', e=>{
      const id = e.target.dataset.id;
      const input = document.querySelector(`.edit-goal-text[data-id="${id}"]`);
      const newText = input.value.trim();
      if(newText) updateGoal(id, { text: newText });
      editingGoalId = null;
      renderGoals();
    });
  });
}

export function initGoals(){
  document.querySelectorAll('[data-list]').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      const horizon = btn.dataset.list;
      const input = document.getElementById('input-'+horizon);
      const text = input.value.trim();
      if(!text) return;
      addGoal({ id: crypto.randomUUID(), horizon, text, done:false, created: Date.now() });
      input.value = '';
    });
  });
  document.querySelectorAll('.goal-add input').forEach(inp=>{
    inp.addEventListener('keydown', e=>{
      if(e.key === 'Enter'){
        const key = inp.id.replace('input-','');
        document.querySelector(`[data-list="${key}"]`).click();
      }
    });
  });

  subscribe(renderGoals);
  renderGoals();
}
