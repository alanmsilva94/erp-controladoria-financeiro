/**
 * 41_Svc_Painel.gs — publica o parque e as igrejas para o painel Maquinas do Portal Financeiro (Fase 5, V13).
 *
 * Grava na pasta de dados do painel (Dashboards_APP_dados/maquinas — ID na propriedade do script PAINEL_MAQUINAS_PASTA_ID):
 *   maquinas_erp.json  {"schema":2,"fonte":"maquinas","abas":{"Maquinas":[["PDV","Nº de série","Modelo","ID_Igreja","Situação"],...]}}
 *   igrejas_erp.json   {"schema":2,"fonte":"igrejas","abas":{"Igrejas":[["ID","Nome",...,"Qtd.Membros","Tipo Imovel"],...]}}
 *   manifest_erp.json  {geradoEm, arquivos:[...], substitui:["maquinas.json","igrejas.json"]}  (gravado por último)
 * O Portal junta manifest.json (Python: pix e cartões) com o manifest_erp.json; os arquivos em "substitui" saem da lista do Python.
 *
 * Linhas de máquinas: um PDV por linha. Entram as máquinas em uso, as substituídas/baixadas, os PDVs anteriores
 * (troca de PDV) e os PDVs antigos de substituições cuja máquina não está no parque — assim o faturamento antigo
 * continua ligado à igreja. O painel só conta como máquina as linhas com Situação = "Ativa".
 * Igreja de cada PDV: pela linha do tempo do Parque (SvcOperacoes.linhaDoTempo, a mesma da tela Operações por Cód. TOTVS).
 * PDV que mudou de titular (passou para outra máquina ou máquina transferida de igreja) sai em uma linha por período,
 * com as colunas Desde/Ate ('aaaa-mm'; vazio = sem limite); o Portal liga cada mês de transação à linha do período.
 * Os demais saem em uma linha só, com Desde/Ate vazios. PDVs fora da linha do tempo (trocas sem máquina no parque):
 * se o mesmo PDV aparece mais de uma vez, vale a ordem: Ativa > Em estoque > Substituída > Baixada > PDV anterior.
 * Igrejas: só as referenciadas por alguma linha de máquinas, a partir da base confirmada (igrejas.json).
 *
 * Publicação: botão em Configurações › Base de igrejas (Administrador) e a rotina publicarPainelMaquinas (gatilho de hora em hora),
 * que só lê e grava quando o parque, as substituições ou a base de igrejas mudaram, e só regrava se o conteúdo mudou.
 * A rotina automática não publica enquanto a base de igrejas não tiver Qtd.Membros / Tipo Imovel (base gerada antes da V13).
 */
/** Gatilho de hora em hora. Erros temporários do Google ("server error", "tente novamente", tempo esgotado) ganham até 3 tentativas;
 *  se as 3 falharem o erro sobe (e o Google manda o e-mail de falha). PAINEL_ULTIMA só é gravada no fim, então a próxima rodada refaz tudo. */
function publicarPainelMaquinas() {
  const TRANSITORIO = /server error|erro no servidor|try again|tente novamente|service unavailable|servi[cç]o indispon[ií]vel|timed out|tempo limite|internal error|erro interno|address unavailable/i;
  const inicio = Date.now(), MAX_TENT = 3;
  for (let t = 1; ; t++) {
    try {
      const r = SvcPainel.publicar({ auto: true });
      if (t > 1) r.tentativas = t;
      Logger.log(JSON.stringify(r));
      return r;
    } catch (e) {
      const msg = String((e && e.message) || e);
      // erro do código (não temporário), última tentativa ou pouco tempo restante (limite de 6 min): deixa falhar
      if (!TRANSITORIO.test(msg) || t >= MAX_TENT || Date.now() - inicio > 3 * 60 * 1000) throw e;
      Logger.log('publicarPainelMaquinas: tentativa ' + t + '/' + MAX_TENT + ' falhou com erro temporário: ' + msg);
      Utilities.sleep(t * 15000);
    }
  }
}

const SvcPainel = (function () {
  const PROP_PASTA = 'PAINEL_MAQUINAS_PASTA_ID', PASTA_INICIAL = 'ID_DA_PASTA_DO_PAINEL';
  const PROP_ULT = 'PAINEL_ULTIMA';
  const ARQ_MAQ = 'maquinas_erp.json', ARQ_IG = 'igrejas_erp.json', ARQ_MAN = 'manifest_erp.json';
  const CAB_MAQ = ['PDV', 'Nº de série', 'Modelo', 'ID_Igreja', 'Situação', 'Desde', 'Ate'];
  const CAB_IG = ['ID', 'Nome', 'N Fantasia', 'Desc Igreja', 'Estado', 'Municipio', 'Desc.Regiao', 'Status', 'Qtd.Membros', 'Tipo Imovel'];
  const ORDEM = { 'Ativa': 1, 'Em estoque': 2, 'Substituída': 3, 'Baixada': 4, 'PDV anterior': 5 };

  function props_() { return PropertiesService.getScriptProperties(); }
  function pasta_() { return DriveApp.getFolderById(props_().getProperty(PROP_PASTA) || PASTA_INICIAL); }
  function ultima_() { try { return JSON.parse(props_().getProperty(PROP_ULT) || 'null'); } catch (e) { return null; } }
  function chaveFontes_() {
    return [ERP.ARQ.maquinas, ERP.ARQ.trocadas, ERP.ARQ.igrejas].map(function (r) { try { return Db.versao(r); } catch (e) { return r + ':-'; } }).join('|');
  }
  function sha_(t) {
    return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, t, Utilities.Charset.UTF_8)
      .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');
  }
  const num_ = function (v) { const t = Util.texto(v); return /^\d+$/.test(t) ? Number(t) : (t || null); };

  /** Monta as linhas (sem gravar). */
  function proxMes_(m) { const a = Number(m.slice(0, 4)), n = Number(m.slice(5, 7)); return n === 12 ? (a + 1) + '-01' : a + '-' + ('0' + (n + 1)).slice(-2); }
  function mesAnt_(m) { const a = Number(m.slice(0, 4)), n = Number(m.slice(5, 7)); return n === 1 ? (a - 1) + '-12' : a + '-' + ('0' + (n - 1)).slice(-2); }

  /**
   * Períodos de um PDV pela linha do tempo do Parque (a mesma da tela Operações por Cód. TOTVS):
   * [{ t: titular, desde: 'aaaa-mm' | '', ate: 'aaaa-mm' | '' }], do mais antigo ao atual ('' = sem limite).
   * PDV que nunca mudou de titular: um período só, sem datas.
   */
  function periodos_(linha) {
    const datas = linha.map(function (x) { return x.data; }).filter(String).sort();
    if (linha.length < 2 || !datas.length) return [{ t: linha[linha.length - 1], desde: '', ate: '' }];
    const runs = [], fim = Util.mesAtual();
    for (let mes = mesAnt_(datas[0].slice(0, 7)); mes <= fim; mes = proxMes_(mes)) {
      const t = SvcOperacoes.titularNoMes(linha, mes), ch = t.maq.id + '|' + t.igrejaId, u = runs[runs.length - 1];
      if (u && u.ch === ch) u.ate = mes; else runs.push({ ch: ch, t: t, desde: mes, ate: mes });
    }
    runs[0].desde = ''; runs[runs.length - 1].ate = '';
    return runs;
  }

  /**
   * Monta as linhas (sem gravar). Máquinas: um PDV por linha; o PDV que passou para outra máquina ou cuja máquina
   * foi transferida de igreja sai em uma linha por período (colunas Desde/Até, em 'aaaa-mm'), e o Portal liga cada mês
   * de transação à linha do período. Só a linha atual pode ter Situação "Ativa".
   */
  function montar() {
    const maqs = Db.ler(ERP.ARQ.maquinas, { semCache: true }).registros.filter(function (m) { return m.ativo !== false; });
    const porPdv = {}, linhasPer = [];
    function por_(pdv, serie, modelo, igrejaId, sit) {
      const p = num_(pdv); if (p == null) return;
      const a = porPdv[p];
      if (a && ORDEM[a[4]] <= ORDEM[sit]) return;
      porPdv[p] = [p, Util.texto(serie) || null, Util.texto(modelo) || null, num_(igrejaId), sit, '', ''];
    }
    // PDVs do Parque: titular e igreja de cada período
    const lt = SvcOperacoes.linhaDoTempo(maqs), feitos = {};
    let pdvsComPeriodos = 0;
    Object.keys(lt).forEach(function (k) {
      const pdv = Number(k), runs = periodos_(lt[k]);
      runs.forEach(function (r, i) {
        const d = r.t.maq, atual = i === runs.length - 1;
        const sit = d.pdv !== pdv ? 'PDV anterior'
          : d.igrejaId !== r.t.igrejaId ? (d.igrejaId == null ? 'Máquina retirada' : 'Máquina transferida')
          : atual || !SvcMaquinas.ehAtiva(d) ? SvcMaquinas.ROTULO_SIT[SvcMaquinas.situacao(d)] : 'Período anterior';
        const l = [pdv, Util.texto(d.serie) || null, Util.texto(d.modelo) || null, r.t.igrejaId == null ? null : r.t.igrejaId, sit, r.desde, r.ate];
        if (runs.length === 1) porPdv[pdv] = l; else linhasPer.push(l);
      });
      if (runs.length > 1) pdvsComPeriodos++;
      feitos[pdv] = 1;
    });
    const series = {};
    maqs.forEach(function (m) {   // segurança: PDV anterior que não entrou na linha do tempo
      series[Util.chaveSerie(m.serie)] = 1;
      (m.pdvAnteriores || []).forEach(function (a) { if (!feitos[num_(a.pdv)]) por_(a.pdv, m.serie, m.modelo, m.igrejaId, 'PDV anterior'); });
    });
    let trocasFora = 0;
    if (Db.existe(ERP.ARQ.trocadas)) Db.ler(ERP.ARQ.trocadas).registros.forEach(function (r) {
      if (r.ativo === false || r.pdvAntigo == null || series[Util.chaveSerie(r.serieAntiga)] || feitos[num_(r.pdvAntigo)]) return;
      trocasFora++;
      por_(r.pdvAntigo, r.serieAntiga, r.modeloAntigo, r.igrejaId, 'Substituída');
    });
    const linhasMaq = Object.keys(porPdv).map(function (k) { return porPdv[k]; }).concat(linhasPer)
      .sort(function (a, b) { return (typeof a[0] === 'number' && typeof b[0] === 'number' && a[0] !== b[0]) ? a[0] - b[0] : String(a[0]).localeCompare(String(b[0])) || String(a[5]).localeCompare(String(b[5])); });

    const ids = {}; linhasMaq.forEach(function (l) { if (l[3] != null) ids[l[3]] = 1; });
    const base = Db.ler(ERP.ARQ.igrejas).registros;
    let comMembros = 0;
    const linhasIg = [];
    base.forEach(function (g) {
      if (!g || g.id == null || !ids[g.id]) return;
      if (g.membros !== undefined) comMembros++;
      linhasIg.push([g.id, g.nome || '', g.nomeFantasia || '', g.tipo || '', g.uf || '', g.municipio || '', g.regiao || '', g.status || '',
        g.membros != null ? g.membros : null, g.tipoImovel || '']);
      delete ids[g.id];
    });
    // igreja do parque que saiu da base: usa a cópia do igrejas_parque.json (marcada foraDaBase)
    const faltam = Object.keys(ids);
    if (faltam.length) {
      const idx = SvcMaquinas.indiceIgrejas([]);
      faltam.forEach(function (k) { const g = idx[k]; if (g) { linhasIg.push([g.id, g.nome || '', g.nomeFantasia || '', g.tipo || '', g.uf || '', g.municipio || '', g.regiao || '', g.status || '', g.membros != null ? g.membros : null, g.tipoImovel || '']); delete ids[k]; } });
    }
    linhasIg.sort(function (a, b) { return a[0] - b[0]; });
    const cont = {}; linhasMaq.forEach(function (l) { cont[l[4]] = (cont[l[4]] || 0) + 1; });
    return {
      maquinas: [CAB_MAQ].concat(linhasMaq), igrejas: [CAB_IG].concat(linhasIg),
      resumo: { linhasMaquinas: linhasMaq.length, porSituacao: cont, pdvsDeTrocasForaDoParque: trocasFora, pdvsComPeriodos: pdvsComPeriodos, igrejas: linhasIg.length,
        igrejasSemCadastro: Object.keys(ids).length, baseTemMembros: linhasIg.length ? comMembros > 0 : true }
    };
  }

  function gravarArq_(pasta, nome, texto) {
    const it = pasta.getFilesByName(nome); let f = null;
    while (it.hasNext()) { const x = it.next(); if (x.isTrashed()) continue; if (!f) f = x; else x.setTrashed(true); }
    if (f) f.setContent(texto); else f = pasta.createFile(nome, texto, 'application/json');
    return f;
  }

  /* Os três arquivos publicados ainda estão na pasta (ninguém apagou)? */
  function arquivosNaPasta_() {
    try {
      const pasta = pasta_();
      return [ARQ_MAQ, ARQ_IG, ARQ_MAN].every(function (n) {
        const it = pasta.getFilesByName(n);
        while (it.hasNext()) if (!it.next().isTrashed()) return true;
        return false;
      });
    } catch (e) { return false; }
  }

  /** o = { auto: true (gatilho) | forcar: true (botão) }
      O botão também não regrava quando o conteúdo é igual ao publicado e os arquivos estão na pasta:
      regravar mudaria o 'geradoEm' e faria o Portal baixar e recalcular tudo de novo sem nada novo. */
  function publicar(o) {
    o = o || {};
    if (!o.auto) Auth.exigirAdmin();
    const ult = ultima_(), chave = chaveFontes_();
    if (o.auto && ult && ult.chave === chave) return { publicado: false, motivo: 'sem mudança nas fontes' };
    const m = montar();
    if (o.auto && !m.resumo.baseTemMembros)
      return { publicado: false, motivo: 'base de igrejas sem Qtd.Membros/Tipo Imovel: gere com o conversor novo e confirme' };
    const tMaq = JSON.stringify({ schema: 2, fonte: 'maquinas', abas: { Maquinas: m.maquinas } });
    const tIg = JSON.stringify({ schema: 2, fonte: 'igrejas', abas: { Igrejas: m.igrejas } });
    const hash = sha_(tMaq + '\n' + tIg);
    const reg = { chave: chave, hash: hash, resumo: m.resumo, verificadoEm: Util.agoraIso() };
    if (ult && ult.hash === hash && (!o.forcar || arquivosNaPasta_())) {
      props_().setProperty(PROP_ULT, JSON.stringify(Object.assign({}, ult, reg)));
      return { publicado: false, motivo: 'conteúdo igual ao publicado', resumo: m.resumo };
    }
    const pasta = pasta_();
    const agora = new Date(), mtime = Math.floor(agora.getTime() / 1000);
    gravarArq_(pasta, ARQ_MAQ, tMaq);
    gravarArq_(pasta, ARQ_IG, tIg);
    const geradoEm = Utilities.formatDate(agora, ERP.FUSO, "yyyy-MM-dd'T'HH:mm:ss");
    gravarArq_(pasta, ARQ_MAN, JSON.stringify({ geradoEm: geradoEm, fonte: 'ERP Controladoria', substitui: ['maquinas.json', 'igrejas.json'],
      arquivos: [
        { arquivo: ARQ_MAQ, relPath: 'ERP/parque_maquinas.json', mtime: mtime, linhas: m.maquinas.length - 1 },
        { arquivo: ARQ_IG, relPath: 'ERP/igrejas.json', mtime: mtime, linhas: m.igrejas.length - 1 }] }));
    const r = Object.assign(reg, { publicadoEm: Util.agoraIso(), publicadoPor: o.auto ? 'rotina' : Auth.email(), geradoEm: geradoEm });
    props_().setProperty(PROP_ULT, JSON.stringify(r));
    return { publicado: true, resumo: m.resumo, publicadoEm: r.publicadoEm };
  }

  function status() {
    Auth.exigirAdmin();
    let pasta = null;
    try { const p = pasta_(); pasta = { id: p.getId(), nome: p.getName() }; } catch (e) { pasta = { erro: String(e.message || e) }; }
    const ult = ultima_();
    return { pasta: pasta, ultima: ult, pendente: !ult || ult.chave !== chaveFontes_(), copia: Rotinas.ultimaCopia() };
  }

  return { montar: montar, publicar: publicar, status: status };
})();

/** Teste pelo editor: mostra o que seria publicado, sem gravar. */
function simularPainelMaquinas() { const m = SvcPainel.montar(); Logger.log(JSON.stringify(m.resumo, null, 1)); Logger.log(JSON.stringify(m.maquinas.slice(0, 5))); Logger.log(JSON.stringify(m.igrejas.slice(0, 3))); }
