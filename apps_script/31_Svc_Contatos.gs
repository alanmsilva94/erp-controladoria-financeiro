/**
 * 31_Svc_Contatos.gs — e-mails das igrejas.
 *
 * A Igrejas.xlsx vem de outro departamento e NÃO tem e-mail. Por isso os e-mails ficam num
 * arquivo próprio, maquinas/contatos_igreja.json, ligado à igreja pelo código TOTVS (coluna "ID"
 * da Igrejas.xlsx = igrejaId). Quando a maquinas.json é substituída por uma nova versão, os e-mails
 * continuam no lugar: o vínculo é só o código.
 *
 * Registro: { id: <código TOTVS>, igrejaId: <código TOTVS>, igrejaNome (só referência), emails: [..], obs }
 * Gravado SÓ por este serviço, quando alguém salva um e-mail na ficha da máquina.
 */
const SvcContatos = (function () {
  const COL = 'contatos_igreja';

  function validarEmails_(lista) {
    const erros = [];
    lista.forEach(function (e) { if (!/^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/.test(e)) erros.push('E-mail inválido: ' + e + '.'); });
    return erros;
  }
  function separar_(v) {
    const arr = Array.isArray(v) ? v : String(v || '').split(/[;,\s]+/);
    const vistos = {};
    return arr.map(function (e) { return Util.texto(e).toLowerCase(); })
      .filter(function (e) { if (!e || vistos[e]) return false; vistos[e] = 1; return true; });
  }

  /** Mapa { igrejaId: [emails] } para as telas. */
  function mapa() {
    Auth.exigir('parque.ver');
    const m = {};
    Db.ler(ERP.ARQ.contatos).registros.forEach(function (r) { if (r.ativo !== false) m[r.igrejaId] = { emails: r.emails, rev: r.rev, obs: r.obs || '' }; });
    return m;
  }

  /**
   * Grava os e-mails de uma igreja. emails vazio = remove (exclusão lógica).
   * dados: { igrejaId, emails: 'a@x.com; b@y.com' ou [...], obs?, rev (0 se ainda não tinha) }
   */
  function salvar(dados) {
    Auth.exigir('maquinas.editar');
    const igrejaId = Util.id(dados.igrejaId);
    const igreja = SvcMaquinas.indiceIgrejas(Db.ler(ERP.ARQ.maquinas).registros)[igrejaId];
    if (!igreja) throw ErroValidacao(['Código TOTVS ' + dados.igrejaId + ' não é de nenhuma igreja com máquina na base.']);
    const emails = separar_(dados.emails);
    const erros = validarEmails_(emails);
    if (erros.length) throw ErroValidacao(erros);
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.contatos), agora = Util.agoraIso(), quem = Auth.email();
      let i = o.registros.findIndex(function (r) { return r.igrejaId === igrejaId; });
      const atual = i >= 0 && o.registros[i].ativo !== false ? o.registros[i] : null;
      if (Number(dados.rev || 0) !== Number(atual ? atual.rev : 0))
        throw ErroConflito('Os e-mails desta igreja foram alterados por ' + (atual ? atual.atualizadoPor : 'outra pessoa') + '. Recarregue.');
      const base = i >= 0 ? o.registros[i] : null;
      const r = {
        id: igrejaId, igrejaId: igrejaId, igrejaNome: igreja.nome, emails: emails, obs: Util.texto(dados.obs),
        ativo: emails.length > 0, rev: Number(base ? base.rev : 0) + 1,
        criadoEm: atual ? atual.criadoEm : agora, criadoPor: atual ? atual.criadoPor : quem, atualizadoEm: agora, atualizadoPor: quem
      };
      if (i >= 0) o.registros[i] = r; else o.registros.push(r);
      Db.gravar(ERP.ARQ.contatos, o, o._meta.rev);
      return r;
    });
  }

  /** Lista para exportação (planilha de e-mails): código TOTVS, igreja, UF, município, e-mails. */
  function exportar() {
    Auth.exigir('parque.ver');
    const ig = SvcMaquinas.indiceIgrejas(Db.ler(ERP.ARQ.maquinas).registros);
    return Db.ler(ERP.ARQ.contatos).registros.filter(function (r) { return r.ativo !== false; }).map(function (r) {
      const g = ig[r.igrejaId] || {};
      return { codigoTotvs: r.igrejaId, igreja: g.nome || r.igrejaNome || '(sem máquina na base atual)', uf: g.uf || '',
        municipio: g.municipio || '', emails: r.emails.join('; '), atualizadoEm: r.atualizadoEm, atualizadoPor: r.atualizadoPor };
    });
  }

  return { mapa: mapa, salvar: salvar, exportar: exportar, separarEmails: separar_, validarEmails: validarEmails_ };
})();
