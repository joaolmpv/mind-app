// Ponto de entrada único (carregado por index.html via <script type="module">). Só
// orquestra: carrega o cache local, inicializa cada módulo (que se inscreve na store e
// faz sua primeira renderização a partir desse cache) e só então liga a autenticação —
// quando ela resolver, a store assume o Firestore como fonte de verdade e notifica todo
// mundo de novo.
import { loadLocalCache, initAuth } from './store.js';
import { initUI } from './ui.js';
import { initTasks } from './tasks.js';
import { initGoals } from './goals.js';
import { initCalendar } from './calendar.js';
import { initReview } from './review.js';
import { initConnections } from './connections.js';
import { initCapture } from './capture.js';

loadLocalCache();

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
