/**
 * 37_Svc_PedidosMaquinas.gs — Solicitação de Máquinas: igrejas que pedem uma máquina de cartão.
 *
 * Gravado SÓ por este serviço em maquinas/pedidos_maquinas.json (criado vazio no primeiro uso).
 * A igreja é buscada pelo código TOTVS na base completa maquinas/igrejas.json (Igrejas.xlsx -> conversor,
 * todas as igrejas, com e sem máquina) e os dados dela são COPIADOS para o registro no momento em que a
 * solicitação é salva (nome, tipo, endereço, município/UF, região, status, responsável, telefone).
 * Responsável, telefone e e-mail podem ser ajustados no formulário; o e-mail sugerido vem de contatos_igreja.json.
 *
 * Registro: { id: 'PED-00001', igrejaId, igreja: {...cópia da base}, responsavel, telefone, emails: [..],
 *             dataSolicitacao: 'aaaa-mm-dd', status, statusData, historico: [{status, em, por}], obs,
 *             rev, ativo, criadoEm, criadoPor, atualizadoEm, atualizadoPor }
 */
const SvcPedidosMaquinas = (function () {
  const STATUS = ['Pendente', 'Atendida', 'Cancelada'];
  const CAMPOS_IGREJA = ['id', 'nome', 'nomeFantasia', 'tipo', 'endereco', 'bairro', 'municipio', 'uf', 'cep', 'regiao', 'subRegiao', 'status', 'ativa', 'telefone', 'telefoneOriginal',
    'responsavel', 'respFinanceiro', 'membros', 'tipoImovel'];

  function garantir_() {
    if (!Db.existe(ERP.ARQ.pedidos)) Db.comLock(function () { Db.garantir(ERP.ARQ.pedidos, 'pedidos_maquinas'); });
  }

  /** Igreja pela base completa (igrejas.json). Resultado de cada código fica no cache até a base mudar. */
  function igrejaDaBase_(codigo) {
    if (!Db.existe(ERP.ARQ.igrejas))
      throw new Error('A base de igrejas ainda não foi confirmada no ERP. Suba a igrejas_nova.json gerada pelo conversor e confirme em Configurações › Base de igrejas.');
    const chave = 'erp:ig2:' + Db.versao(ERP.ARQ.igrejas) + ':' + codigo;
    const cache = CacheService.getScriptCache();
    try { const t = cache.get(chave); if (t) return t === '-' ? null : JSON.parse(t); } catch (e) {}
    // Arquivo grande (~5 MB): lido direto do Drive, sem guardar o conteúdo inteiro no cache.
    const regs = Db.ler(ERP.ARQ.igrejas, { semCache: true }).registros;
    let g = null;
    for (let i = 0; i < regs.length; i++) if (regs[i].id === codigo) { g = regs[i]; break; }
    const r = g ? CAMPOS_IGREJA.reduce(function (o, k) { if (g[k] != null) o[k] = g[k]; return o; }, {}) : null;
    try { cache.put(chave, r ? JSON.stringify(r) : '-', ERP.CACHE_TTL); } catch (e) {}
    return r;
  }

  function codigo_(v) {
    const t = Util.texto(v);
    if (!/^\d+$/.test(t)) throw ErroValidacao(['Informe o código TOTVS da igreja (somente números).']);
    return Number(t);
  }

  /** Máquinas no parque por igreja (para avisar quando a igreja já tem máquina). */
  function maquinasPorIgreja_() {
    const n = {};
    Db.ler(ERP.ARQ.maquinas).registros.forEach(function (m) { if (SvcMaquinas.ehAtiva(m) && m.igrejaId != null) n[m.igrejaId] = (n[m.igrejaId] || 0) + 1; });
    return n;
  }
  function emailsDe_(igrejaId) {
    const r = Db.ler(ERP.ARQ.contatos).registros.filter(function (x) { return x.ativo !== false && x.igrejaId === igrejaId; })[0];
    return r ? r.emails : [];
  }

  /* ----------------------- formulário externo (caixa de entrada) ----------------------- */
  /**
   * O formulário externo (projeto separado, aberto às igrejas sem login) NÃO grava no pedidos_maquinas.json:
   * ele cria um arquivo por envio em maquinas/pedidos_externos/pedido_<código TOTVS>.json.
   * Aqui o ERP traz esses envios para a coleção, dentro da própria trava e do próprio cache (Db), e manda
   * o arquivo para a lixeira. Roda toda vez que alguém abre a tela Solicitação de Máquinas.
   */
  const PASTA_EXTERNOS = 'maquinas/pedidos_externos';
  const AUTOR_EXTERNO = 'formulário externo';
  const MAX_EXTERNOS_POR_VEZ = 50;

  function arquivosExternos_() {
    const chave = 'erp:id:pasta:' + PASTA_EXTERNOS, cache = CacheService.getScriptCache();
    let pasta = null;
    try { const id = cache.get(chave); if (id) pasta = DriveApp.getFolderById(id); } catch (e) { pasta = null; }
    if (!pasta) { pasta = Db.pasta(PASTA_EXTERNOS, true); try { cache.put(chave, pasta.getId(), ERP.CACHE_TTL); } catch (e) {} }
    const it = pasta.getFiles(), l = [];
    while (it.hasNext() && l.length < MAX_EXTERNOS_POR_VEZ) {
      const f = it.next();
      if (!f.isTrashed() && /^pedido_\d+\.json$/.test(f.getName())) l.push(f);
    }
    return l;
  }

  /** Várias igrejas de uma vez: usa o mesmo cache de igrejaDaBase_ e abre a igrejas.json no máximo 1 vez. */
  function igrejasDaBase_(codigos) {
    const res = {}, faltam = {}, cache = CacheService.getScriptCache();
    if (!codigos.length || !Db.existe(ERP.ARQ.igrejas)) return res;
    const prefixo = 'erp:ig2:' + Db.versao(ERP.ARQ.igrejas) + ':';
    codigos.forEach(function (c) {
      let t = null;
      try { t = cache.get(prefixo + c); } catch (e) {}
      if (t) { if (t !== '-') res[c] = JSON.parse(t); } else faltam[c] = 1;
    });
    if (Object.keys(faltam).length) {
      const regs = Db.ler(ERP.ARQ.igrejas, { semCache: true }).registros;
      for (let i = 0; i < regs.length; i++) {
        const g = regs[i];
        if (!g || !faltam[g.id]) continue;
        res[g.id] = CAMPOS_IGREJA.reduce(function (o, k) { if (g[k] != null) o[k] = g[k]; return o; }, {});
        try { cache.put(prefixo + g.id, JSON.stringify(res[g.id]), ERP.CACHE_TTL); } catch (e) {}
      }
    }
    return res;
  }

  /** Traz os envios do formulário externo para a coleção. Devolve quantos entraram. */
  function importarExternos_() {
    const arquivos = arquivosExternos_();
    if (!arquivos.length) return 0;
    // Leitura dos envios e da base de igrejas fora da trava (pode levar alguns segundos); dentro dela só a gravação.
    const envios = [], ruins = [];
    arquivos.forEach(function (f) {
      let d = null;
      try { d = JSON.parse(f.getBlob().getDataAsString('UTF-8')); } catch (e) { d = null; }
      const igrejaId = d ? Number(d.igrejaId) : NaN, protocolo = d ? Util.texto(d.protocolo) : '';
      if (!d || !protocolo || !isFinite(igrejaId) || igrejaId % 1 !== 0) { ruins.push(f); return; }
      envios.push({ arquivo: f, d: d, igrejaId: igrejaId, protocolo: protocolo });
    });
    const igrejas = igrejasDaBase_(envios.map(function (e) { return e.igrejaId; }));

    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.pedidos), todos = o.registros, agora = Util.agoraIso(), hoje = Util.hojeIso();
      let prox = 0, novos = 0, mudou = false;
      todos.forEach(function (x) { const n = parseInt(String(x.id).replace(/\D/g, ''), 10); if (n > prox) prox = n; });
      const prontos = [];
      envios.forEach(function (e) {
        const d = e.d, igreja = igrejas[e.igrejaId];
        if (!igreja) { ruins.push(e.arquivo); return; }
        prontos.push(e);
        // Já entrou numa execução anterior (a gravação deu certo, mas o arquivo não chegou a sair da pasta).
        if (todos.some(function (x) { return x.protocoloExterno === e.protocolo || (x.protocolosAnexados || []).indexOf(e.protocolo) >= 0; })) return;
        const responsavel = Util.texto(d.responsavel).slice(0, 120), telefone = Util.texto(d.telefone).slice(0, 30);
        const emails = SvcContatos.separarEmails(d.emails).filter(function (m) { return !SvcContatos.validarEmails([m]).length; }).slice(0, 5);
        const recebido = /^\d{4}-\d{2}-\d{2}T/.test(Util.texto(d.recebidoEm)) ? Util.texto(d.recebidoEm) : agora;
        const dataSol = recebido.slice(0, 10) > hoje ? hoje : recebido.slice(0, 10);
        const obs = Util.texto(d.obs).slice(0, 2000);
        const qtdExt = Math.min(5, Math.max(1, parseInt(d.quantidade, 10) || 1));   // o formulário externo aceita de 1 a 5
        const pend = todos.filter(function (x) { return x.ativo !== false && x.igrejaId === e.igrejaId && x.status === 'Pendente'; })[0];
        if (pend) {
          // A igreja já tem uma solicitação pendente (regra: só uma por igreja): o envio vira anotação nela.
          const nota = 'Formulário externo ' + e.protocolo + ' em ' + dataSol.split('-').reverse().join('/') + ': ' +
            [qtdExt + (qtdExt === 1 ? ' máquina' : ' máquinas'), responsavel, telefone, emails.join('; ')].filter(String).join(', ') + (obs ? ' — ' + obs : '');
          pend.obs = ((pend.obs ? pend.obs + '\n' : '') + nota).slice(0, 2000);
          pend.protocolosAnexados = (pend.protocolosAnexados || []).concat([e.protocolo]);
          pend.rev = Number(pend.rev || 0) + 1;
          pend.atualizadoEm = agora; pend.atualizadoPor = AUTOR_EXTERNO;
        } else {
          todos.push({ id: 'PED-' + ('0000' + (++prox)).slice(-5), origem: 'formulario', protocoloExterno: e.protocolo,
            verificacaoExterna: d.verificacao === 'cep_conferido' ? 'cep_conferido' : 'so_codigo',   // o CEP é opcional no formulário
            historico: [{ status: 'Pendente', em: recebido, por: AUTOR_EXTERNO }], rev: 1, ativo: true,
            criadoEm: recebido, criadoPor: AUTOR_EXTERNO, igrejaId: e.igrejaId, igreja: igreja,
            responsavel: responsavel, telefone: telefone, emails: emails, dataSolicitacao: dataSol, obs: obs, quantidade: qtdExt,
            status: 'Pendente', statusData: dataSol, atualizadoEm: agora, atualizadoPor: AUTOR_EXTERNO });
          novos++;
        }
        mudou = true;
      });
      if (mudou) Db.gravar(ERP.ARQ.pedidos, o, o._meta.rev);
      // Só depois de gravado: o arquivo sai da caixa de entrada (lixeira do Drive, recuperável por 30 dias).
      prontos.forEach(function (e) {
        try { e.arquivo.setName('importado_' + e.protocolo + '.json'); e.arquivo.setTrashed(true); }
        catch (err) { console.warn('Formulário externo: não consegui arquivar ' + e.protocolo + ': ' + err.message); }
      });
      // Arquivo ilegível ou de igreja que não está na base: fica na pasta com outro nome, para alguém olhar.
      ruins.forEach(function (f) {
        try { f.setName('erro_' + Utilities.formatDate(new Date(), ERP.FUSO, 'yyyyMMdd_HHmmss') + '_' + f.getName()); } catch (err) {}
      });
      return novos;
    });
  }

  /** Lista das solicitações (mais recentes primeiro na tela). */
  function listar() {
    Auth.exigir('pedidos.ver');
    garantir_();
    let importadas = 0;
    try { importadas = importarExternos_(); }   // nunca deixa a tela sem abrir por causa do formulário externo
    catch (e) { console.warn('Importação do formulário externo falhou: ' + (e && e.message)); }
    const o = Db.ler(ERP.ARQ.pedidos), nm = maquinasPorIgreja_();
    return {
      rev: o._meta.rev, status: STATUS, importadas: importadas,
      baseIgrejas: Db.existe(ERP.ARQ.igrejas) ? Db.modificadoEm(ERP.ARQ.igrejas) : null,
      registros: o.registros.filter(function (r) { return r.ativo !== false; })
        .map(function (r) { return Object.assign({}, r, { quantidade: Number(r.quantidade) || 1, maquinasNoParque: nm[r.igrejaId] || 0 }); })   // pedidos antigos, sem o campo: 1 máquina
    };
  }

  /** Busca a igreja pelo código TOTVS para o formulário: dados da base, e-mails já cadastrados, máquinas e pedidos abertos. */
  function buscarIgreja(codigo) {
    Auth.exigir('pedidos.ver');
    const id = codigo_(codigo);
    const g = igrejaDaBase_(id);
    if (!g) throw ErroValidacao(['O código TOTVS ' + id + ' não existe na base de igrejas.']);
    garantir_();
    const abertos = Db.ler(ERP.ARQ.pedidos).registros.filter(function (r) { return r.ativo !== false && r.igrejaId === id && r.status === 'Pendente'; })
      .map(function (r) { return { id: r.id, dataSolicitacao: r.dataSolicitacao }; });
    return { igreja: g, emails: emailsDe_(id), maquinasNoParque: maquinasPorIgreja_()[id] || 0, pendentes: abertos };
  }

  function dataIso_(v) {
    const t = Util.texto(v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
    return Util.brParaIso(t);
  }

  /** Observação: texto todo em MAIÚSCULAS ou todo em minúsculas vira minúsculo; a 1ª letra de cada parágrafo e de cada frase fica maiúscula. */
  function frase_(t) {
    const letras = t.replace(/[^A-Za-zÀ-ÖØ-öø-ÿ]/g, '');
    if (!letras) return t;
    const s = letras === letras.toUpperCase() || letras === letras.toLowerCase() ? t.toLowerCase() : t;
    return s.replace(/(^\s*|\n\s*|[.!?]\s+)([a-zà-öø-ÿ])/g, function (m, a, b) { return a + b.toUpperCase(); });
  }

  /** Cria ou edita. dados.id vazio = nova. Para editar, dados.rev deve ser a rev lida. */
  function salvar(dados) {
    Auth.exigir(dados.id ? 'pedidos.alterar' : 'pedidos.incluir');
    garantir_();
    const igrejaId = codigo_(dados.igrejaId);
    const erros = [];
    const emails = SvcContatos.separarEmails(dados.emails);
    erros.push.apply(erros, SvcContatos.validarEmails(emails));
    const dataSol = dataIso_(dados.dataSolicitacao);
    if (!dataSol) erros.push('Informe a data da solicitação.');
    else if (dataSol > Util.hojeIso()) erros.push('A data da solicitação não pode ser futura.');
    const status = Util.texto(dados.status) || 'Pendente';
    if (STATUS.indexOf(status) < 0) erros.push('Status inválido: ' + status + '.');
    const obs = frase_(Util.texto(dados.obs));
    if (obs.length > 2000) erros.push('A observação passou de 2.000 caracteres.');
    // Quantidade de máquinas pedidas. Se a tela não enviar o campo, mantém a que já estava gravada (ou 1).
    const qtdTxt = Util.texto(dados.quantidade);
    const quantidade = qtdTxt === '' ? null : (/^\d{1,2}$/.test(qtdTxt) ? Number(qtdTxt) : 0);
    if (quantidade !== null && quantidade < 1) erros.push('Informe a quantidade de máquinas (de 1 a 99).');
    if (erros.length) throw ErroValidacao(erros);

    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.pedidos), todos = o.registros;
      const agora = Util.agoraIso(), quem = Auth.email();
      const idx = dados.id ? todos.findIndex(function (x) { return x.id === dados.id; }) : -1;
      if (dados.id && idx < 0) throw new Error('Solicitação não encontrada: ' + dados.id);
      const antes = idx >= 0 ? todos[idx] : null;
      if (antes && antes.ativo === false) throw new Error('Esta solicitação foi excluída.');
      if (antes && Number(dados.rev) !== Number(antes.rev))
        throw ErroConflito('A solicitação ' + antes.id + ' foi alterada por ' + antes.atualizadoPor + ' em ' + antes.atualizadoEm + '. Recarregue antes de salvar.');
      if (status === 'Pendente') {
        const dup = todos.filter(function (x) { return x.ativo !== false && x.id !== (antes && antes.id) && x.igrejaId === igrejaId && x.status === 'Pendente'; })[0];
        if (dup) throw ErroValidacao(['Esta igreja já tem uma solicitação pendente (' + dup.id + ', de ' + dup.dataSolicitacao.split('-').reverse().join('/') + '). Edite a existente.']);
      }
      // Dados da igreja: copiados da base na inclusão ou quando o código muda; na edição comum ficam como foram salvos.
      let igreja = antes && antes.igrejaId === igrejaId ? antes.igreja : null;
      if (!igreja) {
        igreja = igrejaDaBase_(igrejaId);
        if (!igreja) throw ErroValidacao(['O código TOTVS ' + igrejaId + ' não existe na base de igrejas.']);
      }
      let prox = 0;
      todos.forEach(function (x) { const n = parseInt(String(x.id).replace(/\D/g, ''), 10); if (n > prox) prox = n; });
      const r = antes ? Util.copia(antes) : { id: 'PED-' + ('0000' + (prox + 1)).slice(-5), origem: 'sistema', historico: [], rev: 0, ativo: true, criadoEm: agora, criadoPor: quem };
      r.igrejaId = igrejaId;
      r.igreja = igreja;
      r.responsavel = Util.texto(dados.responsavel);
      r.telefone = Util.texto(dados.telefone);
      r.emails = emails;
      r.dataSolicitacao = dataSol;
      r.obs = obs;
      r.quantidade = quantidade !== null ? quantidade : (Number(r.quantidade) || 1);
      if (!antes || antes.status !== status) {
        r.status = status; r.statusData = Util.hojeIso();
        r.historico = (r.historico || []).concat([{ status: status, em: agora, por: quem }]);
      }
      r.rev = Number(r.rev || 0) + 1;
      r.atualizadoEm = agora; r.atualizadoPor = quem;
      if (idx >= 0) todos[idx] = r; else todos.push(r);
      const meta = Db.gravar(ERP.ARQ.pedidos, o, o._meta.rev);
      return { salvo: true, registro: Object.assign({}, r, { maquinasNoParque: maquinasPorIgreja_()[igrejaId] || 0 }), revColecao: meta.rev };
    });
  }

  /** Exclusão lógica (o registro continua no arquivo com ativo = false). */
  function excluir(id, rev) {
    Auth.exigir('pedidos.excluir');
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.pedidos);
      const r = o.registros.filter(function (x) { return x.id === id; })[0];
      if (!r || r.ativo === false) throw new Error('Solicitação não encontrada: ' + id);
      if (Number(rev) !== Number(r.rev)) throw ErroConflito('A solicitação foi alterada por outra pessoa. Recarregue.');
      r.ativo = false; r.rev++; r.atualizadoEm = Util.agoraIso(); r.atualizadoPor = Auth.email();
      Db.gravar(ERP.ARQ.pedidos, o, o._meta.rev);
      return { excluido: true };
    });
  }

  return { listar: listar, buscarIgreja: buscarIgreja, salvar: salvar, excluir: excluir, igrejaDaBase: igrejaDaBase_, STATUS: STATUS };
})();
