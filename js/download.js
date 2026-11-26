// Helper mínimo de download de arquivo, usado tanto pelo menu de exportar/importar
// (ui.js) quanto pela migração automática (migration.js, pro backup antes de migrar).
// Não é "puro" (toca DOM), mas também não depende de Firebase — por isso é seu próprio
// módulo em vez de ir pra pure.js ou pra firebase.js.
export function downloadJson(obj, filename){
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
