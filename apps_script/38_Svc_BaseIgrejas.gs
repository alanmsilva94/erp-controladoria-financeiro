/**
 * 38_Svc_BaseIgrejas.gs — Base de igrejas: recebe a igrejas_nova.json, confere e troca a base em uso.
 *
 * Fluxo (Configurações › Base de igrejas, só o Administrador):
 *   1. Você roda o conversor (converter_igrejas.bat) e sobe maquinas/igrejas_nova.json no Drive.
 *   2. status():    o ERP procura a igrejas_nova.json na pasta; se existir, avisa (selo no menu + toast).
 *   3. analisar():  confere o arquivo e compara com a igrejas.json em uso. Não grava nada no Drive.
 *   4. confirmar(): copia a igrejas.json atual para maquinas/arquivo/, grava a base nova como igrejas.json,
 *                   recalcula igrejas_parque.json, registra em importacoes_igrejas.json e manda a
 *                   igrejas_nova.json para a lixeira.
 *   5. recusar():   registra o motivo e renomeia o arquivo para igrejas_recusada_AAAAMMDD_HHmm.json.
 *
 * A igrejas.json continua no mesmo arquivo do Drive (o ID não muda): a busca da Solicitação de Máquinas
 * passa a ler a base nova sozinha (o cache dela usa a data de modificação do arquivo).
 */
const SvcBaseIgrejas = (function () {
  const CHAVE_STATUS = 'erp:ign:status';
  const TTL_STATUS = 300;          // 5 min
  const LIMITE_LISTA = 3000;       // linhas por lista devolvidas à tela (o resumo conta todas)
  const CAMPOS_COMPARADOS = [
    ['nome', 'Nome'], ['nomeFantasia', 'Nome fantasia'], ['tipo', 'Tipo'], ['status', 'Status'], ['uf', 'UF'],
    ['municipio', 'Município'], ['bairro', 'Bairro'], ['endereco', 'Endereço'], ['cep', 'CEP'], ['regiao', 'Região'],
    ['subRegiao', 'Sub-região'], ['telefone', 'Telefone'], ['responsavel', 'Responsável'], ['respFinanceiro', 'Resp. financeiro'],
    ['membros', 'Qtd. de membros'], ['tipoImovel', 'Tipo de imóvel']
  ];
  const ROTULOS_PARQUE = ['Nome', 'Tipo', 'Status', 'UF', 'Município'];   // mudança destes em igreja com máquina vira aviso
  const CAMPOS_RESUMO = ['id', 'nome', 'nomeFantasia', 'tipo', 'endereco', 'bairro', 'municipio', 'uf', 'cep', 'regiao',
    'subRegiao', 'status', 'ativa', 'telefone', 'telefoneOriginal', 'responsavel', 'respFinanceiro', 'membros', 'tipoImovel'];
  const UFS = 'AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ');

  /* ------------------------------ utilidades ------------------------------ */
  function sha256_(texto) {
    return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, texto, Utilities.Charset.UTF_8)
      .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
  }
  function iso_(d) { return Utilities.formatDate(d, ERP.FUSO, "yyyy-MM-dd'T'HH:mm:ssXXX"); }
  function carimbo_() { return Utilities.formatDate(new Date(), ERP.FUSO, 'yyyyMMdd_HHmm'); }
  function v_(x) { return x == null ? '' : String(x).trim(); }
  function resumoIgreja_(g) { const r = {}; CAMPOS_RESUMO.forEach(function (k) { if (g[k] != null) r[k] = g[k]; }); return r; }

  function logRegistros_() { return Db.existe(ERP.ARQ.importacoesIgrejas) ? Db.ler(ERP.ARQ.importacoesIgrejas).registros : []; }
  function ultimaConfirmada_(log) {
    const c = log.filter(function (r) { return r.acao === 'confirmada'; });
    return c.length ? c[c.length - 1] : null;
  }

  /** Lê a igrejas_nova.json: { arquivo, texto, obj, sha }. Erro se não existir. */
  function lerNova_() {
    Db.esquecer(ERP.ARQ.igrejasNova);
    const f = Db.arquivo(ERP.ARQ.igrejasNova, true);
    if (!f) throw new Error('Nenhuma igrejas_nova.json na pasta maquinas do Drive. Rode o conversor e suba o arquivo com esse nome.');
    const texto = f.getBlob().getDataAsString('UTF-8');
    let obj = null;
    try { obj = JSON.parse(texto); } catch (e) { obj = null; }
    return { arquivo: f, texto: texto, obj: obj, sha: sha256_(texto) };
  }

  /** Máquinas ativas por igreja e igrejas com pedido pendente. */
  function usoNoParque_() {
    const maq = {}, ped = {};
    Db.ler(ERP.ARQ.maquinas).registros.forEach(function (m) { if (SvcMaquinas.emUso(m) && m.igrejaId != null) maq[m.igrejaId] = (maq[m.igrejaId] || 0) + 1; });
    if (Db.existe(ERP.ARQ.pedidos))
      Db.ler(ERP.ARQ.pedidos).registros.forEach(function (p) { if (p.ativo !== false && p.status === 'Pendente' && p.igrejaId != null) ped[p.igrejaId] = 1; });
    return { maquinas: maq, pedidos: ped };
  }

  /* ------------------------------ status ------------------------------ */
  function esquecerStatus() { try { CacheService.getScriptCache().remove(CHAVE_STATUS); } catch (e) {} }

  /** Há base nova esperando? Leve: não abre os arquivos grandes. p.forcar = ignora o cache de 5 min. */
  function status(p) {
    Auth.exigirAdmin();
    const cache = CacheService.getScriptCache();
    if (!p.forcar) { try { const t = cache.get(CHAVE_STATUS); if (t) return JSON.parse(t); } catch (e) {} }
    Db.esquecer(ERP.ARQ.igrejasNova);
    const fn = Db.arquivo(ERP.ARQ.igrejasNova, true);
    const fa = Db.arquivo(ERP.ARQ.igrejas, true);
    const log = logRegistros_(), ult = ultimaConfirmada_(log);
    const r = {
      pendente: !!fn,
      nova: fn ? { nome: fn.getName(), enviadaEm: iso_(fn.getLastUpdated()), bytes: fn.getSize() } : null,
      atual: fa ? { modificadoEm: iso_(fa.getLastUpdated()), bytes: fa.getSize() } : null,
      ultima: ult,
      // A base em uso mudou depois da última confirmação = alguém substituiu a igrejas.json direto no Drive.
      alteradaForaDoErp: !!(fa && ult && ult.arquivoModificadoMs && Math.abs(fa.getLastUpdated().getTime() - ult.arquivoModificadoMs) > 60000),
      historico: log.slice(-30).reverse()
    };
    try { cache.put(CHAVE_STATUS, JSON.stringify(r), TTL_STATUS); } catch (e) {}
    return r;
  }

  /* ------------------------------ análise ------------------------------ */
  /** Confere a igrejas_nova.json e compara com a base em uso. Não grava nada. */
  function comparar_(nova) {
    const bloqueios = [], avisos = [];
    const o = nova.obj;
    if (!o || typeof o !== 'object' || !Array.isArray(o.registros) || !o._meta)
      return { bloqueios: ['O arquivo não é um JSON de base de igrejas (faltam _meta e registros). Gere de novo pelo conversor.'], avisos: [] };
    if (o._meta.colecao !== 'igrejas') bloqueios.push('O arquivo é da coleção "' + (o._meta.colecao || '?') + '", não "igrejas". Confira se subiu o arquivo certo.');
    if (o._meta.importacao && (o._meta.importacao.colunasFaltando || []).length)
      bloqueios.push('Colunas que faltaram na Igrejas.xlsx: ' + o._meta.importacao.colunasFaltando.join(', ') + '.');

    const novo = {}, semId = [], dup = [], semNome = [];
    o.registros.forEach(function (g, i) {
      const id = g && g.id;
      if (typeof id !== 'number' || !isFinite(id) || id % 1 !== 0) { semId.push(i + 1); return; }
      if (novo[id]) { dup.push(id); return; }
      if (!v_(g.nome)) semNome.push(id);
      novo[id] = g;
    });
    if (semId.length) bloqueios.push(semId.length + ' registro(s) sem código TOTVS numérico (posições ' + semId.slice(0, 10).join(', ') + (semId.length > 10 ? '…' : '') + ').');
    if (dup.length) bloqueios.push(dup.length + ' código(s) TOTVS repetido(s): ' + dup.slice(0, 15).join(', ') + (dup.length > 15 ? '…' : '') + '.');
    if (semNome.length) avisos.push(semNome.length + ' igreja(s) sem nome: ' + semNome.slice(0, 15).join(', ') + (semNome.length > 15 ? '…' : '') + '.');

    // base em uso
    const atualObj = Db.existe(ERP.ARQ.igrejas) ? Db.ler(ERP.ARQ.igrejas, { semCache: true }) : { _meta: {}, registros: [] };
    const atual = {};
    atualObj.registros.forEach(function (g) { if (g && g.id != null) atual[g.id] = g; });
    const nNovo = Object.keys(novo).length, nAtual = Object.keys(atual).length;
    // Só compara campos que a base em uso já tinha (campo novo no conversor não vira "alteração" em todas as igrejas).
    const temCampo = {};
    atualObj.registros.forEach(function (g) { if (g) Object.keys(g).forEach(function (k) { temCampo[k] = 1; }); });
    const comparados = CAMPOS_COMPARADOS.filter(function (c) { return !nAtual || temCampo[c[0]]; });
    const variacao = nAtual ? (nNovo - nAtual) / nAtual * 100 : 0;
    if (nAtual && Math.abs(variacao) > 2)
      avisos.push('O total de igrejas variou ' + variacao.toFixed(1).replace('.', ',') + '% (' + nAtual + ' → ' + nNovo + '). Confirme só se a variação for esperada.');

    // data de geração e arquivo repetido
    const geradoNovo = o._meta.geradoEm || o._meta.atualizadoEm || '';
    const geradoAtual = (atualObj._meta && (atualObj._meta.geradoEm || atualObj._meta.atualizadoEm)) || '';
    if (geradoNovo && geradoAtual && geradoNovo < geradoAtual)
      avisos.push('O arquivo recebido foi gerado em ' + geradoNovo + ', antes da base em uso (' + geradoAtual + '). Pode ser uma base antiga.');
    const repetido = logRegistros_().filter(function (r) { return r.sha256 === nova.sha; })[0];
    if (repetido) avisos.push('Este mesmo arquivo já foi ' + repetido.acao + ' em ' + repetido.em + ' por ' + repetido.por + '.');

    // diferenças
    const uso = usoNoParque_();
    const novas = [], removidas = [], alteradas = [], parque = [];
    const contCampo = {};
    Object.keys(novo).forEach(function (k) {
      const g = novo[k], a = atual[k];
      if (!a) { novas.push({ id: g.id, nome: g.nome, tipo: g.tipo, uf: g.uf, municipio: g.municipio, status: g.status }); return; }
      const mud = [];
      comparados.forEach(function (c) {
        if (v_(a[c[0]]) !== v_(g[c[0]])) { mud.push({ campo: c[1], de: v_(a[c[0]]), para: v_(g[c[0]]) }); contCampo[c[1]] = (contCampo[c[1]] || 0) + 1; }
      });
      if (mud.length) alteradas.push({ id: g.id, nome: g.nome, uf: g.uf, municipio: g.municipio, maquinas: uso.maquinas[g.id] || 0, mudancas: mud });
      const nm = uso.maquinas[g.id] || 0;
      if (nm || uso.pedidos[g.id]) {
        if (a.ativa !== false && g.ativa === false)
          parque.push({ id: g.id, nome: g.nome, uf: g.uf, municipio: g.municipio, maquinas: nm, pedido: !!uso.pedidos[g.id], tipo: 'inativa', detalhe: 'Status: ' + v_(a.status) + ' → ' + v_(g.status) });
        else {
          const mp = mud.filter(function (x) { return ROTULOS_PARQUE.indexOf(x.campo) >= 0; });
          if (mp.length) parque.push({ id: g.id, nome: g.nome, uf: g.uf, municipio: g.municipio, maquinas: nm, pedido: !!uso.pedidos[g.id], tipo: 'alterada',
            detalhe: mp.map(function (x) { return x.campo + ': ' + (x.de || '—') + ' → ' + (x.para || '—'); }).join('; ') });
        }
      }
    });
    Object.keys(atual).forEach(function (k) {
      if (novo[k]) return;
      const a = atual[k], nm = uso.maquinas[a.id] || 0;
      removidas.push({ id: a.id, nome: a.nome, tipo: a.tipo, uf: a.uf, municipio: a.municipio, status: a.status, maquinas: nm });
      if (nm || uso.pedidos[a.id]) parque.push({ id: a.id, nome: a.nome, uf: a.uf, municipio: a.municipio, maquinas: nm, pedido: !!uso.pedidos[a.id], tipo: 'removida', detalhe: 'Não está na base nova' });
    });
    // máquinas cuja igreja não existia na base em uso e passou a existir
    Object.keys(uso.maquinas).forEach(function (k) {
      if (!atual[k] && novo[k]) parque.push({ id: novo[k].id, nome: novo[k].nome, uf: novo[k].uf, municipio: novo[k].municipio, maquinas: uso.maquinas[k], pedido: false, tipo: 'encontrada', detalhe: 'Código passou a existir na base' });
    });
    const removidasParque = parque.filter(function (x) { return x.tipo === 'removida'; });
    if (removidasParque.length)
      avisos.push(removidasParque.length + ' igreja(s) com máquina ou pedido pendente não estão na base nova. Elas continuarão no parque marcadas como "fora da base"; confirme só se estiver ciente.');
    let ufsInvalidas = 0, cepsInvalidos = 0;
    Object.keys(novo).forEach(function (k) { const g = novo[k]; if (g.uf && UFS.indexOf(g.uf) < 0) ufsInvalidas++; if (g.cep && !Util.cepValido(g.cep)) cepsInvalidos++; });
    if (ufsInvalidas) avisos.push(ufsInvalidas + ' igreja(s) com UF fora da lista (entram como vieram).');
    if (cepsInvalidos) avisos.push(cepsInvalidos + ' igreja(s) com CEP fora do formato 00000-000 (entram como vieram).');

    const corta = function (l) { return l.slice(0, LIMITE_LISTA); };
    return {
      bloqueios: bloqueios, avisos: avisos, exigeCiencia: removidasParque.length > 0,
      novo: novo, atualObj: atualObj, uso: uso,
      resumo: {
        sha256: nova.sha, arquivo: nova.arquivo.getName(), enviadaEm: iso_(nova.arquivo.getLastUpdated()), bytes: nova.arquivo.getSize(),
        geradoEm: geradoNovo, origem: (o._meta.importacao && o._meta.importacao.origem) || '', geradoAtual: geradoAtual,
        totalNovo: nNovo, totalAtual: nAtual, variacaoPct: Math.round(variacao * 10) / 10,
        novas: novas.length, removidas: removidas.length, alteradas: alteradas.length, parque: parque.length,
        porCampo: contCampo, inativasNoParque: parque.filter(function (x) { return x.tipo === 'inativa'; }).length,
        removidasNoParque: removidasParque.length
      },
      listas: { parque: parque, novas: corta(novas), removidas: corta(removidas), alteradas: corta(alteradas) },
      truncado: novas.length > LIMITE_LISTA || removidas.length > LIMITE_LISTA || alteradas.length > LIMITE_LISTA
    };
  }

  function analisar() {
    Auth.exigirAdmin();
    const nova = lerNova_();
    const c = comparar_(nova);
    return { bloqueios: c.bloqueios, avisos: c.avisos, exigeCiencia: !!c.exigeCiencia, resumo: c.resumo || { sha256: nova.sha },
      listas: c.listas || { parque: [], novas: [], removidas: [], alteradas: [] }, truncado: !!c.truncado, analisadoEm: Util.agoraIso() };
  }

  /* ------------------------------ confirmar / recusar ------------------------------ */
  /** CHAMAR DENTRO DE Db.comLock(). */
  function registrarLog_(entrada) {
    if (!Db.existe(ERP.ARQ.importacoesIgrejas)) Db.garantir(ERP.ARQ.importacoesIgrejas, 'importacoes_igrejas');
    const o = Db.ler(ERP.ARQ.importacoesIgrejas);
    let prox = 0;
    o.registros.forEach(function (x) { const n = parseInt(String(x.id).replace(/\D/g, ''), 10); if (n > prox) prox = n; });
    entrada.id = 'IGR-' + ('0000' + (prox + 1)).slice(-4);
    entrada.em = Util.agoraIso(); entrada.por = Auth.email();
    o.registros.push(entrada);
    Db.gravar(ERP.ARQ.importacoesIgrejas, o, o._meta.rev);
    return entrada;
  }

  /** p = { sha256: o da análise, ciente: true se houver igrejas do parque fora da base, obs } */
  function confirmar(p) {
    Auth.exigirAdmin();
    // A conferência roda fora da trava (leva alguns segundos); dentro dela só as gravações.
    const nova = lerNova_();
    if (!p.sha256 || p.sha256 !== nova.sha)
      throw ErroValidacao(['O arquivo igrejas_nova.json mudou depois da análise. Clique em Analisar de novo antes de confirmar.']);
    const c = comparar_(nova);
    if (c.bloqueios.length) throw ErroValidacao(['A base tem erros que impedem a confirmação:'].concat(c.bloqueios));
    if (c.exigeCiencia && !p.ciente) throw ErroValidacao(['Marque que está ciente das igrejas com máquina que saíram da base.']);
    return Db.comLock(function () {
      Db.esquecer(ERP.ARQ.igrejasNova);
      const fConf = Db.arquivo(ERP.ARQ.igrejasNova, true);
      if (!fConf || fConf.getId() !== nova.arquivo.getId() || sha256_(fConf.getBlob().getDataAsString('UTF-8')) !== nova.sha)
        throw ErroValidacao(['O arquivo igrejas_nova.json mudou durante a confirmação. Clique em Analisar de novo.']);

      // 1) cópia datada da base em uso
      let copia = null;
      const fa = Db.arquivo(ERP.ARQ.igrejas, true);
      if (fa) { copia = carimbo_() + '_igrejas.json'; fa.makeCopy(copia, Db.pasta(ERP.PASTA_ARQUIVO, true)); }

      // 2) grava a base nova no arquivo em uso (o ID do arquivo não muda)
      const o = nova.obj;
      o._meta = Object.assign({}, o._meta, { geradoEm: c.resumo.geradoEm || o._meta.atualizadoEm || '', sha256Recebido: nova.sha,
        confirmadoEm: Util.agoraIso(), confirmadoPor: Auth.email(), recebidoComo: nova.arquivo.getName() });
      if (fa) Db.gravar(ERP.ARQ.igrejas, o, null);
      else Db.pasta('maquinas', false).createFile('igrejas.json', JSON.stringify(Object.assign(o, { _meta: Object.assign(o._meta, { rev: 1, total: o.registros.length }) })), 'application/json');
      Db.esquecer(ERP.ARQ.igrejas);

      // 3) igrejas do parque (máquinas ativas + pedidos pendentes); as que saíram da base ficam com a cópia antiga marcada
      const ids = {};
      Object.keys(c.uso.maquinas).forEach(function (k) { ids[k] = 1; });
      Object.keys(c.uso.pedidos).forEach(function (k) { ids[k] = 1; });
      const atualPorId = {};
      c.atualObj.registros.forEach(function (g) { if (g && g.id != null) atualPorId[g.id] = g; });
      const regsParque = [];
      Object.keys(ids).forEach(function (k) {
        if (c.novo[k]) regsParque.push(resumoIgreja_(c.novo[k]));
        else if (atualPorId[k]) regsParque.push(Object.assign(resumoIgreja_(atualPorId[k]), { foraDaBase: true }));
      });
      regsParque.sort(function (a, b) { return a.id - b.id; });
      if (!Db.existe(ERP.ARQ.igrejasParque)) Db.garantir(ERP.ARQ.igrejasParque, 'igrejas_parque');
      Db.gravar(ERP.ARQ.igrejasParque, { _meta: { colecao: 'igrejas_parque', baseSha256: nova.sha, baseGeradaEm: c.resumo.geradoEm }, registros: regsParque }, null);

      // 4) histórico
      const fNovo = Db.arquivo(ERP.ARQ.igrejas);
      const log = registrarLog_({ acao: 'confirmada', sha256: nova.sha, geradoEm: c.resumo.geradoEm, origem: c.resumo.origem,
        totalNovo: c.resumo.totalNovo, totalAnterior: c.resumo.totalAtual, novas: c.resumo.novas, removidas: c.resumo.removidas,
        alteradas: c.resumo.alteradas, impactoParque: c.resumo.parque, igrejasNoParque: regsParque.length,
        avisos: c.avisos, ciente: !!p.ciente, obs: Util.texto(p.obs), copiaAnterior: copia ? ERP.PASTA_ARQUIVO + '/' + copia : null,
        arquivoModificadoMs: fNovo.getLastUpdated().getTime() });

      // 5) a igrejas_nova.json vai para a lixeira (recuperável por 30 dias)
      nova.arquivo.setTrashed(true);
      Db.esquecer(ERP.ARQ.igrejasNova); Db.esquecer(ERP.ARQ.igrejasParque);
      esquecerStatus();
      return { confirmado: true, registro: log };
    });
  }

  /** p = { motivo } */
  function recusar(p) {
    Auth.exigirAdmin();
    const motivo = Util.texto(p.motivo);
    if (motivo.length < 5) throw ErroValidacao(['Escreva o motivo da recusa (pelo menos 5 caracteres).']);
    return Db.comLock(function () {
      const nova = lerNova_();
      const nome = 'igrejas_recusada_' + carimbo_() + '.json';
      const total = nova.obj && Array.isArray(nova.obj.registros) ? nova.obj.registros.length : null;
      const geradoEm = nova.obj && nova.obj._meta ? (nova.obj._meta.geradoEm || nova.obj._meta.atualizadoEm || '') : '';
      nova.arquivo.setName(nome);
      Db.esquecer(ERP.ARQ.igrejasNova);
      const log = registrarLog_({ acao: 'recusada', sha256: nova.sha, geradoEm: geradoEm, totalNovo: total, motivo: motivo, renomeadoPara: nome });
      esquecerStatus();
      return { recusado: true, registro: log };
    });
  }

  /* ------------------------------ igrejas do parque entre uma base e outra ------------------------------ */
  /**
   * Inclui na igrejas_parque.json as igrejas (códigos TOTVS) que ainda não estão nela — ex.: igreja que recebeu
   * máquina depois da última confirmação da base. Os dados vêm da igrejas.json em uso (com membros e tipo de imóvel).
   * Leve quando não falta nada: só lê a igrejas_parque.json. CHAMAR DENTRO DE Db.comLock(). Devolve os códigos incluídos.
   */
  function incluirNoParque(ids) {
    ids = (ids || []).map(Number).filter(function (x) { return x > 0; });
    if (!ids.length || !Db.existe(ERP.ARQ.igrejasParque)) return [];
    const o = Db.ler(ERP.ARQ.igrejasParque);
    const tem = {}; o.registros.forEach(function (g) { if (g && g.id != null) tem[g.id] = 1; });
    const faltam = ids.filter(function (id, i) { return !tem[id] && ids.indexOf(id) === i; });
    if (!faltam.length) return [];
    const novas = [];
    faltam.forEach(function (id) { const g = SvcPedidosMaquinas.igrejaDaBase(id); if (g) novas.push(resumoIgreja_(g)); });
    if (!novas.length) return [];
    o.registros = o.registros.concat(novas).sort(function (a, b) { return a.id - b.id; });
    Db.gravar(ERP.ARQ.igrejasParque, o, o._meta.rev);
    return novas.map(function (g) { return g.id; });
  }

  /** Correção única: inclui na igrejas_parque.json toda igreja com máquina em uso ou pedido pendente que ficou de fora. */
  function completarParque() {
    Auth.exigirAdmin();
    return Db.comLock(function () {
      const uso = usoNoParque_();
      const ids = Object.keys(uso.maquinas).concat(Object.keys(uso.pedidos));
      const incluidas = incluirNoParque(ids);
      return { conferidas: ids.length, incluidas: incluidas };
    });
  }

  return { status: status, analisar: analisar, confirmar: confirmar, recusar: recusar, esquecerStatus: esquecerStatus,
    incluirNoParque: incluirNoParque, completarParque: completarParque };
})();

/** Rodar pelo editor (Executar): inclui na igrejas_parque.json as igrejas com máquina/pedido que ficaram de fora. */
function completarIgrejasParque() { const r = SvcBaseIgrejas.completarParque(); Logger.log(JSON.stringify(r)); return r; }
