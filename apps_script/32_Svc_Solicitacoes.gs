/**
 * 32_Svc_Solicitacoes.gs — Solicitações de Troca/Manutenção de máquinas.
 *
 * Fonte oficial: maquinas/solicitacoes.json (gravado SÓ por este serviço).
 * A planilha "Solicitação de Troca de Maquinas.xlsx" passa a ser uma EXPORTAÇÃO
 * (mesma aba Planilha2, mesmas 13 colunas e ordem), gerada a partir do JSON.
 *
 * Regras preservadas do Gestão_Maquinas (SolicitacaoModel.js):
 *  - campos obrigatórios e CEP 00000-000; protocolo só com letras, números e . - / espaço;
 *  - status padronizado; ao mudar o status grava "dd/mm/aaaa" e acrescenta ao histórico;
 *  - na planilha o status sai como "dd/mm/aaaa - Status";
 *  - aviso de solicitação ABERTA para a mesma máquina (chave = Nº de Série; o PDV é só complemento);
 *  - aviso de série divergente do PDV cadastrado e de igreja inativa;
 *  - só se exclui o que nunca foi para a planilha; o resto usa o status "Cancelado".
 * Novas regras: autor e data em cada alteração, controle de versão por registro (rev),
 * protocolo único, exclusão lógica e histórico de status dentro da própria solicitação.
 */
const SvcSolicitacoes = (function () {
  const COL = 'solicitacoes';
  const CAMPOS = ['numero', 'serie', 'modelo', 'problema', 'estado', 'cidade', 'bairro', 'endereco', 'cep',
    'responsavel', 'contato', 'protocolo', 'obs'];   // obs = observação livre (não vai para a planilha nem para o e-mail)
  const OBRIG = { serie: 'Nº de Série', modelo: 'Modelo', problema: 'Problema Reportado', estado: 'Estado',
    cidade: 'Cidade', endereco: 'Endereço', cep: 'CEP', responsavel: 'Responsável', contato: 'Contato', status: 'Status' };

  /**
   * Motivos padrão da lista suspensa (V11.5), em 6 grupos dentro de Software e Hardware. Ficam AQUI (não no listas.json)
   * para a lista e a classificação nunca ficarem diferentes. A ordem é a da lista na tela.
   * Hardware = peça física; Software = sistema, conexão ou transação.
   */
  const PROBLEMAS_GRUPOS = [
    { tipo: 'Software', grupo: 'Sistema / Aplicação', itens: ['Aplicação não inicia', 'Aplicação trava/congela', 'Aplicação fecha inesperadamente',
      'Erro durante a inicialização', 'Erro durante a operação', 'Sistema não responde', 'Mensagem “Contatar suporte”',
      'Mensagem de erro “Applications” durante a inicialização'] },
    { tipo: 'Software', grupo: 'Conexão / Comunicação', itens: ['Sem conexão com a internet', 'Conexão instável', 'Falha de comunicação com o servidor',
      'Falha de comunicação com o equipamento', 'Erro de conexão durante a transação'] },
    { tipo: 'Software', grupo: 'Transações', itens: ['Crédito não processado', 'Débito não processado', 'Pix não processado', 'Transação recusada',
      'Transação cancelada', 'Transação aprovada, mas não finalizada', 'Comprovante não gerado'] },
    { tipo: 'Hardware', grupo: 'Alimentação / Bateria', itens: ['Equipamento não liga', 'Equipamento não carrega', 'Bateria descarrega rapidamente',
      'Equipamento desliga sozinho', 'Falha na entrada de carregamento', 'Falha no cabo/carregador'] },
    { tipo: 'Hardware', grupo: 'Leitor / Periféricos', itens: ['Não reconhece cartão', 'Falha no leitor de cartão', 'Falha na leitura por aproximação (NFC)',
      'Falha na leitura por chip', 'Falha na leitura por tarja', 'Impressora não imprime', 'Impressora apresenta erro', 'Impressão com falha ou baixa qualidade'] },
    { tipo: 'Hardware', grupo: 'Segurança / Tamper', itens: ['Equipamento em estado de Tamper', 'Erro “Failed to open port. Tamper - 1”',
      'Detecção de violação do equipamento', 'Falha na porta de comunicação'] }
  ];
  /** { Hardware: [...], Software: [...] } a partir dos grupos (para classificar e validar). */
  const PROBLEMAS_POR_TIPO = { Hardware: [], Software: [] };
  PROBLEMAS_GRUPOS.forEach(function (g) { g.itens.forEach(function (p) { PROBLEMAS_POR_TIPO[g.tipo].push(p); }); });
  /**
   * Conversão dos textos antigos (lista V11.4 e textos digitados à mão) para a lista nova, aprovada pela gestão em 27/10/2026.
   * Chave = Util.chaveCabecalho(texto antigo). Usada só por migrarMotivosV115().
   */
  const MIGRACAO_V115 = {
    'naocarreganemconecta': 'Equipamento não carrega',
    'naocarrega': 'Equipamento não carrega',
    'errodeconexaoenaoprocessaopagamento': 'Erro de conexão durante a transação',
    'errodeconexaopromessadetrocaate26102026trocadaem221026': 'Erro de conexão durante a transação',
    'naoimprimecomprovante': 'Impressora não imprime',
    'problemadehardwareequipamentonaoliga': 'Equipamento não liga',
    'applications': 'Mensagem de erro “Applications” durante a inicialização',
    'problemaaplications': 'Mensagem de erro “Applications” durante a inicialização',
    'apresentaerrocontatarsuporte': 'Mensagem “Contatar suporte”',
    'naolecartoes': 'Não reconhece cartão',
    'problemadesoftwareaposiniciaratelapermanecetravadaenaopermiteautilizacaodoequipamento': 'Aplicação trava/congela',
    'problemadehardwarebaterianaoseguracarga': 'Bateria descarrega rapidamente',
    'desliganahoradefazeralgumaoperacaoenaoseguracarga': 'Equipamento desliga sozinho',
    'falhadeconexaoenaoseguracarga': 'Bateria descarrega rapidamente',
    'naorealizatransacoescreditodebitopix': 'Transação recusada',
    'naorealizatransacoespixeaproximacao': 'Pix não processado',
    'naoimprimecomprovanteenaorealizatransacoesporpix': 'Impressora não imprime',
    'naoliga': 'Equipamento não liga',
    'baterianaoseguracargadesligasozinha': 'Bateria descarrega rapidamente',
    'entradaoucabodocarregadorcomdefeito': 'Falha na entrada de carregamento',
    'telatravadaaposiniciar': 'Aplicação trava/congela',
    'erroapplications': 'Mensagem de erro “Applications” durante a inicialização'
  };
  const PROBLEMAS = PROBLEMAS_POR_TIPO.Hardware.concat(PROBLEMAS_POR_TIPO.Software);
  /**
   * listas.json com os motivos padrão deste arquivo:
   *  - solicitacao_problemas: lista simples; solicitacao_problemas_categoria: por Hardware/Software;
   *  - solicitacao_problemas_grupos: em grupos (é o que a lista suspensa mostra).
   */
  function listas_() {
    return Object.assign({}, Db.ler(ERP.ARQ.listas), {
      solicitacao_problemas: PROBLEMAS.slice(),
      solicitacao_problemas_categoria: PROBLEMAS_POR_TIPO,
      solicitacao_problemas_grupos: PROBLEMAS_GRUPOS
    });
  }

  /** Texto livre ("Outro - descrever"): tudo minúsculo, só a 1ª letra de cada frase em maiúscula. */
  function frase_(s) {
    const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim().toLocaleLowerCase('pt-BR');
    return t.replace(/(^|[.!?]\s+)(\p{L})/gu, function (m, a, b) { return a + b.toLocaleUpperCase('pt-BR'); });
  }
  function fechados_() { return listas_().solicitacao_status_fechados; }

  /* ------------------- categoria do problema: Hardware ou Software ------------------- */
  const CATEGORIAS = ['Hardware', 'Software'];
  /** { 'Não lê cartões': 'Hardware', ... } a partir de listas.json (solicitacao_problemas_categoria). */
  function mapaCategorias_(L) {
    const m = {}, c = (L || listas_()).solicitacao_problemas_categoria || {};
    Object.keys(c).forEach(function (cat) { (c[cat] || []).forEach(function (p) { m[p] = cat; }); });
    return m;
  }
  /** Texto livre antigo: "problema de hardware/software" no texto manda; depois palavras de peça física; depois de sistema/conexão. */
  const PALAVRAS_HW = ['bateria', 'carga', 'carrega', 'carregador', 'cabo', 'nao liga', 'desliga', 'tamper', 'violac', 'imprim', 'impress', 'le cart', 'leitor',
    'reconhece cart', 'aproximac', 'nfc', 'tarja', 'tela quebr', 'touch', 'molhou', 'quebrad'];
  const PALAVRAS_SW = ['conexao', 'applications', 'aplications', 'aplicativo', 'travad', 'suporte', 'transac', 'pix', 'sistema', 'atualiza', 'sinal', 'chip', 'senha'];
  function inferirCategoria_(texto) {
    const t = Util.semAcento(texto);
    if (!t) return '';
    if (/problema de hardware/.test(t)) return 'Hardware';
    if (/problema de software/.test(t)) return 'Software';
    if (PALAVRAS_HW.some(function (p) { return t.indexOf(p) >= 0; })) return 'Hardware';
    if (PALAVRAS_SW.some(function (p) { return t.indexOf(p) >= 0; })) return 'Software';
    return '';
  }
  /** Categoria exibida: a da lista padrão; senão a escolhida no formulário; senão a deduzida do texto (categoriaInferida = true). */
  function comCategoria_(r, mapa) {
    const padrao = mapa[r.problema];
    if (padrao) return Object.assign({}, r, { categoriaProblema: padrao, categoriaInferida: false });
    if (CATEGORIAS.indexOf(r.categoriaProblema) >= 0) return Object.assign({}, r, { categoriaInferida: false });
    const inf = inferirCategoria_(r.problema);
    return Object.assign({}, r, { categoriaProblema: inf, categoriaInferida: !!inf });
  }
  function aberta_(r, fechados) { return (fechados || fechados_()).indexOf(r.status) < 0; }

  /* ----------------------------- consultas ----------------------------- */
  function listar() {
    Auth.exigir('solicitacoes.ver');
    const o = Db.ler(ERP.ARQ.solicitacoes);
    const mapa = mapaCategorias_();
    // Código TOTVS da igreja de cada máquina: pela máquina vinculada (maquinaId) ou, sem ela, pelo Nº de série.
    const igPorMaq = {}, igPorSerie = {};
    Db.ler(ERP.ARQ.maquinas).registros.forEach(function (m) {
      if (m.igrejaId == null) return;
      igPorMaq[m.id] = m.igrejaId;
      const ks = Util.chaveSerie(m.serie);
      if (ks && (igPorSerie[ks] == null || SvcMaquinas.emUso(m))) igPorSerie[ks] = m.igrejaId;
    });
    const regs = o.registros.filter(function (r) { return r.ativo !== false; })
      .sort(function (a, b) { return a.ordemPlanilha - b.ordemPlanilha; })
      .map(function (r) {
        const x = comCategoria_(r, mapa);
        const ig = (r.maquinaId && igPorMaq[r.maquinaId] != null) ? igPorMaq[r.maquinaId] : igPorSerie[Util.chaveSerie(r.serie)];
        x.igrejaId = ig == null ? '' : String(ig);   // código TOTVS atual da máquina (para a busca)
        return x;
      });
    return { rev: o._meta.rev, registros: regs, ultimaExportacao: o._meta.ultimaExportacao || null };
  }

  /** Máquinas + dados da igreja, para o autocompletar do formulário (busca no servidor). */
  function buscarMaquinas(termo, limite) {
    Auth.exigir('solicitacoes.ver');
    const t = Util.semAcento(termo);
    const maq = Db.ler(ERP.ARQ.maquinas).registros;
    const igs = indiceIgrejas_(maq), al = SvcMaquinas.alertas(maq, igs);
    const res = [];
    for (let i = 0; i < maq.length && res.length < (limite || 20); i++) {
      const m = maq[i];
      if (!SvcMaquinas.emUso(m)) continue;
      const ig = igs[m.igrejaId] || null;
      const alvo = Util.semAcento([m.pdv, m.serie, ig ? ig.nome : '', ig ? ig.municipio : ''].join(' '));
      if (!t || alvo.indexOf(t) >= 0) res.push(fichaMaquina_(m, ig, al[m.id]));
    }
    return res;
  }

  /** Catálogo leve de TODAS as máquinas com os dados da igreja (para o autocompletar no navegador, 1 chamada). */
  function catalogoMaquinas() {
    Auth.exigir('solicitacoes.ver');
    const maq = Db.ler(ERP.ARQ.maquinas);
    const igs = indiceIgrejas_(maq.registros), al = SvcMaquinas.alertas(maq.registros, igs);
    return { rev: maq._meta.rev, maquinas: maq.registros.filter(SvcMaquinas.emUso)
      .map(function (m) { return fichaMaquina_(m, igs[m.igrejaId] || null, al[m.id]); }) };
  }

  /** Dados da igreja: cópia na máquina sobreposta pela base confirmada (SvcMaquinas.indiceIgrejas). */
  function indiceIgrejas_(maquinas) { return SvcMaquinas.indiceIgrejas(maquinas); }

  /** Dados que preenchem o formulário (mesmo mapeamento do sistema atual). */
  function fichaMaquina_(m, ig, alertas) {
    return {
      maquinaId: m.id, numero: m.pdv == null ? '' : String(m.pdv), serie: m.serie, modelo: m.modelo,
      igrejaId: m.igrejaId, igreja: ig ? ig.nome : '', inativa: ig ? ig.ativa === false : false,
      estado: ig ? ig.uf : '', cidade: ig ? ig.municipio : '', bairro: ig ? ig.bairro : '',
      endereco: ig ? ig.endereco : '', cep: ig ? ig.cep : '', responsavel: ig ? ig.responsavel : '',
      contato: ig ? ig.telefone : '', alertas: alertas || []
    };
  }

  /* ----------------------------- validação ----------------------------- */
  function validar_(r, todos) {
    const erros = [];
    Object.keys(OBRIG).forEach(function (k) { if (!Util.texto(r[k])) erros.push('Preencha o campo "' + OBRIG[k] + '".'); });
    if (Util.texto(r.cep) && !Util.cepValido(r.cep)) erros.push('CEP deve estar no formato 00000-000.');
    if (Util.texto(r.protocolo) && !/^[\w.\-\/ ]+$/.test(Util.texto(r.protocolo))) erros.push('Protocolo contém caracteres inválidos.');
    if (listas_().solicitacao_status.indexOf(r.status) < 0) erros.push('Status inválido: ' + r.status + '.');
    if (Util.texto(r.obs).length > 1000) erros.push('A observação pode ter no máximo 1.000 caracteres.');
    if (Util.texto(r.protocolo)) {
      const dup = todos.filter(function (x) { return x.ativo !== false && x.id !== r.id && Util.texto(x.protocolo) === Util.texto(r.protocolo); });
      if (dup.length) erros.push('Protocolo ' + r.protocolo + ' já usado na solicitação ' + dup[0].id + '.');
    }
    return erros;
  }

  /** Avisos (não impedem salvar): solicitação aberta duplicada, série divergente, igreja inativa. */
  function avisos_(r, todos) {
    const av = [], fech = fechados_();
    const ks = Util.chaveSerie(r.serie), n = /^[-\s]*$/.test(Util.texto(r.numero)) ? '' : Util.texto(r.numero);   // PDV é complemento: '-' ou vazio = sem PDV
    todos.forEach(function (x) {
      if (x.ativo === false || x.id === r.id || !aberta_(x, fech)) return;
      if (ks && Util.chaveSerie(x.serie) === ks)   // chave da máquina = Nº de Série (PDV não entra)
        av.push({ tipo: 'aberta_duplicada', msg: 'Já existe solicitação aberta para esta máquina: ' + x.id + ' (' + x.status + ').' });
    });
    const maq = Db.ler(ERP.ARQ.maquinas).registros.filter(function (m) { return m.ativo !== false; });
    // prefere a máquina em uso (o PDV pode ter sido de outra máquina, já substituída)
    const porSerie = maq.filter(function (m) { return Util.chaveSerie(m.serie) === ks; })[0];
    const porPdv = !n ? null : maq.filter(function (m) { return m.pdv != null && String(m.pdv) === n && SvcMaquinas.emUso(m); })[0] ||
      maq.filter(function (m) { return m.pdv != null && String(m.pdv) === n; })[0];
    if (!porSerie && porPdv && porPdv.serie && Util.chaveSerie(porPdv.serie) !== ks)
      av.push({ tipo: 'serie_divergente', msg: 'Na base, o PDV ' + n + ' é a série ' + porPdv.serie + '.', serieBase: porPdv.serie });
    if (!porSerie && !porPdv) av.push({ tipo: 'maquina_nao_encontrada', msg: 'Máquina não encontrada na base (PDV/série).' });
    const m = porSerie || porPdv;
    const igM = m && m.igrejaId != null ? indiceIgrejas_([m])[m.igrejaId] : null;
    if (igM && igM.ativa === false) av.push({ tipo: 'igreja_inativa', msg: 'A igreja desta máquina está inativa.' });
    if (m && !SvcMaquinas.emUso(m)) av.push({ tipo: 'maquina_fora_de_uso', msg: 'Esta máquina está ' + SvcMaquinas.ROTULO_SIT[SvcMaquinas.situacao(m)].toLowerCase() + ' no parque.' });
    return { avisos: av, maquinaId: m ? m.id : null };
  }

  /* ----------------------------- gravação ----------------------------- */
  /**
   * Cria ou edita. dados.id vazio = nova. Para editar, dados.rev deve ser a rev lida.
   * dados.confirmarDuplicada = true para salvar mesmo com outra solicitação aberta para a máquina.
   */
  function salvar(dados) {
    Auth.exigir(dados.id ? 'solicitacoes.alterar' : 'solicitacoes.incluir');
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.solicitacoes);
      const todos = o.registros;
      const agora = Util.agoraIso(), quem = Auth.email();
      const idx = dados.id ? todos.findIndex(function (x) { return x.id === dados.id; }) : -1;
      if (dados.id && idx < 0) throw new Error('Solicitação não encontrada: ' + dados.id);
      const antes = idx >= 0 ? Util.copia(todos[idx]) : null;
      if (antes && antes.ativo === false) throw new Error('Esta solicitação foi excluída.');
      if (antes && Number(dados.rev) !== Number(antes.rev))
        throw ErroConflito('A solicitação ' + antes.id + ' foi alterada por ' + antes.atualizadoPor + ' em ' + antes.atualizadoEm + '. Recarregue antes de salvar.');

      const r = antes ? Util.copia(antes) : {
        id: 'SOL-' + ('00000' + (o._meta.proximoNumero || todos.length + 1)).slice(-6),
        ordemPlanilha: todos.reduce(function (m, x) { return Math.max(m, x.ordemPlanilha || 0); }, 0) + 1,
        chavePlanilha: null, origem: 'sistema', historico: [], alertas: [], exportadoEm: null,
        rev: 0, ativo: true, criadoEm: agora, criadoPor: quem
      };
      CAMPOS.forEach(function (c) { if (dados[c] !== undefined) r[c] = Util.texto(dados[c]); });
      if (r.cep) r.cep = Util.formatarCep(r.cep);
      if (dados.problema !== undefined && r.problema && listas_().solicitacao_problemas.indexOf(r.problema) < 0) r.problema = frase_(r.problema);
      const mapaCat = mapaCategorias_();
      if (mapaCat[r.problema]) r.categoriaProblema = mapaCat[r.problema];          // motivo da lista: categoria fixa
      else if (dados.categoriaProblema !== undefined) r.categoriaProblema = Util.texto(dados.categoriaProblema);
      const novoStatus = Util.texto(dados.status || r.status || 'Chamado aberto');
      const erros = validar_(Object.assign({}, r, { status: novoStatus }), todos);
      // "Outro (descrever)": obrigatório dizer se é Hardware ou Software (só quando o formulário envia o problema;
      // a troca rápida de status na lista não exige, para não travar os pedidos antigos).
      if (dados.problema !== undefined && r.problema && !mapaCat[r.problema] && CATEGORIAS.indexOf(r.categoriaProblema) < 0)
        erros.push('Preencha o campo "Tipo do problema" (Hardware ou Software).');
      if (erros.length) throw ErroValidacao(erros);

      const av = avisos_(r, todos);
      if (!dados.confirmarDuplicada && av.avisos.some(function (a) { return a.tipo === 'aberta_duplicada'; }))
        return { salvo: false, precisaConfirmar: true, avisos: av.avisos };

      if (!antes || antes.status !== novoStatus) {
        r.status = novoStatus;
        r.statusData = Util.hojeBr();
        r.statusDataIso = Util.hojeIso();
        r.historico = (r.historico || []).concat([{ status: novoStatus, data: r.statusData, em: agora, por: quem }]);
      }
      r.aberta = aberta_(r);
      r.problemaPadrao = listas_().solicitacao_problemas.indexOf(r.problema) >= 0;
      r.maquinaId = av.maquinaId;
      r.alertas = av.avisos.filter(function (a) { return a.tipo !== 'aberta_duplicada'; }).map(function (a) { return a.tipo; });
      r.alteradoDesdeExportacao = true;
      r.rev = Number(r.rev || 0) + 1;
      r.atualizadoEm = agora; r.atualizadoPor = quem;

      if (idx >= 0) todos[idx] = r; else { todos.push(r); o._meta.proximoNumero = (o._meta.proximoNumero || todos.length) + 1; }
      const meta = Db.gravar(ERP.ARQ.solicitacoes, o, o._meta.rev);
      return { salvo: true, registro: comCategoria_(r, mapaCat), avisos: av.avisos, revColecao: meta.rev };
    });
  }

  /** Atalho da listagem: muda só o status. */
  function alterarStatus(id, status, rev) {
    return salvar({ id: id, status: status, rev: rev, confirmarDuplicada: true });
  }

  /** Exclusão lógica — só para o que nunca foi exportado para a planilha. */
  function excluir(id, rev) {
    Auth.exigir('solicitacoes.excluir');
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.solicitacoes);
      const r = o.registros.filter(function (x) { return x.id === id; })[0];
      if (!r || r.ativo === false) throw new Error('Solicitação não encontrada: ' + id);
      if (Number(rev) !== Number(r.rev)) throw ErroConflito('A solicitação foi alterada por outra pessoa. Recarregue.');
      if (r.origem === 'planilha' || r.exportadoEm)
        throw new Error('Esta solicitação já está na planilha. Use o status "Cancelado".');
      r.ativo = false; r.rev++; r.atualizadoEm = Util.agoraIso(); r.atualizadoPor = Auth.email();
      Db.gravar(ERP.ARQ.solicitacoes, o, o._meta.rev);
      return { excluido: true };
    });
  }

  /**
   * Dados da planilha "Solicitação de Troca de Maquinas.xlsx" (aba Planilha2), na ordem original
   * e com as novas no final. O navegador monta o .xlsx (SheetJS) com estas linhas.
   * Linhas nunca alteradas no ERP saem EXATAMENTE como estavam (statusOriginal).
   */
  function dadosPlanilha() {
    Auth.exigir('solicitacoes.exportar');
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.solicitacoes);
      const colunas = o._meta.colunasPlanilha;
      const regs = o.registros.filter(function (r) { return r.ativo !== false; })
        .sort(function (a, b) { return a.ordemPlanilha - b.ordemPlanilha; });
      const linhas = regs.map(function (r) {
        return colunas.map(function (c) {
          if (c[0] !== 'status') return r[c[0]] || '';
          if (!r.alteradoDesdeExportacao && r.statusOriginal) return r.statusOriginal;
          return r.statusData ? r.statusData + ' - ' + r.status : r.status;
        });
      });
      const agora = Util.agoraIso();
      // depois de exportada, a linha passa a ser "a que está na planilha" (sem mudar a rev do registro)
      regs.forEach(function (r, i) {
        if (!r.exportadoEm) r.exportadoEm = agora;
        r.statusOriginal = linhas[i][colunas.findIndex(function (c) { return c[0] === 'status'; })];
        r.alteradoDesdeExportacao = false;
        if (!r.chavePlanilha) r.chavePlanilha = r.protocolo ? 'P:' + r.protocolo : 'N:' + r.numero + '|S:' + Util.chaveSerie(r.serie);
      });
      o._meta.ultimaExportacao = { em: agora, por: Auth.email(), linhas: linhas.length };
      Db.gravar(ERP.ARQ.solicitacoes, o, o._meta.rev);
      return { aba: 'Planilha2', titulos: colunas.map(function (c) { return c[1]; }), linhas: linhas,
        nomeArquivo: 'Solicitação de Troca de Maquinas.xlsx' };
    });
  }

  /* ----------------------------- e-mail ao suporte (destinatários) ----------------------------- */
  const EMAIL_SUPORTE_PADRAO = [
    { nome: 'Backoffice Credenciadora', email: 'backoffice@credenciadora.exemplo.com' },
    { nome: 'Atendimento Credenciadora', email: 'atendimento@credenciadora.exemplo.com' }
  ];
  /** Destinatários do e-mail de solicitação (sistema/parametros.json › solicitacoes.emailSuporte; se não houver, usa o padrão). */
  function emailSuporte() {
    Auth.exigir('solicitacoes.ver');
    const p = Db.ler(ERP.ARQ.parametros).solicitacoes;
    const l = p && Array.isArray(p.emailSuporte) ? p.emailSuporte : null;
    return { destinatarios: l || EMAIL_SUPORTE_PADRAO, padrao: !l };
  }
  /** Só o Administrador altera. lista: [{ nome, email }] */
  function salvarEmailSuporte(lista) {
    Auth.exigirAdmin();
    if (!Array.isArray(lista) || !lista.length) throw ErroValidacao(['Informe pelo menos um destinatário.']);
    const vistos = {}, limpa = lista.map(function (d) {
      const email = Util.texto(d && d.email).toLowerCase();
      if (!/^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/.test(email)) throw ErroValidacao(['E-mail inválido: ' + (email || '(vazio)') + '.']);
      if (vistos[email]) throw ErroValidacao(['E-mail repetido: ' + email + '.']);
      vistos[email] = true;
      return { nome: Util.texto(d.nome), email: email };
    });
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.parametros);
      o.solicitacoes = Object.assign({}, o.solicitacoes || {}, { emailSuporte: limpa });
      Db.gravar(ERP.ARQ.parametros, o, null);
      return { destinatarios: limpa, padrao: false };
    });
  }

  /**
   * Converte o "Problema reportado" das solicitações gravadas para a lista nova (MIGRACAO_V115).
   * O texto anterior fica em problemaOriginal. Textos sem conversão ficam como estão. Pode rodar mais de uma vez.
   * simular = true só devolve o que mudaria, sem gravar.
   */
  function migrarMotivosV115(simular) {
    Auth.exigirAdmin();
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.solicitacoes, { semCache: true });
      const agora = Util.agoraIso(), quem = Auth.email(), mapaCat = mapaCategorias_();
      const mudancas = [];
      o.registros.forEach(function (r) {
        const novo = MIGRACAO_V115[Util.chaveCabecalho(r.problema)];
        if (!novo || novo === r.problema) return;
        mudancas.push({ id: r.id, de: r.problema, para: novo });
        if (simular) return;
        if (!r.problemaOriginal) r.problemaOriginal = r.problema;
        r.problema = novo;
        r.categoriaProblema = mapaCat[novo];
        r.problemaPadrao = true;
        r.problemaConvertidoEm = agora; r.problemaConvertidoPor = quem;
        r.alteradoDesdeExportacao = true;
        r.rev = Number(r.rev || 0) + 1;
        r.atualizadoEm = agora; r.atualizadoPor = quem;
      });
      if (!simular && mudancas.length) Db.gravar(ERP.ARQ.solicitacoes, o, o._meta.rev);
      return { simulacao: !!simular, total: mudancas.length, mudancas: mudancas };
    });
  }

  return { listas: listas_, emailSuporte: emailSuporte, salvarEmailSuporte: salvarEmailSuporte, listar: listar, catalogoMaquinas: catalogoMaquinas, buscarMaquinas: buscarMaquinas, salvar: salvar, alterarStatus: alterarStatus,
    excluir: excluir, dadosPlanilha: dadosPlanilha, migrarMotivosV115: migrarMotivosV115 };
})();

/** Rodar uma vez pelo editor (Executar) depois de publicar a V11.5. O resultado sai no Registro de execução. */
function migrarMotivosV115() { Logger.log(JSON.stringify(SvcSolicitacoes.migrarMotivosV115(false), null, 1)); }
/** Mesma coisa, sem gravar: mostra o que mudaria. */
function simularMigracaoMotivosV115() { Logger.log(JSON.stringify(SvcSolicitacoes.migrarMotivosV115(true), null, 1)); }
