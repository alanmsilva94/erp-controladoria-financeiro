/**
 * 00_Config.gs — configurações gerais do ERP Controladoria & Financeiro.
 *
 * Propriedades do script (Configurações do projeto > Propriedades do script):
 *   PASTA_DADOS_ID  -> ID da pasta "ERP_APP_Dados" no Drive (privada, só o dono)
 *   COLETA_PASTA_ID -> ID da pasta "Coleta_Maquinas_Dados" (respostas do formulário das igrejas). O ERP só LÊ essa pasta
 *                      (44_Svc_Coleta.gs); quem grava lá é o projeto do formulário.
 *
 * Implantação: App da Web, Executar como "Eu", Acesso "Qualquer pessoa da organização".
 * O usuário nunca acessa o Drive: tudo passa por api() (90_Api.gs), que confere a permissão.
 */
const ERP = {
  NOME: 'ERP Controladoria & Financeiro',
  VERSAO: '1.5.1',
  FUSO: 'America/Sao_Paulo',
  DOMINIO: '@empresa.exemplo.com',
  /**
   * Arquivos dentro da pasta de dados (uma subpasta por módulo).
   *   parque_maquinas.json -> PARQUE DE MÁQUINAS, gravado SÓ pelo ERP (cadastro, alteração, baixa, substituição).
   *                        Criado pela migração de 29/10/2026 (39_Migracao_Parque.gs) a partir da antiga maquinas.json.
   *   maquinas.json     -> ANTIGA (conversor / Maquinas.xlsx). Não é mais lida pelo ERP; ficou só como histórico.
   *   solicitacoes.json -> gravado pelo ERP (tela Solicitações de Troca).
   *   contatos_igreja.json -> gravado pelo ERP (e-mails das igrejas, na ficha da máquina).
   *   igrejas_nova.json -> vem do conversor (Igrejas.xlsx completa, todas as igrejas). Você sobe pelo Drive com ESTE nome.
   *   igrejas.json      -> base de igrejas EM USO. Gravada pelo ERP quando o Administrador confirma a igrejas_nova.json
   *                        (Configurações › Base de igrejas). Não suba este arquivo à mão.
   *   igrejas_parque.json -> igrejas com máquina ou pedido pendente (recalculado ao confirmar a base). Gravado pelo ERP.
   *   importacoes_igrejas.json -> histórico das bases confirmadas e recusadas. Gravado pelo ERP.
   *   arquivo/          -> cópias datadas da igrejas.json anterior (antes de cada troca de base).
   *   pedidos_maquinas.json -> gravado pelo ERP (tela Solicitação de Máquinas).
   *   extratos/*        -> gravados pelo ERP (Controle de Extratos).
   *   sistema/*         -> usuários, perfis, listas e parâmetros.
   */
  ARQ: {
    maquinas: 'maquinas/parque_maquinas.json',
    solicitacoes: 'maquinas/solicitacoes.json',
    trocadas: 'maquinas/maquinas_trocadas.json',
    contatos: 'maquinas/contatos_igreja.json',
    igrejas: 'maquinas/igrejas.json',
    igrejasNova: 'maquinas/igrejas_nova.json',
    igrejasParque: 'maquinas/igrejas_parque.json',
    importacoesIgrejas: 'maquinas/importacoes_igrejas.json',
    pedidos: 'maquinas/pedidos_maquinas.json',
    coletaAcomp: 'maquinas/coleta_acompanhamento.json',   // Coleta: cópias e marcações "solicitação aberta" (44_Svc_Coleta.gs)
    operacoes: 'maquinas/operacoes.json',   // resumo das transações (cartão e Pix) por PDV e mês — 43_Svc_Operacoes.gs
    contas: 'extratos/contas_bancarias.json',
    instituicoes: 'extratos/instituicoes.json',
  extratosContatos: 'extratos/contatos_email.json',
  extratosModelos: 'extratos/modelos_email.json',
    envios: 'extratos/envios_extratos.json',
    usuarios: 'sistema/usuarios.json',
    perfis: 'sistema/perfis.json',
    listas: 'sistema/listas.json',
    parametros: 'sistema/parametros.json'
  },
  /** Arquivos que chegam de fora (upload manual no Drive): no botão Atualizar, cópias antigas com o mesmo nome vão para a lixeira. */
  ARQ_EXTERNOS: ['maquinas/igrejas_nova.json'],
  PASTA_ARQUIVO: 'maquinas/arquivo',
  LOCK_MS: 30000,
  CACHE_TTL: 21600,
  CACHE_PEDACO: 30000   // limite do CacheService: 100 KB por valor
};
