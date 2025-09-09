// prontuarioPdf.js
const PDFDocument = require('pdfkit');
const pool = require('../config/database');

// NOVO: libs para parsear HTML e decodificar entidades
const { parseDocument } = require('htmlparser2');
const { DomUtils } = require('htmlparser2');
const he = require('he');

/** =========================
 *  Utilitários de data/hora
 *  ========================= */
function formataData(dataStr) {
  if (!dataStr) return '';
  const dt = new Date(dataStr);
  return dt.toLocaleDateString('pt-BR');
}

function formataDataHora(dataStr) {
  if (!dataStr) return '';
  const dt = new Date(dataStr);
  return dt.toLocaleString('pt-BR');
}

/** ====================================
 *  Renderer HTML básico para o PDFKit
 *  ==================================== */

/** Seleciona a fonte conforme o estilo atual */
function aplicarFontePorEstilo(doc, estilo) {
  const { bold, italic } = estilo;
  if (bold && italic) {
    doc.font('Helvetica-BoldOblique');
  } else if (bold) {
    doc.font('Helvetica-Bold');
  } else if (italic) {
    doc.font('Helvetica-Oblique');
  } else {
    doc.font('Helvetica');
  }
}

/** Quebra de linha "segura" */
function novaLinha(doc, linhas = 1) {
  for (let i = 0; i < linhas; i++) {
    doc.text('\n');
  }
}

/**
 * Renderiza uma lista (ul/ol) de <li> em PDF.
 * Para <ul> usa •, para <ol> usa 1., 2., ...
 */
function renderLista(doc, nodes, estilo, numerada = false, nivel = 0) {
  let indice = 1;
  nodes.forEach(node => {
    if (node.type === 'tag' && node.name === 'li') {
      const prefixo = numerada ? `${indice}. ` : '• ';
      aplicarFontePorEstilo(doc, estilo);
      const opts = estilo.underline ? { underline: true } : {};

      doc.text(' '.repeat(nivel * 2) + prefixo, { continued: true, ...opts });
      renderHtmlNodes(doc, node.children || [], estilo);
      doc.text('', { continued: false });
      indice++;
    }
  });
  novaLinha(doc, 0.3);
}

/**
 * Renderiza nós HTML (filhos) respeitando estilos inline.
 * Suporte: p, div, br, b/strong, i/em, u, ul/ol/li, texto.
 */
function renderHtmlNodes(doc, nodes, estiloAtual) {
  for (const node of nodes) {
    if (node.type === 'text') {
      const txt = he.decode(node.data || '');
      // Evita escrever apenas nós vazios invisíveis
      if (txt.length === 0) continue;

      aplicarFontePorEstilo(doc, estiloAtual);
      const opts = estiloAtual.underline ? { underline: true } : {};
      doc.text(txt, { continued: true, ...opts });
    } else if (node.type === 'tag') {
      const tag = (node.name || '').toLowerCase();
      const estilo = { ...estiloAtual };

      if (tag === 'br') {
        doc.text('', { continued: false });
        novaLinha(doc, 1);
        continue;
      }

      if (tag === 'p' || tag === 'div') {
        doc.text('', { continued: false });
        renderHtmlNodes(doc, node.children || [], estilo);
        doc.text('', { continued: false });
        novaLinha(doc, 1);
        continue;
      }

      if (tag === 'strong' || tag === 'b') {
        estilo.bold = true;
        renderHtmlNodes(doc, node.children || [], estilo);
        continue;
      }

      if (tag === 'em' || tag === 'i') {
        estilo.italic = true;
        renderHtmlNodes(doc, node.children || [], estilo);
        continue;
      }

      if (tag === 'u') {
        estilo.underline = true;
        renderHtmlNodes(doc, node.children || [], estilo);
        continue;
      }

      if (tag === 'ul') {
        doc.text('', { continued: false });
        renderLista(doc, node.children || [], estilo, false);
        continue;
      }

      if (tag === 'ol') {
        doc.text('', { continued: false });
        renderLista(doc, node.children || [], estilo, true);
        continue;
      }

      // Outras tags (ex.: span): renderiza conteúdo interno
      renderHtmlNodes(doc, node.children || [], estilo);
    }
  }
}

/**
 * Renderiza um fragmento HTML no PDF, com suporte a tags básicas
 */
function renderHtmlToPdf(doc, html, { fontSize = 10 } = {}) {
  const safeHtml = html || '';
  const decoded = he.decode(safeHtml);
  const dom = parseDocument(decoded);
  const rootChildren = DomUtils.getChildren(dom) || [];

  doc.fontSize(fontSize);
  const estiloBase = { bold: false, italic: false, underline: false };
  renderHtmlNodes(doc, rootChildren, estiloBase);

  // Finaliza qualquer "continued"
  doc.text('', { continued: false });
}

/** ============================
 *  Utilitário de bloco seccionado
 *  ============================ */
function desenharBloco(doc, titulo, conteudo) {
  // Espaço antes do bloco
  doc.moveDown(0.5);

  // Guardar posição inicial do bloco
  const startY = doc.y;
  const startX = doc.page.margins.left;
  const boxWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

  // Título do bloco com fundo cinza
  doc.rect(startX, startY - 5, boxWidth, 20).fill('#f0f0f0');

  doc.font('Helvetica-Bold')
    .fontSize(12)
    .fillColor('#333333')
    .text(titulo, startX + 10, startY)
    .moveDown(1);

  // Linha separadora
  doc.strokeColor('#666666')
    .lineWidth(1)
    .moveTo(startX, doc.y)
    .lineTo(startX + boxWidth, doc.y)
    .stroke()
    .moveDown(0.3);

  // Conteúdo
  doc.font('Helvetica')
    .fontSize(10)
    .fillColor('#000000');

  // Força o cursor para a margem esquerda
  doc.x = doc.page.margins.left;

  // Desenhar conteúdo
  conteudo();

  // Espaço após o bloco
  doc.moveDown(0.5);
}

/** ============================
 *  Geração principal do PDF
 *  ============================ */
async function gerarPdf(internId) {
  const doc = new PDFDocument({
    margin: 20,
    size: 'A4',
    info: {
      Title: 'Prontuário Eletrônico',
      Author: 'GHosp',
      Subject: 'Relatório de Atendimento'
    }
  });

  // Cabeçalho
  const desenharCabecalho = () => {
    // Logo
    try {
      doc.image('public/logo.png', doc.page.margins.left, 10, { width: 150 });
    } catch (e) {
      // Se não tiver logo, segue sem quebrar
    }

    // Título
    doc.font('Helvetica-Bold')
      .fontSize(18)
      .fillColor('#333333')
      .text('PRONTUÁRIO ELETRÔNICO', doc.page.width / 2, 30, { align: 'center' });

    // Linha separadora
    doc.strokeColor('#666666')
      .lineWidth(1)
      .moveTo(doc.page.margins.left, 60)
      .lineTo(doc.page.width - doc.page.margins.right, 60)
      .stroke();

    // Ajusta o cursor para começar após o cabeçalho
    doc.y = 70;

    // Reset das configurações de fonte
    doc.font('Helvetica')
      .fontSize(10)
      .fillColor('#000000');
  };

  // Desenha na primeira página e em todas as subsequentes
  desenharCabecalho();
  doc.on('pageAdded', () => desenharCabecalho());

  try {
    // ------------- Consultas -------------
    const { rows: [cabecalho] } = await pool.query(`
      SELECT 
        i.nro_intern,
        p.nome,
        p.data_nasc,
        p.sexo,
        p.cpf,
        p.mae,
        i.data_intern,
        i.int_hora,
        i.data_alta,
        i.alta_hora,
        (SELECT descricao FROM convenio WHERE convenio = i.convenio) AS convenio,
        (SELECT nome FROM medicos WHERE id = i.med_responsavel) AS medico
      FROM public.intern i
      INNER JOIN public.paciente p ON p.paciente = i.paciente
      WHERE i.nro_intern = $1
      LIMIT 1
    `, [internId]);

    const { rows: triagens } = await pool.query(`
      SELECT 
        t.id,
        t.intern_id,
        to_char(t.hora_triagem, 'DD/MM/YYYY HH24:MI:SS') hora_triagem,
        t.enfermeiro_id,
        (SELECT nome FROM medicos WHERE id = t.enfermeiro_id) AS enf,
        t.queixa,
        t.peso_kg,
        t.estatura_cm,
        t.temperatura,
        t.pa_max,
        t.pa_min,
        t.freq_respiratoria,
        t.pulsacao,
        t.glicemia,
        t.sat_so2,
        t.anotacoes_enfermagem,
        t.escala_manchester
      FROM prescricao.triagens_v t
      WHERE t.intern_id = $1
      ORDER BY t.hora_triagem
    `, [internId]);

    const { rows: evolucoes } = await pool.query(`
      SELECT
        e.id,
        e.evolucao,
        e.user_id,
        e.intern_id,
        e.data_hora,
        (SELECT nome FROM medicos WHERE user_id = e.user_id) AS profissional
      FROM prescricao.evolucoes_v e
      WHERE e.intern_id = $1
      ORDER BY e.data_hora
    `, [internId]);

    // *** MEDICAMENTOS: traz também dados da prescrição (número e data) ***
    const { rows: medicamentos } = await pool.query(`
      SELECT
        r.id,
        r.prescricao_id,
        r.matmed_nome,
        r.dose,
        r.unidade_nm,
        r.viaaplic_via,
        r.intervalo_nm,
        r.obs,
        p.id AS presc_id,
        p.id AS presc_num,
        p.data AS presc_dt
      FROM prescricao.vw_receitas r
      JOIN prescricao.vw_prescricaos p ON r.prescricao_id = p.id
      WHERE p.intern_id = $1
      ORDER BY p.id, r.id
    `, [internId]);

    const { rows: dietas } = await pool.query(`
      SELECT d.*
      FROM prescricao.vw_presdietas d
      JOIN prescricao.vw_prescricaos p ON d.prescricao_id = p.id
      WHERE p.intern_id = $1
      ORDER BY d.id
    `, [internId]);

    const { rows: procedimentos } = await pool.query(`
      SELECT proc.*
      FROM prescricao.vw_prescricao_procedimentos proc
      WHERE proc.intern_id = $1
      ORDER BY proc.id
    `, [internId]);

    const { rows: exames } = await pool.query(`
      SELECT ex.*
      FROM prescricao.solicitacoes_exames_v ex
      WHERE ex.intern_id = $1
      ORDER BY ex.updated_at
    `, [internId]);

    const { rows: recomendacoes } = await pool.query(`
      SELECT rec.*
      FROM prescricao.vw_pres_recs rec
      JOIN prescricao.vw_prescricaos p ON rec.prescricao_id = p.id
      WHERE p.intern_id = $1
      ORDER BY rec.id
    `, [internId]);

    const { rows: receitas } = await pool.query(`
      SELECT 
        ra.id, ra.intern_id, ra.medico_id, ra.obs, ra.created_at, ra.updated_at, 
        ra.tiporec_id, ra.inativo, ra.receita_bloco,
        (SELECT nome FROM medicos WHERE user_id = ra.medico_id) AS medico_nome
      FROM prescricao.receitaaltas ra
      WHERE ra.intern_id = $1
      ORDER BY ra.created_at
    `, [internId]);

    // -------- Agrupamento de medicamentos por prescrição --------
    const medsByPresc = medicamentos.reduce((acc, m) => {
      const key = m.prescricao_id || m.presc_id;
      if (!acc[key]) {
        acc[key] = {
          header: { num: m.presc_num, dt: m.presc_dt },
          items: []
        };
      }
      acc[key].items.push(m);
      return acc;
    }, {});

    // ============ Montagem do PDF ============

    // 1. Cabeçalho - Dados do Paciente e Atendimento
    desenharBloco(doc, 'DADOS DO PACIENTE E ATENDIMENTO', () => {
      if (!cabecalho) {
        doc.text('Nenhum dado encontrado.');
        return;
      }

      const colWidth = (doc.page.width - doc.page.margins.left - doc.page.margins.right - 20) / 2;

      // Coluna 1
      doc.font('Helvetica-Bold').text('Nº Interno:', doc.page.margins.left, doc.y, { continued: true })
        .font('Helvetica').text(` ${cabecalho.nro_intern || ''}`)
        .moveDown(0.3);

      doc.font('Helvetica-Bold').text('Paciente:', doc.page.margins.left, doc.y, { continued: true })
        .font('Helvetica').text(` ${cabecalho.nome || ''}`)
        .moveDown(0.3);

      doc.font('Helvetica-Bold').text('Data Nasc:', doc.page.margins.left, doc.y, { continued: true })
        .font('Helvetica').text(` ${formataData(cabecalho.data_nasc)}`)
        .moveDown(0.3);

      doc.font('Helvetica-Bold').text('Sexo:', doc.page.margins.left, doc.y, { continued: true })
        .font('Helvetica').text(` ${cabecalho.sexo || ''}`)
        .moveDown(0.3);

      doc.font('Helvetica-Bold').text('CPF:', doc.page.margins.left, doc.y, { continued: true })
        .font('Helvetica').text(` ${cabecalho.cpf || ''}`)
        .moveDown(0.3);

      // Coluna 2
      doc.font('Helvetica-Bold').text('Mãe:', doc.page.margins.left + colWidth + 20, doc.y - 75, { continued: true })
        .font('Helvetica').text(` ${cabecalho.mae || ''}`)
        .moveDown(0.3);

      doc.font('Helvetica-Bold').text('Data Internação:', doc.page.margins.left + colWidth + 20, doc.y, { continued: true })
        .font('Helvetica').text(` ${formataData(cabecalho.data_intern)} ${cabecalho.int_hora || ''}`)
        .moveDown(0.3);

      doc.font('Helvetica-Bold').text('Data Alta:', doc.page.margins.left + colWidth + 20, doc.y, { continued: true })
        .font('Helvetica').text(` ${cabecalho.data_alta ? formataData(cabecalho.data_alta) + ' ' + (cabecalho.alta_hora || '') : 'Ainda internado'}`)
        .moveDown(0.3);

      doc.font('Helvetica-Bold').text('Convênio:', doc.page.margins.left + colWidth + 20, doc.y, { continued: true })
        .font('Helvetica').text(` ${cabecalho.convenio || ''}`)
        .moveDown(0.3);

      doc.font('Helvetica-Bold').text('Médico Responsável:', doc.page.margins.left + colWidth + 20, doc.y, { continued: true })
        .font('Helvetica').text(` ${cabecalho.medico || ''}`)
        .moveDown(0.3);
    });

    // 2. TRIAGENS
    desenharBloco(doc, 'TRIAGENS', () => {
      if (triagens.length === 0) {
        doc.text('Nenhuma triagem registrada.');
        return;
      }

      triagens.forEach((t, i) => {
        if (i > 0) doc.moveDown(0.5);

        doc.font('Helvetica-Bold')
          .text(`${t.hora_triagem || ''}, Enfermeiro(a): ${t.enf || ''}`)
          .moveDown(0.3);

        doc.font('Helvetica')
          .text(`Queixa: ${t.queixa || ''}`)
          .moveDown(0.3);

        const colWidth = (doc.page.width - doc.page.margins.left - doc.page.margins.right - 20) / 2;

        doc.text(`Peso: ${t.peso_kg || ''} kg`, doc.page.margins.left, doc.y)
          .text(`Altura: ${t.estatura_cm || ''} cm`, doc.page.margins.left + colWidth + 20, doc.y)
          .moveDown(0.3);

        doc.text(`Temperatura: ${t.temperatura || ''}°C`, doc.page.margins.left, doc.y)
          .text(`PA: ${t.pa_max || ''}/${t.pa_min || ''}`, doc.page.margins.left + colWidth + 20, doc.y)
          .moveDown(0.3);

        doc.text(`FR: ${t.freq_respiratoria || ''}`, doc.page.margins.left, doc.y)
          .text(`Pulso: ${t.pulsacao || ''}`, doc.page.margins.left + colWidth + 20, doc.y)
          .moveDown(0.3);

        doc.text(`Glicemia: ${t.glicemia || ''}`, doc.page.margins.left, doc.y)
          .text(`SatO2: ${t.sat_so2 || ''}`, doc.page.margins.left + colWidth + 20, doc.y)
          .moveDown(0.3);

        doc.text(`Anotações: ${t.anotacoes_enfermagem || ''}`)
          .moveDown(0.3);

        doc.text(`Escala Manchester: ${t.escala_manchester || ''}`)
          .moveDown(0.3);
      });
    });

    // 3. EVOLUÇÕES (AGORA COM HTML)
    desenharBloco(doc, 'EVOLUÇÕES', () => {
      if (evolucoes.length === 0) {
        doc.text('Nenhuma evolução registrada.');
        return;
      }

      evolucoes.forEach((ev, i) => {
        if (i > 0) {
          // Linha separadora entre evoluções
          doc.strokeColor('#cccccc')
            .lineWidth(0.5)
            .moveTo(doc.page.margins.left, doc.y)
            .lineTo(doc.page.width - doc.page.margins.right, doc.y)
            .stroke()
            .moveDown(0.5);
        }

        doc.font('Helvetica-Bold')
          .text(`Profissional: ${ev.profissional || ''} (${formataDataHora(ev.data_hora)})`)
          .moveDown(0.3);

        // Rótulo + HTML renderizado
        doc.font('Helvetica-Bold').text('Evolução:', { continued: false });
        renderHtmlToPdf(doc, ev.evolucao, { fontSize: 10 });
        doc.moveDown(0.9);
      });
    });

    // Nova página para prescrições
    doc.addPage();

    // 4. MEDICAMENTOS (quebrado por prescrição)
    desenharBloco(doc, 'MEDICAMENTOS', () => {
      if (medicamentos.length === 0) {
        doc.text('Nenhum medicamento prescrito.');
        return;
      }

      const grupos = Object.values(medsByPresc);

      grupos.forEach((grupo, idx) => {
        if (idx > 0) {
          // separador entre prescrições
          doc.moveDown(0.6);
          doc.strokeColor('#cccccc')
            .lineWidth(0.5)
            .moveTo(doc.page.margins.left, doc.y)
            .lineTo(doc.page.width - doc.page.margins.right, doc.y)
            .stroke()
            .moveDown(0.4);
        }

        const tituloPresc = `Prescrição ${grupo.header.num || '(sem número)'} — ${
          grupo.header.dt ? formataDataHora(grupo.header.dt) : ''
        }`;

        doc.font('Helvetica-Bold')
          .text(tituloPresc)
          .moveDown(0.3);

        grupo.items.forEach((m, i) => {
          if (i > 0) doc.moveDown(0.2);

          doc.font('Helvetica-Bold')
            .text(`${m.matmed_nome || ''}`)
            .moveDown(0.1);

          doc.font('Helvetica')
            .text(`Dose: ${m.dose || ''} ${m.unidade_nm || ''}`)
            .text(`Via: ${m.viaaplic_via || ''}`)
            .text(`Intervalo: ${m.intervalo_nm || ''}`)
            .text(`Observações: ${m.obs || ''}`);
        });
      });
    });

    // 5. DIETAS
    desenharBloco(doc, 'DIETAS', () => {
      if (dietas.length === 0) {
        doc.text('Nenhuma dieta prescrita.');
        return;
      }

      dietas.forEach((d, i) => {
        if (i > 0) doc.moveDown(0.3);

        doc.font('Helvetica-Bold')
          .text(`${d.nm_dieta || ''}`)
          .moveDown(0.2);

        doc.font('Helvetica')
          .text(`Recomendação: ${d.recomendacao || ''}`)
          .moveDown(0.3);
      });
    });

    // 6. PROCEDIMENTOS
    desenharBloco(doc, 'PROCEDIMENTOS', () => {
      if (procedimentos.length === 0) {
        doc.text('Nenhum procedimento prescrito.');
        return;
      }

      procedimentos.forEach((p, i) => {
        if (i > 0) doc.moveDown(0.3);

        doc.font('Helvetica-Bold')
          .text(`${p.procedimento || ''}`)
          .moveDown(0.2);

        doc.font('Helvetica')
          .text(`Profissional: ${p.profissional || ''}`)
          .text(`Complemento: ${p.complemento || ''}`)
          .moveDown(0.3);
      });
    });

    // 7. EXAMES
    desenharBloco(doc, 'EXAMES', () => {
      if (exames.length === 0) {
        doc.text('Nenhum exame solicitado.');
        return;
      }

      exames.forEach((e, i) => {
        if (i > 0) doc.moveDown(0.3);

        doc.font('Helvetica-Bold')
          .text(`${e.procedimento || ''}`)
          .moveDown(0.2);

        doc.font('Helvetica')
          .text(`Solicitante: ${e.profissional || ''}`)
          .text(`Data: ${formataDataHora(e.updated_at) || ''}`)
          .moveDown(0.3);
      });
    });

    // 8. RECOMENDAÇÕES
    desenharBloco(doc, 'RECOMENDAÇÕES', () => {
      if (recomendacoes.length === 0) {
        doc.text('Nenhuma recomendação registrada.');
        return;
      }

      recomendacoes.forEach((r, i) => {
        if (i > 0) doc.moveDown(0.3);

        doc.font('Helvetica-Bold')
          .text(`${r.recomendacao || ''}`)
          .moveDown(0.2);

        doc.font('Helvetica')
          .text(`Complemento: ${r.complemento || ''}`)
          .text(`Intervalo: ${r.intervalo_nm || ''}`)
          .moveDown(0.3);
      });
    });

    // 9. RECEITAS
    for (const receita of receitas) {
      const { rows: itens } = await pool.query(`
        SELECT matmed_nome, modo_usar
        FROM prescricao.receitaaltaitens
        WHERE receitaalta_id = $1
      `, [receita.id]);

      doc.addPage();

      desenharBloco(doc, 'RECEITA MÉDICA', () => {
        doc.font('Helvetica-Bold')
          .text(`Médico Responsável: ${receita.medico_nome || 'Não informado'}`)
          .moveDown(0.2);

        doc.font('Helvetica-Bold')
          .text(`Data da Receita: ${formataDataHora(receita.created_at)}`)
          .moveDown(0.5);

        if (itens.length === 0) {
          doc.text('Nenhum item registrado para esta receita.');
          return;
        }

        doc.font('Helvetica');
        itens.forEach(item => {
          doc.text(`• ${item.matmed_nome || ''} - ${item.modo_usar || ''}`)
            .moveDown(0.2);
        });
      });
    }

    // Rodapé
    const dataGeracao = new Date().toLocaleString('pt-BR');
    doc.fontSize(8)
      .text(`Documento gerado em: ${dataGeracao}`, doc.page.margins.left, doc.page.height - 50);

    doc.end();
  } catch (err) {
    console.error('Erro ao gerar PDF:', err);
    doc.end();
    throw err;
  }

  return doc;
}

module.exports = { gerarPdf };
