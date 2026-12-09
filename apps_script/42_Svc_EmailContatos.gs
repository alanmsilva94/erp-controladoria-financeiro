/**
 * 42_Svc_EmailContatos.gs - Contatos e modelos de mensagem da solicitacao de extratos.
 *
 * Arquivos: extratos/contatos_email.json (varios contatos por banco)
 *           extratos/modelos_email.json  (modelos de mensagem por banco)
 * Leitura: quem tem 'extratos.ver'. Escrita: SO Administrador.
 * Na 1a utilizacao os arquivos sao criados a partir do que ja existia:
 * e-mails de extratos/instituicoes.json e modelos por banco do 34_Svc_EmailExtratos.
 * O envio continua em SvcEmailExtratos (previa/enviar): este servico so fornece
 * destinatarios e modelos a ele.
 */
const SvcEmailContatos = (function () {
  const COL_C = 'contatos_email', COL_M = 'modelos_email';
  const PAPEIS = ['para', 'cc'];

  function chave_(s) { return String(Util.semAcento(s) || '').toLowerCase().trim(); }
  function novoId_(p) { return p + '-' + Utilities.getUuid().slice(0, 8).toUpperCase(); }

  function bancos_() {
    const vistos = {}, out = [];
    Db.ler(ERP.ARQ.contas).registros.forEach(function (c) {
      const n = Util.texto(c.instituicao), k = chave_(n);
      if (n && !vistos[k]) { vistos[k] = 1; out.push(n); }
    });
    return out.sort(function (a, b) { return a.localeCompare(b, 'pt-BR'); });
  }

  function vazio_(col) {
    return { _meta: { colecao: col, schema: 1, rev: 0, atualizadoEm: Util.agoraIso(), atualizadoPor: Auth.email(), total: 0 }, registros: [] };
  }
  /** true quando o arquivo existe e tem conteudo (o Drive pode criar arquivo com 0 bytes). */
  function pronto_(rel) {
    try { const f = Db.existe(rel) ? Db.arquivo(rel, true) : null; return !!f && f.getSize() > 0; } catch (e) { return false; }
  }

  /** Garante os arquivos (reparando um vazio) e importa o cadastro anterior na 1a vez. Usa o seu proprio lock. */
  function semear_() {
    if (pronto_(ERP.ARQ.extratosContatos) && pronto_(ERP.ARQ.extratosModelos)) {
      const c0 = Db.ler(ERP.ARQ.extratosContatos), m0 = Db.ler(ERP.ARQ.extratosModelos);
      if (c0._meta.rev > 0 && m0._meta.rev > 0) return false;
    }
    return Db.comLock(function () {
      [[ERP.ARQ.extratosContatos, COL_C], [ERP.ARQ.extratosModelos, COL_M]].forEach(function (x) {
        const f = Db.existe(x[0]) ? Db.arquivo(x[0], true) : null;
        if (f && f.getSize() === 0) { f.setContent(JSON.stringify(vazio_(x[1]))); Db.esquecer(x[0]); }
        else Db.garantir(x[0], x[1], {});
      });
      const ct = Db.ler(ERP.ARQ.extratosContatos), md = Db.ler(ERP.ARQ.extratosModelos);
      const novoC = ct._meta.rev === 0 && !ct.registros.length, novoM = md._meta.rev === 0 && !md.registros.length;
      if (!novoC && !novoM) return false;
      const insts = pronto_(ERP.ARQ.instituicoes) ? Db.ler(ERP.ARQ.instituicoes).registros : [];
      const agora = Util.agoraIso(), quem = Auth.email();
      bancos_().forEach(function (banco) {
        const pad = SvcEmailExtratos.padraoDoBanco(banco);
        if (novoC) {
          const r = insts.filter(function (x) { return chave_(x.nome) === chave_(banco); })[0];
          let emails = (r && Array.isArray(r.emails)) ? r.emails.slice() : [];
          if (!emails.length && pad) emails = pad.emails.slice();
          emails.forEach(function (e) {
            ct.registros.push({ id: novoId_('CT'), instituicao: banco, nome: '', email: String(e).trim(), funcao: '',
              papel: 'para', ativo: true, obs: 'Importado do cadastro anterior', criadoEm: agora, criadoPor: quem, atualizadoEm: agora, atualizadoPor: quem });
          });
        }
        if (novoM && pad) {
          md.registros.push({ id: novoId_('MD'), instituicao: banco, nome: 'Modelo ' + banco, assunto: pad.assunto, corpo: pad.corpo,
            padrao: true, ativo: true, criadoEm: agora, criadoPor: quem, atualizadoEm: agora, atualizadoPor: quem });
        }
      });
      if (novoC) Db.gravar(ERP.ARQ.extratosContatos, ct, ct._meta.rev);
      if (novoM) Db.gravar(ERP.ARQ.extratosModelos, md, md._meta.rev);
      return true;
    });
  }

  function variaveis_() {
    return [
      ['banco', 'Nome do banco'], ['periodo', 'Período (ex.: Julho a Outubro/2026)'], ['periodo_extenso', 'Período por extenso (julho e agosto de 2026)'],
      ['periodo_titulo', 'Período por extenso, 1ª letra maiúscula'], ['ano', 'Ano do exercicio'], ['data_inicial', 'Data inicial (dd/mm/aaaa)'],
      ['data_final', 'Data final (dd/mm/aaaa)'], ['lista_contas', 'Lista de contas e meses'], ['referencia', 'Contas (identificadores)'],
      ['saudacao', 'Bom dia / boa tarde / boa noite'], ['vencimento_fatura', 'Dia 5 do mês seguinte ao período'], ['assinatura', 'Assinatura do modelo padrão']
    ];
  }

  /* ---------------- leitura ---------------- */
  function listar() {
    Auth.exigir('extratos.ver');
    semear_();
    const c = Db.ler(ERP.ARQ.extratosContatos), m = Db.ler(ERP.ARQ.extratosModelos);
    return { bancos: bancos_(), contatos: c.registros, modelos: m.registros, padrao: SvcEmailExtratos.modelo(),
      variaveis: variaveis_(), admin: Auth.ehAdmin() };
  }

  /* ---------------- usados pelo 34_Svc_EmailExtratos ---------------- */
  function destinatarios(banco) {
    try { return destinatarios_(banco); } catch (e) { console.error('contatos: ' + e); return { para: [], cc: [] }; }
  }
  function destinatarios_(banco) {
    const out = { para: [], cc: [] };
    if (!banco || !pronto_(ERP.ARQ.extratosContatos)) return out;
    const k = chave_(banco), vistos = {};
    Db.ler(ERP.ARQ.extratosContatos).registros.forEach(function (r) {
      if (r.ativo === false || chave_(r.instituicao) !== k) return;
      const e = String(r.email || '').trim(), kk = e.toLowerCase();
      if (!e || vistos[kk]) return;
      vistos[kk] = 1;
      (r.papel === 'cc' ? out.cc : out.para).push(e);
    });
    return out;
  }

  function modeloDe(banco, id) {
    try { return modeloDe_(banco, id); } catch (e) { console.error('modelos: ' + e); return null; }
  }
  function modeloDe_(banco, id) {
    if (!pronto_(ERP.ARQ.extratosModelos)) return null;
    const k = chave_(banco);
    const ativos = Db.ler(ERP.ARQ.extratosModelos).registros.filter(function (x) { return x.ativo !== false; });
    if (id) return ativos.filter(function (x) { return x.id === id; })[0] || null;
    const doBanco = ativos.filter(function (x) { return chave_(x.instituicao) === k; });
    return doBanco.filter(function (x) { return x.padrao; })[0] || doBanco[0] || null;
  }

  /** Chamado ao salvar o campo "Para" do dialogo de Pendencias: mantem os contatos coerentes. */
  function sincronizarPara(banco, emails) {
    semear_();
    const lista = (emails || []).map(function (e) { return String(e).toLowerCase(); }), k = chave_(banco);
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.extratosContatos), agora = Util.agoraIso(), quem = Auth.email();
      o.registros.forEach(function (r) {
        if (chave_(r.instituicao) === k && r.papel !== 'cc' && lista.indexOf(String(r.email).toLowerCase()) < 0 && r.ativo !== false) {
          r.ativo = false; r.atualizadoEm = agora; r.atualizadoPor = quem;
        }
      });
      (emails || []).forEach(function (e) {
        const ex = o.registros.filter(function (r) { return chave_(r.instituicao) === k && String(r.email).toLowerCase() === String(e).toLowerCase(); })[0];
        if (ex) { if (ex.ativo === false || ex.papel === 'cc') { ex.ativo = true; ex.papel = 'para'; ex.atualizadoEm = agora; ex.atualizadoPor = quem; } }
        else o.registros.push({ id: novoId_('CT'), instituicao: banco, nome: '', email: e, funcao: '', papel: 'para', ativo: true,
          obs: 'Adicionado pelo diálogo de Pendências', criadoEm: agora, criadoPor: quem, atualizadoEm: agora, atualizadoPor: quem });
      });
      Db.gravar(ERP.ARQ.extratosContatos, o, o._meta.rev);
    });
  }

  /* ---------------- escrita (Administrador) ---------------- */
  /** p: { id?, instituicao, nome, email ('a@x; b@y' ao criar), funcao, papel, ativo, obs } */
  function salvarContato(p) {
    Auth.exigirAdmin();
    const banco = Util.texto(p.instituicao);
    if (!banco) throw ErroValidacao(['Informe o banco.']);
    const emails = SvcContatos.separarEmails(p.email);
    if (!emails.length) throw ErroValidacao(['Informe ao menos um e-mail.']);
    const erros = SvcContatos.validarEmails(emails);
    if (erros.length) throw ErroValidacao(erros);
    if (p.id && emails.length > 1) throw ErroValidacao(['Ao editar um contato, informe um único e-mail.']);
    const papel = PAPEIS.indexOf(p.papel) >= 0 ? p.papel : 'para';
    semear_();
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.extratosContatos), agora = Util.agoraIso(), quem = Auth.email(), k = chave_(banco);
      emails.forEach(function (em) {
        let r = p.id ? o.registros.filter(function (x) { return x.id === p.id; })[0]
          : o.registros.filter(function (x) { return chave_(x.instituicao) === k && String(x.email).toLowerCase() === em.toLowerCase(); })[0];
        if (p.id && !r) throw ErroValidacao(['Contato não encontrado. Recarregue a página.']);
        if (!r) { r = { id: novoId_('CT'), criadoEm: agora, criadoPor: quem }; o.registros.push(r); }
        Object.assign(r, { instituicao: banco, nome: Util.texto(p.nome), email: em, funcao: Util.texto(p.funcao), papel: papel,
          ativo: p.ativo !== false, obs: Util.texto(p.obs), atualizadoEm: agora, atualizadoPor: quem });
      });
      Db.gravar(ERP.ARQ.extratosContatos, o, o._meta.rev);
      return { contatos: o.registros };
    });
  }

  function excluirContato(id) {
    Auth.exigirAdmin();
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.extratosContatos), n = o.registros.length;
      o.registros = o.registros.filter(function (x) { return x.id !== id; });
      if (o.registros.length === n) throw ErroValidacao(['Contato não encontrado. Recarregue a página.']);
      Db.gravar(ERP.ARQ.extratosContatos, o, o._meta.rev);
      return { contatos: o.registros };
    });
  }

  /** p: { id?, instituicao, nome, assunto, corpo, padrao, ativo } */
  function salvarModelo(p) {
    Auth.exigirAdmin();
    const banco = Util.texto(p.instituicao), nome = Util.texto(p.nome);
    const assunto = Util.texto(p.assunto), corpo = String(p.corpo || '').trim();
    if (!banco) throw ErroValidacao(['Informe o banco do modelo.']);
    if (!assunto || !corpo) throw ErroValidacao(['Assunto e mensagem do modelo são obrigatórios.']);
    if (assunto.length > 200 || corpo.length > 20000) throw ErroValidacao(['Assunto (até 200) ou mensagem (até 20.000 caracteres) inválidos.']);
    semear_();
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.extratosModelos), agora = Util.agoraIso(), quem = Auth.email(), k = chave_(banco);
      let r = p.id ? o.registros.filter(function (x) { return x.id === p.id; })[0] : null;
      if (p.id && !r) throw ErroValidacao(['Modelo não encontrado. Recarregue a página.']);
      if (!r) { r = { id: novoId_('MD'), criadoEm: agora, criadoPor: quem }; o.registros.push(r); }
      const doBanco = o.registros.filter(function (x) { return chave_(x.instituicao) === k; });
      const ehPrimeiro = doBanco.length === 1;
      Object.assign(r, { instituicao: banco, nome: nome || ('Modelo ' + banco), assunto: assunto, corpo: corpo,
        ativo: p.ativo !== false, padrao: !!p.padrao || ehPrimeiro, atualizadoEm: agora, atualizadoPor: quem });
      if (r.padrao) doBanco.forEach(function (x) { if (x !== r) x.padrao = false; });
      Db.gravar(ERP.ARQ.extratosModelos, o, o._meta.rev);
      return { modelos: o.registros, id: r.id };
    });
  }

  function excluirModelo(id) {
    Auth.exigirAdmin();
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.extratosModelos), n = o.registros.length;
      o.registros = o.registros.filter(function (x) { return x.id !== id; });
      if (o.registros.length === n) throw ErroValidacao(['Modelo não encontrado. Recarregue a página.']);
      Db.gravar(ERP.ARQ.extratosModelos, o, o._meta.rev);
      return { modelos: o.registros };
    });
  }

  return { listar: listar, destinatarios: destinatarios, modeloDe: modeloDe, sincronizarPara: sincronizarPara,
    salvarContato: salvarContato, excluirContato: excluirContato, salvarModelo: salvarModelo, excluirModelo: excluirModelo };
})();

/* Diagnostico SOMENTE LEITURA (rodar pelo editor): nao grava nem envia nada. */
function testarContatosEmail() {
  const ct = Db.existe(ERP.ARQ.extratosContatos) ? Db.ler(ERP.ARQ.extratosContatos).registros.length : 'arquivo ainda nao criado';
  const md = Db.existe(ERP.ARQ.extratosModelos) ? Db.ler(ERP.ARQ.extratosModelos).registros.length : 'arquivo ainda nao criado';
  console.log('Contatos: ' + ct + ' | Modelos: ' + md);
  console.log('Destinatarios Santander: ' + JSON.stringify(SvcEmailContatos.destinatarios('Santander')));
}
