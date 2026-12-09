/**
 * 10_Auth.gs — quem é o usuário e o que ele pode fazer.
 *
 * A partir da v1.4.0 o acesso é configurado POR E-MAIL (tela Configurações › Usuários e permissões):
 *   sistema/usuarios.json  { id: email, email, nome, ativo, admin: true|false,
 *                            acessos: { extratos: ['ver','criar','atualizar','excluir'], maquinas: [...], pedidos: [...] } }
 *   - 'ver' na página      = a página aparece no menu e a pessoa lê os registros (Visualizar / Ler);
 *   - 'criar', 'atualizar', 'excluir' = operações dentro da página; só valem se a página tiver 'ver';
 *   - admin: true          = acesso total ('*') e é o único que vê as Configurações.
 * ACESSO_PAGINAS (abaixo) traduz cada marcação nas permissões internas '<modulo>.<acao>' que os serviços conferem.
 *
 * Compatibilidade: usuário que ainda não foi salvo na tela nova (sem 'acessos' e sem 'admin') continua valendo
 * pelos perfis antigos (sistema/perfis.json), exatamente como antes, até o Administrador salvá-lo na tela nova.
 * Nada disso vai para o navegador além da lista de permissões do próprio usuário.
 */
const ACESSO_OPERACOES = [['criar', 'Criar'], ['ler', 'Ler'], ['atualizar', 'Atualizar'], ['excluir', 'Excluir']];
const ACESSO_PAGINAS = [
  { id: 'extratos', nome: 'Controle de Extratos', grupo: 'Financeiro',
    ver: ['extratos.ver'],
    criar: ['extratos.conta_incluir'],
    atualizar: ['extratos.conta_alterar', 'extratos.status', 'extratos.solicitar', 'extratos.administrar'],
    excluir: ['extratos.conta_excluir'],
    dicas: { ver: 'Abrir a página e consultar contas, extratos e histórico de e-mails',
      criar: 'Cadastrar conta bancária',
      atualizar: 'Alterar conta, marcar o status do extrato, solicitar extrato por e-mail e alterar parâmetros do módulo',
      excluir: 'Excluir conta bancária' } },
  { id: 'maquinas', nome: 'Máquinas de Cartão', grupo: 'Máquinas de Cartão',
    ver: ['parque.ver', 'solicitacoes.ver', 'trocas.ver', 'inconsistencias.ver', 'operacoes.ver'],
    criar: ['parque.incluir', 'solicitacoes.incluir', 'trocas.incluir'],
    atualizar: ['parque.alterar', 'parque.baixar', 'maquinas.editar', 'solicitacoes.alterar', 'solicitacoes.exportar', 'trocas.alterar', 'operacoes.importar'],
    excluir: ['parque.excluir', 'solicitacoes.excluir', 'trocas.excluir'],
    dicas: { ver: 'Abrir a página e consultar todas as abas (Parque, Solicitações de troca, Substituição, Inconsistências com a lista de máquinas fora de uso e Operações)',
      criar: 'Cadastrar máquina, solicitação de troca e substituição',
      atualizar: 'Alterar máquina, dar baixa e reativar, e-mails das igrejas, alterar solicitação e status, gerar a planilha, alterar substituição e reler a base de operações',
      excluir: 'Excluir máquina cadastrada por engano, solicitação de troca e substituição' } },
  { id: 'pedidos', nome: 'Solicitação de Máquinas', grupo: 'Máquinas de Cartão',
    ver: ['pedidos.ver'],
    criar: ['pedidos.incluir'],
    atualizar: ['pedidos.alterar'],
    excluir: ['pedidos.excluir'],
    dicas: { ver: 'Abrir a página e consultar os pedidos',
      criar: 'Incluir pedido de máquina',
      atualizar: 'Alterar pedido (inclui mudar o status)',
      excluir: 'Excluir pedido' } },
  // Coleta de máquinas (respostas do formulário das igrejas). Lista vazia = a página não tem essa operação
  // (a tela de usuários mostra "—").
  { id: 'coleta', nome: 'Coleta de máquinas', grupo: 'Máquinas de Cartão',
    ver: ['coleta.ver'],
    criar: [],
    atualizar: ['coleta.acompanhar'],
    excluir: [],
    dicas: { ver: 'Abrir a página e consultar as respostas das igrejas (Dados atualizados, Com defeito, Inativas, Igrejas sem resposta) e exportar em Excel',
      criar: 'Não se aplica',
      atualizar: 'Na aba Com defeito: copiar os dados para a solicitação de troca, marcar como aberta e desfazer a marcação',
      excluir: 'Não se aplica' } }
];

/** Marcações da tela ({ pagina: ['ver','criar',...] }) -> lista de permissões internas. Sem 'ver' a página não vale nada. */
function acessosParaPermissoes_(acessos) {
  const perms = {};
  ACESSO_PAGINAS.forEach(function (pg) {
    const ops = (acessos && acessos[pg.id]) || [];
    if (ops.indexOf('ver') < 0) return;
    ['ver', 'criar', 'atualizar', 'excluir'].forEach(function (op) {
      if (ops.indexOf(op) >= 0) pg[op].forEach(function (k) { perms[k] = 1; });
    });
  });
  return Object.keys(perms);
}

/** Caminho inverso (usuários ainda nos perfis antigos): a marcação mais próxima das permissões que a pessoa tem hoje. */
function permissoesParaAcessos_(permissoes) {
  const tem = function (k) { return permissoes.indexOf('*') >= 0 || permissoes.indexOf(k) >= 0 || permissoes.indexOf(k.split('.')[0] + '.*') >= 0; };
  const acessos = {};
  ACESSO_PAGINAS.forEach(function (pg) {
    if (!pg.ver.some(tem)) { acessos[pg.id] = []; return; }
    acessos[pg.id] = ['ver'].concat(['criar', 'atualizar', 'excluir'].filter(function (op) { return pg[op].some(tem); }));
  });
  return acessos;
}

/** Permissões efetivas de um registro de usuário (formato novo ou perfis antigos). */
function permissoesDoUsuario_(u, perfis) {
  if (!u) return [];
  if (u.admin === true) return ['*'];
  if (u.acessos && typeof u.acessos === 'object') return acessosParaPermissoes_(u.acessos);
  if (u.admin === false) return [];
  const perms = {};   // formato antigo: soma das permissões dos perfis
  (u.perfis || []).forEach(function (pid) {
    const p = (perfis || []).filter(function (x) { return x.id === pid && x.ativo !== false; })[0];
    if (p) (p.permissoes || []).forEach(function (k) { perms[k] = 1; });
  });
  // v1.4.2: quem vê qualquer aba de uma página vê a página inteira (os perfis antigos não tinham 'operacoes.ver',
  // e a aba Operações por Cód. TOTVS não aparecia). Igual ao que a tela nova grava em "Visualizar".
  ACESSO_PAGINAS.forEach(function (pg) {
    if (pg.ver.some(function (k) { return perms[k] || perms[k.split('.')[0] + '.*']; })) pg.ver.forEach(function (k) { perms[k] = 1; });
  });
  return Object.keys(perms);
}

const Auth = (function () {
  let cache_ = null;   // por execução

  /* Cache entre execuções: quem é o usuário e as permissões dele ficam guardados por 10 min no
   * CacheService, para não reler usuarios.json e perfis.json do Drive a cada chamada.
   * A chave inclui uma "versão de acesso" que muda (esquecer()) sempre que usuarios.json ou perfis.json
   * é gravado pelo ERP e no botão "Atualizar dados"; aí todo mundo volta a ser conferido no Drive na hora.
   * Edição manual desses arquivos no Drive vale em até 10 min (ou na hora, com "Atualizar dados"). */
  const TTL_ = 600, CHAVE_VER_ = 'erp:auth:ver';

  function email() {
    return String(Session.getActiveUser().getEmail() || '').toLowerCase();
  }

  function contexto_() {
    if (cache_) return cache_;
    const e = email();
    let sc = null, chave = null;
    if (e) {
      try {
        sc = CacheService.getScriptCache();
        chave = 'erp:auth:' + (sc.get(CHAVE_VER_) || '0') + ':' + e;
        const t = sc.get(chave);
        if (t) { cache_ = JSON.parse(t); return cache_; }
      } catch (x) { sc = null; }
    }
    const usuarios = Db.ler(ERP.ARQ.usuarios).registros;
    const perfis = Db.ler(ERP.ARQ.perfis).registros;   // só os usuários ainda no formato antigo dependem deste arquivo
    const u = usuarios.filter(function (x) { return x.ativo !== false && String(x.email).toLowerCase() === e; })[0] || null;
    cache_ = { email: e, usuario: u, permissoes: permissoesDoUsuario_(u, perfis) };
    if (sc && chave) { try { sc.put(chave, JSON.stringify(cache_), TTL_); } catch (x) {} }
    return cache_;
  }

  /** Invalida o cache de acesso de todos os usuários (depois de gravar usuarios.json ou perfis.json). */
  function esquecer() {
    cache_ = null;
    try { CacheService.getScriptCache().put(CHAVE_VER_, String(Date.now()), 21600); } catch (e) {}
  }

  function pode(permissao) {
    const c = contexto_();
    if (!c.usuario) return false;
    if (c.permissoes.indexOf('*') >= 0) return true;
    if (c.permissoes.indexOf(permissao) >= 0) return true;
    return c.permissoes.indexOf(permissao.split('.')[0] + '.*') >= 0;
  }

  /** true se o usuário tem acesso total (perfil Administrador). */
  function ehAdmin() {
    const c = contexto_();
    return !!c.usuario && c.permissoes.indexOf('*') >= 0;
  }

  /** Lança erro se não tiver a permissão. */
  function exigir(permissao) {
    const c = contexto_();
    if (!c.email) throw new Error('Não foi possível identificar sua conta Google. Entre com o e-mail ' + ERP.DOMINIO + '.');
    if (!c.usuario) throw new Error('Seu acesso ao ERP não está liberado. Fale com a Controladoria.');
    if (!pode(permissao)) throw new Error('Você não tem permissão para esta operação (' + permissao + ').');
    return c;
  }

  /** Lança erro se não for Administrador (acesso total). */
  function exigirAdmin() {
    const c = contexto_();
    if (!c.email) throw new Error('Não foi possível identificar sua conta Google. Entre com o e-mail ' + ERP.DOMINIO + '.');
    if (!c.usuario) throw new Error('Seu acesso ao ERP não está liberado. Fale com a Controladoria.');
    if (!ehAdmin()) throw new Error('Somente o Administrador pode acessar as Configurações.');
    return c;
  }

  function resumo() {
    const c = contexto_();
    return { email: c.email, nome: c.usuario ? (c.usuario.nome || c.email) : '', liberado: !!c.usuario, permissoes: c.permissoes, admin: ehAdmin() };
  }

  function _reset() { cache_ = null; }   // usado nos testes

  return { email: email, esquecer: esquecer, pode: pode, exigir: exigir, exigirAdmin: exigirAdmin, ehAdmin: ehAdmin, resumo: resumo, _reset: _reset };
})();
