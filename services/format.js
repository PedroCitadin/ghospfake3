// Formatação de datas/valores para os PDFs.
// O banco devolve datas como texto (ver config/database.js), então a
// formatação é feita por string, sem conversão de fuso.

function formataData(valor) {
  if (!valor) return '';
  const m = String(valor).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const d = new Date(valor);
  return Number.isNaN(d.getTime()) ? String(valor) : d.toLocaleDateString('pt-BR');
}

function formataHora(valor) {
  if (!valor) return '';
  const m = String(valor).match(/(\d{2}):(\d{2})/);
  return m ? `${m[1]}:${m[2]}` : String(valor);
}

function formataDataHora(valor) {
  if (!valor) return '';
  const m = String(valor).match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}`;
  return formataData(valor);
}

function dataEHora(data, hora) {
  if (!data) return '';
  const h = formataHora(hora);
  return h ? `${formataData(data)} ${h}` : formataData(data);
}

function formataCpf(cpf) {
  const d = String(cpf || '').replace(/\D/g, '');
  if (d.length !== 11) return cpf || '';
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

function formataNumero(valor) {
  if (valor === null || valor === undefined || valor === '') return '';
  const n = Number(valor);
  if (Number.isNaN(n)) return String(valor);
  return n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
}

module.exports = {
  formataData,
  formataHora,
  formataDataHora,
  dataEHora,
  formataCpf,
  formataNumero,
};
