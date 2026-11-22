// Estado compartilhado (tasks/goals/links + usuário atual) e o pub/sub que avisa os
// módulos de UI quando algo muda. Nenhum outro módulo guarda sua própria cópia de `data`
// nem toca localStorage/Firestore diretamente — todos passam por aqui.
import { migrateData } from './pure.js';
import { watchUserDoc, writeUserDoc, onAuthChange } from './firebase.js';

const STORAGE_KEY = 'agenda-data';

let data = { tasks: [], goals: { longo: [], medio: [], curto: [] }, links: [] };
let currentUser = null;
let unsubSnapshot = null;
const listeners = new Set();

export function getData(){ return data; }
export function getCurrentUser(){ return currentUser; }

// Cada módulo de UI chama subscribe() uma vez (no seu init) com a função que re-renderiza
// a própria parte da tela. Toda mutação notifica TODOS os inscritos — mais simples e mais
// seguro que cada chamador escolher manualmente o que re-renderizar (o jeito antigo já
// tinha, por exemplo, um save() que sempre recalculava a constância por fora da lista
// "oficial" de renders; aqui isso é só mais um inscrito como qualquer outro).
export function subscribe(fn){
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function notify(){ listeners.forEach(fn => fn()); }

// Re-renderiza tudo sem persistir nada — usado quando o que mudou foi "hoje" (virada do
// dia), não os dados em si.
export function refresh(){ notify(); }

// Cache local (rascunho instantâneo + fallback offline). O Firestore é a fonte de verdade quando logado.
export function loadLocalCache(){
  try{
    const raw = localStorage.getItem(STORAGE_KEY);
    if(raw){
      const parsed = JSON.parse(raw);
      data.tasks = parsed.tasks || [];
      data.goals = parsed.goals || { longo: [], medio: [], curto: [] };
      data.links = parsed.links || [];
    }
  }catch(e){
    console.log('Nenhum dado salvo ainda, começando do zero.');
  }
  migrateData(data);
}

function saveLocalCache(){
  try{ localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); }
  catch(e){ console.error('Erro ao salvar cache local:', e); }
}

export async function save(){
  saveLocalCache();
  notify();
  if(currentUser){
    try{
      await writeUserDoc(currentUser.uid, data);
    }catch(e){
      console.error('Erro ao sincronizar com a nuvem (dados mantidos localmente):', e);
    }
  }
}

function subscribeUser(uid){
  if(unsubSnapshot) unsubSnapshot();
  unsubSnapshot = watchUserDoc(uid, data, remote=>{
    data.tasks = remote.tasks || [];
    data.goals = remote.goals || { longo: [], medio: [], curto: [] };
    data.links = remote.links || [];
    migrateData(data);
    saveLocalCache();
    notify();
  }, err=>{
    console.error('Erro na sincronização em tempo real:', err);
  });
}

function unsubscribeUser(){
  if(unsubSnapshot){ unsubSnapshot(); unsubSnapshot = null; }
}

// Liga a store ao estado de autenticação: ao logar, assume o Firestore como fonte de
// verdade (assina o documento do usuário); ao deslogar, cancela a assinatura. Notifica os
// módulos de UI em toda mudança, pra que mostrem/escondam o que depende de estar logado.
export function initAuth(){
  onAuthChange(user=>{
    currentUser = user;
    if(user){ subscribeUser(user.uid); }
    else{ unsubscribeUser(); }
    notify();
  });
}
