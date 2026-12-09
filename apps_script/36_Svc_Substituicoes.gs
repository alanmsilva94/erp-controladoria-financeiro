/**
 * 36_Svc_Substituicoes.gs — Substituição de máquinas: qual máquina saiu e qual entrou no lugar.
 *
 * Fonte: maquinas/maquinas_trocadas.json (carga inicial da Maquinas_Trocadas.xlsx + registros feitos no ERP).
 * Desde a V12 (29/10/2026) registrar uma substituição ATUALIZA o parque (parque_maquinas.json) na mesma operação:
 *   - a máquina antiga passa para "substituida" (dataSaida, substituidaPor, trocaId) e deixa de contar como ativa;
 *   - a máquina que entrou é cadastrada na hora (se ainda não existir) ou ligada (se já existir em uso);
 *   - "mesma máquina, PDV novo": só o PDV muda (tipo troca_pdv), o PDV antigo vai para pdvAnteriores.
 * Ordem de gravação: maquinas_trocadas.json (aplicada=false) → parque_maquinas.json → maquinas_trocadas.json (aplicada=true).
 * Se a 2ª gravação falhar, o registro fica com o alerta "nao_aplicada" e pode ser excluído (a exclusão desfaz o que foi aplicado).
 * Excluir: só a última substituição da cadeia; a antiga volta a ativa e a nova volta ao que era (ou é excluída, se foi criada aqui).
 */
const SvcSubstituicoes = (function () {
  const ROTULOS = {
    nao_aplicada: 'Não aplicada no parque',
    antiga_no_parque: 'Máquina antiga ainda ativa',
    atual_fora_do_parque: 'Máquina atual fora do parque',
    igreja_divergente: 'Igreja diferente no parque',
    pdv_atual_divergente: 'PDV atual mudou depois'
  };
  const TIPOS = { equipamento: 'Troca de máquina', troca_pdv: 'Mesma máquina, PDV novo' };

  function garantir_() {
    if (!Db.existe(ERP.ARQ.trocadas)) Db.comLock(function () { Db.garantir(ERP.ARQ.trocadas, 'maquinas_trocadas'); });
  }
  function dataIso_(v) { const t = Util.texto(v); if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t; return Util.brParaIso(t); }
  function inteiro_(v) { const t = Util.texto(v); return /^\d+$/.test(t) ? Number(t) : null; }

  function indice_(regs) {
    const porId = {}, porSerie = {};
    regs.forEach(function (m) { if (m.ativo === false) return; porId[m.id] = m; const k = Util.chaveSerie(m.serie); if (k) porSerie[k] = m; });
    return { porId: porId, porSerie: porSerie };
  }
  function maq_(ix, id, serie) { return (id && ix.porId[id]) || ix.porSerie[Util.chaveSerie(serie)] || null; }

  function alertas_(r, ix) {
    const a = [];
    const ant = maq_(ix, r.maquinaAntigaId, r.serieAntiga), atu = maq_(ix, r.maquinaAtualId, r.serieAtual);
    const tipo = r.tipo || (Util.chaveSerie(r.serieAntiga) === Util.chaveSerie(r.serieAtual) ? 'troca_pdv' : 'equipamento');
    if (r.aplicada === false) a.push('nao_aplicada');
    if (tipo === 'equipamento' && ant && SvcMaquinas.ehAtiva(ant) && ant.pdv === r.pdvAntigo) a.push('antiga_no_parque');
    if (!atu) a.push('atual_fora_do_parque');
    if (atu && r.igrejaId != null && atu.igrejaId !== r.igrejaId) a.push('igreja_divergente');
    if (atu && SvcMaquinas.emUso(atu) && atu.pdv !== r.pdvAtual) a.push('pdv_atual_divergente');
    return a;
  }

  function enriquecer_(r, ix, igs) {
    const ant = maq_(ix, r.maquinaAntigaId, r.serieAntiga), atu = maq_(ix, r.maquinaAtualId, r.serieAtual);
    const ig = igs[r.igrejaId] || null;
    const tipo = r.tipo || (Util.chaveSerie(r.serieAntiga) === Util.chaveSerie(r.serieAtual) ? 'troca_pdv' : 'equipamento');
    return Object.assign({}, r, {
      tipo: tipo, tipoRotulo: TIPOS[tipo], alertas: alertas_(r, ix),
      dataSubstituicao: r.dataSubstituicao || String(r.criadoEm || '').slice(0, 10),
      igreja: ig ? { id: ig.id, nome: ig.nome, municipio: ig.municipio, uf: ig.uf, tipo: ig.tipo || '' } : null,
      antiga: { noParque: !!ant, id: ant ? ant.id : null, modelo: ant ? ant.modelo : '', situacao: ant ? SvcMaquinas.situacao(ant) : null },
      atual: { noParque: !!atu, id: atu ? atu.id : null, modelo: atu ? atu.modelo : '', pdvNoParque: atu ? atu.pdv : null, situacao: atu ? SvcMaquinas.situacao(atu) : null }
    });
  }

  /** Substituições (mais recentes primeiro) + catálogo das máquinas em uso + solicitações abertas, para o formulário. */
  function listar() {
    Auth.exigir('trocas.ver');
    garantir_();
    const o = Db.ler(ERP.ARQ.trocadas), regsM = Db.ler(ERP.ARQ.maquinas).registros;
    const ix = indice_(regsM), igs = SvcMaquinas.indiceIgrejas(regsM.filter(function (m) { return m.ativo !== false; }));
    const fech = Db.ler(ERP.ARQ.listas).solicitacao_status_fechados;
    const sols = Db.ler(ERP.ARQ.solicitacoes).registros.filter(function (s) { return s.ativo !== false && fech.indexOf(s.status) < 0; })
      .map(function (s) { return { id: s.id, numero: s.numero, serie: s.serie, status: s.status, problema: s.problema, rev: s.rev, maquinaId: s.maquinaId || null }; });
    return {
      rev: o._meta.rev, rotulos: ROTULOS, tipos: TIPOS, modelos: Db.ler(ERP.ARQ.listas).maquina_modelos || [],
      registros: o.registros.filter(function (r) { return r.ativo !== false; }).map(function (r) { return enriquecer_(r, ix, igs); }),
      catalogo: regsM.filter(SvcMaquinas.emUso).map(function (m) {
        const g = igs[m.igrejaId] || null;
        return { id: m.id, pdv: m.pdv, serie: m.serie, modelo: m.modelo, igrejaId: m.igrejaId, igreja: g ? g.nome : '', municipio: g ? g.municipio : '', uf: g ? g.uf : '',
          situacao: SvcMaquinas.situacao(m), substituiu: m.substituiu || null };
      }),
      solicitacoesAbertas: sols
    };
  }

  /**
   * Registra uma substituição nova (e aplica no parque) ou edita a data/solicitação/observação de uma existente.
   * Nova: { maquinaAntigaId, dataSubstituicao, solicitacaoId?, obs?, modo: 'nova'|'existente'|'mesma',
   *         nova: { serie, pdv, modelo, igrejaId } | maquinaNovaId | pdvNovo, confirmar: [tipos], resolverSolicitacao: bool }
   */
  function salvar(dados) {
    if (dados.id) return editar_(dados);
    Auth.exigir('trocas.incluir');
    garantir_();
    const res = Db.comLock(function () {
      const oT = Db.ler(ERP.ARQ.trocadas), oM = Db.ler(ERP.ARQ.maquinas);
      if (Number(oM._meta.schema || 1) < 2) throw new Error('O parque ainda não foi migrado para o ERP (rode migrarParqueV2).');
      const todos = oM.registros, agora = Util.agoraIso(), quem = Auth.email();
      const erros = [];
      const ant = todos.filter(function (x) { return x.id === dados.maquinaAntigaId && x.ativo !== false; })[0];
      if (!ant) erros.push('Escolha a máquina que saiu.');
      else if (!SvcMaquinas.emUso(ant)) erros.push('A máquina ' + ant.serie + ' já está ' + SvcMaquinas.ROTULO_SIT[SvcMaquinas.situacao(ant)].toLowerCase() + '.');
      const data = dataIso_(dados.dataSubstituicao);
      if (!data) erros.push('Informe a data da substituição.'); else if (data > Util.hojeIso()) erros.push('A data da substituição não pode ser futura.');
      const solId = Util.texto(dados.solicitacaoId) || null;
      if (solId && !Db.ler(ERP.ARQ.solicitacoes).registros.some(function (s) { return s.id === solId && s.ativo !== false; })) erros.push('Solicitação ' + solId + ' não encontrada.');
      const modo = ['nova', 'existente', 'mesma'].indexOf(dados.modo) >= 0 ? dados.modo : 'nova';
      const confirmar = [];
      let nova = null, c = null, pdvNovo = null;
      if (!erros.length) {
        if (modo === 'mesma') {
          pdvNovo = inteiro_(dados.pdvNovo);
          if (pdvNovo == null) erros.push('Informe o PDV novo (somente números).');
          else if (pdvNovo === ant.pdv) erros.push('O PDV novo é igual ao atual.');
          else if (todos.some(function (x) { return SvcMaquinas.emUso(x) && x.id !== ant.id && x.pdv === pdvNovo; })) erros.push('O PDV ' + pdvNovo + ' já está em uso por outra máquina.');
        } else if (modo === 'existente') {
          nova = todos.filter(function (x) { return x.id === dados.maquinaNovaId && x.ativo !== false; })[0];
          if (!nova) erros.push('Escolha a máquina que entrou.');
          else if (nova.id === ant.id) erros.push('A máquina que entrou não pode ser a mesma que saiu (para trocar só o PDV, use "Mesma máquina, PDV novo").');
          else if (!SvcMaquinas.emUso(nova)) erros.push('A máquina ' + nova.serie + ' está ' + SvcMaquinas.ROTULO_SIT[SvcMaquinas.situacao(nova)].toLowerCase() + '.');
          else if (nova.substituiu) erros.push('A máquina ' + nova.serie + ' já entrou no lugar de outra.');
          else if (ant.igrejaId != null && nova.igrejaId != null && nova.igrejaId !== ant.igrejaId)
            confirmar.push({ tipo: 'igreja_divergente', msg: 'A máquina que entrou está em outra igreja (TOTVS ' + nova.igrejaId + '). Ela continua lá. Confirma?' });
        } else {
          const d = Object.assign({}, dados.nova || {});
          if (Util.texto(d.igrejaId) === '' && ant.igrejaId != null) d.igrejaId = ant.igrejaId;
          c = SvcMaquinas.conferir(d, todos, null, ant.id);   // a nova pode herdar o PDV da que sai
          erros.push.apply(erros, c.erros);
          confirmar.push.apply(confirmar, c.confirmar);
          if (ant.igrejaId != null && c.r.igrejaId != null && c.r.igrejaId !== ant.igrejaId)
            confirmar.push({ tipo: 'igreja_divergente', msg: 'A máquina nova vai para outra igreja (TOTVS ' + c.r.igrejaId + ') e não para a da antiga (TOTVS ' + ant.igrejaId + '). Confirma?' });
        }
      }
      if (erros.length) throw ErroValidacao(erros);
      const ok = dados.confirmar || [];
      const pend = confirmar.filter(function (x) { return ok.indexOf(x.tipo) < 0; });
      if (pend.length) return { salvo: false, precisaConfirmar: true, avisos: pend };

      // 1) registro da substituição (ainda não aplicado)
      let prox = 0;
      oT.registros.forEach(function (x) { const n = parseInt(String(x.id).replace(/\D/g, ''), 10); if (n > prox) prox = n; });
      const idT = 'TRC-' + ('00000' + (prox + 1)).slice(-5);
      if (modo === 'nova') { nova = SvcMaquinas.montarNova(c, { dataAtivacao: data, substituiu: ant.id, origem: 'substituicao' }, todos); }
      const r = {
        id: idT, tipo: modo === 'mesma' ? 'troca_pdv' : 'equipamento',
        pdvAntigo: ant.pdv, serieAntiga: ant.serie,
        pdvAtual: modo === 'mesma' ? pdvNovo : nova.pdv, serieAtual: modo === 'mesma' ? ant.serie : nova.serie,
        igrejaId: modo === 'mesma' ? ant.igrejaId : (nova.igrejaId != null ? nova.igrejaId : ant.igrejaId),
        maquinaAntigaId: ant.id, maquinaAtualId: modo === 'mesma' ? ant.id : nova.id, maquinaNovaCriada: modo === 'nova',
        situacaoAnteriorNova: modo === 'existente' ? SvcMaquinas.situacao(nova) : null,
        dataSubstituicao: data, solicitacaoId: solId, obs: Util.texto(dados.obs).slice(0, 1000),
        aplicada: false, linhaOrigem: null, origem: 'sistema', alertas: [], rev: 1, ativo: true, criadoEm: agora, criadoPor: quem, atualizadoEm: agora, atualizadoPor: quem
      };
      oT.registros.push(r);
      const metaT = Db.gravar(ERP.ARQ.trocadas, oT, oT._meta.rev);

      // 2) parque
      const toca = function (m) { m.rev = Number(m.rev || 0) + 1; m.atualizadoEm = agora; m.atualizadoPor = quem; };
      if (modo === 'mesma') {
        ant.pdvAnteriores = (ant.pdvAnteriores || []).concat([{ pdv: ant.pdv, ate: data, trocaId: idT }]);
        SvcMaquinas.hist(ant, 'troca_pdv', [{ campo: 'PDV', de: ant.pdv, para: pdvNovo }], 'Substituição ' + idT, idT);
        ant.pdv = pdvNovo; toca(ant);
      } else {
        const sitAnt = SvcMaquinas.situacao(ant);
        ant.situacao = 'substituida'; ant.dataSaida = data; ant.substituidaPor = nova.id; ant.trocaId = idT;
        SvcMaquinas.hist(ant, 'substituida', [{ campo: 'Situação', de: SvcMaquinas.ROTULO_SIT[sitAnt], para: 'Substituída' }], 'Substituída pela série ' + nova.serie, idT);
        toca(ant);
        if (modo === 'nova') {
          SvcMaquinas.hist(nova, 'cadastro', [], 'Entrou no lugar da série ' + ant.serie + ' (PDV ' + (ant.pdv == null ? '—' : ant.pdv) + ')', idT);
          nova.trocaEntradaId = idT;
          todos.push(nova);
        } else {
          const sitNova = SvcMaquinas.situacao(nova);
          nova.substituiu = ant.id; nova.trocaEntradaId = idT;
          if (sitNova === 'estoque') { nova.situacao = 'ativa'; if (!nova.dataAtivacao) nova.dataAtivacao = data; }
          SvcMaquinas.hist(nova, 'entrou_por_substituicao', sitNova === 'estoque' ? [{ campo: 'Situação', de: 'Em estoque', para: 'Ativa' }] : [], 'Entrou no lugar da série ' + ant.serie, idT);
          toca(nova);
        }
      }
      Db.gravar(ERP.ARQ.maquinas, oM, oM._meta.rev);
      SvcMaquinas.igrejaNoParque(modo === 'mesma' ? ant.igrejaId : nova.igrejaId);

      // 3) marca como aplicada
      const oT2 = Db.ler(ERP.ARQ.trocadas);
      const r2 = oT2.registros.filter(function (x) { return x.id === idT; })[0];
      r2.aplicada = true;
      Db.gravar(ERP.ARQ.trocadas, oT2, oT2._meta.rev);
      return { salvo: true, registro: r2, revColecao: metaT.rev + 1 };
    });
    // 4) fora da trava: marca a solicitação como Resolvido, se o usuário confirmou no formulário
    if (res.salvo && dados.resolverSolicitacao && res.registro.solicitacaoId) {
      try {
        const s = Db.ler(ERP.ARQ.solicitacoes).registros.filter(function (x) { return x.id === res.registro.solicitacaoId; })[0];
        if (s && s.status !== 'Resolvido') { SvcSolicitacoes.alterarStatus(s.id, 'Resolvido', s.rev); res.solicitacaoResolvida = s.id; }
      } catch (e) { res.avisoSolicitacao = 'A substituição foi salva, mas a solicitação não mudou: ' + (e.message || e); }
    }
    return res;
  }

  /** Edição: só data, solicitação e observação. Para trocar as máquinas, exclua e registre de novo. */
  function editar_(dados) {
    Auth.exigir('trocas.alterar');
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.trocadas);
      const r = o.registros.filter(function (x) { return x.id === dados.id; })[0];
      if (!r || r.ativo === false) throw new Error('Substituição não encontrada: ' + dados.id);
      if (Number(dados.rev) !== Number(r.rev)) throw ErroConflito('A substituição ' + r.id + ' foi alterada por ' + r.atualizadoPor + ' em ' + r.atualizadoEm + '. Recarregue antes de salvar.');
      const erros = [], data = dataIso_(dados.dataSubstituicao), solId = Util.texto(dados.solicitacaoId) || null;
      if (!data) erros.push('Informe a data da substituição.'); else if (data > Util.hojeIso()) erros.push('A data da substituição não pode ser futura.');
      if (solId && !Db.ler(ERP.ARQ.solicitacoes).registros.some(function (s) { return s.id === solId && s.ativo !== false; })) erros.push('Solicitação ' + solId + ' não encontrada.');
      if (erros.length) throw ErroValidacao(erros);
      const dataAntes = r.dataSubstituicao;
      r.dataSubstituicao = data; r.solicitacaoId = solId; r.obs = Util.texto(dados.obs).slice(0, 1000);
      r.rev = Number(r.rev || 0) + 1; r.atualizadoEm = Util.agoraIso(); r.atualizadoPor = Auth.email();
      Db.gravar(ERP.ARQ.trocadas, o, o._meta.rev);
      // a data de saída da antiga acompanha a data da substituição
      if (dataAntes !== data && r.tipo !== 'troca_pdv' && r.maquinaAntigaId) {
        const oM = Db.ler(ERP.ARQ.maquinas);
        const ant = oM.registros.filter(function (m) { return m.id === r.maquinaAntigaId && m.trocaId === r.id; })[0];
        if (ant) {
          SvcMaquinas.hist(ant, 'alteracao', [{ campo: 'Data de saída', de: ant.dataSaida, para: data }], 'Data da substituição ' + r.id + ' corrigida', r.id);
          ant.dataSaida = data; ant.rev = Number(ant.rev || 0) + 1; ant.atualizadoEm = r.atualizadoEm; ant.atualizadoPor = r.atualizadoPor;
          Db.gravar(ERP.ARQ.maquinas, oM, oM._meta.rev);
        }
      }
      return { salvo: true, registro: r };
    });
  }

  /** Exclusão lógica + desfaz no parque. Só a última substituição da cadeia. */
  function excluir(id, rev) {
    Auth.exigir('trocas.excluir');
    return Db.comLock(function () {
      const oT = Db.ler(ERP.ARQ.trocadas), oM = Db.ler(ERP.ARQ.maquinas);
      const r = oT.registros.filter(function (x) { return x.id === id; })[0];
      if (!r || r.ativo === false) throw new Error('Substituição não encontrada: ' + id);
      if (Number(rev) !== Number(r.rev)) throw ErroConflito('A substituição foi alterada por outra pessoa. Recarregue.');
      const todos = oM.registros, agora = Util.agoraIso(), quem = Auth.email();
      const porId = {}; todos.forEach(function (m) { porId[m.id] = m; });
      const ant = r.maquinaAntigaId ? porId[r.maquinaAntigaId] : null, atu = r.maquinaAtualId ? porId[r.maquinaAtualId] : null;
      const toca = function (m) { m.rev = Number(m.rev || 0) + 1; m.atualizadoEm = agora; m.atualizadoPor = quem; };
      const tipo = r.tipo || (Util.chaveSerie(r.serieAntiga) === Util.chaveSerie(r.serieAtual) ? 'troca_pdv' : 'equipamento');
      let mudouParque = false;
      if (tipo === 'troca_pdv') {
        if (atu && atu.pdv === r.pdvAtual && r.pdvAntigo != null) {
          if (todos.some(function (x) { return SvcMaquinas.emUso(x) && x.id !== atu.id && x.pdv === r.pdvAntigo; }))
            throw ErroValidacao(['O PDV ' + r.pdvAntigo + ' já está em uso por outra máquina; não dá para voltar a ele.']);
          SvcMaquinas.hist(atu, 'troca_pdv_desfeita', [{ campo: 'PDV', de: atu.pdv, para: r.pdvAntigo }], 'Substituição ' + r.id + ' excluída', r.id);
          atu.pdv = r.pdvAntigo;
          atu.pdvAnteriores = (atu.pdvAnteriores || []).filter(function (p) { return !(p.pdv === r.pdvAntigo && (p.trocaId === r.id || !p.trocaId)); });
          toca(atu); mudouParque = true;
        }
      } else {
        if (atu && atu.substituidaPor) throw ErroValidacao(['A máquina que entrou (série ' + atu.serie + ') já foi substituída depois. Exclua primeiro a substituição mais recente da cadeia.']);
        const liga = !!(atu && ant && atu.substituiu === ant.id);
        const usada = liga && (Db.ler(ERP.ARQ.solicitacoes).registros.some(function (s) { return s.ativo !== false && s.maquinaId === atu.id; }) ||
          oT.registros.some(function (x) { return x.ativo !== false && x.id !== r.id && (x.maquinaAntigaId === atu.id || x.maquinaAtualId === atu.id); }));
        // a que entrou só sai de uso se foi cadastrada pela substituição (e não tem uso) ou se volta ao estoque
        const atuSaiDeUso = liga && ((r.maquinaNovaCriada && !usada) || r.situacaoAnteriorNova === 'estoque');
        if (ant && ant.trocaId === r.id && SvcMaquinas.situacao(ant) === 'substituida') {
          if (ant.pdv != null && atu && !atuSaiDeUso && SvcMaquinas.emUso(atu) && atu.pdv === ant.pdv)
            throw ErroValidacao(['A máquina que entrou (série ' + atu.serie + ') está com o PDV ' + ant.pdv + ', o mesmo da antiga. Altere o PDV da máquina que entrou antes de excluir a substituição.']);
          if (ant.pdv != null && todos.some(function (x) { return SvcMaquinas.emUso(x) && x.id !== ant.id && x.id !== (atu && atu.id) && x.pdv === ant.pdv; }))
            throw ErroValidacao(['O PDV ' + ant.pdv + ' da máquina antiga está em uso por outra máquina; não dá para reativá-la.']);
          ant.situacao = 'ativa'; ant.dataSaida = null; ant.substituidaPor = null; ant.trocaId = null;
          SvcMaquinas.hist(ant, 'substituicao_desfeita', [{ campo: 'Situação', de: 'Substituída', para: 'Ativa' }], 'Substituição ' + r.id + ' excluída', r.id);
          toca(ant); mudouParque = true;
        }
        if (liga) {
          if (r.maquinaNovaCriada && !usada) {
            atu.ativo = false;
            SvcMaquinas.hist(atu, 'exclusao', [], 'Cadastrada pela substituição ' + r.id + ', que foi excluída', r.id);
          } else {
            atu.substituiu = null; atu.trocaEntradaId = null;
            if (r.situacaoAnteriorNova === 'estoque') atu.situacao = 'estoque';
            SvcMaquinas.hist(atu, 'substituicao_desfeita', r.situacaoAnteriorNova === 'estoque' ? [{ campo: 'Situação', de: 'Ativa', para: 'Em estoque' }] : [], 'Substituição ' + r.id + ' excluída', r.id);
          }
          toca(atu); mudouParque = true;
        }
      }
      r.ativo = false; r.rev++; r.atualizadoEm = agora; r.atualizadoPor = quem;
      Db.gravar(ERP.ARQ.trocadas, oT, oT._meta.rev);
      if (mudouParque) Db.gravar(ERP.ARQ.maquinas, oM, oM._meta.rev);
      return { excluido: true, parqueAtualizado: mudouParque };
    });
  }

  return { listar: listar, salvar: salvar, excluir: excluir, ROTULOS: ROTULOS, TIPOS: TIPOS };
})();
