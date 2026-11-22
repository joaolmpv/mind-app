// Aba Metas: as 3 colunas (longo/médio/curto prazo), cada meta com indicador de próximo
// passo e subida automática de metas "esquecidas" (sem próximo passo há mais de 7 dias).
import { uid, nextStepFor, needsBoost, formatDateShort } from './pure.js';
import { getData, save, subscribe } from './store.js';
import { escapeHtml } from './ui.js';
import { startGoalLink } from './tasks.js';
import { pruneLinksReferencing } from './connections.js';

let editingGoal = null; // { key, id }

function renderGoals(){
  const tasks = getData().tasks;
  ['longo','medio','curto'].forEach(key=>{
    const el = document.getElementById('goals-'+key);
    const list = getData().goals[key];
    el.innerHTML = '';
    if(list.length === 0){
      el.innerHTML = '<div class="empty-goal">Nenhuma meta ainda.</div>';
      return;
    }
    // Reordenação silenciosa (só na exibição, não mexe na ordem salva): metas sem
    // próximo passo há mais de 7 dias sobem para o topo. Sort estável preserva o
    // resto da ordem original dentro de cada grupo.
    const displayList = list.slice().sort((a,b)=> (needsBoost(tasks,b)?1:0) - (needsBoost(tasks,a)?1:0));

    displayList.forEach(g=>{
      const item = document.createElement('div');
      const isEditing = editingGoal && editingGoal.key === key && editingGoal.id === g.id;
      if(isEditing){
        item.className = 'goal-item editing';
        item.innerHTML = `
          <div class="goal-edit-form">
            <input type="text" class="edit-goal-text" value="${escapeHtml(g.text)}" data-id="${g.id}" data-key="${key}" aria-label="Texto da meta">
            <button class="save-goal-edit" data-id="${g.id}" data-key="${key}">Salvar</button>
            <button type="button" class="cancel cancel-goal-edit">Cancelar</button>
          </div>
        `;
      }else{
        const next = nextStepFor(tasks, g.id);
        const nextLabel = next ? `Próximo: ${formatDateShort(next.date)}` : 'Sem próximo passo';
        item.className = 'goal-item' + (g.done ? ' done':'');
        item.innerHTML = `
          <input type="checkbox" ${g.done?'checked':''} data-id="${g.id}" data-key="${key}" class="goal-check">
          <div class="goal-body">
            <span class="txt">${escapeHtml(g.text)}</span>
            <div class="goal-meta">
              <span class="goal-next">${nextLabel}</span>
              <button class="goal-schedule-btn" data-id="${g.id}" data-key="${key}">+ Agendar próximo passo</button>
            </div>
          </div>
          <button class="edit goal-edit" data-id="${g.id}" data-key="${key}" aria-label="Editar meta">✎</button>
          <button class="del goal-del" data-id="${g.id}" data-key="${key}" aria-label="Excluir meta">×</button>
        `;
      }
      el.appendChild(item);
    });
  });

  document.querySelectorAll('.goal-check').forEach(cb=>{
    cb.addEventListener('change', e=>{
      const { id, key } = e.target.dataset;
      const g = getData().goals[key].find(x=>x.id===id);
      if(g){ g.done = e.target.checked; save(); }
    });
  });
  document.querySelectorAll('.goal-del').forEach(btn=>{
    btn.addEventListener('click', e=>{
      const { id, key } = e.target.dataset;
      getData().goals[key] = getData().goals[key].filter(x=>x.id!==id);
      pruneLinksReferencing('meta', id);
      save();
    });
  });
  document.querySelectorAll('.goal-edit').forEach(btn=>{
    btn.addEventListener('click', e=>{
      const { id, key } = e.target.dataset;
      editingGoal = { key, id };
      renderGoals();
    });
  });
  document.querySelectorAll('.goal-schedule-btn').forEach(btn=>{
    btn.addEventListener('click', e=>{
      const { id, key } = e.target.dataset;
      startGoalLink(id, key);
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
      editingGoal = null;
      renderGoals();
    });
  });
  document.querySelectorAll('.save-goal-edit').forEach(btn=>{
    btn.addEventListener('click', e=>{
      const { id, key } = e.target.dataset;
      const input = document.querySelector(`.edit-goal-text[data-id="${id}"][data-key="${key}"]`);
      const newText = input.value.trim();
      const g = getData().goals[key].find(x=>x.id===id);
      if(g && newText){ g.text = newText; }
      editingGoal = null;
      save();
    });
  });
}

export function initGoals(){
  document.querySelectorAll('[data-list]').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      const key = btn.dataset.list;
      const input = document.getElementById('input-'+key);
      const text = input.value.trim();
      if(!text) return;
      getData().goals[key].push({ id: uid(), text, done:false, created: Date.now() });
      input.value = '';
      save();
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
