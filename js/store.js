// Estado compartilhado: índices em memória (tasksById, goalsById, linksById,
// completionsSet + os derivados tasksByGoal/anchoredBy) mantidos atualizados por um
// onSnapshot por coleção, e a API de escrita granular que os módulos de UI chamam no
// lugar do antigo save() de documento único. Pub/sub igual à Etapa 3: toda escrita re-
// renderiza quem estiver inscrito — só que agora o gatilho de notify() é o próprio
// onSnapshot (inclusive pra escrita local, graças ao cache persistente em firebase.js),
// não a função de escrita em si.
import { dateOffset, completionKey, buildTasksByGoal, buildAnchoredBy } from './pure.js';
import {
  onAuthChange, watchCollection, watchCompletionsWindow, fetchCompletionsRange,
  fetchCompletionsForTask, setDocument, updateDocument, deleteDocument,
  setCompletion, clearCompletion, commitBatch
} from './firebase.js';

// Reexportado pra ui.js montar os lotes de exportar/importar (Etapa 2) sem precisar
// importar firebase.js diretamente.
export { commitBatch };
import { ensureSchemaV2 } from './migration.js';

const COMPLETIONS_WINDOW_DAYS = 120;

let currentUser = null;

let tasksById = new Map();
let goalsById = new Map();
let linksById = new Map();
let tasksByGoal = new Map();
let anchoredBy = new Map();
// Map(completionKey -> {taskId,date}), não Set, pra poder tanto checar "está feito?" em
// O(1) (getCompletionsSet) quanto listar as completions de verdade (getCompletionsList,
// usada pelo export de dados).
let windowCompletions = new Map();
let extraCompletions = new Map(); // meses antigos buscados sob demanda (Calendário)

let unsubTasks = null, unsubGoals = null, unsubLinks = null, unsubCompletions = null;

const listeners = new Set();
export function subscribe(fn){
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function notify(){ listeners.forEach(fn => fn()); }
// Re-renderiza tudo sem nenhuma mudança de dado — usado quando o que mudou foi "hoje"
// (virada do dia).
export function refresh(){ notify(); }

export function getCurrentUser(){ return currentUser; }

export function getTasks(){ return [...tasksById.values()]; }
export function getTasksById(){ return tasksById; }
export function getTask(id){ return tasksById.get(id); }
export function getTasksByGoalIndex(){ return tasksByGoal; }
export function getAnchoredBy(taskId){ return anchoredBy.get(taskId) || []; }

export function getAllGoals(){ return [...goalsById.values()]; }
export function getGoalsByHorizon(horizon){ return getAllGoals().filter(g => g.horizon === horizon); }
export function getGoal(id){ return goalsById.get(id); }

export function getLinks(){ return [...linksById.values()]; }
export function getLink(id){ return linksById.get(id); }

export function getCompletionsSet(){
  return new Set([...windowCompletions.keys(), ...extraCompletions.keys()]);
}

export function getCompletionsList(){
  const byKey = new Map([...windowCompletions, ...extraCompletions]);
  return [...byKey.values()];
}

function uid(){ return currentUser && currentUser.uid; }

function stripId(obj){ const { id, ...fields } = obj; return fields; }

// ---- Escrita: tarefas ----
export async function addTask(taskWithId){
  await setDocument(uid(), 'tasks', taskWithId.id, stripId(taskWithId));
}

export async function updateTask(id, patch){
  await updateDocument(uid(), 'tasks', id, patch);
}

export async function removeTask(id){
  const u = uid();
  await deleteDocument(u, 'tasks', id);
  await pruneLinksReferencing('tarefa', id);
  // Apaga qualquer completion dessa tarefa, mesmo fora da janela de 120 dias carregada
  // em memória — busca sempre no servidor pra garantir limpeza completa (uma recorrente
  // antiga não deixa resíduo na coleção).
  const docs = await fetchCompletionsForTask(u, id);
  if(docs.length){
    await commitBatch(u, docs.map(d => ({ action: 'delete', collectionName: 'completions', id: completionKey(d.taskId, d.date) })));
  }
}

export async function setCompletionState(taskId, dateStr, done){
  const u = uid();
  if(done) await setCompletion(u, taskId, dateStr);
  else await clearCompletion(u, taskId, dateStr);
}

// ---- Escrita: metas ----
export async function addGoal(goalWithId){
  await setDocument(uid(), 'goals', goalWithId.id, stripId(goalWithId));
}

export async function updateGoal(id, patch){
  await updateDocument(uid(), 'goals', id, patch);
}

export async function removeGoal(id){
  await deleteDocument(uid(), 'goals', id);
  await pruneLinksReferencing('meta', id);
}

// ---- Escrita: vínculos (Conexões) ----
export async function addLink(linkWithId){
  await setDocument(uid(), 'links', linkWithId.id, stripId(linkWithId));
}

export async function removeLink(id){
  await deleteDocument(uid(), 'links', id);
}

// Chamada automaticamente por removeTask/removeGoal — nenhum outro módulo precisa mais
// lembrar de chamar isso separadamente (diferença da Etapa 3, em que cada chamador
// precisava invocar pruneLinksReferencing por conta própria).
export async function pruneLinksReferencing(type, id){
  const matching = getLinks().filter(l =>
    (l.from.type===type && l.from.id===id) || (l.to.type===type && l.to.id===id)
  );
  if(!matching.length) return;
  await commitBatch(uid(), matching.map(l => ({ action: 'delete', collectionName: 'links', id: l.id })));
}

// ---- Completions fora da janela viva (Calendário navegando pra um mês antigo) ----
export async function loadCompletionsForRange(fromDateStr, toDateStrExclusive){
  const docs = await fetchCompletionsRange(uid(), fromDateStr, toDateStrExclusive);
  docs.forEach(d => extraCompletions.set(completionKey(d.taskId, d.date), d));
  notify();
}

// ---- Boot: liga tudo quando o login resolver, desliga quando deslogar ----
function subscribeAll(u){
  unsubTasks = watchCollection(u, 'tasks', list=>{
    tasksById = new Map(list.map(t => [t.id, t]));
    tasksByGoal = buildTasksByGoal(list);
    anchoredBy = buildAnchoredBy(list);
    notify();
  }, err => console.error('Erro ao sincronizar tarefas:', err));

  unsubGoals = watchCollection(u, 'goals', list=>{
    goalsById = new Map(list.map(g => [g.id, g]));
    notify();
  }, err => console.error('Erro ao sincronizar metas:', err));

  unsubLinks = watchCollection(u, 'links', list=>{
    linksById = new Map(list.map(l => [l.id, l]));
    notify();
  }, err => console.error('Erro ao sincronizar vínculos:', err));

  unsubCompletions = watchCompletionsWindow(u, dateOffset(COMPLETIONS_WINDOW_DAYS), list=>{
    windowCompletions = new Map(list.map(c => [completionKey(c.taskId, c.date), c]));
    notify();
  }, err => console.error('Erro ao sincronizar conclusões:', err));
}

function unsubscribeAll(){
  [unsubTasks, unsubGoals, unsubLinks, unsubCompletions].forEach(fn => fn && fn());
  unsubTasks = unsubGoals = unsubLinks = unsubCompletions = null;
  tasksById = new Map(); goalsById = new Map(); linksById = new Map();
  tasksByGoal = new Map(); anchoredBy = new Map();
  windowCompletions = new Map(); extraCompletions = new Map();
}

export function initAuth(){
  onAuthChange(user=>{
    currentUser = user;
    unsubscribeAll();
    if(user){
      subscribeAll(user.uid);
      ensureSchemaV2(user.uid); // não bloqueia: coleções já sendo assinadas em paralelo
    }
    notify();
  });
}
