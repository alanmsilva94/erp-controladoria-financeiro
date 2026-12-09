/**
 * 35_Svc_Usuarios.gs — usuários e permissões por e-mail (tela Configurações › Usuários e permissões).
 *
 * v1.4.0: saem os "perfis" da tela. Para cada e-mail o Administrador marca direto:
 *   - as páginas que a pessoa acessa (Visualizar);
 *   - em cada página, as operações Criar, Ler, Atualizar e Excluir.
 * O catálogo de páginas e a tradução para as permissões internas ficam em 10_Auth.gs (ACESSO_PAGINAS).
 *
 * Regras de segurança:
 *  - só o Administrador (acesso total) vê e altera usuários; esse poder é dado pela caixa "Administrador" do usuário;
 *  - ninguém tira o próprio acesso de administrador (evita ficar sem ninguém para administrar);
 *  - e-mails só do domínio da organização;
 *  - usuário pode ser desativado (bloqueio que dá para desfazer) ou excluído de vez (v1.4.1); ninguém exclui a si mesmo.
 *  - o que vale é sempre o que o servidor confere: esconder botão na tela é só conveniência.
 */
const SvcUsuarios = (function () {
  /** Permissões internas conhecidas (usadas pelos serviços e pela limpeza de perfis antigos em 01_Instalar.gs). */
  const PERMISSOES = [
    // [permissão, grupo, rótulo, seção]  seção 'c' = Consulta (ver a tela), 'a' = funcionalidades do módulo
    ['extratos.ver', 'Consulta', 'Controle de Extratos', 'c'],
    ['parque.ver', 'Consulta', 'Parque de máquinas', 'c'],
    ['solicitacoes.ver', 'Consulta', 'Solicitações de troca', 'c'],
    ['trocas.ver', 'Consulta', 'Substituição de máquinas', 'c'],
    ['inconsistencias.ver', 'Consulta', 'Inconsistências', 'c'],
    ['pedidos.ver', 'Consulta', 'Solicitação de Máquinas', 'c'],
    ['operacoes.ver', 'Consulta', 'Operações por Cód. TOTVS', 'c'],
    ['extratos.conta_incluir', 'Controle de Extratos', 'Cadastrar conta', 'a'],
    ['extratos.conta_alterar', 'Controle de Extratos', 'Alterar conta (inclui ordenar, ativar/desativar e destinatários de e-mail dos bancos)', 'a'],
    ['extratos.conta_excluir', 'Controle de Extratos', 'Excluir conta', 'a'],
    ['extratos.status', 'Controle de Extratos', 'Marcar o status do extrato (enviado, pendente…)', 'a'],
    ['extratos.solicitar', 'Controle de Extratos', 'Solicitar extrato por e-mail', 'a'],
    ['extratos.administrar', 'Controle de Extratos', 'Alterar parâmetros do módulo', 'a'],
    ['solicitacoes.incluir', 'Solicitações de troca', 'Inclusão', 'a'],
    ['solicitacoes.alterar', 'Solicitações de troca', 'Alteração (inclui mudar o status)', 'a'],
    ['solicitacoes.excluir', 'Solicitações de troca', 'Exclusão (só as que nunca foram para a planilha)', 'a'],
    ['solicitacoes.exportar', 'Solicitações de troca', 'Gerar a planilha .xlsx', 'a'],
    ['trocas.incluir', 'Substituição de máquinas', 'Inclusão', 'a'],
    ['trocas.alterar', 'Substituição de máquinas', 'Alteração', 'a'],
    ['trocas.excluir', 'Substituição de máquinas', 'Exclusão', 'a'],
    ['parque.incluir', 'Parque de máquinas', 'Cadastrar máquina', 'a'],
    ['parque.alterar', 'Parque de máquinas', 'Alterar máquina (série, PDV, modelo, igreja)', 'a'],
    ['parque.baixar', 'Parque de máquinas', 'Dar baixa e reativar máquina', 'a'],
    ['parque.excluir', 'Parque de máquinas', 'Excluir máquina cadastrada por engano', 'a'],
    ['maquinas.editar', 'Parque de máquinas', 'Alterar e-mails das igrejas', 'a'],
    ['pedidos.incluir', 'Solicitação de Máquinas', 'Inclusão', 'a'],
    ['pedidos.alterar', 'Solicitação de Máquinas', 'Alteração (inclui mudar o status)', 'a'],
    ['pedidos.excluir', 'Solicitação de Máquinas', 'Exclusão', 'a'],
    ['operacoes.importar', 'Operações por Cód. TOTVS', 'Reler a base de transações do Drive (botão Ler a base agora)', 'a']
  ];

  const OPS = ['ver', 'criar', 'atualizar', 'excluir'];

  /** Operações que a página tem (Ver sempre; as outras só se liberarem alguma permissão interna). */
  function opsDaPagina_(pg) { return OPS.filter(function (op) { return op === 'ver' || (pg[op] || []).length > 0; }); }

  /** Limpa o que veio da tela: só páginas e operações conhecidas; sem 'ver' a página fica sem nada. */
  function normalizarAcessos_(a) {
    const r = {};
    ACESSO_PAGINAS.forEach(function (pg) {
      const ops = Array.isArray(a && a[pg.id]) ? a[pg.id] : [];
      r[pg.id] = ops.indexOf('ver') >= 0 ? opsDaPagina_(pg).filter(function (op) { return ops.indexOf(op) >= 0; }) : [];
    });
    return r;
  }

  /** Usuário como a tela precisa: admin e marcações já resolvidos, venha ele do formato novo ou dos perfis antigos. */
  function paraTela_(u, perfis) {
    const novoFormato = u.admin === true || u.admin === false || (!!u.acessos && typeof u.acessos === 'object');
    const perms = permissoesDoUsuario_(u, perfis);
    const admin = perms.indexOf('*') >= 0;
    let perfisAntigos = [];
    if (!novoFormato) perfisAntigos = (u.perfis || []).map(function (pid) {
      const p = perfis.filter(function (x) { return x.id === pid; })[0];
      return p ? p.nome : pid;
    });
    return { email: u.email, nome: u.nome || '', ativo: u.ativo !== false, rev: Number(u.rev || 0),
      admin: admin, acessos: novoFormato && !admin ? normalizarAcessos_(u.acessos) : permissoesParaAcessos_(perms),
      formatoAntigo: !novoFormato, perfisAntigos: perfisAntigos,
      atualizadoEm: u.atualizadoEm || '', atualizadoPor: u.atualizadoPor || '' };
  }

  function listar() {
    Auth.exigirAdmin();
    const perfis = Db.ler(ERP.ARQ.perfis).registros;
    const usuarios = Db.ler(ERP.ARQ.usuarios).registros
      .map(function (u) { return paraTela_(u, perfis); })
      .sort(function (a, b) { return String(a.email).localeCompare(String(b.email)); });
    const paginas = ACESSO_PAGINAS.map(function (pg) { return { id: pg.id, nome: pg.nome, grupo: pg.grupo, dicas: pg.dicas, ops: opsDaPagina_(pg) }; });
    return { usuarios: usuarios, paginas: paginas, operacoes: ACESSO_OPERACOES, euMesmo: Auth.email() };
  }

  /** d: { novo, email, nome, ativo, admin, acessos: { pagina: ['ver','criar','atualizar','excluir'] }, rev } */
  function salvarUsuario(d) {
    Auth.exigirAdmin();
    const email = Util.texto(d.email).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw ErroValidacao(['E-mail inválido.']);
    if (email.slice(-ERP.DOMINIO.length) !== ERP.DOMINIO) throw ErroValidacao(['Use um e-mail ' + ERP.DOMINIO + ' (a implantação só aceita contas da organização).']);
    const ativo = d.ativo !== false, admin = d.admin === true;
    const acessos = admin ? {} : normalizarAcessos_(d.acessos);
    const temPagina = Object.keys(acessos).some(function (k) { return acessos[k].length; });
    if (ativo && !admin && !temPagina) throw ErroValidacao(['Marque pelo menos uma página em "Visualizar" (ou desative o usuário).']);
    if (email === Auth.email() && (!ativo || !admin)) throw ErroValidacao(['Você não pode tirar o seu próprio acesso de Administrador.']);
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.usuarios), agora = Util.agoraIso(), quem = Auth.email();
      const i = o.registros.findIndex(function (x) { return String(x.email).toLowerCase() === email; });
      const atual = i >= 0 ? o.registros[i] : null;
      if (d.novo && atual) throw ErroValidacao(['Já existe um usuário com o e-mail ' + email + '.']);
      if (!d.novo && !atual) throw ErroValidacao(['Usuário ' + email + ' não encontrado. Recarregue a página.']);
      if (atual && Number(d.rev || 0) !== Number(atual.rev || 0)) throw ErroConflito('Este usuário foi alterado por ' + atual.atualizadoPor + '. Recarregue.');
      // 'perfis' fica só por compatibilidade com versões antigas do ERP (admin continua admin se a versão for revertida).
      const r = { id: email, email: email, nome: Util.texto(d.nome), ativo: ativo, admin: admin, acessos: acessos, perfis: admin ? ['admin'] : [],
        rev: Number(atual ? atual.rev || 0 : 0) + 1,
        criadoEm: atual ? atual.criadoEm : agora, criadoPor: atual ? atual.criadoPor : quem, atualizadoEm: agora, atualizadoPor: quem };
      if (i >= 0) o.registros[i] = r; else o.registros.push(r);
      Db.gravar(ERP.ARQ.usuarios, o, o._meta.rev);   // Db.gravar já chama Auth.esquecer(): o acesso muda na hora
      return paraTela_(r, []);
    });
  }

  /** Exclui de vez um usuário (v1.4.1). Ele perde o acesso na hora. Ninguém exclui a si mesmo: sempre sobra um Administrador. */
  function excluirUsuario(d) {
    Auth.exigirAdmin();
    const email = Util.texto(d && d.email).toLowerCase();
    if (!email) throw ErroValidacao(['Informe o e-mail do usuário.']);
    if (email === Auth.email()) throw ErroValidacao(['Você não pode excluir o seu próprio usuário.']);
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.usuarios);
      const i = o.registros.findIndex(function (x) { return String(x.email).toLowerCase() === email; });
      if (i < 0) throw ErroValidacao(['Usuário ' + email + ' não encontrado. Recarregue a página.']);
      const atual = o.registros[i];
      if (Number(d.rev || 0) !== Number(atual.rev || 0)) throw ErroConflito('Este usuário foi alterado por ' + atual.atualizadoPor + '. Recarregue.');
      o.registros.splice(i, 1);
      Db.gravar(ERP.ARQ.usuarios, o, o._meta.rev);   // Db.gravar já chama Auth.esquecer(): o acesso cai na hora
      console.log('Usuário ' + email + ' excluído por ' + Auth.email());
      return { email: email };
    });
  }

  return { listar: listar, salvarUsuario: salvarUsuario, excluirUsuario: excluirUsuario, PERMISSOES: PERMISSOES };
})();
