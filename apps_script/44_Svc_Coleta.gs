/**
 * 44_Svc_Coleta.gs — Coleta de máquinas: respostas do formulário das igrejas, dentro do ERP.
 *
 * GERADO por testes/montar_coleta_erp.ps1 a partir de erp-fonte/44_Svc_Coleta.modelo.gs: o bloco ColetaAnalise é
 * cópia EXATA do Analise do painel separado (coleta-painel/Código.gs), para os números das duas telas baterem.
 * Não edite o ColetaAnalise aqui: altere o painel e monte de novo.
 *
 * LÊ a pasta "Coleta_Maquinas_Dados" (propriedade COLETA_PASTA_ID):
 *   envios.json          gravado pelo projeto do formulário (as respostas das igrejas) e, desde 03/12/2026, pelo ERP só
 *                        quando o ADMINISTRADOR edita ou exclui uma máquina informada (editarInformado/excluirInformado);
 *   acompanhamento.json  do painel separado: lido só até a migração (MigracaoColeta, abaixo).
 * Acompanhamento no ERP (fase 2): maquinas/coleta_acompanhamento.json (ERP.ARQ.coletaAcomp), gravado pelo Db com trava e rev.
 * Enquanto esse arquivo não existe, a tela mostra as marcações do painel e os botões ficam desligados.
 * O parque vem do próprio ERP (Db). A resposta da igreja NÃO é fonte de verdade: a tela mostra a diferença;
 * quem corrige a ficha da máquina no ERP é uma pessoa. Nada aqui altera o parque nem as solicitações.
 * Permissões: coleta.ver (ver) e coleta.acompanhar (copiar, marcar como aberta, desfazer).
 */
const ColetaAnalise = (function () {
  /**
   * A partir de todos os envios, monta:
   *  - linhas: uma por máquina de cada envio, marcando se o envio é a resposta atual da igreja;
   *  - alertas recalculados (não gravados) só sobre as respostas atuais:
   *      serie_outra_igreja: a mesma série aparece na resposta atual de outra igreja;
   *      pdv_outra_igreja:   o mesmo PDV aparece na resposta atual de outra igreja;
   *      pdv_serie_diferente: o mesmo PDV aparece com séries diferentes (ou vice-versa) entre igrejas;
   *      reenvio_igual:      a pessoa confirmou enviar de novo as mesmas máquinas.
   */
  function montar(regs) {
    const atual = {};   // igrejaId -> envio mais recente
    // Mais recente = maior data; no mesmo segundo, maior id (ENV-000002 > ENV-000001).
    const chave = function (x) { return x.recebidoEm + x.id; };
    regs.forEach(function (x) { if (x && (!atual[x.igrejaId] || chave(x) > chave(atual[x.igrejaId]))) atual[x.igrejaId] = x; });
    const porSerie = {}, porPdv = {};
    Object.keys(atual).forEach(function (k) {
      (atual[k].maquinas || []).forEach(function (m) {
        (porSerie[m.serie] = porSerie[m.serie] || {})[k] = m.pdv;
        (porPdv[m.pdv] = porPdv[m.pdv] || {})[k] = m.serie;
      });
    });
    const qtdEnvios = {};
    regs.forEach(function (x) { qtdEnvios[x.igrejaId] = (qtdEnvios[x.igrejaId] || 0) + 1; });
    const linhas = [];
    regs.forEach(function (x) {
      const ehAtual = atual[x.igrejaId] === x;
      (x.maquinas || []).forEach(function (m) {
        const al = [];
        if (ehAtual) {
          const oS = Object.keys(porSerie[m.serie] || {}).filter(function (k) { return String(k) !== String(x.igrejaId); });
          const oP = Object.keys(porPdv[m.pdv] || {}).filter(function (k) { return String(k) !== String(x.igrejaId); });
          if (oS.length) al.push({ tipo: 'serie_outra_igreja', det: 'Série também informada por TOTVS ' + oS.join(', ') });
          if (oP.length) al.push({ tipo: 'pdv_outra_igreja', det: 'PDV também informado por TOTVS ' + oP.join(', ') });
          const difS = oP.some(function (k) { return porPdv[m.pdv][k] !== m.serie; }), difP = oS.some(function (k) { return porSerie[m.serie][k] !== m.pdv; });
          if (difS || difP) al.push({ tipo: 'pdv_serie_diferente', det: 'O mesmo PDV/série aparece com outro par em outra igreja' });
          if (x.duplicadoConfirmado) al.push({ tipo: 'reenvio_igual', det: 'Reenvio confirmado das mesmas máquinas' });
        }
        linhas.push({ envioId: x.id, protocolo: x.protocolo, recebidoEm: x.recebidoEm, igrejaId: x.igrejaId,
          igreja: (x.igreja && x.igreja.nome) || '', municipio: (x.igreja && x.igreja.municipio) || '', uf: (x.igreja && x.igreja.uf) || '',
          responsavel: x.responsavel || '', telefone: x.telefone || '', obs: x.obs || '', verificacao: x.verificacao || '',
          seq: m.seq, pdv: m.pdv, pdvOriginal: m.pdvOriginal, serie: m.serie, serieOriginal: m.serieOriginal,
          situacao: situacaoDe(m), defeito: situacaoDe(m) === 'com_defeito' ? (m.defeito || '') : '', defeitoDetalhe: situacaoDe(m) === 'com_defeito' ? (m.defeitoDetalhe || '') : '',
          endereco: (x.igreja && x.igreja.endereco) || '', bairro: (x.igreja && x.igreja.bairro) || '', cep: (x.igreja && x.igreja.cep) || '',
          atual: ehAtual, enviosDaIgreja: qtdEnvios[x.igrejaId], alertas: al });
      });
    });
    linhas.sort(function (a, b) {
      const ka = a.recebidoEm + a.envioId, kb = b.recebidoEm + b.envioId;
      return ka < kb ? 1 : ka > kb ? -1 : a.seq - b.seq;
    });
    const atuais = linhas.filter(function (l) { return l.atual; });
    return {
      linhas: linhas,
      resumo: {
        envios: regs.length, igrejas: Object.keys(atual).length,
        maquinasAtuais: atuais.length,
        seriesDistintas: Object.keys(porSerie).length,
        comAlerta: atuais.filter(function (l) { return l.alertas.length; }).length,
        igrejasComReenvio: Object.keys(qtdEnvios).filter(function (k) { return qtdEnvios[k] > 1; }).length
      }
    };
  }
  /* ------------------------------ comparação com o parque do ERP ------------------------------ */
  const SIT_ERP = ['ativa', 'estoque', 'substituida', 'baixada'];
  const ROT_SIT = { ativa: 'Ativa', estoque: 'Em estoque', substituida: 'Substituída', baixada: 'Baixada' };
  /** Mesmas regras do ERP (30_Svc_Maquinas.gs): sem situação = ativa; em uso = ativa ou estoque. */
  function sitErp(m) { return SIT_ERP.indexOf(m.situacao) >= 0 ? m.situacao : 'ativa'; }
  function emUsoErp(m) { const s = sitErp(m); return m.ativo !== false && (s === 'ativa' || s === 'estoque'); }
  /** Chaves iguais às do formulário: série só letras e números em maiúsculas; PDV sem zeros à esquerda. */
  function chaveSerie(v) { return String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  function chavePdv(v) { const d = String(v == null ? '' : v).replace(/\D/g, '').replace(/^0+/, ''); return d; }

  const CATEGORIAS = {
    confere:              { rot: 'Confere',                       grupo: 'ok',     acao: 'Nenhuma ação: série, PDV e igreja iguais ao parque.' },
    pdv_diferente:        { rot: 'PDV diferente',                 grupo: 'ajuste', acao: 'Conferir o PDV. Se mudou, alterar o PDV na ficha da máquina no ERP (motivo: coleta).' },
    igreja_diferente:     { rot: 'Em outra igreja',               grupo: 'ajuste', acao: 'A série está no parque em outra igreja. Confirmar onde está e alterar o Código TOTVS na ficha.' },
    provavel_substituicao:{ rot: 'Provável substituição',         grupo: 'ajuste', acao: 'Série nova no PDV de uma máquina do parque nesta igreja. Registrar a substituição no ERP (sai a série do parque, entra a informada).' },
    fora_do_parque:       { rot: 'Fora do parque',                grupo: 'ajuste', acao: 'Série não existe no parque. Cadastrar a máquina no ERP ou registrar como substituição de uma máquina da igreja.' },
    fora_de_uso:          { rot: 'Consta substituída/baixada',    grupo: 'ajuste', acao: 'A série está no parque como substituída ou baixada, mas a igreja diz que está em uso. Conferir; se voltou a uso, reativar no ERP.' },
    nao_informada:        { rot: 'Não informada pela igreja',     grupo: 'ajuste', acao: 'A igreja respondeu, mas não citou esta máquina ativa. Confirmar se foi recolhida ou trocada (baixa ou substituição no ERP).' },
    aguardando:           { rot: 'Igreja ainda não respondeu',    grupo: 'espera', acao: 'Aguardar a resposta da igreja.' }
  };

  /**
   * Compara a resposta ATUAL de cada igreja com o parque do ERP. Nada é gravado: o resultado diz o que conferir.
   *  - cada máquina informada vira uma linha (confere, PDV diferente, em outra igreja, provável substituição, fora do parque, fora de uso);
   *  - cada máquina ATIVA do parque que ninguém informou vira uma linha "não informada" (se a igreja respondeu) ou "aguardando".
   * Máquinas "em estoque" do parque não são cobradas das igrejas (não estão instaladas); aparecem só se alguém informar.
   */
  function comparar(envios, parque) {
    const m = montar(envios);
    const atuais = m.linhas.filter(function (l) { return l.atual; });
    const regs = (parque || []).filter(function (p) { return p && p.ativo !== false; });
    const porSerie = {}, porPdvUso = {};
    regs.forEach(function (p) {
      const ks = chaveSerie(p.serie);
      if (ks && (!porSerie[ks] || (emUsoErp(p) && !emUsoErp(porSerie[ks])))) porSerie[ks] = p;
      const kp = chavePdv(p.pdv);
      if (kp && emUsoErp(p)) porPdvUso[kp] = p;
    });
    const igrejaParque = function (p) {
      const g = p && p.igreja;
      return g ? { nome: g.nome || '', municipio: g.municipio || '', uf: g.uf || '' } : { nome: '', municipio: '', uf: '' };
    };
    const responderam = {};
    atuais.forEach(function (l) { responderam[l.igrejaId] = l; });
    const tratados = {}, linhas = [];
    const linha = function (cat, l, p, extra) {
      const gp = igrejaParque(p);
      return Object.assign({
        categoria: cat, grupo: CATEGORIAS[cat].grupo, acao: CATEGORIAS[cat].acao,
        igrejaId: l ? l.igrejaId : (p ? p.igrejaId : null),
        igreja: l ? l.igreja : gp.nome, municipio: l ? l.municipio : gp.municipio, uf: l ? l.uf : gp.uf,
        pdvInformado: l ? l.pdv : '', serieInformada: l ? l.serie : '', serieDigitada: l ? l.serieOriginal : '',
        protocolo: l ? l.protocolo : '', recebidoEm: l ? l.recebidoEm : '', responsavel: l ? l.responsavel : '',
        maquinaId: p ? p.id : '', pdvParque: p && p.pdv != null ? String(p.pdv) : '', serieParque: p ? (p.serie || '') : '',
        modeloParque: p ? (p.modelo || '') : '', situacaoParque: p ? ROT_SIT[sitErp(p)] : '',
        igrejaParqueId: p ? p.igrejaId : null, igrejaParque: gp.nome, obs: ''
      }, extra || {});
    };

    atuais.forEach(function (l) {
      const p = porSerie[chaveSerie(l.serie)];
      if (p) {
        tratados[p.id] = 1;
        if (!emUsoErp(p)) linhas.push(linha('fora_de_uso', l, p));
        else if (String(p.igrejaId) !== String(l.igrejaId)) linhas.push(linha('igreja_diferente', l, p));
        else if (chavePdv(p.pdv) !== chavePdv(l.pdv)) linhas.push(linha('pdv_diferente', l, p));
        else linhas.push(linha('confere', l, p));
        return;
      }
      const q = porPdvUso[chavePdv(l.pdv)];
      if (q && String(q.igrejaId) === String(l.igrejaId) && !tratados[q.id]) {
        tratados[q.id] = 1;
        linhas.push(linha('provavel_substituicao', l, q));
      } else {
        linhas.push(linha('fora_do_parque', l, null, q ? { obs: 'O PDV ' + l.pdv + ' está no parque com a série ' + q.serie + ' em outra igreja (TOTVS ' + q.igrejaId + ').' } : {}));
      }
    });

    regs.forEach(function (p) {
      if (tratados[p.id] || !emUsoErp(p) || sitErp(p) !== 'ativa') return;
      linhas.push(linha(responderam[p.igrejaId] ? 'nao_informada' : 'aguardando', null, p));
    });

    const conta = {};
    Object.keys(CATEGORIAS).forEach(function (k) { conta[k] = 0; });
    linhas.forEach(function (x) { conta[x.categoria]++; });
    const ativas = regs.filter(function (p) { return emUsoErp(p) && sitErp(p) === 'ativa'; });
    const igrejasComAtiva = {};
    ativas.forEach(function (p) { if (p.igrejaId != null) igrejasComAtiva[p.igrejaId] = 1; });
    const respondeuComAtiva = Object.keys(igrejasComAtiva).filter(function (k) { return responderam[k]; }).length;
    const ordem = { ajuste: 0, ok: 1, espera: 2 };
    linhas.sort(function (a, b) {
      return ordem[a.grupo] - ordem[b.grupo] || String(a.categoria).localeCompare(b.categoria) || (Number(a.igrejaId) || 0) - (Number(b.igrejaId) || 0);
    });
    return {
      linhas: linhas, categorias: CATEGORIAS, contagem: conta,
      resumo: {
        ativasNoParque: ativas.length,
        igrejasComAtiva: Object.keys(igrejasComAtiva).length,
        igrejasResponderam: Object.keys(responderam).length,
        igrejasComAtivaQueResponderam: respondeuComAtiva,
        maquinasInformadas: atuais.length,
        confirmadas: conta.confere,
        paraAjustar: linhas.filter(function (x) { return x.grupo === 'ajuste'; }).length,
        aguardando: conta.aguardando
      }
    };
  }

  /* ------------------------------ v2: situação, defeitos e barra ------------------------------ */
  const SITUACOES = { em_uso: 'Em uso', com_defeito: 'Com defeito', inativa: 'Inativa' };
  const DEFEITO_OUTRO_ = 'Outro (descrever)';   // mesmo texto do formulário e do ERP
  const AVISO_MS = 24 * 3600000;
  const MODELO_FORA = 'não consta no parque do ERP (confirmar com a igreja)';
  /** Situação informada; envio v1 (sem situação) conta como em uso. */
  function situacaoDe(m) { return m && SITUACOES.hasOwnProperty(m.situacao) ? m.situacao : 'em_uso'; }
  function chaveMaquina(igrejaId, serie) { return String(igrejaId) + '|' + chaveSerie(serie); }
  function ordemEnvio(x) { return String(x.recebidoEm || '') + String(x.id || ''); }
  function ms(iso) { const t = Date.parse(iso); return isNaN(t) ? 0 : t; }

  /** Texto para colar na Solicitação de Troca do ERP, na ordem dos campos da tela (CAMPOS em 32_Svc_Solicitacoes.gs). */
  function textoSolicitacao(it) {
    const outro = it.defeito === DEFEITO_OUTRO_;
    const obs = (!outro && it.defeitoDetalhe ? it.defeitoDetalhe.replace(/\s*\n\s*/g, ' ').replace(/\.$/, '') + '. ' : '') + 'Coleta ' + it.protocolo;
    return [
      'Nº (PDV): ' + it.pdv,
      'Nº de série: ' + it.serie,
      'Modelo: ' + (it.modelo || MODELO_FORA),
      'Problema reportado: ' + (outro ? DEFEITO_OUTRO_ + ': ' + String(it.defeitoDetalhe || '').replace(/\s*\n\s*/g, ' ') : it.defeito),
      'Estado: ' + it.uf,
      'Cidade: ' + it.municipio,
      'Bairro: ' + it.bairro,
      'Endereço: ' + it.endereco,
      'CEP: ' + it.cep,
      'Responsável: ' + it.responsavel,
      'Contato: ' + it.telefone,
      'Observação: ' + obs
    ].join('\n');
  }

  /**
   * Defeitos por EPISÓDIO (desenho §5.2): para cada igreja e série, em ordem dos envios, "com defeito" abre um episódio
   * e "em uso"/"inativa" o fecha. Episódio aberto ao fim = defeito ativo. Se o último envio da igreja não cita a série,
   * o defeito continua (naoCitada, com a data dessa resposta em ultimaRespostaEm). Marcação vale se for 'aberta', ativa,
   * da mesma chave e feita depois do início do episódio. Contato (responsável/telefone) e endereço vêm da resposta MAIS
   * RECENTE da igreja. Episódio fechado que tinha marcação vira "encerrado" (com o protocolo do envio que encerrou).
   * acomp = registros de acompanhamento.json. Devolve { pendentes, abertos, encerrados }.
   */
  function defeitos(regs, acomp, parque, agoraMs) {
    const modelo = {};
    (parque || []).forEach(function (p) { if (p && p.ativo !== false) { const k = chaveSerie(p.serie); if (k && !modelo[k]) modelo[k] = p.modelo || ''; } });
    const porIgreja = {};
    (regs || []).forEach(function (x) { if (x) (porIgreja[x.igrejaId] = porIgreja[x.igrejaId] || []).push(x); });
    const marc = (acomp || []).filter(function (a) { return a && a.ativo !== false; });
    const abertaDe = function (chave, iniMs, fimMs) {
      return marc.filter(function (a) { return a.tipo === 'aberta' && a.chave === chave && ms(a.em) >= iniMs && (fimMs == null || ms(a.em) <= fimMs); })
        .sort(function (a, b) { return ms(b.em) - ms(a.em); })[0] || null;
    };
    const resumoMarc = function (a) { return a ? { id: a.id, protocoloErp: a.protocoloErp || '', em: a.em, por: a.por } : null; };
    const pendentes = [], abertos = [], encerrados = [];
    Object.keys(porIgreja).forEach(function (ig) {
      const envs = porIgreja[ig].slice().sort(function (a, b) { return ordemEnvio(a) < ordemEnvio(b) ? -1 : ordemEnvio(a) > ordemEnvio(b) ? 1 : 0; });
      const ep = {};   // série -> { inicio: envio, ultimo: { envio, maquina } } quando aberto
      envs.forEach(function (x) {
        (x.maquinas || []).forEach(function (m) {
          const s = chaveSerie(m.serie); if (!s) return;
          if (situacaoDe(m) === 'com_defeito') {
            if (!ep[s]) ep[s] = { inicio: x };
            ep[s].ultimo = { envio: x, maquina: m };
          } else if (ep[s]) {
            // episódio fechado por este envio: se havia marcação "aberta", ela fica como encerrada
            const chave = chaveMaquina(x.igrejaId, s), a = abertaDe(chave, ms(ep[s].inicio.recebidoEm), ms(x.recebidoEm));
            if (a) encerrados.push({ chave: chave, igrejaId: x.igrejaId, pdv: ep[s].ultimo.maquina.pdv, serie: ep[s].ultimo.maquina.serie,
              marcacao: resumoMarc(a), encerradaPor: x.protocolo, encerradaEm: x.recebidoEm, situacao: situacaoDe(m) });
            delete ep[s];
          }
        });
      });
      const ultimoEnvio = envs[envs.length - 1], gU = ultimoEnvio.igreja || {};
      const citadas = {};
      (ultimoEnvio.maquinas || []).forEach(function (m) { citadas[chaveSerie(m.serie)] = 1; });
      Object.keys(ep).forEach(function (s) {
        const e = ep[s], x = e.ultimo.envio, m = e.ultimo.maquina;
        const chave = chaveMaquina(x.igrejaId, s), ini = ms(e.inicio.recebidoEm);
        const aberta = abertaDe(chave, ini, null);
        const copia = marc.filter(function (a) { return a.tipo === 'copia' && a.chave === chave && ms(a.em) >= ini && agoraMs - ms(a.em) <= AVISO_MS; })
          .sort(function (a, b) { return ms(b.em) - ms(a.em); })[0] || null;
        const it = {
          chave: chave, igrejaId: x.igrejaId, igreja: gU.nome || '', municipio: gU.municipio || '', uf: gU.uf || '',
          endereco: gU.endereco || '', bairro: gU.bairro || '', cep: gU.cep || '',
          responsavel: ultimoEnvio.responsavel || '', telefone: ultimoEnvio.telefone || '',
          pdv: m.pdv, serie: m.serie, defeito: m.defeito || '', defeitoDetalhe: m.defeitoDetalhe || '',
          protocolo: x.protocolo, envioId: x.id, recebidoEm: x.recebidoEm, inicioEpisodio: e.inicio.recebidoEm,
          naoCitada: !citadas[s], ultimaRespostaEm: ultimoEnvio.recebidoEm, modelo: modelo[s] || '',
          marcacao: resumoMarc(aberta),
          aviso: copia ? { por: copia.por, em: copia.em } : null
        };
        it.textoSolicitacao = textoSolicitacao(it);
        (aberta ? abertos : pendentes).push(it);
      });
    });
    const ord = function (a, b) { return ordemEnvio({ recebidoEm: b.recebidoEm, id: b.envioId }) < ordemEnvio({ recebidoEm: a.recebidoEm, id: a.envioId }) ? -1 : 1; };
    return { pendentes: pendentes.sort(ord), abertos: abertos.sort(ord), encerrados: encerrados };
  }

  const SEGMENTOS = [['defeito', 'Com defeito'], ['inativa', 'Inativa'], ['ajuste', 'Ajustar no ERP'], ['confere', 'Confere'], ['aguardando', 'Aguardando']];
  /**
   * Tudo o que a tela do painel precisa, num cálculo só. Universo = linhas da comparação (resposta atual + parque);
   * cada linha cai em UM segmento: Com defeito > Inativa > Ajustar no ERP > Confere > Aguardando.
   */
  function visao(regs, parque, acomp, agoraMs) {
    const cmp = comparar(regs || [], parque || []);
    const mont = montar(regs || []);
    const sitAtual = {};
    mont.linhas.forEach(function (l) { if (l.atual) sitAtual[chaveMaquina(l.igrejaId, l.serie)] = l; });
    const d = defeitos(regs, acomp, parque, agoraMs);
    const marcadas = {}, encerradas = {}, naoCitados = {};
    d.abertos.forEach(function (it) { marcadas[it.chave] = it.marcacao; });
    d.encerrados.forEach(function (e) { if (!encerradas[e.chave] || e.encerradaEm > encerradas[e.chave].encerradaEm) encerradas[e.chave] = e; });
    d.pendentes.concat(d.abertos).forEach(function (it) { if (it.naoCitada) naoCitados[it.chave] = it; });
    const chaveLinha = function (l) { return chaveMaquina(l.igrejaId, l.serieInformada || l.serieParque); };
    const todas = cmp.linhas.map(function (l) {
      const k = chaveLinha(l), nc = naoCitados[k];
      const inf = l.serieInformada ? sitAtual[k] : null;
      const sit = nc ? 'com_defeito' : inf ? inf.situacao : '';
      const seg = sit === 'com_defeito' ? 'defeito' : sit === 'inativa' ? 'inativa' : l.grupo === 'ajuste' ? 'ajuste' : l.categoria === 'confere' ? 'confere' : 'aguardando';
      const marc = marcadas[k] || null;
      return Object.assign({}, l, { situacaoInformada: sit, defeito: nc ? nc.defeito : inf ? inf.defeito : '', segmento: seg, naoCitada: !!nc,
        marcacao: (inf || nc) ? marc : null, encerrada: !marc && (inf || nc) ? (encerradas[k] || null) : null });
    });
    // Defeito ainda ativo que a igreja deixou de citar e que não está no parque: não aparece na comparação, então entra aqui.
    const categorias = Object.assign({}, cmp.categorias, { defeito_nao_citado: { rot: 'Com defeito, não citada na última resposta', grupo: 'ajuste',
      acao: 'A igreja informou defeito numa resposta anterior e não citou a máquina na mais recente. Confirmar a situação com a igreja.' } });
    Object.keys(naoCitados).forEach(function (k) {
      if (todas.some(function (l) { return chaveLinha(l) === k; })) return;
      const it = naoCitados[k];
      todas.push({ categoria: 'defeito_nao_citado', grupo: 'ajuste', acao: categorias.defeito_nao_citado.acao, igrejaId: it.igrejaId, igreja: it.igreja,
        municipio: it.municipio, uf: it.uf, pdvInformado: it.pdv, serieInformada: it.serie, serieDigitada: it.serie, protocolo: it.protocolo,
        recebidoEm: it.recebidoEm, responsavel: it.responsavel, maquinaId: '', pdvParque: '', serieParque: '', modeloParque: '', situacaoParque: '',
        igrejaParqueId: null, igrejaParque: '', obs: '', situacaoInformada: 'com_defeito', defeito: it.defeito, segmento: 'defeito', naoCitada: true,
        marcacao: it.marcacao, encerrada: null });
    });
    const conta = {};
    SEGMENTOS.forEach(function (s) { conta[s[0]] = 0; });
    todas.forEach(function (l) { conta[l.segmento]++; });
    // v3: contato e endereço da resposta MAIS RECENTE de cada igreja; modelo pelo parque do ERP (série).
    const contato = {};
    mont.linhas.forEach(function (l) {
      if (l.atual && !contato[l.igrejaId]) contato[l.igrejaId] = { endereco: l.endereco, bairro: l.bairro, cep: l.cep, responsavel: l.responsavel, telefone: l.telefone };
    });
    const semContato = { endereco: '', bairro: '', cep: '', responsavel: '', telefone: '' };
    const modeloPorSerie = {};
    (parque || []).forEach(function (p) { if (p && p.ativo !== false) { const k = chaveSerie(p.serie); if (k && !modeloPorSerie[k]) modeloPorSerie[k] = p.modelo || ''; } });
    const semResp = {}, semRespLista = [];
    todas.forEach(function (l) {
      // máquina ativa sem igreja no ERP não tem quem responda: não entra na lista de cobrança (igual a igrejasComAtiva)
      if (l.categoria !== 'aguardando' || l.igrejaId == null || l.igrejaId === '') return;
      if (!semResp[l.igrejaId]) { semResp[l.igrejaId] = { igrejaId: l.igrejaId, igreja: l.igreja || '', municipio: l.municipio || '', uf: l.uf || '', maquinas: 0 }; semRespLista.push(semResp[l.igrejaId]); }
      semResp[l.igrejaId].maquinas++;
    });
    semRespLista.sort(function (a, b) { return (Number(a.igrejaId) || 0) - (Number(b.igrejaId) || 0); });
    return {
      resumo: Object.assign({}, cmp.resumo, { envios: mont.resumo.envios, igrejasRespostas: mont.resumo.igrejas }),
      barra: {
        total: todas.length, igrejasResponderam: cmp.resumo.igrejasComAtivaQueResponderam, igrejasComAtiva: cmp.resumo.igrejasComAtiva,
        segmentos: SEGMENTOS.map(function (s) { return { chave: s[0], rotulo: s[1], n: conta[s[0]] }; })
      },
      paraResolver: {
        defeitos: d.pendentes,
        inativas: mont.linhas.filter(function (l) { return l.atual && l.situacao === 'inativa'; }),
        // a máquina "não informada" por estar com defeito não citado já está em "Com defeito"
        ajustes: cmp.linhas.filter(function (l) { return l.grupo === 'ajuste' && !naoCitados[chaveLinha(l)]; })
      },
      abertos: d.abertos,
      todas: todas,
      atualizados: todas.filter(function (l) { return l.categoria !== 'aguardando'; })
        .map(function (l) { return Object.assign({}, l, contato[l.igrejaId] || semContato); }),
      inativas: mont.linhas.filter(function (l) { return l.atual && l.situacao === 'inativa'; })
        .map(function (l) { return Object.assign({}, l, { modelo: modeloPorSerie[chaveSerie(l.serie)] || '' }); }),
      semResposta: semRespLista,
      anteriores: mont.linhas.filter(function (l) { return !l.atual; }),
      categorias: categorias, situacoes: SITUACOES
    };
  }

  return { montar: montar, comparar: comparar, situacaoDe: situacaoDe, chaveMaquina: chaveMaquina, defeitos: defeitos, textoSolicitacao: textoSolicitacao, visao: visao };
})();

const SvcColeta = (function () {
  const ARQ_ENVIOS = 'envios.json', ARQ_ACOMP = 'acompanhamento.json';

  function pasta_() {
    const id = PropertiesService.getScriptProperties().getProperty('COLETA_PASTA_ID');
    if (!id) throw new Error('Falta configurar a pasta da Coleta: propriedade do script COLETA_PASTA_ID (ID da pasta Coleta_Maquinas_Dados).');
    return DriveApp.getFolderById(id);
  }
  /** Arquivo mais recente com o nome (fora da lixeira), ou null. */
  function maisNovo_(it) {
    let melhor = null;
    while (it.hasNext()) { const f = it.next(); if (!f.isTrashed() && (!melhor || f.getLastUpdated().getTime() > melhor.getLastUpdated().getTime())) melhor = f; }
    return melhor;
  }
  /** Lê o JSON; se vier cortado (leitura no meio de uma gravação do formulário), espera e tenta de novo. */
  function lerJson_(f) {
    let ult = null;
    for (let i = 0; i < 3; i++) {
      if (i) Utilities.sleep(600 * i);
      try { return JSON.parse(f.getBlob().getDataAsString('UTF-8')); } catch (e) { ult = e; }
    }
    throw new Error('Não foi possível ler ' + f.getName() + ' da pasta da Coleta. Tente de novo em alguns segundos.');
  }
  function iso_(f) { return f ? Utilities.formatDate(f.getLastUpdated(), ERP.FUSO, "yyyy-MM-dd'T'HH:mm:ssXXX") : null; }

  function envios_() {
    const f = maisNovo_(pasta_().getFilesByName(ARQ_ENVIOS)), o = f ? lerJson_(f) : {};
    return { f: f, regs: o.registros || [], rev: Number((o._meta && o._meta.rev) || 0) };
  }
  /** Acompanhamento do painel separado (só leitura; usado antes da migração e por ela). */
  function acompPainel_() { const f = maisNovo_(pasta_().getFilesByName(ARQ_ACOMP)); return f ? (lerJson_(f).registros || []) : []; }
  // Migrado = o arquivo existe e já foi gravado ao menos uma vez (rev 0 é um arquivo criado por uma migração que parou no meio).
  const noErp_ = function () { return Db.existe(ERP.ARQ.coletaAcomp) && Number(Db.ler(ERP.ARQ.coletaAcomp)._meta.rev || 0) > 0; };

  /**
   * Dados atualizados (03/12/2026): só as máquinas que a igreja INFORMOU, com o que ela informou. Sem as linhas "não informada"
   * (máquinas do parque que a igreja não citou) e sem a comparação "anterior × atual" com o ERP — fica para depois, quando houver
   * o registro das trocas. Modelo: do parque, só quando a série informada está lá.
   */
  const MESMA_SERIE_ = { confere: 1, pdv_diferente: 1, igreja_diferente: 1, fora_de_uso: 1 };
  function informados_(linhas, regs) {
    const porProt = {};
    (regs || []).forEach(function (x) { if (x && x.protocolo) porProt[x.protocolo] = x; });
    return (linhas || []).filter(function (l) { return l.categoria !== 'nao_informada' && l.categoria !== 'aguardando' && (l.serieInformada || l.pdvInformado); })
      .map(function (l) {
        const env = porProt[l.protocolo], mq = env ? (env.maquinas || []).filter(function (m) {
          return l.serieInformada ? m.serie === l.serieInformada : m.pdv === l.pdvInformado; })[0] : null;
        const mesma = !!MESMA_SERIE_[l.categoria];
        return { igrejaId: l.igrejaId, igreja: l.igreja, endereco: l.endereco, bairro: l.bairro, municipio: l.municipio, uf: l.uf, cep: l.cep,
          responsavel: l.responsavel, telefone: l.telefone, pdv: l.pdvInformado, serie: l.serieInformada,
          modelo: mesma ? (l.modeloParque || '') : '', situacao: l.situacaoInformada || 'em_uso',
          recebidoEm: l.recebidoEm, protocolo: l.protocolo,
          // para as ações do administrador (03/12/2026): qual máquina da resposta é, e a ficha no parque quando a série está lá
          seq: mq ? mq.seq : null, maquinaId: mesma ? (l.maquinaId || '') : '', obs: env ? (env.obs || '') : '',
          defeito: mq && mq.situacao === 'com_defeito' ? (mq.defeito || '') : '', defeitoDetalhe: mq && mq.situacao === 'com_defeito' ? (mq.defeitoDetalhe || '') : '' };
      });
  }

  /** Tudo o que a página "Coleta de máquinas" mostra, num cálculo só (mesmo cálculo do painel separado). */
  function visao() {
    Auth.exigir('coleta.ver');
    const e = envios_(), noErp = noErp_();
    const acomp = noErp ? (Db.ler(ERP.ARQ.coletaAcomp).registros || []) : acompPainel_();
    const parque = Db.ler(ERP.ARQ.maquinas).registros || [];
    const v = ColetaAnalise.visao(e.regs, parque, acomp, Date.now());
    v.atualizados = informados_(v.atualizados, e.regs);
    return {
      resumo: v.resumo, barra: v.barra,
      contagens: { atualizados: v.atualizados.length, defeitos: v.paraResolver.defeitos.length, abertos: v.abertos.length,
        inativas: v.inativas.length, semResposta: v.semResposta.length },
      atualizados: v.atualizados, defeitos: v.paraResolver.defeitos, abertos: v.abertos, inativas: v.inativas, semResposta: v.semResposta,
      categorias: v.categorias, situacoes: v.situacoes,
      coletaEm: iso_(e.f), parqueEm: Db.modificadoEm(ERP.ARQ.maquinas),
      acompanhamentoNoErp: noErp,
      podeAcompanhar: noErp && Auth.pode('coleta.acompanhar'),
      podeAbrirSolicitacao: noErp && Auth.pode('coleta.acompanhar') && Auth.pode('solicitacoes.incluir'),
      podeAdministrar: Auth.ehAdmin(), revColeta: e.rev,
      problemasGrupos: Auth.ehAdmin() ? SvcSolicitacoes.listas().solicitacao_problemas_grupos : [],
      modelos: Auth.ehAdmin() ? (Db.ler(ERP.ARQ.listas).maquina_modelos || []) : []
    };
  }

  /* ------------------------------ ações do administrador em Dados atualizados (03/12/2026) ------------------------------
   * Aprovado pelo responsável: o ERP passa a GRAVAR o envios.json da Coleta, só para o administrador editar ou excluir
   * uma máquina informada. O formulário grava esse arquivo com a trava DELE (outro projeto); aqui usamos a trava do ERP e,
   * para não apagar uma resposta que chegou no meio, conferimos o rev do arquivo na abertura da tela (revColeta) e de novo
   * logo antes de gravar. Cada alteração fica em _meta.alteracoesErp (quem, quando, antes/depois da máquina; sem dados
   * pessoais da igreja). O formulário preserva o _meta ao gravar. Nada aqui altera o parque do ERP. */
  const SIT_COLETA_ = { em_uso: 1, com_defeito: 1, inativa: 1 };
  const MAX_LOG_ = 500;
  function maquinaSoDados_(m) { return { seq: m.seq, pdv: m.pdv, serie: m.serie, situacao: m.situacao || 'em_uso', defeito: m.defeito || '' }; }
  function regraSerie_(v) {
    const original = linha_(v, 40), chave = original.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!original) throw erro_('Informe o Nº de série.');
    if (!/^[A-Z0-9]{6,20}$/.test(chave)) throw erro_('Nº de série inválido: use letras e números (6 a 20 caracteres).');
    return { original: original, chave: chave };
  }
  function regraPdv_(v) {
    const original = linha_(v, 30), d = original.replace(/\D/g, '');
    if (!original) throw erro_('Informe o PDV.');
    if (d !== original.replace(/\s/g, '') || !d) throw erro_('PDV inválido: use somente números.');
    if (d.length > 12) throw erro_('PDV inválido: no máximo 12 números.');
    if (/^0+$/.test(d)) throw erro_('PDV inválido.');
    return { original: original, chave: d.replace(/^0+/, '') };
  }
  /** Lê, aplica fn(envio, indiceDaMaquina, o) e grava o envios.json, com as conferências de rev. */
  function alterarEnvios_(p, acao, fn) {
    Auth.exigirAdmin();
    const protocolo = linha_(p.protocolo, 60), seq = Number(p.seq);
    return Db.comLock(function () {
      const f = maisNovo_(pasta_().getFilesByName(ARQ_ENVIOS));
      if (!f) throw erro_('Não há respostas da Coleta.');
      const o = lerJson_(f), rev = Number((o._meta && o._meta.rev) || 0);
      if (p.revColeta != null && Number(p.revColeta) !== rev) throw erro_('Chegaram respostas novas desde que a página foi aberta. Recarregue e tente de novo.');
      const regs = o.registros = o.registros || [];
      const iE = regs.map(function (x) { return x && x.protocolo; }).indexOf(protocolo);
      const env = iE >= 0 ? regs[iE] : null;
      const iM = env ? (env.maquinas || []).map(function (m) { return Number(m.seq); }).indexOf(seq) : -1;
      if (iM < 0) throw erro_('Máquina não encontrada nesta resposta (protocolo ' + protocolo + '). Recarregue a página.');
      const antes = maquinaSoDados_(env.maquinas[iM]);
      const log = { em: Util.agoraIso(), por: Auth.email(), acao: acao, protocolo: protocolo, envioId: env.id, igrejaId: env.igrejaId, de: antes };
      Object.assign(log, fn(env, iM, regs, iE) || {});
      // confere de novo, logo antes de gravar: o formulário pode ter gravado enquanto isto rodava
      const atual = lerJson_(f);
      if (Number((atual._meta && atual._meta.rev) || 0) !== rev) throw erro_('Chegou uma resposta nova agora. Recarregue e tente de novo.');
      const meta = o._meta = Object.assign({}, o._meta);
      meta.alteracoesErp = (meta.alteracoesErp || []).concat([log]).slice(-MAX_LOG_);
      meta.rev = rev + 1; meta.atualizadoEm = Util.agoraIso(); meta.total = regs.length;
      f.setContent(JSON.stringify(o));
      return { protocolo: protocolo, seq: seq, revColeta: meta.rev, respostaExcluida: !!log.respostaExcluida };
    });
  }
  /** p = { protocolo, seq, pdv, serie, situacao, defeito, defeitoDetalhe, revColeta } — mesmas regras do formulário. */
  function editarInformado(p) {
    p = p || {};
    return alterarEnvios_(p, 'editar', function (env, iM) {
      const s = regraSerie_(p.serie), d = regraPdv_(p.pdv), sit = linha_(p.situacao, 20) || 'em_uso';
      if (!SIT_COLETA_[sit]) throw erro_('Escolha a situação da máquina.');
      let defeito = '', det = '';
      if (sit === 'com_defeito') {
        defeito = linha_(p.defeito, 120);
        det = String(p.defeitoDetalhe == null ? '' : p.defeitoDetalhe).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/[ \t]+/g, ' ').trim().slice(0, 300);
        if (!defeito) throw erro_('Escolha qual é o defeito.');
        if (defeito !== OUTRO_ && SvcSolicitacoes.listas().solicitacao_problemas.indexOf(defeito) < 0) throw erro_('Escolha o defeito na lista.');
        if (defeito === OUTRO_ && !det) throw erro_('Descreva o defeito no detalhe.');
      }
      (env.maquinas || []).forEach(function (m, i) {
        if (i === iM) return;
        if (m.serie === s.chave) throw erro_('Este Nº de série já está na máquina ' + m.seq + ' desta resposta.');
        if (m.pdv === d.chave) throw erro_('Este PDV já está na máquina ' + m.seq + ' desta resposta.');
      });
      const m = env.maquinas[iM];
      Object.assign(m, { pdv: d.chave, pdvOriginal: d.original, serie: s.chave, serieOriginal: s.original, situacao: sit, defeito: defeito, defeitoDetalhe: det });
      return { para: maquinaSoDados_(m) };
    });
  }
  /** p = { protocolo, seq, revColeta } — tira a máquina da resposta; se era a última, a resposta inteira sai. */
  function excluirInformado(p) {
    p = p || {};
    return alterarEnvios_(p, 'excluir', function (env, iM, regs, iE) {
      env.maquinas.splice(iM, 1);
      if (!env.maquinas.length) { regs.splice(iE, 1); return { respostaExcluida: true }; }
      return {};
    });
  }

  /* ------------------------------ acompanhamento (fase 2) ------------------------------ */
  function erro_(msg) { return ErroValidacao([msg]); }
  function linha_(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max); }
  const hhmm_ = function (iso) { return String(iso || '').slice(11, 16); };

  /** Grava dentro da trava do ERP, relendo envios, parque e acompanhamento depois de pegar a trava (a pendência é conferida na hora). */
  function comTrava_(fn) {
    Auth.exigir('coleta.acompanhar');
    if (!noErp_()) throw erro_('O acompanhamento da Coleta ainda não foi trazido para o ERP. Enquanto isso, use o painel da Coleta (fale com a Controladoria).');
    return Db.comLock(function () {
      const o = Db.ler(ERP.ARQ.coletaAcomp);
      o.registros = o.registros || [];
      const d = { envios: envios_().regs, parque: Db.ler(ERP.ARQ.maquinas).registros || [] };
      const r = fn(o.registros, d);
      Db.gravar(ERP.ARQ.coletaAcomp, o, o._meta.rev);
      return r;
    });
  }
  function proximoId_(regs) {
    let n = 0;
    regs.forEach(function (a) { const k = parseInt(String(a.id).replace(/\D/g, ''), 10); if (k > n) n = k; });
    return 'ACP-' + ('00000' + (n + 1)).slice(-6);
  }
  function pendente_(regs, d, chave) {
    const dd = ColetaAnalise.defeitos(d.envios, regs, d.parque, Date.now());
    return { item: dd.pendentes.filter(function (x) { return x.chave === chave; })[0] || null,
      aberto: dd.abertos.filter(function (x) { return x.chave === chave; })[0] || null };
  }
  function novo_(regs, tipo, it, protocoloErp) {
    const r = { id: proximoId_(regs), tipo: tipo, chave: it.chave, envioId: it.envioId, protocoloColeta: it.protocolo, igrejaId: it.igrejaId,
      pdv: it.pdv, serie: it.serie, protocoloErp: protocoloErp || '', em: Util.agoraIso(), por: Auth.email(), desfeitaEm: '', desfeitaPor: '', ativo: true };
    regs.push(r);
    return r;
  }

  /** "Copiar dados": deixa um aviso (24 h) para os colegas. Não bloqueia ninguém. */
  function registrarCopia(p) {
    const chave = linha_(p.chave, 80);
    return comTrava_(function (regs, d) {
      const pe = pendente_(regs, d, chave), it = pe.item || pe.aberto;
      if (!it) throw erro_('Esta máquina não está mais com defeito pendente. Recarregue a página.');
      return { id: novo_(regs, 'copia', it, '').id };
    });
  }

  /** "Marcar como aberta": a solicitação de troca foi aberta. Recusa se alguém já marcou ou se não está mais pendente. */
  function marcarAberta(p) {
    const chave = linha_(p.chave, 80), protocoloErp = linha_(p.protocoloErp, 40);
    return comTrava_(function (regs, d) {
      const pe = pendente_(regs, d, chave);
      if (pe.aberto) throw erro_('Esta máquina já foi marcada por ' + pe.aberto.marcacao.por + ' às ' + hhmm_(pe.aberto.marcacao.em) + '.');
      if (!pe.item) throw erro_('Esta máquina não está mais pendente. Recarregue a página.');
      return { id: novo_(regs, 'aberta', pe.item, protocoloErp).id };
    });
  }

  /** "Desfazer marcação": nunca apaga; marca o registro como inativo, com quem e quando. */
  function desfazerMarcacao(p) {
    const id = linha_(p.id, 20);
    return comTrava_(function (regs) {
      const a = regs.filter(function (x) { return x.id === id && x.tipo === 'aberta' && x.ativo !== false; })[0];
      if (!a) throw erro_('Esta marcação já foi desfeita ou não existe. Recarregue a página.');
      a.ativo = false; a.desfeitaEm = Util.agoraIso(); a.desfeitaPor = Auth.email();
      return { id: a.id };
    });
  }

  /* ------------------------------ abrir solicitação de troca (fase 3) ------------------------------ */
  const OUTRO_ = 'Outro (descrever)';   // mesmo texto do formulário e do ERP
  function fone_(x) {
    const d = String(x || '').replace(/\D/g, '');
    if (d.length === 11) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7);
    if (d.length === 10) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6);
    return String(x || '');
  }
  /**
   * Campos da Solicitação de Troca (CAMPOS de 32_Svc_Solicitacoes.gs) a partir de um defeito pendente da Coleta.
   * Modelo vem do parque (pela série); fora do parque fica em branco para a pessoa preencher. "Outro (descrever)" vira o
   * texto do detalhe e pede Hardware/Software. Endereço e contato = resposta mais recente da igreja (endereço da base do ERP).
   */
  function dadosSolicitacao_(it, parque) {
    const outro = it.defeito === OUTRO_, det = linha_(it.defeitoDetalhe, 900);
    // Nº (PDV) do parque do ERP (pela série; prefere o registro ativo); fora do parque, o que a igreja informou
    const ks = function (x) { return String(x == null ? '' : x).toUpperCase().replace(/[^A-Z0-9]/g, ''); }, s = ks(it.serie);
    // máquinas excluídas do parque (ativo === false) não contam
    const mesmas = s ? (parque || []).filter(function (p) { return p.ativo !== false && ks(p.serie) === s; }) : [];
    const doParque = mesmas.filter(function (p) { return p.pdv != null && String(p.pdv) !== ''; })[0] || null;
    const pdv = doParque ? doParque.pdv : it.pdv;
    const quando = String(it.recebidoEm || '').slice(0, 10).split('-').reverse().join('/');
    return {
      dados: { numero: String(pdv == null ? '' : pdv), serie: it.serie || '', modelo: it.modelo || '', problema: outro ? det : (it.defeito || ''),
        estado: it.uf || '', cidade: it.municipio || '', bairro: it.bairro || '', endereco: it.endereco || '', cep: it.cep || '',
        responsavel: it.responsavel || '', contato: fone_(it.telefone), protocolo: '',
        obs: (!outro && det ? det.replace(/\.$/, '') + '. ' : '') + 'Informado pela igreja na Coleta de máquinas (protocolo ' + it.protocolo + ', ' + quando + ').' },
      foraDoParque: mesmas.length === 0, precisaCategoria: outro
    };
  }
  /**
   * Máquina fora do parque: o que sugerir. Se o PDV informado é de uma máquina em uso da MESMA igreja, parece troca feita pelo
   * fornecedor → substituição (aquela máquina saiu). Senão → cadastro. Só sugere; quem grava são as rotas de sempre do ERP.
   */
  function atalhoParque_(it, parque) {
    const kp = function (x) { return String(x == null ? '' : x).replace(/\D/g, '').replace(/^0+/, ''); }, pdv = kp(it.pdv);
    const ig = String(it.igrejaId == null ? '' : it.igrejaId);
    const ks = function (x) { return String(x == null ? '' : x).toUpperCase().replace(/[^A-Z0-9]/g, ''); }, s = ks(it.serie);
    const ant = pdv ? (parque || []).filter(function (m) { return SvcMaquinas.emUso(m) && kp(m.pdv) === pdv && String(m.igrejaId == null ? '' : m.igrejaId) === ig &&
      (!s || ks(m.serie) !== s); })[0] : null;   // nunca a própria máquina
    if (ant) return { tipo: 'substituicao', antiga: { id: ant.id, serie: ant.serie, pdv: ant.pdv, modelo: ant.modelo || '', igrejaId: ant.igrejaId } };
    return { tipo: 'cadastro', igrejaId: it.igrejaId };
  }
  function exigirAbrir_() { Auth.exigir('coleta.acompanhar'); Auth.exigir('solicitacoes.incluir'); }
  /** Defeito pendente lido agora (sem trava: a pendência é conferida de novo ao marcar). */
  function pendenteAgora_(chave) {
    if (!noErp_()) throw erro_('O acompanhamento da Coleta ainda não foi trazido para o ERP. Enquanto isso, use o painel da Coleta (fale com a Controladoria).');
    const pe = pendente_(Db.ler(ERP.ARQ.coletaAcomp).registros || [], { envios: envios_().regs, parque: Db.ler(ERP.ARQ.maquinas).registros || [] }, chave);
    if (pe.aberto) throw erro_('Esta máquina já foi marcada por ' + pe.aberto.marcacao.por + ' às ' + hhmm_(pe.aberto.marcacao.em) + '.');
    if (!pe.item) throw erro_('Esta máquina não está mais pendente. Recarregue a página.');
    return pe.item;
  }

  /** Dados para a tela de conferência. Nada é gravado. */
  function previaSolicitacao(p) {
    exigirAbrir_();
    const it = pendenteAgora_(linha_(p.chave, 80)), parque = Db.ler(ERP.ARQ.maquinas).registros || [];
    const ds = dadosSolicitacao_(it, parque);
    let atalho = null, modelos = [];
    if (ds.foraDoParque) {
      const a = atalhoParque_(it, parque);
      if (Auth.pode(a.tipo === 'substituicao' ? 'trocas.incluir' : 'parque.incluir')) {
        atalho = Object.assign(a, { serie: it.serie || '', pdv: String(it.pdv == null ? '' : it.pdv), dataSubstituicao: String(it.recebidoEm || '').slice(0, 10),
          obs: 'Informado pela igreja na Coleta de máquinas (protocolo ' + it.protocolo + ').' });
        try { modelos = Db.ler(ERP.ARQ.listas).maquina_modelos || []; } catch (e) { modelos = []; }
      }
    }
    return Object.assign(ds, { atalho: atalho, modelos: modelos, igreja: it.igreja, igrejaId: it.igrejaId, defeitoInformado: it.defeito, detalheInformado: it.defeitoDetalhe || '',
      problemasGrupos: SvcSolicitacoes.listas().solicitacao_problemas_grupos });
  }

  /**
   * Grava a solicitação com o que a pessoa conferiu (pelo salvar() de sempre do ERP, com todas as validações e avisos) e
   * marca a máquina como aberta com o nº da solicitação. Se já houver solicitação aberta para a série, devolve
   * precisaConfirmar (como a tela de Solicitações faz) sem gravar nada.
   */
  function abrirSolicitacao(p) {
    exigirAbrir_();
    const chave = linha_(p.chave, 80);
    pendenteAgora_(chave);
    const d = p.dados || {}, dados = { confirmarDuplicada: p.confirmarDuplicada === true };
    ['numero', 'serie', 'modelo', 'problema', 'estado', 'cidade', 'bairro', 'endereco', 'cep', 'responsavel', 'contato', 'protocolo', 'obs', 'categoriaProblema']
      .forEach(function (c) { if (d[c] != null) dados[c] = String(d[c]); });
    const r = SvcSolicitacoes.salvar(dados);
    if (!r.salvo) return { salvo: false, precisaConfirmar: !!r.precisaConfirmar, avisos: r.avisos || [] };
    const sol = r.registro.id;
    try {
      marcarAberta({ chave: chave, protocoloErp: sol });
      return { salvo: true, solicitacao: sol, marcada: true, avisos: r.avisos || [] };
    } catch (e) {   // a solicitação já foi gravada: avisa em vez de esconder
      return { salvo: true, solicitacao: sol, marcada: false, avisos: r.avisos || [], erroMarcacao: e.message };
    }
  }

  return { visao: visao, registrarCopia: registrarCopia, marcarAberta: marcarAberta, desfazerMarcacao: desfazerMarcacao,
    previaSolicitacao: previaSolicitacao, abrirSolicitacao: abrirSolicitacao, editarInformado: editarInformado, excluirInformado: excluirInformado,
    _acompPainel: acompPainel_, _dadosSolicitacao: dadosSolicitacao_, _atalhoParque: atalhoParque_ };
})();

/**
 * Migração única (fase 2): copia o acompanhamento.json do painel separado para maquinas/coleta_acompanhamento.json.
 * Rodar pelo editor, como Administrador: primeiro simularMigracaoColeta (não grava), depois migrarAcompanhamentoColeta.
 * ANTES, deixe o painel separado só com o aviso "A Coleta mudou para o ERP" (propriedade COLETA_NO_ERP_URL no projeto
 * do painel), para ninguém marcar lá no meio da migração. O arquivo do painel não é alterado (fica como histórico).
 * O registro de execução mostra só contagens (sem e-mails nem dados das igrejas).
 */
const MigracaoColeta = (function () {
  function executar(simular) {
    Auth.exigirAdmin();
    // Um arquivo com rev 0 e sem registros é de uma migração que parou entre criar e gravar: pode rodar de novo.
    const jaMigrado = function () {
      if (!Db.existe(ERP.ARQ.coletaAcomp)) return false;
      const o = Db.ler(ERP.ARQ.coletaAcomp);
      return Number(o._meta.rev || 0) > 0 || (o.registros || []).length > 0;
    };
    const msg = 'O acompanhamento já foi migrado: ' + ERP.ARQ.coletaAcomp + ' existe.';
    if (jaMigrado()) throw new Error(msg);
    const regs = SvcColeta._acompPainel().filter(function (a) { return a && a.id && a.tipo && a.chave; });
    const res = { simulacao: !!simular, registros: regs.length,
      abertasAtivas: regs.filter(function (a) { return a.tipo === 'aberta' && a.ativo !== false; }).length,
      copias: regs.filter(function (a) { return a.tipo === 'copia'; }).length };
    if (simular) return res;
    Db.comLock(function () {
      if (jaMigrado()) throw new Error(msg);   // outra execução pode ter gravado enquanto esta lia o painel
      Db.garantir(ERP.ARQ.coletaAcomp, 'coleta_acompanhamento', { origem: 'acompanhamento.json do painel da Coleta', migradoEm: Util.agoraIso() });
      const o = Db.ler(ERP.ARQ.coletaAcomp);
      o._meta.origem = o._meta.origem || 'acompanhamento.json do painel da Coleta'; o._meta.migradoEm = Util.agoraIso();
      o.registros = JSON.parse(JSON.stringify(regs));
      Db.gravar(ERP.ARQ.coletaAcomp, o, o._meta.rev);
    });
    return res;
  }
  return { executar: executar };
})();
function simularMigracaoColeta() { const r = MigracaoColeta.executar(true); console.log(JSON.stringify(r)); return r; }
function migrarAcompanhamentoColeta() { const r = MigracaoColeta.executar(false); console.log(JSON.stringify(r)); return r; }
