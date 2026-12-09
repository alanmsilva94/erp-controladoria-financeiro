/**
 * 43_Svc_Operacoes.gs — Operações por Cód. TOTVS (aba da página Máquinas de Cartão).
 *
 * Junta o Parque de máquinas (quais PDVs estão em cada igreja) e a base de igrejas (membros) com as
 * transações de cartão e Pix da Maquinas.
 *
 * FONTE DAS TRANSAÇÕES: a pasta do Drive "base de dados" (ID abaixo, ou a propriedade do script
 * TRANSACOES_PASTA_ID). Nela, o manifest.json lista os arquivos já convertidos dos originais da Maquinas:
 *   pix.json                             <- Pix.xlsx
 *   cartoes.p001.json, cartoes.p002.json <- Cartoes.csv (dividido em partes; só a 1ª parte tem cabeçalho)
 * Cada arquivo: { schema: 2, fonte, abas: { '<aba>': [[cabeçalho...], [linha...], ...] } }, com colunas
 * Data ("\u0001D:aaaa-mm-ddT..."), PDV, Valor, Status e Qtd (as linhas já vêm somadas).
 *
 * Ao abrir a aba, o ERP confere o manifest.json; se ele mudou desde a última leitura, relê os arquivos,
 * soma por PDV e mês e grava o resumo em maquinas/operacoes.json:
 *   _meta.fonte  = { pastaId, chave (id:data do manifest), geradoEm, lidoEm, por }
 *   _meta.cartao / _meta.pix = { arquivo, partes, linhas, aprovadas, ignoradas, total, de, ate, pdvs }
 *   registros = [{ pdv, m: { 'aaaa-mm': [qtdCartao, valorCartao, qtdPix, valorPix] } }]
 */
const SvcOperacoes = (function () {
  const PASTA_TRANSACOES_PADRAO = 'ID_DA_PASTA_DO_PAINEL';
  const POS = { cartao: [0, 1], pix: [2, 3] };   // posições de [qtd, valor] dentro do mês

  function pastaId_() {
    return PropertiesService.getScriptProperties().getProperty('TRANSACOES_PASTA_ID') || PASTA_TRANSACOES_PADRAO;
  }
  function garantir_() {
    if (!Db.existe(ERP.ARQ.operacoes)) Db.comLock(function () { Db.garantir(ERP.ARQ.operacoes, 'operacoes'); });
  }
  function norm_(s) { return Util.semAcento(s).replace(/\s+/g, ' ').trim(); }
  /** Arquivo pelo nome dentro da pasta (com nomes repetidos, o mais recente). */
  function arquivo_(pasta, nome) {
    const it = pasta.getFilesByName(nome);
    let melhor = null;
    while (it.hasNext()) { const f = it.next(); if (!f.isTrashed() && (!melhor || f.getLastUpdated().getTime() > melhor.getLastUpdated().getTime())) melhor = f; }
    return melhor;
  }
  function json_(f) {
    const t = f.getBlob().getDataAsString('UTF-8');
    try { return JSON.parse(t); } catch (e) { throw new Error('O arquivo ' + f.getName() + ' da base de transações não é um JSON válido.'); }
  }
  /** manifest.json da pasta de transações: { pasta, man, chave }. */
  function manifesto_() {
    let pasta;
    try { pasta = DriveApp.getFolderById(pastaId_()); } catch (e) { throw new Error('Não consegui abrir a pasta da base de transações no Drive.'); }
    const f = arquivo_(pasta, 'manifest.json');
    if (!f) throw new Error('A pasta da base de transações não tem o arquivo manifest.json.');
    return { pasta: pasta, man: json_(f), chave: f.getId() + ':' + f.getLastUpdated().getTime() };
  }
  /** 'aaaa-mm' de uma data da base ("\u0001D:2026-01-01T00:00:00", "2026-01-01", "01/01/2026" ou número do Excel). */
  function mes_(v) {
    if (typeof v === 'number' && v > 20000 && v < 80000) { const d = new Date(Math.round((v - 25569) * 86400000)); return d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2); }
    const t = String(v == null ? '' : v);
    let m = /(\d{4})-(\d{2})-\d{2}/.exec(t); if (m) return m[1] + '-' + m[2];
    m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(t); if (m) return m[3] + '-' + ('0' + m[2]).slice(-2);
    return '';
  }

  /** Índices das colunas a partir do cabeçalho (do campo 'colunas' do arquivo mensal ou da linha de cabeçalho). */
  function colunas_(cab, nome) {
    const c = cab.map(norm_);
    const col = { data: c.findIndex(function (x) { return x === 'data' || x.indexOf('data') === 0; }), hora: c.indexOf('hora'), pdv: c.indexOf('pdv'),
      valor: c.findIndex(function (x) { return x.indexOf('valor') >= 0; }), status: c.indexOf('status'), qtd: c.indexOf('qtd'),
      tipo: c.indexOf('tipo'), bandeira: c.indexOf('bandeira') };
    if (col.data < 0 || col.valor < 0 || col.pdv < 0) throw new Error('O arquivo ' + nome + ' não tem as colunas Data, PDV e Valor.');
    return col;
  }

  /** Lê um item do manifest (um arquivo ou várias partes) e soma por PDV e mês. */
  function lerItem_(pasta, item) {
    const partes = item.partes && item.partes.length ? item.partes : [item.arquivo];
    let col = null, tipo = null;
    const agg = {};
    let linhas = 0, aprov = 0, ign = 0, total = 0;
    partes.forEach(function (nome) {
      const f = arquivo_(pasta, nome);
      if (!f) throw new Error('O manifest.json cita o arquivo ' + nome + ', mas ele não está na pasta.');
      const o = json_(f);
      if (!tipo) tipo = /pix/i.test(String(o.fonte || item.relPath || nome)) ? 'pix' : 'cartao';
      if (o.colunas) col = colunas_(o.colunas, nome);   // base mensal: cada arquivo traz o cabeçalho em 'colunas'
      const abas = o.abas || {};
      Object.keys(abas).forEach(function (k) {
        (abas[k] || []).forEach(function (r) {
          if (!r || !r.length) return;
          const ehCab = r.every(function (c) { return typeof c === 'string' && c.indexOf('\u0001') < 0; }) && r.map(norm_).indexOf('pdv') >= 0;
          if (ehCab) {
            col = colunas_(r, nome);
            return;
          }
          if (!col) throw new Error('O arquivo ' + nome + ' começa sem cabeçalho (confira a ordem das partes no manifest.json).');
          linhas++;
          const q = col.qtd >= 0 ? Number(r[col.qtd]) || 0 : 1;
          if (col.status >= 0 && norm_(r[col.status]).indexOf('aprov') !== 0) { ign += q; return; }
          const pdv = parseInt(String(r[col.pdv]).replace(/\D/g, ''), 10), mes = mes_(r[col.data]), v = Number(r[col.valor]) || 0;
          if (!pdv || !mes || !q) { ign += q; return; }
          const p = agg[pdv] || (agg[pdv] = {}), a = p[mes] || (p[mes] = [0, 0]);
          a[0] += q; a[1] += v; aprov += q; total += v;
        });
      });
    });
    const meses = [];
    Object.keys(agg).forEach(function (k) { Object.keys(agg[k]).forEach(function (m) { agg[k][m][1] = Math.round(agg[k][m][1] * 100) / 100; meses.push(m); }); });
    meses.sort();
    return { tipo: tipo || 'cartao', dados: agg, resumo: { arquivo: item.relPath || partes.join(' + '), partes: partes, linhas: linhas, aprovadas: aprov, ignoradas: ign,
      total: Math.round(total * 100) / 100, de: meses[0] || '', ate: meses[meses.length - 1] || '', pdvs: Object.keys(agg).length } };
  }

  /**
   * Relê a base do Drive e grava o resumo. forcar = true relê mesmo sem mudança no manifest.json.
   * Devolve { atualizado }.
   */
  function sincronizar_(forcar) {
    garantir_();
    const atual = Db.ler(ERP.ARQ.operacoes);
    const mf = manifesto_();
    if (!forcar && atual._meta.fonte && atual._meta.fonte.chave === mf.chave) return { atualizado: false };
    if (Number(mf.man.schema) >= 3 && (mf.man.arquivos || []).length && (mf.man.arquivos || []).every(function (a) { return a.meses; })) return sincronizarMensal_(atual, mf, forcar);
    // Leitura e soma fora da trava (alguns segundos); dentro dela só a gravação.
    const lidos = (mf.man.arquivos || []).map(function (it) { return lerItem_(mf.pasta, it); });
    if (!lidos.length) throw new Error('O manifest.json não lista nenhum arquivo de transações.');
    const porPdv = {};
    lidos.forEach(function (l) {
      const pos = POS[l.tipo];
      Object.keys(l.dados).forEach(function (k) {
        const r = porPdv[k] || (porPdv[k] = { pdv: Number(k), m: {} });
        Object.keys(l.dados[k]).forEach(function (mes) {
          const a = r.m[mes] || (r.m[mes] = [0, 0, 0, 0]);
          a[pos[0]] += l.dados[k][mes][0]; a[pos[1]] = Math.round((a[pos[1]] + l.dados[k][mes][1]) * 100) / 100;
        });
      });
    });
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.operacoes);
      o.registros = Object.keys(porPdv).map(function (k) { return porPdv[k]; }).sort(function (a, b) { return a.pdv - b.pdv; });
      o._meta.cartao = null; o._meta.pix = null; o._meta.meses = null;
      lidos.forEach(function (l) {
        const ant = o._meta[l.tipo];
        o._meta[l.tipo] = !ant ? l.resumo : {   // dois arquivos do mesmo tipo: soma os resumos
          arquivo: ant.arquivo + ' + ' + l.resumo.arquivo, partes: ant.partes.concat(l.resumo.partes), linhas: ant.linhas + l.resumo.linhas,
          aprovadas: ant.aprovadas + l.resumo.aprovadas, ignoradas: ant.ignoradas + l.resumo.ignoradas, total: Math.round((ant.total + l.resumo.total) * 100) / 100,
          de: [ant.de, l.resumo.de].filter(String).sort()[0] || '', ate: [ant.ate, l.resumo.ate].filter(String).sort().pop() || '', pdvs: Math.max(ant.pdvs, l.resumo.pdvs) };
      });
      o._meta.fonte = { pastaId: pastaId_(), chave: mf.chave, geradoEm: mf.man.geradoEm || '', lidoEm: Util.agoraIso(), por: Auth.email() };
      Db.gravar(ERP.ARQ.operacoes, o, o._meta.rev);
      return { atualizado: true };
    });
  }

  /**
   * Base mensal (manifest schema 3: um arquivo por mês, com md5 em 'meses'). Relê só os meses cujo md5 mudou e
   * reaproveita o que já está em operacoes.json; _meta.meses guarda, por 'cartao:aaaa-mm' / 'pix:aaaa-mm',
   * { mes, md5, linhas, aprovadas, ignoradas, total } do que foi lido.
   */
  function sincronizarMensal_(atual, mf, forcar) {
    const incremental = !forcar && atual._meta.meses;
    const base = incremental ? atual._meta.meses : {};
    const porPdv = {};
    if (incremental) atual.registros.forEach(function (r) { porPdv[r.pdv] = { pdv: r.pdv, m: JSON.parse(JSON.stringify(r.m || {})) }; });
    function limpar(tipo, mes) {
      const pos = POS[tipo];
      Object.keys(porPdv).forEach(function (k) {
        const a = porPdv[k].m[mes]; if (!a) return;
        a[pos[0]] = 0; a[pos[1]] = 0;
        if (!a[0] && !a[1] && !a[2] && !a[3]) delete porPdv[k].m[mes];
      });
    }
    const meses = {}, fontes = {};
    let relidos = 0;
    (mf.man.arquivos || []).forEach(function (it) {
      const tipo = /pix/i.test(String(it.fonte || it.relPath || it.arquivo)) ? 'pix' : 'cartao', pos = POS[tipo];
      fontes[tipo] = it;
      (it.meses || []).forEach(function (m) {
        const k = tipo + ':' + m.mes;
        if (base[k] && base[k].md5 === m.md5) { meses[k] = base[k]; return; }
        const l = lerItem_(mf.pasta, { partes: m.partes || [m.arquivo], relPath: it.relPath });
        limpar(tipo, m.mes);
        Object.keys(l.dados).forEach(function (p) {
          const r = porPdv[p] || (porPdv[p] = { pdv: Number(p), m: {} });
          Object.keys(l.dados[p]).forEach(function (mes) {
            const a = r.m[mes] || (r.m[mes] = [0, 0, 0, 0]);
            a[pos[0]] += l.dados[p][mes][0]; a[pos[1]] = Math.round((a[pos[1]] + l.dados[p][mes][1]) * 100) / 100;
          });
        });
        meses[k] = { mes: m.mes, md5: m.md5, linhas: l.resumo.linhas, aprovadas: l.resumo.aprovadas, ignoradas: l.resumo.ignoradas, total: l.resumo.total };
        relidos++;
      });
    });
    Object.keys(base).forEach(function (k) { if (!meses[k]) limpar(k.split(':')[0], k.split(':')[1]); });   // mês que saiu do manifest
    if (!Object.keys(meses).length) throw new Error('O manifest.json não lista nenhum mês de transações.');
    const resumo = {};
    ['cartao', 'pix'].forEach(function (tipo) {
      const ks = Object.keys(meses).filter(function (k) { return k.indexOf(tipo + ':') === 0; }).sort();
      if (!ks.length) { resumo[tipo] = null; return; }
      const it = fontes[tipo] || {}, pos = POS[tipo], com = [];
      let li = 0, ap = 0, ig = 0, tot = 0, pdvs = 0;
      ks.forEach(function (k) { const x = meses[k]; li += x.linhas; ap += x.aprovadas; ig += x.ignoradas; tot += x.total; if (x.aprovadas) com.push(x.mes); });
      Object.keys(porPdv).forEach(function (p) { const m = porPdv[p].m; if (Object.keys(m).some(function (mm) { return m[mm][pos[0]] > 0; })) pdvs++; });
      resumo[tipo] = { arquivo: it.relPath || '', partes: it.partes || [], linhas: li, aprovadas: ap, ignoradas: ig, total: Math.round(tot * 100) / 100,
        de: com[0] || '', ate: com[com.length - 1] || '', pdvs: pdvs };
    });
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.operacoes);
      o.registros = Object.keys(porPdv).map(function (k) { return porPdv[k]; }).filter(function (r) { return Object.keys(r.m).length; })
        .sort(function (a, b) { return a.pdv - b.pdv; });
      o._meta.cartao = resumo.cartao; o._meta.pix = resumo.pix; o._meta.meses = meses;
      o._meta.fonte = { pastaId: pastaId_(), chave: mf.chave, geradoEm: mf.man.geradoEm || '', lidoEm: Util.agoraIso(), por: Auth.email(), mesesRelidos: relidos };
      Db.gravar(ERP.ARQ.operacoes, o, o._meta.rev);
      return { atualizado: true, mesesRelidos: relidos };
    });
  }

  /**
   * Linha do tempo dos PDVs a partir do Parque: { pdv: [{ data: 'aaaa-mm-dd' ('' = desde sempre), maq, igrejaId }] },
   * em ordem. Cada item diz "a partir desta data o PDV é desta máquina, nesta igreja".
   * Fontes: o estado inicial de cada máquina (o "de" da 1ª mudança de PDV / Cód. TOTVS no histórico, ou o valor atual)
   * a partir da data de ativação, e cada mudança de PDV ou de Cód. TOTVS do histórico (alteração na ficha ou substituição).
   * Data da mudança: a de pdvAnteriores[].ate para troca de PDV (data informada na substituição); para transferência de
   * igreja, a data informada na ficha (mudancas[].desde); senão, o dia do registro.
   * Mudanças de Cód. TOTVS:
   *   vazio -> código  = a igreja foi localizada: vale também para trás (o tempo "a identificar" passa a ser dela);
   *   código -> vazio  = máquina retirada sem destino: o PDV continua com a última igreja conhecida;
   *   código -> outro  = transferência a partir da data, ou correção de cadastro (vale para trás) quando marcada
   *                      como correção na ficha (tipo 'correcao') ou, nos registros antigos sem tipo, quando o motivo
   *                      diz que o código estava errado.
   */
  const CORRECAO_RE = /errad|incorret|corrigi|corre[cç][aã]o|o correto|equivoc|localizad|identificad/i;
  function linhaDoTempo_(maq) {
    const lt = {};
    const num = function (v) { const t = String(v == null ? '' : v).trim(); return /^\d+$/.test(t) ? Number(t) : null; };
    const dia = function (v) { const t = String(v || ''); return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : ''; };
    maq.forEach(function (m) {
      const meus = [];   // itens desta máquina (podem ser corrigidos para trás)
      function add(pdv, data, igrejaId, ord) { if (pdv != null) meus.push({ pdv: pdv, data: data, maq: m, igrejaId: igrejaId, ord: ord }); }
      const evs = [];
      (m.historico || []).forEach(function (h, i) {
        if (!h) return;
        const e = { em: String(h.em || ''), i: i, pdv: null, ig: null };
        (h.mudancas || []).forEach(function (x) {
          if (!x) return;
          if (x.campo === 'PDV') e.pdv = { de: num(x.de), para: num(x.para) };
          else if (x.campo === 'Código TOTVS') e.ig = { de: num(x.de), para: num(x.para), desde: dia(x.desde),
            correcao: x.tipo ? x.tipo === 'correcao' : CORRECAO_RE.test(String(h.motivo || '')) };
        });
        if (e.pdv || e.ig) evs.push(e);
      });
      evs.sort(function (a, b) { return a.em < b.em ? -1 : a.em > b.em ? 1 : a.i - b.i; });
      const p1 = evs.filter(function (e) { return e.pdv; })[0], g1 = evs.filter(function (e) { return e.ig; })[0];
      let pdv = p1 ? p1.pdv.de : num(m.pdv), ig = g1 ? g1.ig.de : num(m.igrejaId);
      add(pdv, dia(m.dataAtivacao), ig, '');
      evs.forEach(function (e) {
        let data = dia(e.em), novo = false;
        if (e.pdv) {
          const pa = (m.pdvAnteriores || []).filter(function (p) { return p && num(p.pdv) === e.pdv.de && dia(p.ate); }).pop();
          if (pa) data = dia(pa.ate);
          if (pdv !== e.pdv.para) novo = true;
          pdv = e.pdv.para;
        }
        if (e.ig && e.ig.para != null && e.ig.para !== ig) {
          if (ig == null || e.ig.correcao) {   // localizada ou corrigida: reescreve o passado desta máquina
            const de = ig;
            meus.forEach(function (x) { if (x.igrejaId === de) x.igrejaId = e.ig.para; });
          } else {
            novo = true;
            if (!e.pdv && e.ig.desde) data = e.ig.desde;
          }
          ig = e.ig.para;
        }
        if (novo) add(pdv, data, ig, e.em);
      });
      meus.forEach(function (x) { (lt[x.pdv] || (lt[x.pdv] = [])).push(x); });
    });
    Object.keys(lt).forEach(function (k) {
      lt[k].sort(function (a, b) { return a.data < b.data ? -1 : a.data > b.data ? 1 : a.ord < b.ord ? -1 : a.ord > b.ord ? 1 : 0; });
    });
    return lt;
  }

  /**
   * Titular de um PDV num mês ('aaaa-mm'): quem teve o PDV na maior parte dos dias do mês
   * (o movimento é somado por mês, então uma transferência no meio do mês leva o mês inteiro para um lado só).
   * Antes do primeiro registro da linha do tempo, vale o primeiro titular.
   */
  function titularNoMes_(linha, mes) {
    if (linha.length === 1) return linha[0];
    const a = Number(mes.slice(0, 4)), mm = Number(mes.slice(5, 7)), n = new Date(a, mm, 0).getDate(), dias = {};
    let melhor = 0;
    for (let d = 1; d <= n; d++) {
      const ds = mes + '-' + ('0' + d).slice(-2);
      let i = 0;
      for (let j = 0; j < linha.length; j++) { if (linha[j].data <= ds) i = j; else break; }
      dias[i] = (dias[i] || 0) + 1;
      if (dias[i] > (dias[melhor] || 0)) melhor = i;
    }
    return linha[melhor];
  }

  /**
   * Dados da tela: igrejas com máquinas ativas (e as somas mensais de cada PDV) e os PDVs com movimento
   * que não estão em máquina ativa. Os cálculos (totais, média, utilização) são feitos no navegador.
   */
  function dados() {
    Auth.exigir('operacoes.ver');
    let erroFonte = '';
    try { sincronizar_(false); }   // a tela abre mesmo se a pasta estiver com problema (mostra o aviso)
    catch (e) { erroFonte = e.message || String(e); console.warn('Operações: base de transações não lida: ' + erroFonte); }
    garantir_();
    const op = Db.ler(ERP.ARQ.operacoes);
    const porPdv = {};
    op.registros.forEach(function (r) { porPdv[r.pdv] = r.m || {}; });
    const maq = Db.ler(ERP.ARQ.maquinas).registros.filter(function (m) { return m.ativo !== false; });
    const igs = SvcMaquinas.indiceIgrejas(maq);

    // Cada mês de cada PDV vai para quem era o titular do PDV naquele mês (máquina + igreja), pela linha do tempo
    // do Parque. Assim, PDV que passou para outra máquina ou máquina transferida de igreja não leva o passado junto.
    const lt = linhaDoTempo_(maq);
    const grupos = {};   // pdv -> { 'maqId|igrejaId': { t: titular|null, m: { mes: [...] } } }
    Object.keys(porPdv).forEach(function (k) {
      const g = grupos[k] = {};
      Object.keys(porPdv[k]).forEach(function (mes) {
        const t = lt[k] ? titularNoMes_(lt[k], mes) : null;
        const ch = t ? t.maq.id + '|' + (t.igrejaId == null ? '' : t.igrejaId) : '';
        (g[ch] || (g[ch] = { t: t, m: {} })).m[mes] = porPdv[k][mes];
      });
    });

    const igrejas = {}, semCadastro = [];
    function igreja_(id) {
      if (!igrejas[id]) {
        const g = igs[id] || {};
        igrejas[id] = { id: id, nome: g.nome || '', tipo: g.tipo || '', uf: g.uf || '', municipio: g.municipio || '', regiao: g.regiao || '',
          membros: Number(g.membros) || 0, responsavel: g.responsavel || '', ativa: g.ativa !== false, maquinas: [], outros: [] };
      }
      return igrejas[id];
    }
    // Máquinas ativas alocadas em igreja: são as que contam em "Qtd. de máquinas" e na utilização.
    // Entram só os meses em que o PDV era desta máquina nesta igreja.
    maq.forEach(function (m) {
      if (!SvcMaquinas.ehAtiva(m) || m.igrejaId == null) return;
      const ch = m.id + '|' + m.igrejaId, g = m.pdv != null ? grupos[m.pdv] : null;
      igreja_(m.igrejaId).maquinas.push({ id: m.id, pdv: m.pdv, serie: m.serie, modelo: m.modelo, m: g && g[ch] ? g[ch].m : {} });
      if (g) delete g[ch];   // já entrou acima
    });
    // O resto do movimento (PDV anterior, máquina substituída/baixada/em estoque ou transferida de igreja): soma no total
    // da igreja que tinha o PDV naqueles meses, mas não conta na utilização.
    Object.keys(grupos).forEach(function (k) {
      const pdv = Number(k);
      Object.keys(grupos[k]).forEach(function (ch) {
        const t = grupos[k][ch].t, d = t ? t.maq : null;
        const situacao = !d ? 'Fora do parque' : d.pdv !== pdv ? 'PDV anterior'
          : d.igrejaId !== t.igrejaId && SvcMaquinas.emUso(d) ? (d.igrejaId == null ? 'Máquina retirada' : 'Máquina transferida') : SvcMaquinas.ROTULO_SIT[SvcMaquinas.situacao(d)];
        const item = { pdv: pdv, serie: d ? d.serie : '', modelo: d ? d.modelo : '', situacao: situacao, m: grupos[k][ch].m };
        if (t && t.igrejaId != null) igreja_(t.igrejaId).outros.push(item); else semCadastro.push(item);
      });
    });
    return {
      meta: { cartao: op._meta.cartao || null, pix: op._meta.pix || null, erroFonte: erroFonte,
        fonte: op._meta.fonte ? { geradoEm: op._meta.fonte.geradoEm, lidoEm: op._meta.fonte.lidoEm } : null },   // sem o ID da pasta: a tela não leva ao Drive
      igrejas: Object.keys(igrejas).map(function (k) { return igrejas[k]; }),
      semCadastro: semCadastro
    };
  }

  /** Botão "Ler a base agora": relê a pasta do Drive mesmo sem mudança no manifest.json. */
  function atualizar() {
    Auth.exigir('operacoes.importar');
    sincronizar_(true);
    return { atualizado: true };
  }

  /**
   * Movimentações (linhas da base de transações) dos PDVs pedidos, para a planilha do modal Gráficos.
   * p.pdvs: lista de PDVs da igreja. Devolve { linhas: [[data 'aaaa-mm-dd', hora, pdv, meio, forma, bandeira, status, qtd, valor]], geradoEm }.
   */
  function movimentos(p) {
    Auth.exigir('operacoes.ver');
    const pdvs = {};
    ((p && p.pdvs) || []).slice(0, 500).forEach(function (x) { const n = parseInt(String(x).replace(/\D/g, ''), 10); if (n) pdvs[n] = true; });
    if (!Object.keys(pdvs).length) throw ErroValidacao(['Esta igreja não tem PDV para buscar as movimentações.']);
    // Com p.igrejaId: só os meses em que o PDV era desta igreja (mesma regra da tela).
    const igId = p && /^\d+$/.test(String(p.igrejaId == null ? '' : p.igrejaId)) ? Number(p.igrejaId) : null;
    const lt = igId != null ? linhaDoTempo_(Db.ler(ERP.ARQ.maquinas).registros.filter(function (m) { return m.ativo !== false; })) : null;
    const daIgreja = {};
    function daIgreja_(pdv, data) {
      if (!lt || !lt[pdv] || !data) return true;
      const k = pdv + '|' + data.slice(0, 7);
      if (!(k in daIgreja)) { const t = titularNoMes_(lt[pdv], data.slice(0, 7)); daIgreja[k] = t.igrejaId === igId; }
      return daIgreja[k];
    }
    const mf = manifesto_(), linhas = [];
    (mf.man.arquivos || []).forEach(function (item) {
      const partes = item.partes && item.partes.length ? item.partes : [item.arquivo];
      let col = null, meio = null;
      partes.forEach(function (nome) {
        const f = arquivo_(mf.pasta, nome);
        if (!f) throw new Error('A base de transações está incompleta (falta o arquivo ' + nome + '). Avise o administrador do ERP.');
        const o = json_(f);
        if (!meio) meio = /pix/i.test(String(o.fonte || item.relPath || nome)) ? 'Pix' : 'Cartão';
        if (o.colunas) col = colunas_(o.colunas, nome);
        const abas = o.abas || {};
        Object.keys(abas).forEach(function (k) {
          (abas[k] || []).forEach(function (r) {
            if (!r || !r.length) return;
            const ehCab = r.every(function (c) { return typeof c === 'string' && c.indexOf('\u0001') < 0; }) && r.map(norm_).indexOf('pdv') >= 0;
            if (ehCab) {
              col = colunas_(r, nome);
              return;
            }
            if (!col) return;
            const pdv = parseInt(String(r[col.pdv]).replace(/\D/g, ''), 10);
            if (!pdvs[pdv]) return;
            const dt = String(r[col.data] == null ? '' : r[col.data]);
            let m = /(\d{4})-(\d{2})-(\d{2})/.exec(dt), data = m ? m[1] + '-' + m[2] + '-' + m[3] : '';
            if (!data) { m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(dt); if (m) data = m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2); }
            if (!daIgreja_(pdv, data)) return;
            const h = col.hora >= 0 ? r[col.hora] : '';
            linhas.push([data, typeof h === 'number' ? ('0' + h).slice(-2) + 'h' : String(h == null ? '' : h), pdv, meio,
              meio === 'Pix' ? 'Pix' : (col.tipo >= 0 ? String(r[col.tipo] || '') : ''), col.bandeira >= 0 ? String(r[col.bandeira] || '') : '',
              col.status >= 0 ? String(r[col.status] || '') : '', col.qtd >= 0 ? Number(r[col.qtd]) || 0 : 1, Math.round((Number(r[col.valor]) || 0) * 100) / 100]);
          });
        });
      });
    });
    linhas.sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : String(a[1]) < String(b[1]) ? -1 : String(a[1]) > String(b[1]) ? 1 : a[2] - b[2]; });
    return { linhas: linhas, geradoEm: mf.man.geradoEm || '' };
  }

  return { dados: dados, atualizar: atualizar, movimentos: movimentos, linhaDoTempo: linhaDoTempo_, titularNoMes: titularNoMes_ };
})();
