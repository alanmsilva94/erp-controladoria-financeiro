/**
 * 34_Svc_EmailExtratos.gs — Solicitação de extratos por e-mail (envio real pelo Gmail de quem implanta o app).
 *
 * Destinatários: extratos/instituicoes.json › emails (por banco; se vazio, tenta extrair de canalSolicitacao).
 * Modelo: sistema/parametros.json › extratos.emailModelo.  Histórico e trava de duplicidade: extratos/envios_extratos.json.
 * Envio por MailApp (escopo script.send_mail: só envia, não lê a caixa de entrada).
 * Os destinatários vêm SEMPRE do servidor: o navegador só informa banco + contas/meses.
 */
const SvcEmailExtratos = (function () {
  const COL = 'envios_extratos';
  const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
  const MAX_DEST = 50;        // limite do MailApp por mensagem
  const ENVIANDO_MIN = 10;    // 'enviando' mais velho que isso é tratado como travado
  const MODELO_PADRAO = {
    assunto: 'Solicitação de Extrato – {{banco}} – {{periodo}}',
    corpo: ['Prezados,', '',
      'Solicitamos, por gentileza, o envio do extrato bancário referente ao período de {{periodo}}.', '',
      'Banco: {{banco}}', 'Período: {{data_inicial}} a {{data_final}}', 'Contas:', '{{lista_contas}}', '',
      'Favor encaminhar o documento para o e-mail responsável pelo controle financeiro.', '',
      'Atenciosamente,', '{{assinatura}}'].join('\n'),
    assinatura: 'Controladoria',
    cc: [], bcc: [], horasBloqueio: 24
  };

    /* Modelos por banco (casam pelo nome da instituição). Variáveis extras: {{saudacao}}, {{periodo_extenso}}, {{periodo_titulo}}, {{vencimento_fatura}}.
     'emails' só é usado quando a instituição não tem e-mails cadastrados. */
  const MODELOS_BANCO = [
    { re: /bny|az\s*quest/, emails: ['assessoria@empresa.exemplo.com'],
      assunto: 'Extratos de Investimento - {{periodo_titulo}} - BNY (Az Quest)',
      corpo: ['Equipe, {{saudacao}}!', '', 'Tudo certo?', '',
        'Por favor, poderiam nos auxiliar com o envio dos extratos do BNY (AZ Quest) referente ao mês de {{periodo_extenso}}, para podermos enviar para contabilidade.', '',
        'Atenciosamente,'].join('\n') },
    { re: /bradesco/, emails: ['gerente1@banco-exemplo.com.br', 'gerente1@banco-exemplo.com.br'],
      assunto: 'Extrato de Investimentos - Bradesco - {{periodo_titulo}}',
      corpo: ['Prezados, {{saudacao}},', '', 'Espero que estejam bem.', '',
        'Gostaria de solicitar o auxílio com o envio dos seguintes documentos para fins contábeis:', '',
        'Extrato mensal de aplicações e resgates referente a {{periodo_extenso}}:', '• Conta: 11111', '• Conta: 22222', '',
        'Fatura do cartão corporativo Bradesco, com vencimento em {{vencimento_fatura}}:', '• Nº do cartão: xxxx.xxxx.xxxx.xxxx', '• CNPJ: 00.000.000/0001-00', '• Conta: 0001 22222', '',
        'Agradeço desde já pela atenção e colaboração.', '', 'Atenciosamente,'].join('\n') },
    { re: /caixa|(^|[^a-z])cef([^a-z]|$)/, emails: ['gerente1@banco-exemplo.com.br', 'gerente2@banco-exemplo.com.br'],
      assunto: 'Extratos de Investimentos - Caixa',
      corpo: ['Prezado(a), {{saudacao}}!', '', 'Tudo bem?', '',
        'Por favor, poderia nos auxiliar com o envio dos extratos dos mencionados abaixo:', '',
        'Fundos de Investimentos (Fundo A e Fundo B):', 'Conta:', 'xxxx xxxx xxxxxxxxxxxx-x', '',
        'Extratos', 'Contas:', 'xxxx xxxx xxxxxxxxxxxx-x', 'xxxx xxxx xxxxxxxxxxxx-x', '',
        'Atenciosamente,'].join('\n') },
    { re: /daycoval/, emails: ['assessoria@empresa.exemplo.com'],
      assunto: 'Extrato investimento - {{periodo_titulo}} - Daycoval (fundo Exemplo)',
      corpo: ['Equipe, {{saudacao}}!', '', 'Tudo certo?', '',
        'Por favor, poderiam nos auxiliar com o envio dos extratos do Daycoval (fundo Exemplo) referente ao mês de {{periodo_extenso}}, para podermos enviar para contabilidade.', '',
        'Atenciosamente,'].join('\n') },
    { re: /safra/, emails: ['gerente1@banco-exemplo.com.br', 'gerente2@banco-exemplo.com.br', 'gerente3@banco-exemplo.com.br'],
      assunto: 'Extrato de Investimento e Conta corrente - Safra - {{periodo_titulo}}',
      corpo: ['Pessoal, {{saudacao}}!', '', 'Tudo bem?', '',
        'Por favor, poderiam nos auxiliar com o envio do relatório de investimento mensal e extrato das CC em nome da empresa do mês de {{periodo_extenso}}.', '',
        'ORGANIZAÇÃO EXEMPLO', 'CNPJ: 00.000.000/0001-00',
        'Agência: 0001', 'Conta: 12345-6', 'Agência: 0002', 'Conta: 23456-7', 'Agência: 0001', 'Conta: 34567-8', '',
        'Agradeço desde já pelo apoio e fico no aguardo.', '', 'Atenciosamente,'].join('\n') },
    { re: /santander/, emails: ['assessoria@empresa.exemplo.com'],
      assunto: 'Extratos de Investimentos - Santander {{periodo_titulo}}',
      corpo: ['Equipe, {{saudacao}}!', '', 'Tudo certo?', '',
        'Gostaria de solicitar o apoio de vocês com o extrato consolidado do Santander referente a {{periodo_extenso}}.', '',
        'Atenciosamente,'].join('\n') },
    { re: /(^|[^a-z])xp([^a-z]|$)/, emails: ['assessoria@empresa.exemplo.com'],
      assunto: 'Solicitação de extratos – XP Investimentos',
      corpo: ['Equipe, {{saudacao}}!', 'Tudo certo?', '',
        'Por favor, poderiam nos auxiliar com o envio dos extratos das contas abaixo da XP Investimentos, referente a {{periodo_extenso}}.', '',
        '1234567', '7654321', '',
        'Atenciosamente,'].join('\n') }
  ];
  function modeloBanco_(inst, base, modeloId) {
    const k = chaveTexto_(inst);
    const b = MODELOS_BANCO.filter(function (x) { return x.re.test(k); })[0];
    const cm = SvcEmailContatos.modeloDe(inst, modeloId);
    if (cm) return Object.assign({}, base, { assunto: cm.assunto, corpo: cm.corpo }, b ? { emailsPadrao: b.emails } : {});
    return b ? Object.assign({}, base, { assunto: b.assunto, corpo: b.corpo, emailsPadrao: b.emails }) : base;
  }
  function padraoDoBanco(inst) {
    const k = chaveTexto_(inst);
    const b = MODELOS_BANCO.filter(function (x) { return x.re.test(k); })[0];
    return b ? { emails: b.emails.slice(), assunto: b.assunto, corpo: b.corpo } : null;
  }
  function saudacao_() {
    const h = Number(Utilities.formatDate(new Date(), ERP.FUSO, 'H'));
    return h < 12 ? 'bom dia' : (h < 18 ? 'boa tarde' : 'boa noite');
  }
  function periodoExtenso_(ano, meses) {
    const n = meses.map(function (m) { return MESES[m - 1]; });
    return (n.length > 1 ? n.slice(0, -1).join(', ') + ' e ' + n[n.length - 1] : n[0]) + ' de ' + ano;
  }

function modelo_() {
    const p = Db.ler(ERP.ARQ.parametros).extratos || {};
    return Object.assign({}, MODELO_PADRAO, p.emailModelo || {});
  }
  function chaveTexto_(s) { return String(Util.semAcento(s) || '').toLowerCase().trim(); }
  function render_(txt, v) {
    return String(txt || '').replace(/\{\{(\w+)\}\}/g, function (m, k) { return v[k] !== undefined ? v[k] : m; });
  }
  function dataBr_(d) { return ('0' + d.getDate()).slice(-2) + '/' + ('0' + (d.getMonth() + 1)).slice(-2) + '/' + d.getFullYear(); }
  function uniao_(a, b) {
    const vistos = {}, out = [];
    (a || []).concat(b || []).forEach(function (e) { const k = String(e).toLowerCase(); if (e && !vistos[k]) { vistos[k] = 1; out.push(e); } });
    return out;
  }
  function esc_(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

  /* ----------------------------- destinatários ----------------------------- */
  function achaInstituicao_(nome) {
    const o = Db.ler(ERP.ARQ.instituicoes), alvo = chaveTexto_(nome);
    const i = o.registros.findIndex(function (x) { return chaveTexto_(x.nome) === alvo; });
    return { o: o, i: i, reg: i >= 0 ? o.registros[i] : null };
  }
  function destinatarios_(reg, banco) {
    const ct = SvcEmailContatos.destinatarios(banco || (reg && reg.nome));
    if (ct.para.length) return { lista: ct.para, cc: ct.cc, origem: 'contatos' };
    if (reg && Array.isArray(reg.emails) && reg.emails.length) return { lista: reg.emails, origem: 'cadastro' };
    const achados = String((reg && reg.canalSolicitacao) || '').match(/[^\s@;,<>()]+@[^\s@;,<>()]+\.[^\s@;,<>()]+/g) || [];
    return { lista: achados, origem: achados.length ? 'canalSolicitacao' : 'nenhum' };
  }

  /* ----------------------------- montagem ----------------------------- */
  function periodo_(ano, meses) {
    const n = meses.map(function (m) { return MESES[m - 1] + '/' + ano; });
    return n.length > 1 ? n.slice(0, -1).join(', ') + ' e ' + n[n.length - 1] : n[0];
  }
  function validarItens_(ano, inst, itensIn) {
    const contas = {}; Db.ler(ERP.ARQ.contas).registros.forEach(function (c) { contas[c.id] = c; });
    const vistos = {}, itens = [];
    itensIn.forEach(function (it) {
      const c = contas[it.contaId], mes = Number(it.mes);
      if (!c || c.ativo === false) throw ErroValidacao(['Conta inexistente ou inativa: ' + it.contaId + '.']);
      if (chaveTexto_(c.instituicao) !== chaveTexto_(inst)) throw ErroValidacao(['A conta "' + c.nome + '" não pertence a ' + inst + '.']);
      if (!(mes >= 1 && mes <= 12)) throw ErroValidacao(['Mês inválido: ' + it.mes + '.']);
      const k = ano + '|' + c.id + '|' + mes;
      if (vistos[k]) return; vistos[k] = 1;
      itens.push({ conta: c, mes: mes, chave: k });
    });
    itens.sort(function (a, b) { return a.mes - b.mes || (a.conta.ordem || 0) - (b.conta.ordem || 0); });
    return itens;
  }
  function ativoEnvio_(r, horas) {
    const t = Date.parse(r.enviadoEm); if (isNaN(t)) return false;
    if (r.status === 'enviado') return t >= Date.now() - horas * 3600000;
    return r.status === 'enviando' && t >= Date.now() - ENVIANDO_MIN * 60000;
  }
  function duplicados_(itens, horas, o) {
    if (!o) return [];
    const set = {}; itens.forEach(function (i) { set[i.chave] = 1; });
    return o.registros.filter(function (r) { return ativoEnvio_(r, horas) && (r.itens || []).some(function (x) { return set[x.chave]; }); })
      .map(function (r) { return { id: r.id, enviadoEm: r.enviadoEm, enviadoPor: r.enviadoPor, para: r.para, status: r.status }; });
  }

  /** Monta tudo o que será enviado (usado na prévia E no envio, para o texto ser idêntico). */
  function montar_(p) {
    const ano = Number(p && p.ano), inst = Util.texto(p && p.instituicao);
    if (!ano || !inst) throw ErroValidacao(['Informe o exercício e o banco.']);
    if (!Array.isArray(p.itens) || !p.itens.length) throw ErroValidacao(['Selecione ao menos uma conta/mês.']);
    const itens = validarItens_(ano, inst, p.itens);
    const mod = modeloBanco_(inst, modelo_(), p.modeloId), dest = destinatarios_(achaInstituicao_(inst).reg, inst);
    if (!dest.lista.length && mod.emailsPadrao) { dest.lista = mod.emailsPadrao; dest.origem = 'modelo'; }
    const meses = itens.map(function (i) { return i.mes; }).filter(function (m, j, a) { return a.indexOf(m) === j; }).sort(function (a, b) { return a - b; });
    const v = {
      banco: inst, periodo: periodo_(ano, meses),
      data_inicial: dataBr_(new Date(ano, meses[0] - 1, 1)), data_final: dataBr_(new Date(ano, meses[meses.length - 1], 0)),
      assinatura: render_(mod.assinatura, {}) + '\nSolicitado por: ' + (Auth.resumo().nome || Auth.email()),
      lista_contas: itens.map(function (i) {
        return '- ' + i.conta.nome + (i.conta.identificador ? ' (' + i.conta.identificador + ')' : '') + ' — ' + MESES[i.mes - 1] + '/' + ano;
      }).join('\n')
    };
    v.saudacao = saudacao_(); v.periodo_extenso = periodoExtenso_(ano, meses);
    v.periodo_titulo = v.periodo_extenso.charAt(0).toUpperCase() + v.periodo_extenso.slice(1);
    v.vencimento_fatura = dataBr_(new Date(ano, meses[meses.length - 1], 5));
    v.ano = String(ano);
    v.referencia = itens.map(function (i) { return i.conta.identificador || i.conta.nome; }).join(', ');
    const horas = Number(mod.horasBloqueio) || 24;
    const envios = Db.existe(ERP.ARQ.envios) ? Db.ler(ERP.ARQ.envios) : null;
    return {
      ano: ano, instituicao: inst, itens: itens, horasBloqueio: horas,
      para: dest.lista, origemEmail: dest.origem, cc: uniao_(mod.cc, dest.cc), bcc: mod.bcc || [],
      assunto: render_(mod.assunto, v).replace(/[\r\n]+/g, ' ').trim(), corpo: render_(mod.corpo, v),
      duplicados: duplicados_(itens, horas, envios)
    };
  }

  function previa(p) {
    Auth.exigir('extratos.solicitar');
    const m = montar_(p);
    return {
      instituicao: m.instituicao, para: m.para, origemEmail: m.origemEmail, cc: m.cc, assunto: m.assunto, corpo: m.corpo,
      itens: m.itens.map(function (i) { return { contaId: i.conta.id, nome: i.conta.nome, identificador: i.conta.identificador || '', mes: i.mes }; }),
      duplicados: m.duplicados, horasBloqueio: m.horasBloqueio,
      remetente: Session.getEffectiveUser().getEmail()
    };
  }

  /* ----------------------------- envio ----------------------------- */
  function fechar_(id, campos) {
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.envios), r = o.registros.filter(function (x) { return x.id === id; })[0];
      if (r) { Object.assign(r, campos); Db.gravar(ERP.ARQ.envios, o, o._meta.rev); }
      return r;
    });
  }
  /** Contas que ainda estão "vazio" passam a "solicitado" (regra já existente do módulo). Falha aqui não desfaz o envio. */
  function marcarSolicitado_(ano, itens) {
    try {
      const d = SvcExtratos.carregar(ano), alvos = [];
      itens.forEach(function (i) {
        const r = d.registros.filter(function (x) { return x.contaId === i.conta.id && x.mes === i.mes; })[0];
        if (!r || r.status === 'vazio') alvos.push({ contaId: i.conta.id, mes: i.mes, rev: r ? r.rev : 0 });
      });
      if (alvos.length) SvcExtratos.lote(ano, alvos, 'solicitado');
      return alvos.length;
    } catch (e) { console.error('marcarSolicitado_: ' + e); return -1; }
  }

  /** p: { ano, instituicao, itens:[{contaId,mes}], assunto?, corpo?, confirmarReenvio? } */
  function enviar(p) {
    Auth.exigir('extratos.solicitar');
    const m = montar_(p);
    if (!m.para.length) throw ErroValidacao(['O banco "' + m.instituicao + '" não tem e-mail cadastrado.']);
    const erros = SvcContatos.validarEmails(m.para.concat(m.cc, m.bcc));
    if (erros.length) throw ErroValidacao(erros);
    if (m.para.length + m.cc.length + m.bcc.length > MAX_DEST) throw ErroValidacao(['Máximo de ' + MAX_DEST + ' destinatários por mensagem.']);
    const assunto = Util.texto(p.assunto) || m.assunto, corpo = String(p.corpo || m.corpo).trim();
    if (assunto.length > 200 || corpo.length > 20000 || !corpo) throw ErroValidacao(['Assunto (até 200) ou mensagem (até 20.000 caracteres) inválidos.']);
    const nDest = m.para.length + m.cc.length + m.bcc.length;
    if (!p.gmail && MailApp.getRemainingDailyQuota() < nDest) throw new Error('Cota diária de envio de e-mails esgotada. Tente amanhã.');

    // 1) Reserva no histórico DENTRO do lock: dois cliques/usuários não passam juntos.
    const quem = Auth.email(), id = 'ENV-' + Utilities.getUuid().slice(0, 8).toUpperCase();
    const reserva = Db.comLock(function () {
      Db.garantir(ERP.ARQ.envios, COL, {});
      const o = Db.ler(ERP.ARQ.envios);
      const dups = duplicados_(m.itens, m.horasBloqueio, o);
      if (dups.length && !p.confirmarReenvio) return { bloqueado: true, duplicados: dups };
      o.registros.push({
        id: id, ano: m.ano, instituicao: m.instituicao, para: m.para, cc: m.cc, assunto: assunto, corpo: corpo,
        itens: m.itens.map(function (i) { return { chave: i.chave, contaId: i.conta.id, mes: i.mes }; }),
        status: 'enviando', erro: '', enviadoEm: Util.agoraIso(), enviadoPor: quem,
        remetente: Session.getEffectiveUser().getEmail(), reenvio: !!dups.length, origem: String(p.origem || 'pendencias').slice(0, 30), modeloId: String(p.modeloId || '').slice(0, 40)
      });
      Db.gravar(ERP.ARQ.envios, o, o._meta.rev);
      return { bloqueado: false };
    });
    if (reserva.bloqueado) return { enviado: false, precisaConfirmar: true, duplicados: reserva.duplicados };

    // 2) Envio (fora do lock: não trava o ERP para os outros usuários).
    try {
      if (!p.gmail) MailApp.sendEmail({
        to: m.para.join(','), cc: m.cc.join(','), bcc: m.bcc.join(','), subject: assunto, body: corpo,
        htmlBody: '<div style="font-family:Arial,sans-serif;font-size:14px">' + esc_(corpo).replace(/\n/g, '<br>') + '</div>',
        name: 'Controladoria', replyTo: quem
      });
    } catch (e) {
      fechar_(id, { status: 'erro', erro: String(e && e.message || e) });
      throw new Error('O e-mail não foi enviado: ' + (e && e.message || e) + ' (registrado no histórico).');
    }
    // 3) Fecha o registro e atualiza o quadro.
    fechar_(id, { status: 'enviado', enviadoEm: Util.agoraIso() });
    return { enviado: true, id: id, para: m.para, marcados: p.naoMarcar ? 0 : marcarSolicitado_(m.ano, m.itens) };
  }

  /* ----------------------------- histórico e cadastros ----------------------------- */
  function historico(p) {
    Auth.exigir('extratos.ver');
    if (!Db.existe(ERP.ARQ.envios)) return [];
    const ano = Number(p && p.ano), inst = p && p.instituicao ? chaveTexto_(p.instituicao) : '';
    return Db.ler(ERP.ARQ.envios).registros
      .filter(function (r) { return (!ano || r.ano === ano) && (!inst || chaveTexto_(r.instituicao) === inst); })
      .sort(function (a, b) { return String(b.enviadoEm).localeCompare(String(a.enviadoEm)); }).slice(0, 200);
  }

  /** { instituicao, emails: 'a@x.com; b@y.com' } — grava os e-mails do banco. */
  function salvarEmailInstituicao(d) {
    Auth.exigir('extratos.conta_alterar');
    const nome = Util.texto(d && d.instituicao); if (!nome) throw ErroValidacao(['Informe o banco.']);
    const emails = SvcContatos.separarEmails(d.emails), erros = SvcContatos.validarEmails(emails);
    if (erros.length) throw ErroValidacao(erros);
    const salvo = Db.comLock(function () { const a = achaInstituicao_(nome), agora = Util.agoraIso(), quem = Auth.email();
      const r = a.reg || { nome: nome };
      r.emails = emails; r.atualizadoEm = agora; r.atualizadoPor = quem;
      if (!a.reg) a.o.registros.push(r);
      Db.gravar(ERP.ARQ.instituicoes, a.o, a.o._meta.rev); return r; });
    try { SvcEmailContatos.sincronizarPara(nome, emails); } catch (e) { console.error('sincronizarPara: ' + e); }
    return salvo;
  }

  /** Só o Administrador: { assunto, corpo, assinatura, cc, horasBloqueio } */
  function salvarModelo(m) {
    Auth.exigirAdmin();
    const assunto = Util.texto(m && m.assunto), corpo = String((m && m.corpo) || '').trim();
    if (!assunto || !corpo) throw ErroValidacao(['Assunto e corpo do modelo são obrigatórios.']);
    const cc = SvcContatos.separarEmails(m.cc), erros = SvcContatos.validarEmails(cc);
    if (erros.length) throw ErroValidacao(erros);
    const horas = parseInt(m.horasBloqueio, 10);
    if (!(horas >= 0 && horas <= 720)) throw ErroValidacao(['Horas de bloqueio deve ficar entre 0 e 720.']);
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.parametros);
      o.extratos = Object.assign({}, o.extratos, { emailModelo: { assunto: assunto, corpo: corpo, assinatura: Util.texto(m.assinatura), cc: cc, bcc: [], horasBloqueio: horas } });
      Db.gravar(ERP.ARQ.parametros, o, null);
      return o.extratos.emailModelo;
    });
  }

  return { previa: previa, enviar: enviar, historico: historico, salvarEmailInstituicao: salvarEmailInstituicao, salvarModelo: salvarModelo, modelo: modelo_, padraoDoBanco: padraoDoBanco };
})();

/* Rodar UMA vez pelo editor para autorizar o novo escopo (aparece a tela de permissão do Google). */
function autorizarEmail() { console.log('Cota diária restante: ' + MailApp.getRemainingDailyQuota()); }
/* Teste seguro: envia um e-mail de exemplo só para você. */
function testarEmailParaMim() {
  const eu = Session.getEffectiveUser().getEmail();
  MailApp.sendEmail({ to: eu, subject: 'Teste – Solicitação de Extrato', body: 'Envio via Apps Script funcionando.' });
  console.log('Enviado para ' + eu);
}

/* Diagnóstico SOMENTE LEITURA: monta a prévia da 1ª conta ativa (não envia nada, não grava nada). */
function testarPrevia() {
  const c = Db.ler(ERP.ARQ.contas).registros.filter(function (x) { return x.ativo !== false && x.instituicao; })[0];
  const ano = Number(Util.hojeIso().slice(0, 4));
  const r = SvcEmailExtratos.previa({ ano: ano, instituicao: c.instituicao, itens: [{ contaId: c.id, mes: 1 }] });
  console.log('Banco: ' + r.instituicao + ' | origem do e-mail: ' + r.origemEmail + ' | para: ' + (r.para.join('; ') || '(vazio)'));
  console.log('Assunto: ' + r.assunto);
  console.log(r.corpo);
  console.log('Duplicados: ' + r.duplicados.length + ' | cota: ' + r.quotaRestante + ' | remetente: ' + r.remetente);
}
