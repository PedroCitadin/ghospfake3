// Utilitários de layout compartilhados pelos PDFs (cabeçalho, rodapé,
// seções, grade de campos, tabelas com quebra de página automática).
const path = require('path');
const fs = require('fs');

const LOGO = path.join(__dirname, '..', 'public', 'logo.png');
const COR = {
  primaria: '#1a6e74',
  clara: '#e6f4f4',
  texto: '#1f2933',
  suave: '#5f6b76',
  linha: '#c9d3d9',
  zebra: '#f5f8fa',
  alerta: '#b42318',
  alertaFundo: '#fdecea',
};

// Normaliza texto para as fontes padrão do PDF (WinAnsi): troca TAB,
// remove caracteres invisíveis/não suportados e espaços nas pontas.
function texto(v) {
  if (v === null || v === undefined) return '';
  return String(v)
    .replace(/\r\n?/g, '\n')
    .replace(/[\t ]+/g, ' ')
    .replace(/[​-‍﻿]/g, '')
    .replace(/[→➡]/g, '->')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/[^\n -ÿ–—‘’“”•…€]/g, '')
    .replace(/ {2,}/g, ' ')
    .trim();
}

function largura(doc) {
  return doc.page.width - doc.page.margins.left - doc.page.margins.right;
}

function limiteInferior(doc) {
  return doc.page.height - doc.page.margins.bottom;
}

function garantirEspaco(doc, altura) {
  if (doc.y + altura > limiteInferior(doc)) doc.addPage();
}

/**
 * Configura cabeçalho em todas as páginas. `titulo` e `subtitulo` são textos.
 * Deve ser chamado logo após criar o documento (com bufferPages: true).
 */
function configurarCabecalho(doc, titulo, subtitulo) {
  const desenhar = () => {
    const x = doc.page.margins.left;
    const w = largura(doc);
    const top = 22;
    if (fs.existsSync(LOGO)) {
      try {
        doc.image(LOGO, x, top, { height: 30 });
      } catch (e) {
        /* segue sem logo */
      }
    }
    doc.font('Helvetica-Bold').fontSize(13).fillColor(COR.primaria)
      .text(texto(titulo), x, top + 2, { width: w, align: 'right' });
    if (subtitulo) {
      doc.font('Helvetica').fontSize(8.5).fillColor(COR.suave)
        .text(texto(subtitulo), x, top + 19, { width: w, align: 'right' });
    }
    doc.moveTo(x, top + 38).lineTo(x + w, top + 38).lineWidth(1).strokeColor(COR.primaria).stroke();
    doc.x = x;
    doc.y = top + 48;
    doc.font('Helvetica').fontSize(9).fillColor(COR.texto);
  };
  desenhar();
  doc.on('pageAdded', desenhar);
}

/** Numeração "Página X de Y" + data de geração (chamar antes de doc.end()) */
function finalizarRodape(doc, textoEsquerda) {
  const range = doc.bufferedPageRange();
  const geradoEm = new Date().toLocaleString('pt-BR');
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const margemOriginal = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    const y = doc.page.height - 28;
    const x = doc.page.margins.left;
    const w = largura(doc);
    doc.moveTo(x, y - 6).lineTo(x + w, y - 6).lineWidth(0.5).strokeColor(COR.linha).stroke();
    doc.font('Helvetica').fontSize(7.5).fillColor(COR.suave);
    doc.text(`${textoEsquerda ? texto(textoEsquerda) + '  •  ' : ''}Gerado em ${geradoEm}`, x, y, {
      width: w * 0.75,
      lineBreak: false,
    });
    doc.text(`Página ${i - range.start + 1} de ${range.count}`, x, y, { width: w, align: 'right', lineBreak: false });
    doc.page.margins.bottom = margemOriginal;
  }
}

/** Título de seção com faixa colorida */
function secao(doc, titulo, contador) {
  garantirEspaco(doc, 50);
  doc.moveDown(0.6);
  const x = doc.page.margins.left;
  const y = doc.y;
  const w = largura(doc);
  doc.rect(x, y, w, 18).fill(COR.clara);
  doc.rect(x, y, 3, 18).fill(COR.primaria);
  doc.font('Helvetica-Bold').fontSize(10).fillColor(COR.primaria)
    .text(titulo.toUpperCase() + (contador !== undefined ? `  (${contador})` : ''), x + 9, y + 5, {
      width: w - 12,
      lineBreak: false,
    });
  doc.x = x;
  doc.y = y + 24;
  doc.font('Helvetica').fontSize(9).fillColor(COR.texto);
}

function vazio(doc, mensagem) {
  doc.font('Helvetica-Oblique').fontSize(9).fillColor(COR.suave)
    .text(mensagem, doc.page.margins.left, doc.y);
  doc.font('Helvetica').fillColor(COR.texto);
}

/**
 * Grade de pares rótulo/valor em N colunas.
 * campos: [[rotulo, valor, {span: 2, negrito, cor}]...] — valores vazios são ignorados.
 */
function grade(doc, campos, colunas = 2) {
  const x0 = doc.page.margins.left;
  const w = largura(doc);
  const gap = 12;
  const wCol = (w - gap * (colunas - 1)) / colunas;
  const itens = campos.filter(([, v]) => texto(v) !== '');

  let col = 0;
  let linhaY = doc.y;
  let alturaLinha = 0;

  itens.forEach(([rotulo, valor, opts = {}]) => {
    const span = Math.min(opts.span || 1, colunas);
    if (col + span > colunas) {
      linhaY += alturaLinha + 4;
      col = 0;
      alturaLinha = 0;
    }
    const wCampo = wCol * span + gap * (span - 1);
    const valorTexto = texto(valor);
    doc.font('Helvetica').fontSize(9);
    const h = 10 + doc.heightOfString(valorTexto, { width: wCampo });
    if (linhaY + h > limiteInferior(doc)) {
      doc.addPage();
      linhaY = doc.y;
    }
    const x = x0 + col * (wCol + gap);
    doc.font('Helvetica-Bold').fontSize(7).fillColor(COR.suave).text(rotulo.toUpperCase(), x, linhaY, {
      width: wCampo,
      lineBreak: false,
    });
    doc.font(opts.negrito ? 'Helvetica-Bold' : 'Helvetica').fontSize(9)
      .fillColor(opts.cor || COR.texto)
      .text(valorTexto, x, linhaY + 9, { width: wCampo });
    alturaLinha = Math.max(alturaLinha, h);
    col += span;
    if (col >= colunas) {
      linhaY += alturaLinha + 4;
      col = 0;
      alturaLinha = 0;
    }
  });
  doc.x = x0;
  doc.y = linhaY + (col > 0 ? alturaLinha + 4 : 0);
  doc.fillColor(COR.texto);
}

/** Caixa de destaque (ex.: alergias) */
function alerta(doc, titulo, conteudo) {
  const corpo = texto(conteudo);
  const x = doc.page.margins.left;
  const w = largura(doc);
  doc.font('Helvetica').fontSize(9);
  const h = doc.heightOfString(corpo, { width: w - 16 }) + 22;
  garantirEspaco(doc, h + 4);
  const y = doc.y;
  doc.rect(x, y, w, h).fill(COR.alertaFundo);
  doc.rect(x, y, 3, h).fill(COR.alerta);
  doc.font('Helvetica-Bold').fontSize(8).fillColor(COR.alerta).text(titulo.toUpperCase(), x + 9, y + 5);
  doc.font('Helvetica').fontSize(9).fillColor(COR.texto).text(corpo, x + 9, y + 15, { width: w - 16 });
  doc.x = x;
  doc.y = y + h + 6;
}

/** Subtítulo dentro de uma seção (ex.: "Prescrição 123 — 01/01/2024") */
function subtitulo(doc, titulo, complemento) {
  garantirEspaco(doc, 30);
  doc.moveDown(0.3);
  const x = doc.page.margins.left;
  const comp = texto(complemento);
  doc.font('Helvetica-Bold').fontSize(9.5).fillColor(COR.primaria).text(texto(titulo), x, doc.y, {
    continued: Boolean(comp),
  });
  if (comp) doc.font('Helvetica').fillColor(COR.suave).text(`   ${comp}`);
  doc.font('Helvetica').fontSize(9).fillColor(COR.texto);
  doc.moveDown(0.15);
}

/**
 * Tabela com cabeçalho repetido em cada página.
 * colunas: [{ titulo, largura (proporção), alinhamento }]
 * linhas: arrays de valores
 */
function tabela(doc, colunas, linhas, { fonte = 8 } = {}) {
  const x0 = doc.page.margins.left;
  const w = largura(doc);
  const total = colunas.reduce((s, c) => s + (c.largura || 1), 0);
  const larguras = colunas.map((c) => ((c.largura || 1) / total) * w);
  const pad = 3;

  const desenharCabecalho = () => {
    doc.font('Helvetica-Bold').fontSize(fonte);
    const h = Math.max(...colunas.map((c, i) => doc.heightOfString(c.titulo, { width: larguras[i] - pad * 2 }))) + pad * 2;
    const y = doc.y;
    doc.rect(x0, y, w, h).fill(COR.primaria);
    let x = x0;
    colunas.forEach((c, i) => {
      doc.fillColor('#ffffff').text(c.titulo, x + pad, y + pad, {
        width: larguras[i] - pad * 2,
        align: c.alinhamento || 'left',
      });
      x += larguras[i];
    });
    doc.y = y + h;
  };

  garantirEspaco(doc, 40);
  desenharCabecalho();

  linhas.forEach((linha, idx) => {
    doc.font('Helvetica').fontSize(fonte);
    const textos = linha.map(texto);
    const h = Math.max(...textos.map((t, i) => doc.heightOfString(t || ' ', { width: larguras[i] - pad * 2 }))) + pad * 2;
    if (doc.y + h > limiteInferior(doc)) {
      doc.addPage();
      desenharCabecalho();
      doc.font('Helvetica').fontSize(fonte);
    }
    const y = doc.y;
    if (idx % 2 === 1) doc.rect(x0, y, w, h).fill(COR.zebra);
    let x = x0;
    textos.forEach((t, i) => {
      doc.fillColor(COR.texto).text(t, x + pad, y + pad, {
        width: larguras[i] - pad * 2,
        align: colunas[i].alinhamento || 'left',
      });
      x += larguras[i];
    });
    doc.moveTo(x0, y + h).lineTo(x0 + w, y + h).lineWidth(0.3).strokeColor(COR.linha).stroke();
    doc.y = y + h;
  });
  doc.x = x0;
  doc.moveDown(0.3);
}

/** Linha separadora fina */
function separador(doc) {
  garantirEspaco(doc, 12);
  const x = doc.page.margins.left;
  doc.moveDown(0.3);
  doc.moveTo(x, doc.y).lineTo(x + largura(doc), doc.y).lineWidth(0.4).strokeColor(COR.linha).stroke();
  doc.moveDown(0.4);
}

module.exports = {
  COR,
  texto,
  largura,
  garantirEspaco,
  configurarCabecalho,
  finalizarRodape,
  secao,
  vazio,
  grade,
  alerta,
  subtitulo,
  tabela,
  separador,
};
