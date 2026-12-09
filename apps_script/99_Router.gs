/**
 * 99_Router.gs — entrada do App da Web.
 *
 *   (sem ?p)  -> tela de entrada (login): mostra a conta Google conectada e o botão Entrar
 *   ?p=app    -> o ERP (uma única página com navegação interna por #rota)
 *
 * O acesso é conferido nas duas telas: quem não está em sistema/usuarios.json vê "Acesso não liberado".
 * O servidor injeta só o que a tela precisa saber do usuário (e-mail, permissões e se é Administrador).
 */
function doGet(e) {
  const p = String((e && e.parameter && e.parameter.p) || 'login').toLowerCase();
  const s = Auth.resumo();
  const arquivo = !s.liberado ? 'ui_negado' : (p === 'app' ? 'index' : 'ui_login');
  const t = HtmlService.createTemplateFromFile(arquivo);
  t.SESSAO = s;
  t.VERSAO = ERP.VERSAO;
  t.APP_URL = urlApp_();
  return t.evaluate()
    .setTitle('ERP Controladoria & Financeiro')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.DEFAULT);   // não deixa outro site embutir o ERP
}

function urlApp_() {
  try { return ScriptApp.getService().getUrl() || ''; } catch (e) { return ''; }
}

/** Inclui um arquivo HTML dentro de outro: <?!= include('ui_css') ?> */
function include(nome) {
  return HtmlService.createHtmlOutputFromFile(nome).getContent();
}
