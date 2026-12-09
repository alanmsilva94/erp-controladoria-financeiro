/**
 * 30_Svc_Maquinas.gs — Parque de máquinas: lista, ficha, cadastro, alteração, baixa e inconsistências.
 *
 * Fonte: maquinas/parque_maquinas.json (schema 2) — gravado SÓ pelo ERP desde a migração de 29/10/2026
 *        (migrarParqueV2 em 39_Migracao_Parque.gs). A antiga maquinas.json (conversor / Maquinas.xlsx) não é mais lida.
 *        + igrejas_parque.json / igrejas.json (dados da igreja) + contatos_igreja.json (e-mails) + solicitacoes.json.
 *
 * Identificação: o Nº de série é a chave da máquina (único em toda a base). O PDV é um atributo
 * (único entre as máquinas em uso) e pode mudar; os PDVs anteriores ficam em pdvAnteriores.
 * O campo id (MAQ-00587, MAQ-S-<série>) é interno: liga a máquina às solicitações e substituições e nunca muda.
 *
 * Situação: ativa | estoque | substituida | baixada.
 *   Em uso = ativa ou estoque (entram nas checagens de duplicidade e nas telas de seleção).
 *   Contam como máquinas ATIVAS só as de situação "ativa" (inclusive as com pendência de igreja/PDV).
 * Histórico: cada mudança grava { em, por, acao, mudancas: [{campo, de, para}], motivo, ref } em historico[].
 */
const SvcMaquinas = (function () {
  const SITUACOES = ['ativa', 'estoque', 'substituida', 'baixada'];
  const ROTULO_SIT = { ativa: 'Ativa', estoque: 'Em estoque', substituida: 'Substituída', baixada: 'Baixada' };
  const ROTULOS = {
    sem_pdv: 'PDV a identificar', pdv_duplicado: 'PDV duplicado', serie_vazia: 'Nº de série vazio', serie_duplicada: 'Nº de série duplicado',
    modelo_vazio: 'Modelo vazio', sem_igreja: 'Igreja a identificar', igreja_inexistente: 'Igreja inexistente', igreja_inativa: 'Igreja inativa',
    igreja_fora_da_base: 'Igreja fora da última base',
    serie_divergente: 'Série divergente em solicitação', serie_de_outro_pdv: 'Série de outro PDV em solicitação',
    maquina_nao_encontrada: 'Solicitação sem máquina na base', maquina_fora_de_uso: 'Solicitação de máquina substituída/baixada',
    status_sem_data: 'Status sem data', problema_livre: 'Problema fora da lista padrão'
  };
  const GRAVIDADE = { sem_pdv: 'warn', pdv_duplicado: 'bad', serie_duplicada: 'bad', serie_vazia: 'bad', igreja_inexistente: 'bad',
    serie_divergente: 'bad', serie_de_outro_pdv: 'bad', maquina_nao_encontrada: 'bad' };
  const CAMPOS_HIST = { serie: 'Nº de série', pdv: 'PDV', modelo: 'Modelo', igrejaId: 'Código TOTVS', situacao: 'Situação',
    dataAtivacao: 'Data de ativação', obs: 'Observação' };

  /* ------------------------------ utilidades ------------------------------ */
  function situacao(m) { return SITUACOES.indexOf(m.situacao) >= 0 ? m.situacao : 'ativa'; }
  /** Em uso = ativa ou em estoque (e não excluída). */
  function emUso(m) { const s = situacao(m); return m.ativo !== false && (s === 'ativa' || s === 'estoque'); }
  function ehAtiva(m) { return m.ativo !== false && situacao(m) === 'ativa'; }
  function inteiro_(v) { const t = Util.texto(v); return /^\d+$/.test(t) ? Number(t) : null; }
  function dataIso_(v) { const t = Util.texto(v); if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t; return Util.brParaIso(t); }
  function modelos_() { try { return Db.ler(ERP.ARQ.listas).maquina_modelos || []; } catch (e) { return []; } }
  function hist_(m, acao, mudancas, motivo, ref) {
    m.historico = (m.historico || []).concat([{ em: Util.agoraIso(), por: Auth.email(), acao: acao, mudancas: mudancas || [], motivo: motivo || '', ref: ref || '' }]);
  }

  /** E-mail de quem deu a baixa atual (último registro 'baixa' do histórico); '' se a máquina não está baixada. */
  function baixadaPor_(m) {
    if (situacao(m) !== 'baixada') return '';
    const h = (m.historico || []).filter(function (x) { return x && x.acao === 'baixa'; });
    return h.length ? (h[h.length - 1].por || '') : '';
  }

  /** Índice { igrejaId: igreja }: cópia gravada na máquina, sobreposta pela base confirmada (igrejas_parque.json). */
  function indiceIgrejas(maquinas) {
    const idx = {};
    maquinas.forEach(function (m) { if (m.igrejaId != null && m.igreja && !idx[m.igrejaId]) idx[m.igrejaId] = m.igreja; });
    try {
      if (Db.existe(ERP.ARQ.igrejasParque))
        Db.ler(ERP.ARQ.igrejasParque).registros.forEach(function (g) { if (g && g.id != null) idx[g.id] = g; });
    } catch (e) { console.warn('igrejas_parque.json não lido: ' + e); }
    return idx;
  }

  /** Alertas (recalculados, não gravados). Só máquinas em uso entram nas checagens e recebem alerta. */
  function alertas(maquinas, igrejas) {
    const cS = {}, cP = {};
    maquinas.forEach(function (m) {
      if (!emUso(m)) return;
      const ks = Util.chaveSerie(m.serie); if (ks) cS[ks] = (cS[ks] || 0) + 1;
      if (m.pdv != null) cP[m.pdv] = (cP[m.pdv] || 0) + 1;
    });
    const out = {};
    maquinas.forEach(function (m) {
      const a = [], ks = Util.chaveSerie(m.serie);
      if (!emUso(m)) { out[m.id] = a; return; }
      if (m.pdv == null) a.push('sem_pdv'); else if (cP[m.pdv] > 1) a.push('pdv_duplicado');
      if (!ks) a.push('serie_vazia'); else if (cS[ks] > 1) a.push('serie_duplicada');
      if (!Util.texto(m.modeloOriginal || m.modelo)) a.push('modelo_vazio');
      const g = m.igrejaId != null ? igrejas[m.igrejaId] : null;
      if (m.igrejaId == null) a.push('sem_igreja');
      else if (!g) a.push('igreja_inexistente');
      else { if (g.ativa === false) a.push('igreja_inativa'); if (g.foraDaBase) a.push('igreja_fora_da_base'); }
      out[m.id] = a;
    });
    return out;
  }

  function contatosMapa_() {
    const m = {};
    Db.ler(ERP.ARQ.contatos).registros.forEach(function (r) { if (r.ativo !== false) m[r.igrejaId] = { emails: r.emails, rev: r.rev }; });
    return m;
  }

  /* ------------------------------ leitura ------------------------------ */
  /** Todas as máquinas (exceto excluídas), com situação, igreja, e-mails e solicitações abertas. A tela filtra por situação. */
  function parque() {
    Auth.exigir('parque.ver');
    const maq = Db.ler(ERP.ARQ.maquinas);
    const regs = maq.registros.filter(function (m) { return m.ativo !== false; });
    const igs = indiceIgrejas(regs);
    const al = alertas(regs, igs), ct = contatosMapa_();
    const porId = {}; regs.forEach(function (m) { porId[m.id] = m; });
    const fech = Db.ler(ERP.ARQ.listas).solicitacao_status_fechados;
    const abertas = {};
    Db.ler(ERP.ARQ.solicitacoes).registros.forEach(function (s) {
      if (s.ativo === false || fech.indexOf(s.status) >= 0 || !s.maquinaId) return;
      abertas[s.maquinaId] = (abertas[s.maquinaId] || 0) + 1;
    });
    const ref = function (id) { const x = id && porId[id]; return x ? { id: x.id, pdv: x.pdv, serie: x.serie } : null; };
    return {
      rev: maq._meta.rev, atualizadoEm: maq._meta.atualizadoEm, schema: maq._meta.schema || 1, rotulos: ROTULOS, situacoes: ROTULO_SIT, modelos: modelos_(),
      maquinas: regs.map(function (m) {
        const g = igs[m.igrejaId] || null, c = g ? ct[g.id] : null;
        return {
          id: m.id, pdv: m.pdv, serie: m.serie, modelo: m.modelo, igrejaId: m.igrejaId, situacao: situacao(m), rev: m.rev,
          dataAtivacao: m.dataAtivacao || null, dataSaida: m.dataSaida || null, motivoBaixa: m.motivoBaixa || '', baixadaPor: baixadaPor_(m),
          substituidaPor: ref(m.substituidaPor), substituiu: ref(m.substituiu), pdvAnteriores: m.pdvAnteriores || [],
          igreja: g ? g.nome : '', tipoIgreja: g ? (g.tipo || '') : '', uf: g ? g.uf : '', municipio: g ? g.municipio : '', regiao: g ? g.regiao : '', bairro: g ? g.bairro : '',
          endereco: g ? g.endereco : '', cep: g ? g.cep : '', telefone: g ? g.telefone : '', responsavel: g ? g.responsavel : '',
          statusIgreja: g ? g.status : '', emails: c ? c.emails : [], revEmails: c ? c.rev : 0,
          alertas: al[m.id], solicitacoesAbertas: abertas[m.id] || 0, obs: m.obs || ''
        };
      })
    };
  }

  /** Ficha: dados, igreja, e-mails, solicitações, histórico e a cadeia de substituições. */
  function ficha(id) {
    Auth.exigir('parque.ver');
    const regs = Db.ler(ERP.ARQ.maquinas).registros;
    const m = regs.filter(function (x) { return x.id === id; })[0];
    if (!m) throw new Error('Máquina não encontrada: ' + id);
    const porId = {}; regs.forEach(function (x) { porId[x.id] = x; });
    const g = m.igrejaId != null ? (indiceIgrejas([m])[m.igrejaId] || null) : null;
    const ks = Util.chaveSerie(m.serie), pdvs = [m.pdv].concat((m.pdvAnteriores || []).map(function (p) { return p.pdv; })).filter(function (p) { return p != null; }).map(String);
    const sols = Db.ler(ERP.ARQ.solicitacoes).registros.filter(function (s) {
      return s.ativo !== false && (s.maquinaId === m.id || (ks && Util.chaveSerie(s.serie) === ks) || pdvs.indexOf(String(s.numero)) >= 0);
    }).map(function (s) { return { id: s.id, numero: s.numero, serie: s.serie, problema: s.problema, status: s.status, statusData: s.statusData, protocolo: s.protocolo, atualizadoEm: s.atualizadoEm }; });
    // cadeia: anda para trás (substituiu) e para frente (substituidaPor)
    const cadeia = [], vistos = {};
    let ini = m; while (ini.substituiu && porId[ini.substituiu] && !vistos[ini.substituiu]) { vistos[ini.id] = 1; ini = porId[ini.substituiu]; }
    const vistos2 = {};
    for (let x = ini; x && !vistos2[x.id]; x = x.substituidaPor ? porId[x.substituidaPor] : null) {
      vistos2[x.id] = 1;
      cadeia.push({ id: x.id, pdv: x.pdv, serie: x.serie, modelo: x.modelo, situacao: situacao(x), dataAtivacao: x.dataAtivacao || null, dataSaida: x.dataSaida || null, trocaId: x.trocaId || null, atual: x.id === m.id });
    }
    const c = g ? contatosMapa_()[g.id] : null;
    return { maquina: Object.assign({}, m, { situacao: situacao(m) }), igreja: g, emails: c ? c.emails : [], revEmails: c ? c.rev : 0,
      solicitacoes: sols, cadeia: cadeia.length > 1 ? cadeia : [], situacoes: ROTULO_SIT, modelos: modelos_() };
  }

  /** Igreja pelo código TOTVS (formulários de cadastro e substituição). */
  function igreja(codigo) {
    Auth.exigir('parque.ver');
    const id = inteiro_(codigo);
    if (id == null) throw ErroValidacao(['Informe o código TOTVS da igreja (somente números).']);
    const g = SvcPedidosMaquinas.igrejaDaBase(id);
    if (!g) throw ErroValidacao(['O código TOTVS ' + id + ' não existe na base de igrejas.']);
    const n = Db.ler(ERP.ARQ.maquinas).registros.filter(function (m) { return ehAtiva(m) && m.igrejaId === id; }).length;
    return { igreja: g, maquinasAtivas: n };
  }

  /** Lista de inconsistências (máquinas em uso + solicitações). */
  function inconsistencias() {
    Auth.exigir('inconsistencias.ver');
    const regs = Db.ler(ERP.ARQ.maquinas).registros.filter(emUso);
    const igs = indiceIgrejas(regs);
    const al = alertas(regs, igs), itens = [];
    regs.forEach(function (m) {
      const g = igs[m.igrejaId] || null;
      al[m.id].forEach(function (t) {
        let det = '';
        if (t === 'sem_igreja') det = 'Máquina sem igreja: localize onde está e preencha o código TOTVS na ficha';
        else if (t === 'sem_pdv') det = 'Máquina sem PDV: descubra o PDV e preencha na ficha';
        else if (t === 'igreja_inexistente') det = 'Código ' + m.igrejaId + ' não existe na base de igrejas';
        else if (t === 'igreja_inativa') det = 'Status da igreja: ' + (g ? g.status : '');
        else if (t === 'igreja_fora_da_base') det = 'A igreja não veio na última base de igrejas confirmada';
        else if (t === 'serie_duplicada') det = 'A série ' + m.serie + ' aparece em mais de uma máquina em uso';
        else if (t === 'pdv_duplicado') det = 'O PDV ' + m.pdv + ' aparece em mais de uma máquina em uso';
        itens.push({ origem: 'maquina', tipo: t, rotulo: ROTULOS[t], gravidade: GRAVIDADE[t] || 'warn', ref: m.id, pdv: m.pdv, serie: m.serie,
          modelo: m.modelo, igrejaId: m.igrejaId, igreja: g ? g.nome : '', uf: g ? g.uf : '', municipio: g ? g.municipio : '', detalhe: det });
      });
    });
    const probs = SvcSolicitacoes.listas().solicitacao_problemas;
    Db.ler(ERP.ARQ.solicitacoes).registros.forEach(function (s) {
      if (s.ativo === false) return;
      const tipos = (s.alertas || []).slice();
      if (probs.indexOf(s.problema) < 0) tipos.push('problema_livre');
      tipos.forEach(function (t) {
        if (!ROTULOS[t]) return;
        itens.push({ origem: 'solicitacao', tipo: t, rotulo: ROTULOS[t], gravidade: GRAVIDADE[t] || 'warn', ref: s.id, pdv: s.numero, serie: s.serie,
          modelo: s.modelo, igrejaId: null, igreja: '', uf: s.estado, municipio: s.cidade,
          detalhe: t === 'problema_livre' ? 'Texto: "' + s.problema + '"' : t === 'status_sem_data' ? 'Status "' + s.status + '" sem data na planilha' : 'Protocolo ' + (s.protocolo || '—') });
      });
    });
    return { itens: itens, rotulos: ROTULOS };
  }

  /* ------------------------------ gravação ------------------------------ */
  /**
   * Confere e normaliza os campos de uma máquina (cadastro, alteração e máquina nova da substituição).
   * Devolve { r: campos normalizados, erros, confirmar: [avisos que exigem confirmação], igreja }.
   * todos = registros atuais; selfId = id da própria máquina (alteração) para não acusar ela mesma.
   * pdvDaQueSai = id da máquina que está saindo numa substituição: a nova pode ficar com o PDV dela
   * (ela passa a "substituída" na mesma operação). Qualquer outra máquina com o PDV continua bloqueando.
   */
  function conferir(d, todos, selfId, pdvDaQueSai) {
    const erros = [], confirmar = [];
    const serie = Util.chaveSerie(d.serie);
    const pdv = Util.texto(d.pdv) === '' ? null : inteiro_(d.pdv);
    const modelo = Util.texto(d.modelo);
    const igrejaId = Util.texto(d.igrejaId) === '' ? null : inteiro_(d.igrejaId);
    if (!serie) erros.push('Informe o Nº de série.');
    else if (!/^[A-Z0-9]{6,20}$/.test(serie)) erros.push('Nº de série inválido: use só letras e números (6 a 20 caracteres).');
    if (Util.texto(d.pdv) !== '' && (pdv == null || pdv <= 0)) erros.push('PDV inválido: use só números.');
    if (!modelo) erros.push('Escolha o modelo.');
    else if (modelos_().length && modelos_().indexOf(modelo) < 0) erros.push('Modelo fora da lista: ' + modelo + '.');
    if (Util.texto(d.igrejaId) !== '' && igrejaId == null) erros.push('Código TOTVS inválido: use só números.');
    if (serie) {
      const dup = todos.filter(function (x) { return x.ativo !== false && x.id !== selfId && Util.chaveSerie(x.serie) === serie; })[0];
      if (dup) erros.push('O Nº de série ' + serie + ' já está cadastrado (PDV ' + (dup.pdv == null ? '—' : dup.pdv) + ', ' + ROTULO_SIT[situacao(dup)].toLowerCase() + ').');
    }
    if (pdv != null) {
      const dupUso = todos.filter(function (x) { return emUso(x) && x.id !== selfId && (!pdvDaQueSai || x.id !== pdvDaQueSai) && x.pdv === pdv; })[0];
      if (dupUso) erros.push('O PDV ' + pdv + ' já está em uso pela série ' + dupUso.serie + '.');
      else {
        const antigo = todos.filter(function (x) { return x.ativo !== false && x.id !== selfId && (!pdvDaQueSai || x.id !== pdvDaQueSai) && (x.pdv === pdv || (x.pdvAnteriores || []).some(function (p) { return p.pdv === pdv; })); })[0];
        if (antigo) confirmar.push({ tipo: 'pdv_reutilizado', msg: 'O PDV ' + pdv + ' já foi usado pela série ' + antigo.serie + ' (' + ROTULO_SIT[situacao(antigo)].toLowerCase() + '). Confirma o reuso?' });
      }
    }
    let g = null;
    if (igrejaId != null) {
      g = SvcPedidosMaquinas.igrejaDaBase(igrejaId);
      if (!g) erros.push('O código TOTVS ' + igrejaId + ' não existe na base de igrejas.');
      else if (g.ativa === false) confirmar.push({ tipo: 'igreja_inativa', msg: 'A igreja ' + g.nome + ' está inativa (' + g.status + '). Confirma?' });
    }
    return { r: { serie: serie, pdv: pdv, modelo: modelo, igrejaId: igrejaId }, erros: erros, confirmar: confirmar, igreja: g };
  }

  /**
   * Igreja que recebeu máquina depois da última base confirmada entra na igrejas_parque.json (senão as telas,
   * como Operações por Cód. TOTVS, ficam sem membros). CHAMAR DENTRO DE Db.comLock(), depois de gravar a máquina.
   * Falha aqui não desfaz a gravação: só fica registrada no log.
   */
  function igrejaNoParque_(igrejaId) {
    if (igrejaId == null) return;
    try { SvcBaseIgrejas.incluirNoParque([igrejaId]); }
    catch (e) { console.warn('igrejas_parque.json: igreja ' + igrejaId + ' não incluída: ' + (e.message || e)); }
  }

  /** Monta uma máquina nova (não grava). Usado pelo cadastro e pela substituição. */
  function montarNova(c, extra, todos) {
    const agora = Util.agoraIso(), quem = Auth.email();
    let id = 'MAQ-S-' + c.r.serie, n = 2;
    while (todos.some(function (x) { return x.id === id; })) id = 'MAQ-S-' + c.r.serie + '-' + (n++);
    const m = Object.assign({ id: id }, c.r, {
      modeloOriginal: c.r.modelo, igreja: c.igreja || null, igrejaIdOriginal: c.r.igrejaId == null ? '' : String(c.r.igrejaId),
      situacao: 'ativa', dataAtivacao: Util.hojeIso(), dataSaida: null, motivoBaixa: '', substituidaPor: null, substituiu: null, trocaId: null,
      pdvAnteriores: [], obs: '', historico: [], origem: 'sistema', linhaOrigem: null, rev: 1, ativo: true, criadoEm: agora, criadoPor: quem, atualizadoEm: agora, atualizadoPor: quem
    }, extra || {});
    return m;
  }

  function confirmacoesPendentes_(c, dados) {
    const ok = dados.confirmar || [];
    return c.confirmar.filter(function (x) { return ok.indexOf(x.tipo) < 0; });
  }

  /** Cadastro (dados.id vazio) ou alteração. Alterar série, PDV ou igreja exige motivo. */
  function salvar(dados) {
    Auth.exigir(dados.id ? 'parque.alterar' : 'parque.incluir');
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.maquinas), todos = o.registros;
      if (Number(o._meta.schema || 1) < 2) throw new Error('O parque ainda não foi migrado para o ERP (rode migrarParqueV2).');
      const idx = dados.id ? todos.findIndex(function (x) { return x.id === dados.id; }) : -1;
      if (dados.id && idx < 0) throw new Error('Máquina não encontrada: ' + dados.id);
      const antes = idx >= 0 ? todos[idx] : null;
      if (antes && antes.ativo === false) throw new Error('Esta máquina foi excluída.');
      if (antes && Number(dados.rev) !== Number(antes.rev))
        throw ErroConflito('A máquina foi alterada por ' + antes.atualizadoPor + ' em ' + antes.atualizadoEm + '. Recarregue antes de salvar.');
      const c = conferir(dados, todos, antes ? antes.id : null);
      const dataAt = Util.texto(dados.dataAtivacao) ? dataIso_(dados.dataAtivacao) : (antes ? antes.dataAtivacao || null : Util.hojeIso());
      if (Util.texto(dados.dataAtivacao) && !dataAt) c.erros.push('Data de ativação inválida.');
      if (dataAt && dataAt > Util.hojeIso()) c.erros.push('A data de ativação não pode ser futura.');
      const obs = Util.texto(dados.obs).slice(0, 2000);
      const motivo = Util.texto(dados.motivo);
      // Troca de um código TOTVS por outro: transferência (a receita até a data fica na igreja anterior) ou
      // correção de cadastro (o código estava errado; a receita toda passa para o novo). Usado em Operações por Cód. TOTVS.
      let mudIg = null;
      if (antes && antes.igrejaId != null && c.r.igrejaId != null && antes.igrejaId !== c.r.igrejaId) {
        mudIg = { tipo: dados.mudancaIgreja === 'correcao' ? 'correcao' : 'transferencia', desde: null };
        if (mudIg.tipo === 'transferencia') {
          mudIg.desde = Util.texto(dados.dataTransferencia) ? dataIso_(dados.dataTransferencia) : Util.hojeIso();
          if (!mudIg.desde) c.erros.push('Data da transferência inválida.');
          else if (mudIg.desde > Util.hojeIso()) c.erros.push('A data da transferência não pode ser futura.');
        }
      }
      if (antes) {
        const chave = ['serie', 'pdv', 'igrejaId'].some(function (k) { return String(antes[k] == null ? '' : antes[k]) !== String(c.r[k] == null ? '' : c.r[k]); });
        if (chave && motivo.length < 5) c.erros.push('Informe o motivo da alteração de série, PDV ou igreja (pelo menos 5 caracteres).');
        // Ativa <-> Em estoque pela edição (baixa, reativação e substituição têm telas próprias)
        if (dados.situacao !== undefined && dados.situacao !== null && dados.situacao !== '' && dados.situacao !== situacao(antes)) {
          if (!emUso(antes)) c.erros.push('Máquina ' + ROTULO_SIT[situacao(antes)].toLowerCase() + ' não muda de situação pela edição (' +
            (situacao(antes) === 'baixada' ? 'use Reativar na ficha' : 'para desfazer, exclua a substituição') + ').');
          else if (['ativa', 'estoque'].indexOf(dados.situacao) < 0) c.erros.push('Pela edição a situação só pode ser Ativa ou Em estoque. Para baixar, use Dar baixa.');
          else if (motivo.length < 5) c.erros.push('Informe o motivo da mudança de situação (pelo menos 5 caracteres).');
        }
      }
      if (c.erros.length) throw ErroValidacao(c.erros);
      const pend = confirmacoesPendentes_(c, dados);
      if (pend.length) return { salvo: false, precisaConfirmar: true, avisos: pend };

      let m;
      if (!antes) {
        const sit = dados.situacao === 'estoque' ? 'estoque' : 'ativa';
        m = montarNova(c, { situacao: sit, dataAtivacao: dataAt, obs: obs }, todos);
        hist_(m, 'cadastro', [], motivo, '');
        todos.push(m);
      } else {
        m = antes;
        const mud = [];
        ['serie', 'pdv', 'modelo', 'igrejaId'].forEach(function (k) {
          if (String(m[k] == null ? '' : m[k]) !== String(c.r[k] == null ? '' : c.r[k]))
            mud.push(Object.assign({ campo: CAMPOS_HIST[k], de: m[k], para: c.r[k] }, k === 'igrejaId' && mudIg ? mudIg.desde ? mudIg : { tipo: mudIg.tipo } : {}));
        });
        if ((m.dataAtivacao || null) !== (dataAt || null)) mud.push({ campo: CAMPOS_HIST.dataAtivacao, de: m.dataAtivacao || null, para: dataAt || null });
        if ((m.obs || '') !== obs) mud.push({ campo: CAMPOS_HIST.obs, de: m.obs || '', para: obs });
        const novaSit = (dados.situacao === 'ativa' || dados.situacao === 'estoque') && dados.situacao !== situacao(m) ? dados.situacao : null;
        if (novaSit) mud.push({ campo: 'Situação', de: ROTULO_SIT[situacao(m)], para: ROTULO_SIT[novaSit] });
        if (!mud.length) return { salvo: true, semMudanca: true, registro: m };
        if (m.pdv != null && m.pdv !== c.r.pdv) m.pdvAnteriores = (m.pdvAnteriores || []).concat([{ pdv: m.pdv, ate: Util.hojeIso(), motivo: motivo }]);
        if (m.igrejaId !== c.r.igrejaId) { m.igreja = c.igreja || null; m.igrejaIdOriginal = c.r.igrejaId == null ? '' : String(c.r.igrejaId); }
        if (m.modelo !== c.r.modelo) m.modeloOriginal = c.r.modelo;
        Object.assign(m, c.r, { dataAtivacao: dataAt, obs: obs });
        if (novaSit) m.situacao = novaSit;
        hist_(m, 'alteracao', mud, motivo, '');
        m.rev = Number(m.rev || 0) + 1; m.atualizadoEm = Util.agoraIso(); m.atualizadoPor = Auth.email();
      }
      const meta = Db.gravar(ERP.ARQ.maquinas, o, o._meta.rev);
      if (emUso(m)) igrejaNoParque_(m.igrejaId);
      return { salvo: true, registro: m, revColecao: meta.rev };
    });
  }

  /** Baixa: máquina saiu sem substituta (recolhida, perdida, devolvida...). */
  function baixar(p) {
    Auth.exigir('parque.baixar');
    const motivo = Util.texto(p.motivo), data = dataIso_(p.data);
    const erros = [];
    if (motivo.length < 5) erros.push('Informe o motivo da baixa (pelo menos 5 caracteres).');
    if (!data) erros.push('Informe a data da baixa.'); else if (data > Util.hojeIso()) erros.push('A data da baixa não pode ser futura.');
    if (erros.length) throw ErroValidacao(erros);
    return mudarSituacao_(p, function (m) {
      if (!emUso(m)) throw ErroValidacao(['Só máquinas ativas ou em estoque podem ser baixadas (esta está ' + ROTULO_SIT[situacao(m)].toLowerCase() + ').']);
      const de = situacao(m);
      m.situacao = 'baixada'; m.dataSaida = data; m.motivoBaixa = motivo;
      hist_(m, 'baixa', [{ campo: 'Situação', de: ROTULO_SIT[de], para: 'Baixada' }], motivo, '');
    });
  }

  /** Reativa uma máquina baixada (volta para ativa ou estoque). */
  function reativar(p) {
    Auth.exigir('parque.baixar');
    const motivo = Util.texto(p.motivo);
    if (motivo.length < 5) throw ErroValidacao(['Informe o motivo da reativação (pelo menos 5 caracteres).']);
    return mudarSituacao_(p, function (m, todos) {
      if (situacao(m) !== 'baixada') throw ErroValidacao(['Só máquinas baixadas podem ser reativadas. Substituída volta a ativa excluindo a substituição.']);
      if (m.pdv != null && todos.some(function (x) { return emUso(x) && x.id !== m.id && x.pdv === m.pdv; }))
        throw ErroValidacao(['O PDV ' + m.pdv + ' está em uso por outra máquina. Altere o PDV antes de reativar.']);
      const para = p.situacao === 'estoque' ? 'estoque' : 'ativa';
      m.situacao = para; m.dataSaida = null; m.motivoBaixa = '';
      hist_(m, 'reativacao', [{ campo: 'Situação', de: 'Baixada', para: ROTULO_SIT[para] }], motivo, '');
    });
  }

  /**
   * Exclusão lógica: para máquina cadastrada por engano. O registro continua no arquivo com ativo = false
   * (some das telas e das contagens, e o Nº de série fica livre para um novo cadastro).
   * Não vale para máquina que saiu de uso de verdade: nesse caso use Dar baixa, que preserva o histórico na tela.
   */
  function excluir(p) {
    Auth.exigir('parque.excluir');
    const motivo = Util.texto(p.motivo);
    if (motivo.length < 5) throw ErroValidacao(['Informe o motivo da exclusão (pelo menos 5 caracteres).']);
    return mudarSituacao_(p, function (m) {
      if (m.substituiu || m.substituidaPor || m.trocaId || m.trocaEntradaId)
        throw ErroValidacao(['Esta máquina faz parte de uma substituição. Exclua primeiro a substituição (tela Substituição de máquinas).']);
      const sols = Db.ler(ERP.ARQ.solicitacoes).registros.filter(function (s) { return s.ativo !== false && s.maquinaId === m.id; });
      if (sols.length)
        throw ErroValidacao(['Esta máquina tem solicitação de troca registrada (' + sols.slice(0, 5).map(function (s) { return s.id; }).join(', ') + '). Use Dar baixa em vez de excluir.']);
      m.ativo = false; m.excluidoEm = Util.agoraIso(); m.excluidoPor = Auth.email(); m.motivoExclusao = motivo;
      hist_(m, 'exclusao', [], motivo, '');
    });
  }

  function mudarSituacao_(p, fn) {
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.maquinas), todos = o.registros;
      const m = todos.filter(function (x) { return x.id === p.id && x.ativo !== false; })[0];
      if (!m) throw new Error('Máquina não encontrada: ' + p.id);
      if (Number(p.rev) !== Number(m.rev)) throw ErroConflito('A máquina foi alterada por ' + m.atualizadoPor + '. Recarregue.');
      fn(m, todos);
      m.rev = Number(m.rev || 0) + 1; m.atualizadoEm = Util.agoraIso(); m.atualizadoPor = Auth.email();
      Db.gravar(ERP.ARQ.maquinas, o, o._meta.rev);
      return { salvo: true, registro: m };
    });
  }

  return { parque: parque, ficha: ficha, igreja: igreja, inconsistencias: inconsistencias, alertas: alertas, indiceIgrejas: indiceIgrejas,
    salvar: salvar, baixar: baixar, reativar: reativar, excluir: excluir, conferir: conferir, montarNova: montarNova, hist: hist_, igrejaNoParque: igrejaNoParque_,
    situacao: situacao, emUso: emUso, ehAtiva: ehAtiva, ROTULOS: ROTULOS, ROTULO_SIT: ROTULO_SIT };
})();
