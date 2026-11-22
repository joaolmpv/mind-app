// "Chrome" global do app: cabeçalho (data + virada do dia), troca de abas, autenticação
// (formulário + chip de conta), indicador de constância, e o menu de exportar/importar
// dados. Nada disto é específico de uma aba de conteúdo (essas ficam em tasks/goals/
// calendar/review/connections/capture.js).
import { uid, todayStr, dateOffset, weekStats, computeStreak, dayStats, createTask } from './pure.js';
import { getData, save, subscribe, getCurrentUser, refresh } from './store.js';
import { loginWithEmail, signupWithEmail, loginWithGoogle, logout, translateAuthError } from './firebase.js';

export function escapeHtml(s){ const d = document.createElement('div'); d.textContent = s; return d.innerHTML; }

export function switchToHoje(){
  document.querySelector('nav.tabs button[data-tab="hoje"]').click();
}

// ---- Virada do dia ----
// Sem isso, o cabeçalho (e tudo que depende de "hoje": Foco do dia, constância/streak,
// destaque no calendário) ficaria parado na data de quando a aba foi aberta. Reagenda a
// si mesmo a cada chamada (em vez de um setInterval fixo de 24h) pra não acumular atraso
// se o timer for suspenso com a aba em segundo plano — nesse caso, o visibilitychange ao
// voltar pra aba já dispara o refresh na hora e reagenda o próximo a partir daí.
let midnightTimer = null;

function updateDateHeader(){
  document.getElementById('today-date').textContent = new Date().toLocaleDateString('pt-BR', { weekday:'long', day:'2-digit', month:'long' });
}

function msUntilNextMidnight(){
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 2);
  return next - now;
}

function scheduleMidnightRefresh(){
  clearTimeout(midnightTimer);
  midnightTimer = setTimeout(refreshToday, msUntilNextMidnight());
}

function refreshToday(){
  updateDateHeader();
  // Não persiste nada — só "hoje" mudou, não os dados — mas todo módulo precisa
  // re-renderizar (Foco do dia, destaque no calendário, constância etc.).
  refresh();
  scheduleMidnightRefresh();
}

function initAuthUI(){
  function syncAuthUI(){
    const user = getCurrentUser();
    const chip = document.getElementById('user-chip');
    if(user){
      document.body.classList.remove('auth-locked');
      chip.style.display = 'flex';
      document.getElementById('user-email').textContent = user.email || user.displayName || '';
    }else{
      document.body.classList.add('auth-locked');
      chip.style.display = 'none';
    }
  }

  let authMode = 'login';
  const authForm = document.getElementById('auth-form');
  const authEmail = document.getElementById('auth-email');
  const authPassword = document.getElementById('auth-password');
  const authError = document.getElementById('auth-error');
  const authSubmit = document.getElementById('auth-submit');

  document.querySelectorAll('.auth-tab').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      document.querySelectorAll('.auth-tab').forEach(b=>b.classList.remove('active'));
      btn.classList.add('active');
      authMode = btn.dataset.mode;
      authSubmit.textContent = authMode === 'login' ? 'Entrar' : 'Criar conta';
      authError.textContent = '';
    });
  });

  authForm.addEventListener('submit', async e=>{
    e.preventDefault();
    authError.textContent = '';
    authSubmit.disabled = true;
    const email = authEmail.value.trim();
    const password = authPassword.value;
    try{
      if(authMode === 'login'){
        await loginWithEmail(email, password);
      }else{
        await signupWithEmail(email, password);
      }
    }catch(err){
      authError.textContent = translateAuthError(err.code);
    }finally{
      authSubmit.disabled = false;
    }
  });

  document.getElementById('auth-google').addEventListener('click', async ()=>{
    authError.textContent = '';
    try{
      await loginWithGoogle();
    }catch(err){
      authError.textContent = translateAuthError(err.code);
    }
  });

  document.getElementById('logout-btn').addEventListener('click', ()=>{
    logout();
  });

  subscribe(syncAuthUI);
}

function renderConsistency(){
  const tasks = getData().tasks;
  const w = weekStats(tasks);
  document.getElementById('consistency-ratio').textContent = `${w.done}/${w.total} últimos 7 dias`;
  const streak = computeStreak(tasks);
  document.getElementById('consistency-streak').textContent = `${streak} dia${streak===1?'':'s'} seguido${streak===1?'':'s'}`;
}

function initConsistencyUI(){
  document.getElementById('consistency-toggle').addEventListener('click', ()=>{
    const tasks = getData().tasks;
    const list = document.getElementById('consistency-list');
    list.innerHTML = '';
    for(let i=0;i<14;i++){
      const s = dayStats(tasks, dateOffset(i));
      const d = new Date(s.date + 'T00:00:00');
      const label = d.toLocaleDateString('pt-BR', { weekday:'short', day:'2-digit', month:'2-digit' });
      const row = document.createElement('div');
      row.className = 'consistency-row';
      row.innerHTML = `<span class="day-label">${label}</span><span class="day-count">${s.done}/${s.total}</span>`;
      list.appendChild(row);
    }
    document.getElementById('consistency-overlay').classList.add('open');
  });
  document.getElementById('consistency-close').addEventListener('click', ()=>{
    document.getElementById('consistency-overlay').classList.remove('open');
  });
  document.getElementById('consistency-overlay').addEventListener('click', e=>{
    if(e.target.id === 'consistency-overlay') e.currentTarget.classList.remove('open');
  });
  document.addEventListener('keydown', e=>{
    if(e.key !== 'Escape') return;
    const consistencyOverlay = document.getElementById('consistency-overlay');
    if(consistencyOverlay.classList.contains('open')) consistencyOverlay.classList.remove('open');
  });

  subscribe(renderConsistency);
  renderConsistency();
}

// ---- Menu de dados (exportar/importar) ----

// Número da versão do FORMATO do arquivo exportado/importado (não é a versão do app).
// Hoje só existe a versão 1 (o modelo atual: tasks/goals/links num único documento). Se a
// Etapa 4 mudar esse modelo, ela precisa: (a) subir esse número, e (b) adicionar um ramo
// em normalizeImportedData() que converta um arquivo schemaVersion 1 pro formato novo —
// sem isso, um backup feito antes da Etapa 4 deixaria de poder ser restaurado depois.
const SCHEMA_VERSION = 1;

function downloadJson(obj, filename){
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function buildExportPayload(){
  const data = getData();
  return {
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    tasks: data.tasks,
    goals: data.goals,
    links: data.links || []
  };
}

function exportData(){
  downloadJson(buildExportPayload(), `agenda-backup-${todayStr()}.json`);
}

function validateImportPayload(parsed){
  if(!parsed || typeof parsed !== 'object' || Array.isArray(parsed)){
    return 'Arquivo inválido: o conteúdo não é um objeto JSON.';
  }
  const version = parsed.schemaVersion === undefined ? 1 : parsed.schemaVersion;
  if(typeof version !== 'number' || version > SCHEMA_VERSION){
    return `Este arquivo foi exportado por uma versão mais nova do app (schemaVersion ${parsed.schemaVersion}), que esta versão não sabe ler.`;
  }
  if(parsed.tasks !== undefined && !Array.isArray(parsed.tasks)){
    return 'Arquivo inválido: "tasks" deveria ser uma lista.';
  }
  if(parsed.goals !== undefined && (typeof parsed.goals !== 'object' || parsed.goals === null || Array.isArray(parsed.goals))){
    return 'Arquivo inválido: "goals" deveria ser um objeto.';
  }
  for(const key of ['longo','medio','curto']){
    if(parsed.goals && parsed.goals[key] !== undefined && !Array.isArray(parsed.goals[key])){
      return `Arquivo inválido: "goals.${key}" deveria ser uma lista.`;
    }
  }
  if(parsed.links !== undefined && !Array.isArray(parsed.links)){
    return 'Arquivo inválido: "links" deveria ser uma lista.';
  }
  return null;
}

function normalizeGoalList(list){
  return (list || [])
    .filter(g => g && typeof g.text === 'string' && g.text.trim())
    .map(g => ({ id: g.id || uid(), text: g.text, done: !!g.done, created: g.created || Date.now() }));
}

// Único lugar que interpreta um arquivo importado, de qualquer schemaVersion conhecida, e
// devolve tasks/goals/links já no shape atual (createTask garante todo campo de tarefa
// presente, mesmo vindo de um export antigo ou incompleto).
function normalizeImportedData(parsed){
  const tasks = parsed.tasks || [];
  const goals = parsed.goals || {};
  const links = parsed.links || [];
  return {
    tasks: tasks.map(t => createTask(t)),
    goals: {
      longo: normalizeGoalList(goals.longo),
      medio: normalizeGoalList(goals.medio),
      curto: normalizeGoalList(goals.curto)
    },
    links: links.filter(l => l && l.from && l.to).map(l => ({
      id: l.id || uid(), from: l.from, to: l.to, label: l.label || null
    }))
  };
}

function mergeById(existingList, incomingList){
  const byId = new Map((existingList || []).map(item => [item.id, item]));
  incomingList.forEach(item => byId.set(item.id, item));
  return [...byId.values()];
}

function mergeImportedData(normalized){
  const data = getData();
  data.tasks = mergeById(data.tasks, normalized.tasks);
  data.goals = {
    longo: mergeById(data.goals.longo, normalized.goals.longo),
    medio: mergeById(data.goals.medio, normalized.goals.medio),
    curto: mergeById(data.goals.curto, normalized.goals.curto)
  };
  data.links = mergeById(data.links, normalized.links);
}

function replaceAllData(normalized){
  // Backup automático do estado atual antes de apagá-lo — a única rede de segurança caso
  // a substituição seja um engano.
  downloadJson(buildExportPayload(), `agenda-backup-${todayStr()}-antes-de-substituir.json`);
  const data = getData();
  data.tasks = normalized.tasks;
  data.goals = normalized.goals;
  data.links = normalized.links;
}

function closeImportOverlay(){
  document.getElementById('import-overlay').classList.remove('open');
}

function showImportError(message){
  document.getElementById('import-body').innerHTML = `<p class="import-error">${escapeHtml(message)}</p>`;
  document.getElementById('import-actions').innerHTML = `<button type="button" class="secondary" id="import-ack">Entendi</button>`;
  document.getElementById('import-ack').addEventListener('click', closeImportOverlay);
  document.getElementById('import-overlay').classList.add('open');
}

function showImportSummary(normalized){
  const goalCount = normalized.goals.longo.length + normalized.goals.medio.length + normalized.goals.curto.length;
  document.getElementById('import-body').innerHTML = `
    <p>Encontrado no arquivo:</p>
    <ul class="import-count-list">
      <li>${normalized.tasks.length} tarefa${normalized.tasks.length===1?'':'s'}</li>
      <li>${goalCount} meta${goalCount===1?'':'s'}</li>
      <li>${normalized.links.length} vínculo${normalized.links.length===1?'':'s'}</li>
    </ul>
    <p>Como você quer aplicar esses dados?</p>
  `;
  document.getElementById('import-actions').innerHTML = `
    <button type="button" class="cancel" id="import-cancel">Cancelar</button>
    <button type="button" class="secondary" id="import-merge">Mesclar (por id)</button>
    <button type="button" class="primary" id="import-replace">Substituir tudo</button>
  `;
  document.getElementById('import-cancel').addEventListener('click', closeImportOverlay);
  document.getElementById('import-merge').addEventListener('click', ()=>{
    mergeImportedData(normalized);
    save();
    closeImportOverlay();
  });
  document.getElementById('import-replace').addEventListener('click', ()=>{
    replaceAllData(normalized);
    save();
    closeImportOverlay();
  });
  document.getElementById('import-overlay').classList.add('open');
}

function initDataMenuUI(){
  const dataMenu = document.getElementById('data-menu');
  const dataMenuToggle = document.getElementById('data-menu-toggle');
  function closeDataMenu(){
    dataMenu.classList.remove('open');
    dataMenuToggle.setAttribute('aria-expanded', 'false');
  }
  dataMenuToggle.addEventListener('click', e=>{
    e.stopPropagation();
    const willOpen = !dataMenu.classList.contains('open');
    dataMenu.classList.toggle('open', willOpen);
    dataMenuToggle.setAttribute('aria-expanded', String(willOpen));
  });
  document.addEventListener('click', e=>{
    if(dataMenu.classList.contains('open') && !e.target.closest('.data-menu-wrap')) closeDataMenu();
  });
  document.addEventListener('keydown', e=>{
    if(e.key === 'Escape' && dataMenu.classList.contains('open')) closeDataMenu();
  });

  document.getElementById('export-data-btn').addEventListener('click', ()=>{
    closeDataMenu();
    exportData();
  });

  const importFileInput = document.getElementById('import-file-input');
  document.getElementById('import-data-btn').addEventListener('click', ()=>{
    closeDataMenu();
    importFileInput.value = '';
    importFileInput.click();
  });
  importFileInput.addEventListener('change', ()=>{
    const file = importFileInput.files[0];
    if(!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      let parsed;
      try{ parsed = JSON.parse(reader.result); }
      catch(e){ showImportError('Arquivo inválido: não é um JSON válido.'); return; }
      const error = validateImportPayload(parsed);
      if(error){ showImportError(error); return; }
      showImportSummary(normalizeImportedData(parsed));
    };
    reader.onerror = () => showImportError('Não foi possível ler o arquivo.');
    reader.readAsText(file);
  });
  document.getElementById('import-close').addEventListener('click', closeImportOverlay);
  document.getElementById('import-overlay').addEventListener('click', e=>{
    if(e.target.id === 'import-overlay') closeImportOverlay();
  });
  document.addEventListener('keydown', e=>{
    if(e.key !== 'Escape') return;
    const importOverlay = document.getElementById('import-overlay');
    if(importOverlay.classList.contains('open')) importOverlay.classList.remove('open');
  });
}

function initTabs(){
  document.querySelectorAll('nav.tabs button').forEach(btn=>{
    btn.addEventListener('click', ()=>{
      document.querySelectorAll('nav.tabs button').forEach(b=>b.classList.remove('active'));
      document.querySelectorAll('section').forEach(s=>s.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('tab-'+btn.dataset.tab).classList.add('active');
    });
  });
}

export function initUI(){
  updateDateHeader();
  scheduleMidnightRefresh();
  document.addEventListener('visibilitychange', ()=>{
    if(document.visibilityState === 'visible') refreshToday();
  });

  initTabs();
  initAuthUI();
  initConsistencyUI();
  initDataMenuUI();
}
