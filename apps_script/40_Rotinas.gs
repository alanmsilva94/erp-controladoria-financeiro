/**
 * 40_Rotinas.gs — rotinas automáticas (gatilhos de tempo do Apps Script).
 *
 * copiaSemanal(): copia os arquivos JSON da pasta ERP_APP_Dados (maquinas, extratos, sistema) para
 *   ERP_APP_Dados/_copias/AAAA-MM-DD/<subpasta>/. Fica com as 52 cópias mais recentes (1 ano);
 *   as mais antigas vão para a lixeira do Drive (recuperáveis por 30 dias).
 *   Não copia: a subpasta maquinas/arquivo (já é cópia), igrejas.json / igrejas_nova / igrejas_recusada
 *   (a base de igrejas é arquivada a cada troca, em maquinas/arquivo) e a maquinas.json antiga (congelada).
 * Gatilho: editor › Acionadores › copiaSemanal › baseado em tempo › semanal › domingo, 3h às 4h.
 * Última execução: propriedade do script ULTIMA_COPIA (JSON com data, pasta, arquivos e erros).
 */
function copiaSemanal() { const r = Rotinas.copiaSemanal(); Logger.log(JSON.stringify(r, null, 1)); return r; }

const Rotinas = (function () {
  const PASTA = '_copias', MANTER = 52;
  const PULAR = /^(igrejas\.json|igrejas_nova\.json|igrejas_recusada_.*\.json|maquinas\.json)$/;

  function sub_(pai, nome) { const it = pai.getFoldersByName(nome); return it.hasNext() ? it.next() : pai.createFolder(nome); }

  function copiaSemanal() {
    const raiz = Db.pasta('', false);
    const hoje = Utilities.formatDate(new Date(), ERP.FUSO, 'yyyy-MM-dd');
    const destRaiz = sub_(sub_(raiz, PASTA), hoje);
    const r = { em: Util.agoraIso(), pasta: PASTA + '/' + hoje, arquivos: 0, bytes: 0, pulados: [], erros: [], lixeira: [] };
    const subs = raiz.getFolders();
    while (subs.hasNext()) {
      const p = subs.next(), nome = p.getName();
      if (nome === PASTA || p.isTrashed()) continue;
      const fs = p.getFiles(); let dest = null;
      while (fs.hasNext()) {
        const f = fs.next(), n = f.getName();
        if (f.isTrashed() || !/\.json$/i.test(n)) continue;
        if (PULAR.test(n)) { r.pulados.push(nome + '/' + n); continue; }
        try {
          dest = dest || sub_(destRaiz, nome);
          const velhas = dest.getFilesByName(n); while (velhas.hasNext()) velhas.next().setTrashed(true);   // rodou 2x no mesmo dia
          f.makeCopy(n, dest); r.arquivos++; r.bytes += f.getSize();
        } catch (e) { r.erros.push(nome + '/' + n + ': ' + (e.message || e)); }
      }
    }
    // retenção: mantém as MANTER pastas mais recentes (nome = data)
    const pastas = [], it = sub_(raiz, PASTA).getFolders();
    while (it.hasNext()) { const p = it.next(); if (!p.isTrashed() && /^\d{4}-\d{2}-\d{2}$/.test(p.getName())) pastas.push(p); }
    pastas.sort(function (a, b) { return b.getName().localeCompare(a.getName()); });
    pastas.slice(MANTER).forEach(function (p) { p.setTrashed(true); r.lixeira.push(p.getName()); });
    PropertiesService.getScriptProperties().setProperty('ULTIMA_COPIA', JSON.stringify(r));
    return r;
  }

  function ultimaCopia() {
    try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('ULTIMA_COPIA') || 'null'); } catch (e) { return null; }
  }

  return { copiaSemanal: copiaSemanal, ultimaCopia: ultimaCopia };
})();
