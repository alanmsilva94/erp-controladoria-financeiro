/**
 * 33_Svc_Extratos.gs — Controle de Extratos (checklist mensal de extratos por conta).
 *
 * Fonte oficial: extratos/extratos_<ano>.json (registros) + cadastros/contas_bancarias.json (contas)
 * + sistema/parametros.json (extratos.diasAtraso, modoAtraso, responsavelPadrao, textoEscalada).
 * Tudo gravado SÓ por este serviço (antes ficava no localStorage do navegador).
 *
 * Regras preservadas do "Controle de Extratos.html":
 *  - status: vazio | solicitado | enviado | pendente | na;
 *  - marcar "solicitado" preenche dataSolic = hoje (se vazia); "enviado" preenche dataReceb = hoje (se vazia);
 *  - voltar para "vazio" limpa datas, responsável e observação (e o registro deixa de existir);
 *  - responsável padrão aplicado quando o registro não tem responsável;
 *  - atraso: "solicitado" há mais de diasAtraso dias; no modo "status" vira "pendente" (status efetivo);
 *  - tipo da conta pelo nome ("C/C" = Conta Corrente, "poupan" = Poupança, demais = Investimento);
 *  - instituição detectada pelo nome; renomear guarda o nome anterior (histórico preservado);
 *  - ações em lote com desfazer.
 * Mês: 1 a 12 (no sistema antigo era 0 a 11; a migração já converteu).
 */
const SvcExtratos = (function () {
  const COL = 'extratos';
  const STATUS = ['vazio', 'solicitado', 'enviado', 'pendente', 'na'];

  function arq_(ano) { return 'extratos/extratos_' + Number(ano) + '.json'; }
  function params_() { return Db.ler(ERP.ARQ.parametros).extratos; }
  function idReg_(ano, contaId, mes) { return ano + '-' + contaId + '-' + ('0' + mes).slice(-2); }

  function tipoPorNome(nome) {
    const n = Util.texto(nome).toLowerCase();
    if (/\bc\/c\b/.test(n)) return 'Conta Corrente';
    if (n.indexOf('poupan') >= 0) return 'Poupança';
    return 'Investimento';
  }
  function detectarInstituicao(nome) {
    const n = Util.texto(nome).toLowerCase();
    const regras = [['banco do brasil', 'Banco do Brasil'], [/^bb\b/, 'Banco do Brasil'], ['cef', 'CEF'], ['caixa', 'CEF'],
      ['bradesco', 'Bradesco'], ['itaú', 'Itaú'], ['itau', 'Itaú'], ['santander', 'Santander'], [/^xp\b/, 'XP Investimentos'],
      ['btg', 'BTG'], ['safra', 'Safra'], ['ágora', 'Ágora'], ['agora', 'Ágora'], ['az quest', 'BNY'], ['bny', 'BNY'],
      ['daycoval', 'Daycoval']];
    for (let i = 0; i < regras.length; i++) {
      const c = regras[i][0];
      if (c instanceof RegExp ? c.test(n) : n.indexOf(c) >= 0) return regras[i][1];
    }
    return 'Outros';
  }

  function diasDesde_(iso) {
    if (!iso) return null;
    const a = new Date(iso + 'T00:00:00'), h = new Date(Util.hojeIso() + 'T00:00:00');
    if (isNaN(a)) return null;
    return Math.max(0, Math.round((h - a) / 86400000));
  }
  function emAtraso_(r, p) { return r.status === 'solicitado' && (diasDesde_(r.dataSolic) || 0) > p.diasAtraso; }
  function statusEfetivo_(r, p) { return (p.modoAtraso === 'status' && emAtraso_(r, p)) ? 'pendente' : r.status; }

  /* ----------------------------- consultas ----------------------------- */
  let anosMemo_ = null;
  function anosArq_() {
    if (!anosMemo_) anosMemo_ = Db.listar('extratos').map(function (n) { const m = /^extratos_(\d{4})\.json$/.exec(n); return m ? Number(m[1]) : 0; })
      .filter(Boolean).sort();
    return anosMemo_;
  }
  /** Tudo que a tela precisa para um exercício. */
  function carregar(ano) {
    Auth.exigir('extratos.ver');
    ano = Number(ano) || Number(Util.hojeIso().slice(0, 4));
    const contas = Db.ler(ERP.ARQ.contas);
    const regs = anosArq_().indexOf(ano) >= 0 ? Db.ler(arq_(ano)) : { _meta: { rev: 0 }, registros: [] };
    const p = params_();
    const anos = anosArq_();
    return {
      ano: ano, anosDisponiveis: anos, parametros: p,
      contas: contas.registros.sort(function (a, b) { return a.ordem - b.ordem; }), revContas: contas._meta.rev,
      registros: regs.registros.filter(function (r) { return r.ativo !== false; }).map(function (r) {
        return Object.assign({}, r, { statusEfetivo: statusEfetivo_(r, p), emAtraso: emAtraso_(r, p), dias: diasDesde_(r.dataSolic) });
      }),
      instituicoes: Db.ler(ERP.ARQ.instituicoes).registros
    };
  }

  /** Indicadores do exercício (para a tela e para o Início). */
  function resumo(ano) {
    const d = carregar(ano);
    const hoje = Util.hojeIso(), anoAtual = Number(hoje.slice(0, 4));
    const ultimoMes = d.ano < anoAtual ? 12 : d.ano > anoAtual ? 0 : Number(hoje.slice(5, 7)) - 1; // meses já encerrados
    const ativas = d.contas.filter(function (c) { return c.ativo !== false; });
    const porChave = {};
    d.registros.forEach(function (r) { porChave[r.contaId + '|' + r.mes] = r; });
    const t = { esperados: 0, enviados: 0, solicitados: 0, pendentes: 0, naoSolicitados: 0, naoSeAplica: 0, atrasados: 0 };
    ativas.forEach(function (c) {
      for (let m = 1; m <= ultimoMes; m++) {
        const r = porChave[c.id + '|' + m];
        const s = r ? r.statusEfetivo : 'vazio';
        if (s === 'na') { t.naoSeAplica++; continue; }
        t.esperados++;
        if (s === 'enviado') t.enviados++;
        else if (s === 'solicitado') t.solicitados++;
        else if (s === 'pendente') t.pendentes++;
        else t.naoSolicitados++;
        if (r && r.emAtraso) t.atrasados++;
      }
    });
    t.percentualRecebido = t.esperados ? Math.round(1000 * t.enviados / t.esperados) / 10 : 0;
    t.porMes = [];
    for (let m = 1; m <= 12; m++) {
      let env = 0, tot = 0;
      ativas.forEach(function (c) { const r = porChave[c.id + '|' + m]; const s = r ? r.statusEfetivo : 'vazio'; if (s === 'na') return; tot++; if (s === 'enviado') env++; });
      t.porMes.push({ mes: m, enviados: env, esperados: tot, pct: tot ? Math.round(100 * env / tot) : 0 });
    }
    t.ano = d.ano; t.mesesEncerrados = ultimoMes; t.contasAtivas = ativas.length;
    return t;
  }

  /* ----------------------------- gravação ----------------------------- */
  /** Aplica as regras de status a um registro (antigo aplicarStatus). */
  function aplicarRegras_(atual, novo, p) {
    const r = Object.assign({ status: 'vazio', dataSolic: '', dataReceb: '', responsavel: '', obs: '' }, atual || {}, novo);
    if (STATUS.indexOf(r.status) < 0) throw ErroValidacao(['Status inválido: ' + r.status + '.']);
    ['dataSolic', 'dataReceb'].forEach(function (k) {
      if (r[k] && !/^\d{4}-\d{2}-\d{2}$/.test(r[k])) throw ErroValidacao(['Data inválida em ' + k + ' (use AAAA-MM-DD).']);
    });
    if (novo.status === 'solicitado' && !r.dataSolic) r.dataSolic = Util.hojeIso();
    if (novo.status === 'enviado' && !r.dataReceb) r.dataReceb = Util.hojeIso();
    // clique/lote só com o status "vazio" = limpar tudo (no formulário de edição os campos vêm preenchidos)
    if (novo.status === 'vazio' && Object.keys(novo).length === 1) { r.dataSolic = ''; r.dataReceb = ''; r.obs = ''; r.responsavel = ''; }
    if (!r.responsavel && p.responsavelPadrao && r.status !== 'vazio') r.responsavel = p.responsavelPadrao;
    r.obs = Util.texto(r.obs); r.responsavel = Util.texto(r.responsavel);
    return r;
  }

  /**
   * Grava um ou vários registros numa única gravação (lote).
   * itens: [{ contaId, mes, rev, status?, dataSolic?, dataReceb?, responsavel?, obs? }]
   * rev = rev que a tela leu (0/null para registro que ainda não existia).
   * Devolve { registros, antes } — 'antes' serve para o botão Desfazer.
   */
  function gravar(ano, itens) {
    Auth.exigir('extratos.status');
    ano = Number(ano);
    if (!ano || !Array.isArray(itens) || !itens.length) throw ErroValidacao(['Nada para gravar.']);
    return Db.comLock(function () {
      Db.garantir(arq_(ano), 'extratos', { ano: ano }); anosMemo_ = null;
      const o = Db.ler(arq_(ano));
      const contas = {}; Db.ler(ERP.ARQ.contas).registros.forEach(function (c) { contas[c.id] = c; });
      const p = params_(), agora = Util.agoraIso(), quem = Auth.email();
      const idx = {}; o.registros.forEach(function (r, i) { idx[r.id] = i; });
      const saida = [], antes = [];
      itens.forEach(function (it) {
        const mes = Number(it.mes);
        if (!contas[it.contaId]) throw ErroValidacao(['Conta inexistente: ' + it.contaId + '.']);
        if (!(mes >= 1 && mes <= 12)) throw ErroValidacao(['Mês inválido: ' + it.mes + '.']);
        const id = idReg_(ano, it.contaId, mes);
        const i = idx[id], atual = i !== undefined && o.registros[i].ativo !== false ? o.registros[i] : null;
        if (Number(it.rev || 0) !== Number(atual ? atual.rev : 0))
          throw ErroConflito('O extrato de ' + contas[it.contaId].nome + ' (mês ' + mes + ') foi alterado por ' +
            (atual ? atual.atualizadoPor : 'outra pessoa') + '. Recarregue.');
        antes.push(atual ? Util.copia(atual) : { id: id, contaId: it.contaId, mes: mes, status: 'vazio', rev: 0 });
        const novo = {};
        ['status', 'dataSolic', 'dataReceb', 'responsavel', 'obs'].forEach(function (k) { if (it[k] !== undefined) novo[k] = it[k]; });
        const r = aplicarRegras_(atual, novo, p);
        const vazio = r.status === 'vazio' && !r.obs && !r.dataSolic && !r.dataReceb && !r.responsavel;
        Object.assign(r, { id: id, ano: ano, contaId: it.contaId, mes: mes, ativo: !vazio,
          rev: Number(atual ? atual.rev : (i !== undefined ? o.registros[i].rev : 0)) + 1,
          criadoEm: atual ? atual.criadoEm : agora, criadoPor: atual ? atual.criadoPor : quem,
          atualizadoEm: agora, atualizadoPor: quem });
        if (i !== undefined) o.registros[i] = r; else { idx[id] = o.registros.length; o.registros.push(r); }
        saida.push(r);
      });
      Db.gravar(arq_(ano), o, o._meta.rev);
      return { registros: saida.map(function (r) { return Object.assign({}, r, { statusEfetivo: statusEfetivo_(r, p), emAtraso: emAtraso_(r, p), dias: diasDesde_(r.dataSolic) }); }), antes: antes };
    });
  }

  /** Atalho: mesmo status para vários (conta, mês). alvos: [{contaId, mes, rev}] */
  function lote(ano, alvos, status) {
    return gravar(ano, alvos.map(function (a) { return { contaId: a.contaId, mes: a.mes, rev: a.rev, status: status }; }));
  }

  /** Desfazer: regrava o estado 'antes' devolvido por gravar/lote. revAtuais: {id: rev} lidas após a gravação. */
  function desfazer(ano, antes, revAtuais) {
    return gravar(ano, antes.map(function (a) {
      return { contaId: a.contaId, mes: a.mes, rev: revAtuais[a.id], status: a.status || 'vazio',
        dataSolic: a.dataSolic || '', dataReceb: a.dataReceb || '', responsavel: a.responsavel || '', obs: a.obs || '' };
    }));
  }

  /* ----------------------------- contas ----------------------------- */
  /** Cria/edita conta. dados: { id?, rev?, nome, tipo?, instituicao?, agencia?, identificador?, ativo? } */
  function salvarConta(dados) {
    Auth.exigir(dados.id ? 'extratos.conta_alterar' : 'extratos.conta_incluir');
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.contas), agora = Util.agoraIso(), quem = Auth.email();
      const nome = Util.texto(dados.nome);
      if (!nome) throw ErroValidacao(['Informe o nome da conta.']);
      const dup = o.registros.filter(function (c) { return c.id !== dados.id && Util.semAcento(c.nome) === Util.semAcento(nome); });
      if (dup.length) throw ErroValidacao(['Já existe uma conta com esse nome (' + dup[0].id + ').']);
      let c;
      if (dados.id) {
        c = o.registros.filter(function (x) { return x.id === dados.id; })[0];
        if (!c) throw new Error('Conta não encontrada: ' + dados.id);
        if (Number(dados.rev) !== Number(c.rev)) throw ErroConflito('A conta foi alterada por ' + c.atualizadoPor + '. Recarregue.');
        if (c.nome !== nome) c.nomesAnteriores = (c.nomesAnteriores || []).concat([c.nome]);
      } else {
        const n = o.registros.reduce(function (m, x) { const mm = /^c(\d+)$/.exec(String(x.id)); const k = mm ? parseInt(mm[1], 10) : 0; return Math.max(m, k); }, 0) + 1;
        c = { id: 'c' + n, ordem: o.registros.length + 1, nomesAnteriores: [], rev: 0, ativo: true, criadoEm: agora, criadoPor: quem };
        o.registros.push(c);
      }
      c.nome = nome;
      c.tipo = Util.texto(dados.tipo) || tipoPorNome(nome);
      c.instituicao = Util.texto(dados.instituicao) || detectarInstituicao(nome);
      c.agencia = Util.texto(dados.agencia !== undefined ? dados.agencia : c.agencia);
      c.identificador = Util.texto(dados.identificador !== undefined ? dados.identificador : c.identificador);
      if (dados.ativo !== undefined) c.ativo = !!dados.ativo;     // contas não são apagadas: só desativadas
      c.rev = Number(c.rev || 0) + 1; c.atualizadoEm = agora; c.atualizadoPor = quem;
      Db.gravar(ERP.ARQ.contas, o, o._meta.rev);
      return c;
    });
  }

  /**
   * Exclui a conta e todo o histórico dela (todos os exercícios). Só o Administrador.
   * O histórico do arquivo continua recuperável em "Gerenciar versões" do Drive.
   */
  function excluirConta(id, rev) {
    Auth.exigir('extratos.conta_excluir');
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.contas);
      const i = o.registros.findIndex(function (c) { return c.id === id; });
      if (i < 0) throw new Error('Conta não encontrada: ' + id);
      if (Number(rev) !== Number(o.registros[i].rev)) throw ErroConflito('A conta foi alterada por ' + o.registros[i].atualizadoPor + '. Recarregue.');
      let apagados = 0;
      anosArq_().forEach(function (ano) {
        const a = Db.ler(arq_(ano));
        const antes = a.registros.length;
        a.registros = a.registros.filter(function (r) { return r.contaId !== id; });
        if (a.registros.length !== antes) { apagados += antes - a.registros.length; Db.gravar(arq_(ano), a, a._meta.rev); }
      });
      o.registros.splice(i, 1);
      o.registros.sort(function (a, b) { return a.ordem - b.ordem; }).forEach(function (c, j) { c.ordem = j + 1; });
      const meta = Db.gravar(ERP.ARQ.contas, o, o._meta.rev);
      return { id: id, registrosApagados: apagados, revContas: meta.rev };
    });
  }

  /** Nova ordem das contas: ids na ordem desejada. */
  function ordenarContas(ids, revContas) {
    Auth.exigir('extratos.conta_alterar');
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.contas);
      if (Number(revContas) !== Number(o._meta.rev)) throw ErroConflito('A lista de contas mudou. Recarregue.');
      const pos = {}; ids.forEach(function (id, i) { pos[id] = i + 1; });
      let extra = ids.length;
      o.registros.sort(function (a, b) { return (pos[a.id] || 1e9) - (pos[b.id] || 1e9) || a.ordem - b.ordem; })
        .forEach(function (c) { c.ordem = pos[c.id] || ++extra; });
      const meta = Db.gravar(ERP.ARQ.contas, o, o._meta.rev);
      return { revContas: meta.rev };
    });
  }

  /** Parâmetros do módulo (dias de atraso, modo, responsável padrão, texto de escalada). */
  function salvarParametros(p) {
    Auth.exigir('extratos.administrar');
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.parametros);
      const dias = parseInt(p.diasAtraso, 10);
      if (!(dias >= 1 && dias <= 90)) throw ErroValidacao(['Dias para atraso deve ficar entre 1 e 90.']);
      if (['destacar', 'status'].indexOf(p.modoAtraso) < 0) throw ErroValidacao(['Modo de atraso inválido.']);
      o.extratos = Object.assign({}, o.extratos, { diasAtraso: dias, modoAtraso: p.modoAtraso, responsavelPadrao: Util.texto(p.responsavelPadrao),
        textoEscalada: Util.texto(p.textoEscalada) });
      Db.gravar(ERP.ARQ.parametros, o, null);
      return o.extratos;
    });
  }

  return { carregar: carregar, resumo: resumo, gravar: gravar, lote: lote, desfazer: desfazer,
    salvarConta: salvarConta, excluirConta: excluirConta, ordenarContas: ordenarContas, salvarParametros: salvarParametros,
    tipoPorNome: tipoPorNome, detectarInstituicao: detectarInstituicao };
})();
