/**
 * 39_Migracao_Parque.gs — migração única do parque para o ERP (V12, 29/10/2026).
 *
 * Rodar pelo editor do Apps Script: primeiro simularMigracaoParqueV2 (não grava, mostra o resultado no registro
 * de execução), depois migrarParqueV2.
 *
 * O que faz:
 *  1. Lê a maquinas.json (gerada pelo conversor a partir da Maquinas.xlsx) e guarda uma cópia em maquinas/arquivo/.
 *  2. Cria maquinas/parque_maquinas.json (schema 2): mesmos IDs e campos + situacao 'ativa', historico, pdvAnteriores.
 *  3. Aplica as substituições já registradas (maquinas_trocadas.json, em ordem de registro):
 *     - série antiga = série atual: troca de PDV (o PDV antigo vai para pdvAnteriores);
 *     - senão: a máquina antiga (se estiver no parque) passa a 'substituida' e liga com a nova.
 *     Data da substituição = data do registro.
 *  4. Marca cada substituição com tipo, dataSubstituicao e aplicada = true.
 *  5. Dá as permissões novas aos perfis: Operador de Máquinas (parque.incluir, parque.alterar) e
 *     Controladoria (parque.incluir, parque.alterar, parque.baixar).
 * Não apaga a maquinas.json: ela fica na pasta, mas o ERP não lê mais.
 */
const MigracaoParque = (function () {
  const LEGADO = 'maquinas/maquinas.json';
  const PERMS = { operador_maquinas: ['parque.incluir', 'parque.alterar'], controladoria: ['parque.incluir', 'parque.alterar', 'parque.baixar'] };

  function executar(simular) {
    Auth.exigirAdmin();
    if (Db.existe(ERP.ARQ.maquinas)) throw new Error('O parque já foi migrado: ' + ERP.ARQ.maquinas + ' existe.');
    const leg = Db.ler(LEGADO, { semCache: true });
    const agora = Util.agoraIso();
    const marca = { em: agora, por: 'migracao', acao: 'migracao', mudancas: [], motivo: 'Carga da Maquinas.xlsx (maquinas.json rev ' + leg._meta.rev + ' de ' + leg._meta.atualizadoEm + ')', ref: '' };
    const regs = leg.registros.map(function (m) {
      const r = Util.copia(m);
      delete r.alertas;
      Object.assign(r, { situacao: 'ativa', dataAtivacao: r.dataAtivacao || null, dataSaida: null, motivoBaixa: '', substituidaPor: null, substituiu: null,
        trocaId: null, trocaEntradaId: null, pdvAnteriores: [], obs: r.obs || '', historico: [Util.copia(marca)], origem: 'planilha' });
      return r;
    });
    const porSerie = {};
    regs.forEach(function (m) { const k = Util.chaveSerie(m.serie); if (k) porSerie[k] = m; });

    const oT = Db.existe(ERP.ARQ.trocadas) ? Db.ler(ERP.ARQ.trocadas) : { _meta: { rev: 0 }, registros: [] };
    const log = [];
    oT.registros.filter(function (r) { return r.ativo !== false; })
      .sort(function (a, b) { return String(a.id).localeCompare(String(b.id)); })
      .forEach(function (r) {
        const data = String(r.criadoEm || agora).slice(0, 10);
        const ant = porSerie[Util.chaveSerie(r.serieAntiga)] || null, atu = porSerie[Util.chaveSerie(r.serieAtual)] || null;
        r.dataSubstituicao = r.dataSubstituicao || data;
        r.aplicada = true;
        if (Util.chaveSerie(r.serieAntiga) === Util.chaveSerie(r.serieAtual)) {
          r.tipo = 'troca_pdv';
          if (atu) {
            if (r.pdvAntigo != null && atu.pdv !== r.pdvAntigo) atu.pdvAnteriores.push({ pdv: r.pdvAntigo, ate: data, trocaId: r.id });
            atu.historico.push({ em: agora, por: 'migracao', acao: 'troca_pdv', mudancas: [{ campo: 'PDV', de: r.pdvAntigo, para: atu.pdv }], motivo: 'Substituição ' + r.id + ' (carga)', ref: r.id });
            r.maquinaAntigaId = atu.id; r.maquinaAtualId = atu.id;
          }
          log.push(r.id + ': troca de PDV ' + r.pdvAntigo + ' → ' + r.pdvAtual + ' (série ' + r.serieAtual + ')');
          return;
        }
        r.tipo = 'equipamento';
        r.maquinaAntigaId = ant ? ant.id : null; r.maquinaAtualId = atu ? atu.id : null;
        if (ant && ant.situacao === 'ativa') {
          ant.situacao = 'substituida'; ant.dataSaida = data; ant.substituidaPor = atu ? atu.id : null; ant.trocaId = r.id;
          ant.historico.push({ em: agora, por: 'migracao', acao: 'substituida', mudancas: [{ campo: 'Situação', de: 'Ativa', para: 'Substituída' }], motivo: 'Substituição ' + r.id + ' (carga)', ref: r.id });
        }
        if (atu && ant && !atu.substituiu) {
          atu.substituiu = ant.id; atu.trocaEntradaId = r.id;
          atu.historico.push({ em: agora, por: 'migracao', acao: 'entrou_por_substituicao', mudancas: [], motivo: 'Entrou no lugar da série ' + ant.serie + ' (' + r.id + ')', ref: r.id });
        }
        log.push(r.id + ': PDV ' + r.pdvAntigo + ' → ' + r.pdvAtual + (ant ? ' (antiga ' + ant.id + ' agora substituída)' : ' (antiga já fora da planilha)'));
      });

    const cont = {}; regs.forEach(function (m) { cont[m.situacao] = (cont[m.situacao] || 0) + 1; });
    const resumo = { total: regs.length, porSituacao: cont, substituicoes: log,
      substituidas: regs.filter(function (m) { return m.situacao === 'substituida'; }).map(function (m) { return m.id + ' PDV ' + m.pdv + ' ' + m.serie; }),
      semIgreja: regs.filter(function (m) { return m.igrejaId == null; }).length, semPdv: regs.filter(function (m) { return m.pdv == null; }).length };
    if (simular) return Object.assign({ simulacao: true }, resumo);

    return Db.comLock(function () {
      if (Db.existe(ERP.ARQ.maquinas)) throw new Error('O parque já foi migrado.');
      const carimbo = Utilities.formatDate(new Date(), ERP.FUSO, 'yyyyMMdd_HHmm');
      Db.arquivo(LEGADO).makeCopy(carimbo + '_maquinas_planilha.json', Db.pasta(ERP.PASTA_ARQUIVO, true));
      Db.garantir(ERP.ARQ.maquinas, 'maquinas', { schema: 2 });
      Db.gravar(ERP.ARQ.maquinas, { _meta: { colecao: 'maquinas', schema: 2, migradoEm: agora, migradoPor: Auth.email(),
        migradoDe: { arquivo: LEGADO, rev: leg._meta.rev, atualizadoEm: leg._meta.atualizadoEm, total: leg.registros.length, importacao: leg._meta.importacao || null } }, registros: regs }, null);
      if (oT._meta.rev) Db.gravar(ERP.ARQ.trocadas, oT, oT._meta.rev);
      const oP = Db.ler(ERP.ARQ.perfis);
      oP.registros.forEach(function (p) {
        const add = PERMS[p.id]; if (!add) return;
        add.forEach(function (k) { if ((p.permissoes || []).indexOf(k) < 0) p.permissoes.push(k); });
        p.rev = Number(p.rev || 0) + 1; p.atualizadoEm = agora; p.atualizadoPor = Auth.email();
      });
      Db.gravar(ERP.ARQ.perfis, oP, oP._meta.rev);
      return Object.assign({ migrado: true, copiaPlanilha: ERP.PASTA_ARQUIVO + '/' + carimbo + '_maquinas_planilha.json' }, resumo);
    });
  }
  return { executar: executar };
})();

function simularMigracaoParqueV2() { Logger.log(JSON.stringify(MigracaoParque.executar(true), null, 1)); }
function migrarParqueV2() { Logger.log(JSON.stringify(MigracaoParque.executar(false), null, 1)); }
