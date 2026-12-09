/**
 * 01_Instalar.gs — funções de manutenção, rodadas pelo editor (selecione a função e clique em Executar).
 *
 * instalar()        grava PASTA_DADOS_ID e organiza JSON soltos na raiz da pasta nas subpastas certas.
 * organizarDrive()  (v1.1, rodar uma vez) deixa a pasta de dados só com o que o ERP usa:
 *                     - move contas_bancarias.json e instituicoes.json de cadastros/ para extratos/;
 *                     - manda para a LIXEIRA do Drive (recuperável por 30 dias): cadastros/igrejas.json,
 *                       maquinas/movimentacoes.json, manifest.json e as pastas auditoria/, backups/,
 *                       importacoes/ e cadastros/ (se ficar vazia);
 *                     - tira dos perfis as permissões de páginas que saíram (Início, Relatórios, Importação).
 * diagnostico()     só leitura: chama a API como o navegador faria e mostra o resultado no log.
 * Todas podem ser executadas de novo sem problema.
 */
const PASTA_DADOS_ID_INICIAL = 'ID_DA_PASTA_DE_DADOS';   // pasta ERP_APP_Dados (Meu Drive)

function instalar() {
  const props = PropertiesService.getScriptProperties();
  props.setProperty('PASTA_DADOS_ID', PASTA_DADOS_ID_INICIAL);
  const raiz = DriveApp.getFolderById(PASTA_DADOS_ID_INICIAL);

  const destinos = {};
  Object.keys(ERP.ARQ).forEach(function (k) { const rel = ERP.ARQ[k]; destinos[rel.split('/').pop()] = rel.split('/')[0]; });
  const it = raiz.getFiles();
  const movidos = [];
  while (it.hasNext()) {
    const f = it.next(), nome = f.getName();
    let sub = destinos[nome];
    if (!sub && /^extratos_\d{4}\.json$/.test(nome)) sub = 'extratos';
    if (!sub) continue;
    f.moveTo(subpasta_(raiz, sub));
    movidos.push(sub + '/' + nome);
  }
  console.log('Movidos: ' + (movidos.join(', ') || 'nenhum'));
  const conferencia = conferir_();
  console.log(conferencia.join('\n'));
  return { movidos: movidos, conferencia: conferencia };
}

function organizarDrive() {
  const raiz = DriveApp.getFolderById(PropertiesService.getScriptProperties().getProperty('PASTA_DADOS_ID') || PASTA_DADOS_ID_INICIAL);
  const log = [];

  // 1) contas e instituições passam a morar em extratos/
  const cad = raiz.getFoldersByName('cadastros');
  const cadastros = cad.hasNext() ? cad.next() : null;
  const extratos = subpasta_(raiz, 'extratos');
  if (cadastros) ['contas_bancarias.json', 'instituicoes.json'].forEach(function (nome) {
    const it = cadastros.getFilesByName(nome);
    while (it.hasNext()) {
      const f = it.next();
      if (extratos.getFilesByName(nome).hasNext()) { f.setTrashed(true); log.push('lixeira (já existe em extratos/): cadastros/' + nome); }
      else { f.moveTo(extratos); log.push('movido: cadastros/' + nome + ' -> extratos/' + nome); }
    }
  });

  // 2) arquivos que o ERP não usa mais
  lixeiraArquivo_(cadastros, 'igrejas.json', 'cadastros/', log);
  const maq = raiz.getFoldersByName('maquinas');
  if (maq.hasNext()) lixeiraArquivo_(maq.next(), 'movimentacoes.json', 'maquinas/', log);
  lixeiraArquivo_(raiz, 'manifest.json', '', log);

  // 3) pastas que o ERP não usa mais
  ['auditoria', 'backups', 'importacoes'].forEach(function (n) {
    const it = raiz.getFoldersByName(n);
    while (it.hasNext()) { it.next().setTrashed(true); log.push('lixeira: pasta ' + n + '/'); }
  });
  if (cadastros && !cadastros.getFiles().hasNext() && !cadastros.getFolders().hasNext()) { cadastros.setTrashed(true); log.push('lixeira: pasta cadastros/ (vazia)'); }

  // 4) perfis sem as permissões das páginas que saíram
  Db.recarregar();
  const validas = SvcUsuarios.PERMISSOES.map(function (p) { return p[0]; });
  Db.comLock(function () {
    const o = Db.ler(ERP.ARQ.perfis);
    let mudou = 0;
    o.registros.forEach(function (p) {
      const novas = (p.permissoes || []).filter(function (k) { return k === '*' || validas.indexOf(k) >= 0; });
      if (novas.length !== (p.permissoes || []).length) { p.permissoes = novas; p.rev = Number(p.rev || 0) + 1; p.atualizadoEm = Util.agoraIso(); p.atualizadoPor = Auth.email(); mudou++; }
    });
    if (mudou) { Db.gravar(ERP.ARQ.perfis, o, o._meta.rev); log.push('perfis ajustados: ' + mudou); }
  });

  console.log(log.join('\n') || 'Nada a organizar: a pasta já está no formato novo.');
  const conferencia = conferir_();
  console.log(conferencia.join('\n'));
  return { log: log, conferencia: conferencia };
}

function subpasta_(raiz, nome) {
  const it = raiz.getFoldersByName(nome);
  return it.hasNext() ? it.next() : raiz.createFolder(nome);
}

function lixeiraArquivo_(pasta, nome, prefixo, log) {
  if (!pasta) return;
  const it = pasta.getFilesByName(nome);
  while (it.hasNext()) { it.next().setTrashed(true); log.push('lixeira: ' + prefixo + nome); }
}

/** Abre cada arquivo do ERP e mostra quantos registros tem (e se a maquinas.json já traz os dados da igreja). */
function conferir_() {
  Db.recarregar();
  const linhas = Object.keys(ERP.ARQ).map(function (k) {
    try {
      const o = Db.ler(ERP.ARQ[k]);
      let extra = '';
      if (k === 'maquinas') {
        const com = (o.registros || []).filter(function (m) { return m.igreja; }).length;
        extra = com ? ' — ' + com + ' com dados da igreja' : ' — ATENÇÃO: formato antigo, gere de novo pelo conversor (sem dados da igreja)';
      }
      return ERP.ARQ[k] + ': OK (' + ((o.registros || []).length) + ' registros)' + extra;
    } catch (e) { return ERP.ARQ[k] + ': ERRO ' + e.message; }
  });
  Db.listar('extratos').filter(function (n) { return /^extratos_\d{4}\.json$/.test(n); })
    .forEach(function (n) { try { linhas.push('extratos/' + n + ': OK (' + Db.ler('extratos/' + n).registros.length + ' registros)'); } catch (e) { linhas.push('extratos/' + n + ': ERRO ' + e.message); } });
  return linhas;
}

/** Diagnóstico (somente leitura): chama a API como o navegador faria e mostra o resultado no log. */
function diagnostico() {
  const testes = [
    ['sessao', null],
    ['maquinas.parque', null],
    ['solicitacoes.listar', null],
    ['contatos.mapa', null],
    ['extratos.resumo', { ano: Number(Utilities.formatDate(new Date(), ERP.FUSO, 'yyyy')) }]
  ];
  testes.forEach(function (t) {
    const r = api(t[0], t[1]);
    let resumo;
    if (!r.ok) resumo = 'ERRO: ' + r.erro;
    else if (t[0] === 'maquinas.parque') resumo = r.dados.maquinas.length + ' máquinas; 1ª: ' + JSON.stringify(r.dados.maquinas[0]).slice(0, 300);
    else if (t[0] === 'solicitacoes.listar') resumo = r.dados.registros.length + ' solicitações (rev ' + r.dados.rev + ')';
    else if (t[0] === 'contatos.mapa') resumo = Object.keys(r.dados).length + ' igrejas com e-mail';
    else resumo = JSON.stringify(r.dados).slice(0, 300);
    console.log(t[0] + ' -> ' + resumo);
  });
}
