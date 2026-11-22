// Captura rápida: o FAB "+" (visível em qualquer aba, exceto deslogado) abre um modal só
// com um campo de texto; o item cai em "Não classificado" (date/time/priority nulos) até
// alguém clicar em "Classificar" (que entrega pro formulário da aba Hoje, via tasks.js).
import { createTask } from './pure.js';
import { getData, save, subscribe } from './store.js';
import { escapeHtml } from './ui.js';
import { startClassify } from './tasks.js';
import { pruneLinksReferencing } from './connections.js';

function renderUnclassified(){
  const section = document.getElementById('unclassified-section');
  const list = document.getElementById('unclassified-list');
  const items = getData().tasks.filter(t => !t.date);
  if(items.length === 0){
    section.style.display = 'none';
    list.innerHTML = '';
    return;
  }
  section.style.display = 'block';
  list.innerHTML = '';
  items.forEach(t=>{
    const card = document.createElement('div');
    card.className = 'unclassified-card';
    card.dataset.id = t.id;
    card.innerHTML = `
      <span class="txt">${escapeHtml(t.text)}</span>
      <button class="classify-btn">Classificar</button>
      <button class="unclassified-del" aria-label="Excluir item">×</button>
    `;
    list.appendChild(card);
  });
  list.querySelectorAll('.classify-btn').forEach(btn=>{
    btn.addEventListener('click', e=>{
      startClassify(e.target.closest('.unclassified-card').dataset.id);
    });
  });
  list.querySelectorAll('.unclassified-del').forEach(btn=>{
    btn.addEventListener('click', e=>{
      const id = e.target.closest('.unclassified-card').dataset.id;
      getData().tasks = getData().tasks.filter(t=>t.id!==id);
      pruneLinksReferencing('tarefa', id);
      save();
    });
  });
}

export function initCapture(){
  const qcOverlay = document.getElementById('qc-overlay');
  const qcText = document.getElementById('qc-text');
  document.getElementById('quick-capture-fab').addEventListener('click', ()=>{
    qcOverlay.classList.add('open');
    qcText.value = '';
    qcText.focus();
  });
  document.getElementById('qc-cancel').addEventListener('click', ()=>{
    qcOverlay.classList.remove('open');
  });
  qcOverlay.addEventListener('click', e=>{
    if(e.target === qcOverlay) qcOverlay.classList.remove('open');
  });
  document.addEventListener('keydown', e=>{
    if(e.key === 'Escape' && qcOverlay.classList.contains('open')) qcOverlay.classList.remove('open');
  });
  document.getElementById('qc-form').addEventListener('submit', e=>{
    e.preventDefault();
    const text = qcText.value.trim();
    if(!text) return;
    getData().tasks.push(createTask({ text }));
    save();
    qcOverlay.classList.remove('open');
  });

  subscribe(renderUnclassified);
  renderUnclassified();
}
