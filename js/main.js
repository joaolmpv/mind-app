// Ponto de entrada único (carregado por index.html via <script type="module">). Só
// orquestra: inicializa cada módulo (que se inscreve na store e faz sua primeira
// renderização, hoje vazia) e liga a autenticação — quando ela resolver, os quatro
// listeners de coleção (tasks/goals/links/completions) assumem e notificam todo mundo de
// novo. Diferente da Etapa 3, não há mais um "carregar cache local primeiro": o cache
// persistente do próprio Firestore (ver js/firebase.js) já devolve dados instantaneamente
// pelo onSnapshot, mesmo offline — não precisa de um espelho próprio em localStorage pra
// isso.
import { initAuth } from './store.js';
import { initUI } from './ui.js';
import { initTasks } from './tasks.js';
import { initGoals } from './goals.js';
import { initCalendar } from './calendar.js';
import { initReview } from './review.js';
import { initConnections } from './connections.js';
import { initCapture } from './capture.js';

initUI();
initTasks();
initGoals();
initCalendar();
initReview();
initConnections();
initCapture();

initAuth();

// Registra o service worker (permite instalar como app e funcionar offline). A URL é
// resolvida a partir deste próprio módulo (js/main.js), não da página, pra não depender
// de qual seja a base da página no momento do registro.
if('serviceWorker' in navigator){
  window.addEventListener('load', ()=>{
    navigator.serviceWorker
      .register(new URL('../service-worker.js', import.meta.url))
      .catch(err=>console.log('SW falhou:', err));
  });
}
