// Único módulo que toca o SDK do Firebase. store.js e ui.js chamam só as funções
// exportadas aqui — nenhum outro módulo importa `firebase-*.js` diretamente.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword,
  createUserWithEmailAndPassword, GoogleAuthProvider, signInWithPopup, signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, setDoc, onSnapshot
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
const db = getFirestore(fbApp);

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

// Assina o documento do usuário em tempo real. Se o documento ainda não existir (primeiro
// login nesta conta), cria com `seed` (o que já existia localmente, se houver) como ponto
// de partida. Devolve a função de cancelamento da assinatura.
export function watchUserDoc(uid, seed, onNext, onError){
  const ref = doc(db, 'users', uid);
  return onSnapshot(ref, snap=>{
    if(snap.exists()){
      onNext(snap.data());
    }else{
      setDoc(ref, seed).catch(e=>console.error('Erro ao criar documento inicial:', e));
    }
  }, onError);
}

export function writeUserDoc(uid, data){
  return setDoc(doc(db, 'users', uid), data);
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
