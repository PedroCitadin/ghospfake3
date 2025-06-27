const PDFDocument = require('pdfkit');
const pool = require('../config/database');

/** Funções auxiliares de formatação de data/hora */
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

/**
 * Desenha um bloco com título e conteúdo
 */
function desenharBloco(doc, titulo, conteudo) {
  // Espaço antes do bloco
  doc.moveDown(0.5);

  // Guardar posição inicial do bloco
  const startY = doc.y;
  const startX = doc.page.margins.left;
  const boxWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

  // Título do bloco com fundo cinza
  doc.rect(startX, startY - 5, boxWidth, 20)
     .fill('#f0f0f0');
  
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

  // Função para desenhar o cabeçalho
  const desenharCabecalho = () => {
    // Logo
    doc.image('public/logo.png', doc.page.margins.left, 10, { width: 150 });
    
    // Título
    doc.font('Helvetica-Bold')
       .fontSize(18)
       .fillColor('#333333')
       .text('PRONTUÁRIO ELETRÔNICO', doc.page.width/2, 30, { align: 'center' });
    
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

  // Desenha o cabeçalho na primeira página
  desenharCabecalho();

  // Adiciona o cabeçalho em todas as novas páginas
  doc.on('pageAdded', () => {
    desenharCabecalho();
  });

  try {
    // Buscar dados do atendimento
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

    // Buscar triagens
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

    // Buscar evoluções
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

    // Buscar prescrições
    const { rows: medicamentos } = await pool.query(`
      SELECT r.*
      FROM prescricao.vw_receitas r
      JOIN prescricao.vw_prescricaos p ON r.prescricao_id = p.id
      WHERE p.intern_id = $1
      ORDER BY r.id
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
      SELECT ra.id, ra.intern_id, ra.medico_id, ra.obs, ra.created_at, ra.updated_at, ra.tiporec_id, ra.inativo, ra.receita_bloco,
             (SELECT nome FROM medicos WHERE user_id = ra.medico_id) AS medico_nome
      FROM prescricao.receitaaltas ra
            WHERE ra.intern_id = $1
      ORDER BY ra.created_at
    `, [internId]);

    // =================================================================
    // MONTAGEM DO PDF
    // =================================================================

    // 1. CABEÇALHO - Dados do Paciente e Atendimento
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
         .font('Helvetica').text(` ${
           cabecalho.data_alta ? formataData(cabecalho.data_alta) + ' ' + (cabecalho.alta_hora || '') : 'Ainda internado'
         }`)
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
           .text(`PA: ${t.pa_max ||''}/${t.pa_min ||''}`, doc.page.margins.left + colWidth + 20, doc.y)
           .moveDown(0.3);
        
        doc.text(`FR: ${t.freq_respiratoria || ''}`, doc.page.margins.left, doc.y)
           .text(`Pulso: ${t.pulsacao ||''}`, doc.page.margins.left + colWidth + 20, doc.y)
           .moveDown(0.3);
        
        doc.text(`Glicemia: ${t.glicemia ||''}`, doc.page.margins.left, doc.y)
           .text(`SatO2: ${t.sat_so2 ||''}`, doc.page.margins.left + colWidth + 20, doc.y)
           .moveDown(0.3);
        
        doc.text(`Anotações: ${t.anotacoes_enfermagem || ''}`)
           .moveDown(0.3);
        
        doc.text(`Escala Manchester: ${t.escala_manchester || ''}`)
           .moveDown(0.3);
      });
    });

    // 3. EVOLUÇÕES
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
        
        doc.font('Helvetica')
           .text(`Evolução: ${stripHtmlTags(ev.evolucao)}`)
           .moveDown(0.3);
      });
    });

    // Nova página para prescrições
    doc.addPage();

    // 4. MEDICAMENTOS
    desenharBloco(doc, 'MEDICAMENTOS', () => {
      if (medicamentos.length === 0) {
        doc.text('Nenhum medicamento prescrito.');
        return;
      }

      medicamentos.forEach((m, i) => {
        if (i > 0) doc.moveDown(0.3);
        
        doc.font('Helvetica-Bold')
           .text(`${m.matmed_nome || ''}`)
           .moveDown(0.2);
        
        doc.font('Helvetica')
           .text(`Dose: ${m.dose || ''} ${m.unidade_nm || ''}`)
           .text(`Via: ${m.viaaplic_via || ''}`)
           .text(`Intervalo: ${m.intervalo_nm || ''}`)
           .text(`Observações: ${m.obs || ''}`)
           .moveDown(0.3);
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

function stripHtmlTags(html) {
  if (!html) return '';
  return html.replace(/<[^>]*>/g, '');
}

module.exports = { gerarPdf }; 