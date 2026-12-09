/**
 * 90_Api.gs — ÚNICA porta de entrada do navegador.
 *
 * No frontend:  google.script.run.withSuccessHandler(r => ...).api('solicitacoes.salvar', {...})
 * Resposta padrão: { ok: true, dados } ou { ok: false, erro, tipo, erros? }
 * O navegador nunca recebe IDs de pastas/arquivos nem acessa o Drive.
 */
const ROTAS_API = {
  'sessao':                      function ()  { return Auth.resumo(); },
  'sistema.atualizar':           function ()  { return atualizarDados_(); },
  'solicitacoes.listar':         function ()  { return SvcSolicitacoes.listar(); },
  'solicitacoes.catalogo':       function ()  { return SvcSolicitacoes.catalogoMaquinas(); },
  'solicitacoes.buscarMaquinas': function (p) { return SvcSolicitacoes.buscarMaquinas(p && p.termo, p && p.limite); },
  'solicitacoes.salvar':         function (p) { return SvcSolicitacoes.salvar(p || {}); },
  'solicitacoes.status':         function (p) { return SvcSolicitacoes.alterarStatus(p.id, p.status, p.rev); },
  'solicitacoes.excluir':        function (p) { return SvcSolicitacoes.excluir(p.id, p.rev); },
  'solicitacoes.planilha':       function ()  { return SvcSolicitacoes.dadosPlanilha(); },
  'solicitacoes.emailSuporte':   function ()  { return SvcSolicitacoes.emailSuporte(); },
  'solicitacoes.salvarEmailSuporte': function (p) { return SvcSolicitacoes.salvarEmailSuporte(p && p.destinatarios); },
  'extratos.carregar':           function (p) { return SvcExtratos.carregar(p && p.ano); },
  'extratos.resumo':             function (p) { return SvcExtratos.resumo(p && p.ano); },
  'extratos.gravar':             function (p) { return SvcExtratos.gravar(p.ano, p.itens); },
  'extratos.lote':               function (p) { return SvcExtratos.lote(p.ano, p.alvos, p.status); },
  'extratos.desfazer':           function (p) { return SvcExtratos.desfazer(p.ano, p.antes, p.revAtuais); },
  'extratos.salvarConta':        function (p) { return SvcExtratos.salvarConta(p || {}); },
  'extratos.excluirConta':       function (p) { return SvcExtratos.excluirConta(p.id, p.rev); },
  'extratos.ordenarContas':      function (p) { return SvcExtratos.ordenarContas(p.ids, p.revContas); },
  'extratos.parametros':         function (p) { return SvcExtratos.salvarParametros(p || {}); },
  'extratos.emailPrevia':        function (p) { return SvcEmailExtratos.previa(p || {}); },
  'extratos.emailEnviar':        function (p) { return SvcEmailExtratos.enviar(p || {}); },
  'extratos.emailHistorico':     function (p) { return SvcEmailExtratos.historico(p || {}); },
  'extratos.salvarEmailBanco':   function (p) { return SvcEmailExtratos.salvarEmailInstituicao(p || {}); },
  'extratos.salvarEmailModelo':  function (p) { return SvcEmailExtratos.salvarModelo(p || {}); },
  'extratos.contatosListar':    function () { return SvcEmailContatos.listar(); },
  'extratos.contatoSalvar':     function (p) { return SvcEmailContatos.salvarContato(p || {}); },
  'extratos.contatoExcluir':    function (p) { return SvcEmailContatos.excluirContato(p && p.id); },
  'extratos.modeloBancoSalvar': function (p) { return SvcEmailContatos.salvarModelo(p || {}); },
  'extratos.modeloBancoExcluir': function (p) { return SvcEmailContatos.excluirModelo(p && p.id); },
  'contatos.mapa':               function ()  { return SvcContatos.mapa(); },
  'contatos.salvar':             function (p) { return SvcContatos.salvar(p || {}); },
  'contatos.exportar':           function ()  { return SvcContatos.exportar(); },
  'maquinas.parque':             function ()  { return SvcMaquinas.parque(); },
  'maquinas.ficha':              function (p) { return SvcMaquinas.ficha(p.id); },
  'maquinas.inconsistencias':    function ()  { return SvcMaquinas.inconsistencias(); },
  'maquinas.igreja':             function (p) { return SvcMaquinas.igreja(p && p.igrejaId); },
  'maquinas.salvar':             function (p) { return SvcMaquinas.salvar(p || {}); },
  'maquinas.baixar':             function (p) { return SvcMaquinas.baixar(p || {}); },
  'maquinas.reativar':           function (p) { return SvcMaquinas.reativar(p || {}); },
  'maquinas.excluir':            function (p) { return SvcMaquinas.excluir(p || {}); },
  'trocas.listar':               function () { return SvcSubstituicoes.listar(); },
  'trocas.salvar':               function (p) { return SvcSubstituicoes.salvar(p || {}); },
  'trocas.excluir':              function (p) { return SvcSubstituicoes.excluir(p.id, p.rev); },
  'pedidos.listar':              function ()  { return SvcPedidosMaquinas.listar(); },
  'pedidos.igreja':              function (p) { return SvcPedidosMaquinas.buscarIgreja(p && p.igrejaId); },
  'pedidos.salvar':              function (p) { return SvcPedidosMaquinas.salvar(p || {}); },
  'pedidos.excluir':             function (p) { return SvcPedidosMaquinas.excluir(p.id, p.rev); },
  'operacoes.dados':             function ()  { return SvcOperacoes.dados(); },
  'operacoes.atualizar':         function ()  { return SvcOperacoes.atualizar(); },
  'operacoes.movimentos':        function (p) { return SvcOperacoes.movimentos(p); },
  'igrejas.status':              function (p) { return SvcBaseIgrejas.status(p || {}); },
  'igrejas.analisar':            function ()  { return SvcBaseIgrejas.analisar(); },
  'igrejas.confirmar':           function (p) { return SvcBaseIgrejas.confirmar(p || {}); },
  'igrejas.recusar':             function (p) { return SvcBaseIgrejas.recusar(p || {}); },
  'coleta.visao':                function ()  { return SvcColeta.visao(); },
  'coleta.copia':                function (p) { return SvcColeta.registrarCopia(p || {}); },
  'coleta.marcar':               function (p) { return SvcColeta.marcarAberta(p || {}); },
  'coleta.desfazer':             function (p) { return SvcColeta.desfazerMarcacao(p || {}); },
  'coleta.previaSolicitacao':    function (p) { return SvcColeta.previaSolicitacao(p || {}); },
  'coleta.abrirSolicitacao':     function (p) { return SvcColeta.abrirSolicitacao(p || {}); },
  'coleta.editarInformado':      function (p) { return SvcColeta.editarInformado(p || {}); },
  'coleta.excluirInformado':     function (p) { return SvcColeta.excluirInformado(p || {}); },
  'painel.status':             function ()  { return SvcPainel.status(); },
  'painel.simular':              function ()  { Auth.exigirAdmin(); return SvcPainel.montar().resumo; },
  'painel.publicar':             function ()  { return SvcPainel.publicar({ forcar: true }); },
  'usuarios.listar':             function ()  { return SvcUsuarios.listar(); },
  'usuarios.salvar':             function (p) { return SvcUsuarios.salvarUsuario(p || {}); },
  'usuarios.excluir':            function (p) { return SvcUsuarios.excluirUsuario(p || {}); },
  'listas':                      function ()  { exigirLiberado_(); return SvcSolicitacoes.listas(); }
};

/** Botão "Atualizar": relê os arquivos do Drive (depois de você subir uma maquinas.json nova, por exemplo). */
function exigirLiberado_() {
  if (!Auth.resumo().liberado) throw new Error('Seu acesso ao ERP não está liberado. Fale com a Controladoria.');
}

function atualizarDados_() {
  exigirLiberado_();
  const r = Db.recarregar();
  try { SvcBaseIgrejas.esquecerStatus(); } catch (e) {}
  r.maquinasAtualizadaEm = Db.modificadoEm(ERP.ARQ.maquinas);
  return r;
}

function api(acao, payload) {
  try {
    const fn = ROTAS_API[acao];
    if (!fn) throw new Error('Operação desconhecida: ' + acao);
    return { ok: true, dados: fn(payload) };
  } catch (e) {
    console.error('api(' + acao + ') ' + Auth.email() + ': ' + (e && e.stack || e));
    return { ok: false, erro: e.message || String(e), tipo: e.name || 'Error', erros: e.erros || null };
  }
}
