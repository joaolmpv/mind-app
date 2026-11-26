// Único módulo que toca o SDK do Firebase. store.js e migration.js chamam as funções
// exportadas aqui pra manter o estado reativo; ui.js importa direto só os fetches avulsos
// que o menu de exportar/importar precisa (fetchAllCompletions, fetchAllIds) — nenhum
// outro módulo importa `firebase-*.js`.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, GoogleAuthProvider, signInWithPopup, signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  doc, collection, query, where, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  onSnapshot, writeBatch, runTransaction
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyALf6kTcXxEK9OGhDhXSAFGcyErwFN8BQQ",
  authDomain: "mind-ae32c.firebaseapp.com",
  projectId: "mind-ae32c",
  storageBucket: "mind-ae32c.firebasestorage.app",
  messagingSenderId: "344011578522",
  appId: "1:344011578522:web:80392101afd13725b6d323",
  measurementId: "G-J1R7VTX7Z2"
};
const fbApp = initializeApp(firebaseConfig);
const auth = getAuth(fbApp);

// Cache local persistente (IndexedDB) com suporte a múltiplas abas abertas ao mesmo
// tempo. Isso é o que faz onSnapshot já devolver dados instantaneamente (mesmo offline,
// mesmo antes da rede responder) e o que faz um setDoc/updateDoc/deleteDoc aparecer no
// próprio onSnapshot na hora — elimina a antiga janela entre "mostrar o cache local" e
// "o primeiro snapshot do Firestore chegar" em que uma edição local podia ser perdida.
const db = initializeFirestore(fbApp, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
});

export function onAuthChange(cb){
  onAuthStateChanged(auth, cb);
}

export function loginWithEmail(email, password){
  return signInWithEmailAndPassword(auth, email, password);
}

export function signupWithEmail(email, password){
  return createUserWithEmailAndPassword(auth, email, password);
}

export function loginWithGoogle(){
  return signInWithPopup(auth, new GoogleAuthProvider());
}

export function logout(){
  return signOut(auth);
}

function userDocRef(uid){ return doc(db, 'users', uid); }
function colRef(uid, collectionName){ return collection(db, 'users', uid, collectionName); }
function docRef(uid, collectionName, id){ return doc(db, 'users', uid, collectionName, id); }

// ---- Documento de metadados (users/{uid}) ----
export function getUserMetaOnce(uid){
  return getDoc(userDocRef(uid)).then(snap => snap.exists() ? snap.data() : null);
}

// Lê e grava o doc de metadados numa transação — usado pela migração pra travar
// (status 'running') sem corrida entre dois aparelhos, e pra finalizar
// (schemaVersion:2, status 'done') de forma atômica. `updateFn(currentDataOrNull)`
// decide o que gravar: devolve um objeto de patch (gravado com merge, nunca substitui o
// documento inteiro — os arrays legados de schemaVersion 1, se existirem, não são
// tocados), ou `null` pra abortar sem escrever nada.
export async function runUserMetaTransaction(uid, updateFn){
  const ref = userDocRef(uid);
  return runTransaction(db, async tx=>{
    const snap = await tx.get(ref);
    const current = snap.exists() ? snap.data() : null;
    const patch = updateFn(current);
    if(patch === null) return null;
    tx.set(ref, patch, { merge: true });
    return patch;
  });
}

// ---- Coleções genéricas (tasks / goals / links) ----
export function watchCollection(uid, collectionName, onNext, onError){
  return onSnapshot(colRef(uid, collectionName), snap=>{
    onNext(snap.docs.map(d => ({ id: d.id, ...d.data() })));
  }, onError);
}

export function setDocument(uid, collectionName, id, data){
  return setDoc(docRef(uid, collectionName, id), data);
}

export function updateDocument(uid, collectionName, id, patch){
  return updateDoc(docRef(uid, collectionName, id), patch);
}

export function deleteDocument(uid, collectionName, id){
  return deleteDoc(docRef(uid, collectionName, id));
}

// ---- Completions (users/{uid}/completions/{taskId_data}) ----
// A existência do documento É a conclusão — marcar cria, desmarcar apaga. Assim a
// coleção só cresce com ocorrências de fato concluídas (uma tarefa diária por anos não
// acumula um documento "não feito" por dia).
export function watchCompletionsWindow(uid, sinceDateStr, onNext, onError){
  const q = query(colRef(uid, 'completions'), where('date', '>=', sinceDateStr));
  return onSnapshot(q, snap=>{
    onNext(snap.docs.map(d => d.data()));
  }, onError);
}

// Busca pontual (não é um listener) pra um intervalo fora da janela viva — usado pelo
// Calendário ao navegar pra um mês mais antigo que os 120 dias já carregados.
export function fetchCompletionsRange(uid, fromDateStr, toDateStrExclusive){
  const q = query(
    colRef(uid, 'completions'),
    where('date', '>=', fromDateStr),
    where('date', '<', toDateStrExclusive)
  );
  return getDocs(q).then(snap => snap.docs.map(d => d.data()));
}

// Busca TODAS as completions de uma tarefa, sem limite de janela — usado só ao excluir
// a tarefa, pra não deixar resíduo de uma recorrente antiga (de antes dos últimos 120
// dias) na coleção.
export function fetchCompletionsForTask(uid, taskId){
  const q = query(colRef(uid, 'completions'), where('taskId', '==', taskId));
  return getDocs(q).then(snap => snap.docs.map(d => d.data()));
}

// Todas as completions, sem filtro de janela — usado só pelo "Exportar dados" (e pelo
// backup automático antes de "Substituir tudo"), onde o backup precisa ser completo.
export async function fetchAllCompletions(uid){
  const snap = await getDocs(colRef(uid, 'completions'));
  return snap.docs.map(d => d.data());
}

export function setCompletion(uid, taskId, dateStr){
  return setDoc(docRef(uid, 'completions', `${taskId}_${dateStr}`), { taskId, date: dateStr });
}

export function clearCompletion(uid, taskId, dateStr){
  return deleteDoc(docRef(uid, 'completions', `${taskId}_${dateStr}`));
}

// ---- Lote (até 500 operações por writeBatch, conforme o limite do Firestore) ----
const BATCH_LIMIT = 500;

// `ops`: [{ action: 'set'|'delete', collectionName, id, data? }]. `data` é obrigatório
// pra 'set' (sempre substitui o documento inteiro — uso deliberado aqui, nunca merge,
// porque cada chamador já monta o shape completo do documento antes de passar pra cá).
export async function commitBatch(uid, ops){
  for(let i=0; i<ops.length; i += BATCH_LIMIT){
    const chunk = ops.slice(i, i + BATCH_LIMIT);
    const batch = writeBatch(db);
    chunk.forEach(op=>{
      const ref = docRef(uid, op.collectionName, op.id);
      if(op.action === 'set') batch.set(ref, op.data);
      else if(op.action === 'delete') batch.delete(ref);
    });
    await batch.commit();
  }
}

// Ids de todos os documentos de uma coleção — usado só pela substituição total na
// importação (Etapa 2), pra saber o que apagar antes de gravar o arquivo importado.
export async function fetchAllIds(uid, collectionName){
  const snap = await getDocs(colRef(uid, collectionName));
  return snap.docs.map(d => d.id);
}

export function translateAuthError(code){
  const map = {
    'auth/invalid-email': 'E-mail inválido.',
    'auth/user-not-found': 'Usuário não encontrado.',
    'auth/wrong-password': 'Senha incorreta.',
    'auth/invalid-credential': 'E-mail ou senha incorretos.',
    'auth/email-already-in-use': 'Este e-mail já está cadastrado.',
    'auth/weak-password': 'A senha precisa ter pelo menos 6 caracteres.',
    'auth/popup-closed-by-user': 'Login cancelado.',
    'auth/network-request-failed': 'Falha de rede. Verifique sua conexão.',
  };
  return map[code] || 'Não foi possível entrar. Tente novamente.';
}
