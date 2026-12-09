/**
 * 05_Util.gs — utilidades do servidor. Mesmas regras de conversor/normalizacao.py
 * e do antigo Gestão_Maquinas/js/model/Util.js (manter as três iguais).
 */
const Util = (function () {
  function texto(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (typeof v === 'number') { if (!isFinite(v)) return ''; return Number.isInteger(v) ? v.toFixed(0) : String(v); }
    return String(v).replace(/ /g, ' ').trim();
  }
  function semAcento(v) { return texto(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
  function chaveCabecalho(v) { return texto(v).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
  function chaveSerie(v) { return texto(v).toUpperCase().replace(/\s+/g, ''); }
  function id(v) {
    const t = texto(v);
    if (t === '') return null;
    if (/^\d+$/.test(t)) return parseInt(t, 10);
    if (/^\d+\.0+$/.test(t)) return parseInt(t, 10);
    return t;
  }
  function ehVazio(v) { const t = texto(v); return t === '' || t === '-' || /^[-\s0]*-[-\s]*$/.test(t); }
  function cepValido(v) { return /^\d{5}-\d{3}$/.test(texto(v)); }
  function formatarCep(v) {
    if (ehVazio(v)) return '';
    let d = texto(v).replace(/\D/g, '');
    if (typeof v === 'number' && d.length >= 7 && d.length < 8) d = ('00000000' + d).slice(-8);
    return d.length === 8 ? d.slice(0, 5) + '-' + d.slice(5) : texto(v);
  }
  function formatarTelefone(v) {
    if (ehVazio(v)) return '';
    const t = texto(v); let d = t.replace(/\D/g, '');
    if (d.length === 13 && d.indexOf('55') === 0) d = d.slice(2);
    if (d.length === 11) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 7) + '-' + d.slice(7);
    if (d.length === 10) return '(' + d.slice(0, 2) + ') ' + d.slice(2, 6) + '-' + d.slice(6);
    if (d.length < 8) return '';
    return t;
  }
  /** 'NEWLAND SP630 PRO' / 'SP630Pro' / 'SP630 PRO' -> 'SP630 Pro' */
  function modeloPadrao(v) {
    const t = texto(v).toUpperCase().replace(/NEWLAND/g, '').replace(/\s+/g, '');
    if (!t) return '';
    const m = t.match(/^([A-Z]+\d+)(PRO)?$/);
    return m ? m[1] + (m[2] ? ' Pro' : '') : texto(v);
  }
  function numeroOuNull(v) {
    if (v === null || v === undefined || texto(v) === '') return null;
    const n = Number(String(v).replace(',', '.'));
    return isNaN(n) ? null : n;
  }
  function agoraIso() { return Utilities.formatDate(new Date(), ERP.FUSO, "yyyy-MM-dd'T'HH:mm:ssXXX"); }
  function hojeBr() { return Utilities.formatDate(new Date(), ERP.FUSO, 'dd/MM/yyyy'); }
  function hojeIso() { return Utilities.formatDate(new Date(), ERP.FUSO, 'yyyy-MM-dd'); }
  function mesAtual() { return Utilities.formatDate(new Date(), ERP.FUSO, 'yyyy-MM'); }
  function brParaIso(d) {
    const m = texto(d).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    return m ? m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2) : '';
  }
  function copia(o) { return JSON.parse(JSON.stringify(o)); }
  return { texto: texto, semAcento: semAcento, chaveCabecalho: chaveCabecalho, chaveSerie: chaveSerie, id: id, ehVazio: ehVazio,
    cepValido: cepValido, formatarCep: formatarCep, formatarTelefone: formatarTelefone, modeloPadrao: modeloPadrao,
    numeroOuNull: numeroOuNull, agoraIso: agoraIso, hojeBr: hojeBr, hojeIso: hojeIso, mesAtual: mesAtual, brParaIso: brParaIso,
    copia: copia };
})();
