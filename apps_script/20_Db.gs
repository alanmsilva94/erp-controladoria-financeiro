/**
 * 20_Db.gs — repositório JSON no Google Drive.
 *
 * Cada coleção é um arquivo { _meta: {colecao, schema, rev, atualizadoEm, atualizadoPor, total, ...}, registros: [...] }.
 *
 * Garantias:
 *  - Escrita sempre dentro de LockService (uma gravação por vez no projeto todo).
 *  - Controle otimista: quem grava informa a 'rev' que leu; se o arquivo mudou nesse meio-tempo,
 *    a gravação é recusada (ErroConflito) em vez de sobrescrever o trabalho de outra pessoa.
 *  - Leitura com cache (CacheService), invalidado pela data de modificação do arquivo.
 *  - Leitura rápida (desde a V13.6): para os arquivos que só o ERP grava, a versão atual de cada arquivo
 *    fica registrada no cache ('erp:v:<caminho>'). Com ela, a leitura sai direto do cache, sem nenhuma
 *    consulta ao Drive. O registro é trocado a cada Db.gravar() (que já deixa o conteúdo novo no cache)
 *    e apagado no botão "Atualizar dados" e em Db.esquecer(). Ficam de fora (sempre conferidos no Drive)
 *    os arquivos que chegam por upload (ERP.ARQ_EXTERNOS) e a igrejas.json (grande, lida sem cache).
 *    Edição manual de um JSON direto no Drive só aparece depois de "Atualizar dados" (ou em até 6 h).
 *  - Histórico de versões: o próprio Google Drive guarda as versões anteriores de cada arquivo
 *    (botão direito no arquivo > Gerenciar versões / Histórico de versões).
 */

function ErroConflito(msg) { const e = new Error(msg); e.name = 'ErroConflito'; return e; }
function ErroValidacao(lista) { const e = new Error(lista.join(' ')); e.name = 'ErroValidacao'; e.erros = lista; return e; }

const Db = (function () {

  function raiz_() {
    const id = PropertiesService.getScriptProperties().getProperty('PASTA_DADOS_ID');
    if (!id) throw new Error('Configure a propriedade PASTA_DADOS_ID (Configurações do projeto > Propriedades do script).');
    return DriveApp.getFolderById(id);
  }

  /** Subpasta pelo caminho 'a/b'; cria se 'criar' for true. */
  function pasta_(caminho, criar) {
    let p = raiz_();
    String(caminho || '').split('/').filter(String).forEach(function (nome) {
      const it = p.getFoldersByName(nome);
      if (it.hasNext()) p = it.next();
      else if (criar) p = p.createFolder(nome);
      else throw new Error('Pasta de dados não encontrada: ' + caminho);
    });
    return p;
  }

  /** Arquivo pelo caminho relativo. Se houver nomes repetidos (upload duplicado), usa o mais recente.
   *  O ID de cada arquivo fica guardado no cache: as próximas leituras fazem 1 chamada ao Drive em vez de 3-4. */
  const memoIds_ = {};
  function arquivo_(rel, opcional) {
    const chaveId = 'erp:id:' + rel;
    let id = memoIds_[rel];
    if (!id) { try { id = CacheService.getScriptCache().get(chaveId); } catch (e) { id = null; } }
    if (id) {
      try { const f = DriveApp.getFileById(id); if (!f.isTrashed() && f.getName() === rel.split('/').pop()) { memoIds_[rel] = id; return f; } } catch (e) { /* removido ou renomeado: procura de novo */ }
    }
    const f = buscarArquivo_(rel, opcional);
    if (f) { memoIds_[rel] = f.getId(); try { CacheService.getScriptCache().put(chaveId, f.getId(), ERP.CACHE_TTL); } catch (e) {} }
    return f;
  }

  function buscarArquivo_(rel, opcional) {
    const partes = rel.split('/');
    const nome = partes.pop();
    const it = pasta_(partes.join('/'), false).getFilesByName(nome);
    let melhor = null;
    while (it.hasNext()) {
      const f = it.next();
      if (!melhor || f.getLastUpdated().getTime() > melhor.getLastUpdated().getTime()) melhor = f;
    }
    if (!melhor && !opcional) throw new Error('Arquivo de dados não encontrado: ' + rel);
    return melhor;
  }

  /* ------------------------------ cache ------------------------------ */
  function cacheLer_(chave) {
    try {
      const c = CacheService.getScriptCache();
      const n = parseInt(c.get(chave + ':n'), 10);
      if (!n) return null;
      const ks = []; for (let i = 0; i < n; i++) ks.push(chave + ':' + i);
      const got = c.getAll(ks);
      let t = '';
      for (let i = 0; i < n; i++) { if (got[ks[i]] == null) return null; t += got[ks[i]]; }
      return t;
    } catch (e) { return null; }
  }
  function cacheGravar_(chave, texto) {
    try {
      const tudo = {}; let n = 0;
      for (let i = 0; i < texto.length; i += ERP.CACHE_PEDACO) tudo[chave + ':' + (n++)] = texto.substring(i, i + ERP.CACHE_PEDACO);
      tudo[chave + ':n'] = String(n);
      CacheService.getScriptCache().putAll(tudo, ERP.CACHE_TTL);
    } catch (e) { /* sem cache: segue normal */ }
  }

  /* ------------------------- leitura rápida ------------------------- */
  let dentroLock_ = false;   // true enquanto esta execução está dentro de comLock()
  function atalho_(rel) {
    return rel !== ERP.ARQ.igrejas && (ERP.ARQ_EXTERNOS || []).indexOf(rel) < 0;
  }
  function chaveVer_(rel) { return 'erp:v:' + rel; }
  function versaoCache_(rel) { try { return CacheService.getScriptCache().get(chaveVer_(rel)); } catch (e) { return null; } }
  function esquecerVersao_(rel) { try { CacheService.getScriptCache().remove(chaveVer_(rel)); } catch (e) {} }
  function marcarVersao_(rel, tok) { try { CacheService.getScriptCache().put(chaveVer_(rel), tok, ERP.CACHE_TTL); } catch (e) {} }

  /** Depois de uma leitura feita no Drive, registra a versão lida, mas só se nenhuma gravação aconteceu
   *  nesse meio-tempo: com o lock na mão, confere de novo a data do arquivo no Drive. Se alguém estiver
   *  gravando (lock ocupado), não registra; a próxima leitura tenta de novo. */
  function registrarVersao_(rel, id, tok) {
    if (!atalho_(rel)) return;
    const confere = function () {
      if (id + ':' + DriveApp.getFileById(id).getLastUpdated().getTime() === tok) marcarVersao_(rel, tok);
    };
    try {
      if (dentroLock_) { confere(); return; }
      const lock = LockService.getScriptLock();
      if (!lock.tryLock(0)) return;
      try { confere(); } finally { lock.releaseLock(); }
    } catch (e) { /* sem registro: a próxima leitura confere no Drive */ }
  }

  /** Lê uma coleção. Devolve o objeto inteiro ({_meta, registros}). opcoes.semCache: lê direto do Drive sem guardar no cache. */
  function ler(rel, opcoes) {
    if (opcoes && opcoes.semCache) return lerDrive_(arquivo_(rel), rel);   // arquivos grandes (igrejas.json)
    if (atalho_(rel)) {                                                    // leitura rápida: nenhuma chamada ao Drive
      const tok = versaoCache_(rel);
      if (tok) {
        const t = cacheLer_('erp:' + tok);
        if (t != null) {
          try { return JSON.parse(t); }
          catch (e) { cacheApagar_('erp:' + tok); esquecerVersao_(rel); console.warn('Cache inválido descartado: ' + rel); }
        }
      }
    }
    const f = arquivo_(rel);
    const tok = f.getId() + ':' + f.getLastUpdated().getTime();
    const chave = 'erp:' + tok;
    const texto = cacheLer_(chave);
    if (texto != null) {
      try { const o = JSON.parse(texto); registrarVersao_(rel, f.getId(), tok); return o; }
      catch (e) { cacheApagar_(chave); console.warn('Cache inválido descartado: ' + rel); }   // nunca deixar um cache ruim travar a tela
    }
    const obj = lerDrive_(f, rel);
    cacheGravar_(chave, JSON.stringify(obj));   // só vai para o cache o que já foi validado
    registrarVersao_(rel, f.getId(), tok);
    return obj;
  }

  /** Lê do Drive e valida. Se vier vazio/cortado (leitura no meio de uma gravação), espera e tenta de novo. */
  function lerDrive_(f, rel) {
    let ult = null;
    for (let i = 0; i < 4; i++) {
      if (i) Utilities.sleep(700 * i);
      const t = f.getBlob().getDataAsString('UTF-8');
      try { return JSON.parse(t); }
      catch (e) { ult = e; console.warn('Leitura incompleta de ' + rel + ' (' + t.length + ' caracteres), tentativa ' + (i + 1)); }
    }
    throw new Error('Não foi possível ler ' + rel + ' do Drive (arquivo incompleto ou inválido: ' + (ult && ult.message) + '). Tente de novo em alguns segundos.');
  }
  function cacheApagar_(chave) {
    try {
      const c = CacheService.getScriptCache(), n = parseInt(c.get(chave + ':n'), 10) || 0, ks = [chave + ':n'];
      for (let i = 0; i < n; i++) ks.push(chave + ':' + i);
      c.removeAll(ks);
    } catch (e) {}
  }

  /** Executa fn() com o lock do script. */
  function comLock(fn) {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(ERP.LOCK_MS)) throw new Error('O sistema está ocupado gravando outra alteração. Tente de novo em alguns segundos.');
    dentroLock_ = true;
    try { return fn(); } finally { dentroLock_ = false; lock.releaseLock(); }
  }

  /**
   * Grava a coleção inteira. CHAMAR SEMPRE DENTRO DE comLock().
   * @param rel        caminho da coleção
   * @param obj        objeto {_meta, registros}
   * @param revLida    rev que o chamador leu (controle otimista)
   */
  function gravar(rel, obj, revLida) {
    const f = arquivo_(rel);
    const atual = lerDrive_(f, rel);   // sem cache: sempre o conteúdo real (com nova tentativa se vier incompleto)
    if (revLida != null && Number(atual._meta.rev) !== Number(revLida)) {
      esquecerVersao_(rel);   // a próxima leitura confere no Drive (nunca prender alguém num cache velho)
      throw ErroConflito('Os dados foram alterados por outra pessoa enquanto você editava. Recarregue e tente de novo.');
    }
    obj._meta = Object.assign({}, atual._meta, obj._meta, {
      rev: Number(atual._meta.rev || 0) + 1,
      atualizadoEm: Util.agoraIso(),
      atualizadoPor: Auth.email(),
      total: (obj.registros || []).length
    });
    const texto = JSON.stringify(obj);
    f.setContent(texto);
    if (atalho_(rel)) {   // o conteúdo novo já vai para o cache: a próxima leitura não precisa ir ao Drive
      const tok = f.getId() + ':g' + obj._meta.rev + '-' + Date.now();
      cacheGravar_('erp:' + tok, texto);
      marcarVersao_(rel, tok);
    }
    if (rel === ERP.ARQ.usuarios || rel === ERP.ARQ.perfis) Auth.esquecer();   // acesso muda na hora para todos
    return obj._meta;
  }

  /** Nomes dos arquivos de uma subpasta (ex.: 'extratos'). A lista fica no cache (refeita em garantir() e
   *  no botão "Atualizar dados"); semCache = true lê direto do Drive. */
  function chaveLista_(pastaRel) { return 'erp:lista:' + pastaRel; }
  function listar(pastaRel, semCache) {
    if (!semCache) { try { const t = CacheService.getScriptCache().get(chaveLista_(pastaRel)); if (t) return JSON.parse(t); } catch (e) {} }
    let p; try { p = pasta_(pastaRel, false); } catch (e) { return []; }
    const it = p.getFiles(), nomes = [];
    while (it.hasNext()) { const f = it.next(); if (!f.isTrashed()) nomes.push(f.getName()); }
    try { CacheService.getScriptCache().put(chaveLista_(pastaRel), JSON.stringify(nomes), ERP.CACHE_TTL); } catch (e) {}
    return nomes;
  }

  /** true se a coleção já existe no Drive (sem ir ao Drive quando a versão está registrada no cache). */
  function existe(rel) { return (atalho_(rel) && !!versaoCache_(rel)) || !!arquivo_(rel, true); }

  /** Cria uma coleção vazia se ela ainda não existir (ex.: extratos de um ano novo). CHAMAR DENTRO DE comLock(). */
  function garantir(rel, colecao, metaExtra) {
    if (existe(rel)) return;
    const partes = rel.split('/'); const nome = partes.pop();
    const meta = Object.assign({ colecao: colecao, schema: 1, rev: 0, atualizadoEm: Util.agoraIso(),
      atualizadoPor: Auth.email(), total: 0 }, metaExtra || {});
    const pastaRel = partes.join('/');
    pasta_(pastaRel, true).createFile(nome, JSON.stringify({ _meta: meta, registros: [] }), 'application/json');
    esquecer(rel);
    try { CacheService.getScriptCache().remove(chaveLista_(pastaRel)); } catch (e) {}
  }

  /**
   * Botão "Atualizar": esquece os IDs e o conteúdo guardados no cache, para ler de novo o que está no Drive.
   * Para os arquivos que chegam por upload manual (maquinas.json), se houver mais de uma cópia com o
   * mesmo nome, fica a mais recente e as antigas vão para a lixeira do Drive (recuperáveis por 30 dias).
   */
  function recarregar() {
    const cache = CacheService.getScriptCache();
    Auth.esquecer();
    const pastas = {};
    Object.keys(ERP.ARQ).forEach(function (k) { esquecer(ERP.ARQ[k]); pastas[ERP.ARQ[k].split('/')[0]] = 1; });
    listar('extratos', true).forEach(function (n) { esquecer('extratos/' + n); });
    Object.keys(pastas).forEach(function (p) { try { cache.remove(chaveLista_(p)); } catch (e) {} });
    const limpos = [];
    (ERP.ARQ_EXTERNOS || []).forEach(function (rel) {
      const partes = rel.split('/'), nome = partes.pop();
      let p; try { p = pasta_(partes.join('/'), false); } catch (e) { return; }
      const it = p.getFilesByName(nome), lista = [];
      while (it.hasNext()) { const f = it.next(); if (!f.isTrashed()) lista.push(f); }
      lista.sort(function (a, b) { return b.getLastUpdated().getTime() - a.getLastUpdated().getTime(); });
      lista.slice(1).forEach(function (f) { f.setTrashed(true); limpos.push(rel); });
    });
    return { copiasAntigasNaLixeira: limpos.length };
  }

  /** 'idDoArquivo:dataDeModificação' — muda sempre que o arquivo é substituído (chave de cache de consultas). */
  function versao(rel) { const f = arquivo_(rel); return f.getId() + ':' + f.getLastUpdated().getTime(); }

  /** Data da última alteração de um arquivo (para mostrar "base atualizada em"). */
  function modificadoEm(rel) {
    const f = arquivo_(rel, true);
    return f ? Utilities.formatDate(f.getLastUpdated(), ERP.FUSO, "yyyy-MM-dd'T'HH:mm:ssXXX") : null;
  }

  /** Esquece o ID guardado de um arquivo (depois de renomear, mandar para a lixeira ou trocar o arquivo). */
  function esquecer(rel) { delete memoIds_[rel]; try { CacheService.getScriptCache().removeAll(['erp:id:' + rel, chaveVer_(rel)]); } catch (e) {} }

  return { arquivo: arquivo_, pasta: pasta_, esquecer: esquecer, ler: ler, gravar: gravar, comLock: comLock, existe: existe, garantir: garantir, listar: listar, recarregar: recarregar, modificadoEm: modificadoEm, versao: versao };
})();
