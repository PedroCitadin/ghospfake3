// PDF do prontuário completo de um atendimento.
// Recebe o objeto montado por prontuarioRepo.obterProntuario().
const PDFDocument = require('pdfkit');
const { parseDocument } = require('htmlparser2');
const he = require('he');
const {
  formataData, formataDataHora, dataEHora, formataCpf, formataNumero,
} = require('./format');
const K = require('./pdfKit');

/* ===================== HTML -> parágrafos para o PDFKit ===================== */

// Caracteres fora do conjunto suportado pelas fontes padrão do PDF
function limparTexto(t) {
  return String(t || '')
    .replace(/[​-‍﻿]/g, '')
    .replace(/\t/g, '    ')
    .replace(/[→➡]/g, '->')
    .replace(/←/g, '<-')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/[✓✔]/g, 'v')
    .replace(/[^\u0000-ÿ–—‘’“”•…€]/g, '');
}

function htmlParaParagrafos(html) {
  const paras = [];
  let atual = null;
  const abrir = (extra = {}) => {
    atual = { runs: [], ...extra };
    paras.push(atual);
    return atual;
  };
  const fechar = () => {
    atual = null;
  };

  function percorrer(nodes, estilo, ctx) {
    for (const n of nodes || []) {
      if (n.type === 'text') {
        const t = n.data.replace(/\s+/g, ' ');
        if (!atual && !t.trim()) continue;
        (atual || abrir({ nivel: ctx.nivel })).runs.push({ text: t, ...estilo });
        continue;
      }
      if (n.type !== 'tag') continue;
      const tag = n.name.toLowerCase();
      const st = { ...estilo };

      switch (tag) {
        case 'script':
        case 'style':
        case 'img':
          break;
        case 'br':
          if (atual) fechar();
          else paras.push({ runs: [] });
          break;
        case 'ul':
        case 'ol':
          fechar();
          percorrer(n.children, st, { ordenada: tag === 'ol', n: 0, nivel: (ctx.nivel || 0) + 1 });
          fechar();
          break;
        case 'li':
          fechar();
          ctx.n = (ctx.n || 0) + 1;
          abrir({ marcador: ctx.ordenada ? `${ctx.n}.` : '•', nivel: ctx.nivel || 1 });
          percorrer(n.children, st, { ...ctx, nivel: ctx.nivel });
          fechar();
          break;
        case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
          fechar();
          percorrer(n.children, { ...st, bold: true }, ctx);
          fechar();
          break;
        case 'p': case 'div': case 'tr': case 'table': case 'tbody': case 'thead': case 'blockquote':
          fechar();
          percorrer(n.children, st, ctx);
          fechar();
          break;
        case 'td': case 'th':
          percorrer(n.children, tag === 'th' ? { ...st, bold: true } : st, ctx);
          if (atual) atual.runs.push({ text: '   ', ...st });
          break;
        case 'b': case 'strong':
          percorrer(n.children, { ...st, bold: true }, ctx);
          break;
        case 'i': case 'em':
          percorrer(n.children, { ...st, italic: true }, ctx);
          break;
        case 'u':
          percorrer(n.children, { ...st, underline: true }, ctx);
          break;
        default:
          percorrer(n.children, st, ctx);
      }
    }
  }

  percorrer(parseDocument(html).children, {}, {});
  return paras;
}

function textoParaParagrafos(texto) {
  return String(texto).replace(/\r\n?/g, '\n').split('\n').map((linha) => ({
    runs: linha.trim() ? [{ text: linha }] : [],
  }));
}

function prepararConteudo(conteudo) {
  let s = String(conteudo || '');
  // Alguns registros antigos foram gravados com o HTML "escapado"
  if (!/<[a-zA-Z/]/.test(s) && /&lt;/i.test(s)) s = he.decode(s);
  return /<\/?[a-zA-Z][^>]*>/.test(s) ? htmlParaParagrafos(s) : textoParaParagrafos(he.decode(s));
}

function fonte(estilo) {
  if (estilo.bold && estilo.italic) return 'Helvetica-BoldOblique';
  if (estilo.bold) return 'Helvetica-Bold';
  if (estilo.italic) return 'Helvetica-Oblique';
  return 'Helvetica';
}

function renderizarConteudo(doc, conteudo, { tamanho = 9 } = {}) {
  const paras = prepararConteudo(conteudo);
  const x0 = doc.page.margins.left;
  const largura = K.largura(doc);
  let brancos = 0;

  paras.forEach((p) => {
    const runs = p.runs
      .map((r) => ({ ...r, text: limparTexto(r.text) }))
      .filter((r) => r.text.length);
    // remove espaços nas pontas do parágrafo
    if (runs.length) {
      runs[0].text = runs[0].text.replace(/^\s+/, '');
      runs[runs.length - 1].text = runs[runs.length - 1].text.replace(/\s+$/, '');
    }
    const temTexto = runs.some((r) => r.text.trim());
    if (!temTexto) {
      if (brancos++ < 1) doc.moveDown(0.4); // no máximo uma linha em branco seguida
      return;
    }
    brancos = 0;

    const recuo = (p.nivel || 0) * 12;
    if (p.marcador) runs.unshift({ text: `${p.marcador} ` });
    doc.fontSize(tamanho).fillColor(K.COR.texto);
    runs.forEach((r, i) => {
      const opts = { continued: i < runs.length - 1, underline: Boolean(r.underline), width: largura - recuo };
      doc.font(fonte(r));
      if (i === 0) doc.text(r.text, x0 + recuo, doc.y, opts);
      else doc.text(r.text, opts);
    });
    doc.moveDown(0.15);
  });
  doc.x = x0;
  doc.font('Helvetica');
}

/* ============================== Seções ============================== */

function juntar(...partes) {
  return partes.map(K.texto).filter(Boolean).join(' ');
}

function cidTexto(cod, desc) {
  return cod ? juntar(cod, desc ? `— ${desc}` : '') : '';
}

function secaoIdentificacao(doc, a) {
  K.secao(doc, 'Paciente');
  K.grade(doc, [
    ['Nome', a.nome_paciente, { span: 2, negrito: true }],
    ['Nome social', a.nome_social, { span: 2 }],
    ['Nascimento', juntar(formataData(a.data_nasc), a.idade_no_atendimento ? `(${a.idade_no_atendimento} no atendimento)` : '')],
    ['Sexo', { M: 'Masculino', F: 'Feminino' }[a.sexo] || a.sexo],
    ['CPF', formataCpf(a.cpf)],
    ['CNS', a.cns],
    ['Mãe', a.mae, { span: 2 }],
    ['Código do paciente', a.paciente],
    ['Óbito', a.data_obito ? formataData(a.data_obito) : null, { cor: K.COR.alerta }],
  ], 4);

  if (a.alergias) {
    doc.moveDown(0.3);
    K.alerta(doc, 'Alergias registradas', a.alergias);
  }

  K.secao(doc, 'Atendimento');
  K.grade(doc, [
    ['Nº atendimento', a.nro_intern, { negrito: true }],
    ['Tipo', a.tipo_atendimento],
    ['Caráter', a.carater],
    ['Situação', a.situacao],
    ['Entrada', dataEHora(a.data_intern, a.int_hora)],
    ['Alta médica', dataEHora(a.data_alta_med, a.alta_med_hora)],
    ['Alta administrativa', a.data_alta ? dataEHora(a.data_alta, a.alta_hora) : 'Sem alta registrada'],
    ['Permanência', a.dias_permanencia !== null ? `${a.dias_permanencia} dia(s)` : ''],
    ['Convênio', a.convenio_nome],
    ['Clínica', a.clinica_nome],
    ['Setor', a.setor_nome],
    ['Leito', juntar(a.quarto, a.leito ? `/ ${a.leito}` : '')],
    ['Médico responsável', juntar(a.medico_responsavel, a.medico_responsavel_registro ? `— ${a.medico_responsavel_registro}` : ''), { span: 2 }],
    ['Médico solicitante', a.medico_solicitante, { span: 2 }],
    ['Motivo da alta', a.motivo_alta, { span: 2 }],
    ['Transferido para', a.local_transferencia, { span: 2 }],
    ['Nº guia', a.nro_guia],
    ['Atendimento de origem', a.nro_intern_origem],
  ], 4);
}

function secaoDiagnosticos(doc, a, cids) {
  const temAlgo = a.cid_provisorio || a.cid_definitivo || a.cid_secundario || a.diagnostico || cids.length;
  K.secao(doc, 'Diagnósticos');
  if (!temAlgo) return K.vazio(doc, 'Nenhum diagnóstico registrado.');

  K.grade(doc, [
    ['CID provisório', cidTexto(a.cid_provisorio, a.cid_provisorio_desc), { span: 2 }],
    ['CID definitivo', cidTexto(a.cid_definitivo, a.cid_definitivo_desc), { span: 2, negrito: true }],
    ['CID secundário', cidTexto(a.cid_secundario, a.cid_secundario_desc), { span: 2 }],
    ['CID do óbito', a.cid_obito, { span: 2 }],
    ['Diagnóstico (texto)', a.diagnostico, { span: 4 }],
  ], 4);

  if (cids.length) {
    doc.moveDown(0.2);
    K.tabela(doc, [
      { titulo: 'Data', largura: 1 },
      { titulo: 'CID', largura: 0.8 },
      { titulo: 'Descrição', largura: 4 },
      { titulo: 'Profissional', largura: 2.2 },
    ], cids.map((c) => [formataData(c.data), c.cid, juntar(c.descricao, c.obs ? `(${c.obs})` : ''), c.profissional]));
  }
}

function secaoTriagens(doc, triagens) {
  if (!triagens.length) return;
  K.secao(doc, 'Triagem / Classificação de risco', triagens.length);
  triagens.forEach((t, i) => {
    if (i > 0) K.separador(doc);
    K.subtitulo(doc, formataDataHora(t.hora_triagem), t.profissional ? `Profissional: ${t.profissional}` : '');
    K.grade(doc, [
      ['Queixa', t.queixa, { span: 4 }],
      ['PA (mmHg)', t.pa_max || t.pa_min ? `${t.pa_max ?? '-'} x ${t.pa_min ?? '-'}` : ''],
      ['FC (bpm)', t.pulsacao],
      ['FR (irpm)', t.freq_respiratoria],
      ['Temperatura (°C)', formataNumero(t.temperatura)],
      ['SatO2 (%)', formataNumero(t.sat_so2)],
      ['Glicemia', t.glicemia],
      ['Peso (kg)', formataNumero(t.peso_kg)],
      ['Altura (cm)', t.estatura_cm],
      ['IMC', formataNumero(t.imc)],
      ['Glasgow', t.glasgow],
      ['Classificação (escala Manchester)', t.escala_manchester],
      ['Fluxograma', t.fluxo_manchester],
      ['Gestante', t.gestante ? 'Sim' : null],
      ['Anotações de enfermagem', t.anotacoes_enfermagem, { span: 4 }],
    ], 4);
  });
}

function secaoSinaisVitais(doc, sinais) {
  if (!sinais.length) return;
  K.secao(doc, 'Sinais vitais', sinais.length);
  K.tabela(doc, [
    { titulo: 'Data/hora', largura: 1.5 },
    { titulo: 'PA', largura: 0.9, alinhamento: 'center' },
    { titulo: 'FC', largura: 0.55, alinhamento: 'center' },
    { titulo: 'FR', largura: 0.55, alinhamento: 'center' },
    { titulo: 'Tax', largura: 0.6, alinhamento: 'center' },
    { titulo: 'SatO2', largura: 0.65, alinhamento: 'center' },
    { titulo: 'Glic.', largura: 0.6, alinhamento: 'center' },
    { titulo: 'Diurese', largura: 0.75, alinhamento: 'center' },
    { titulo: 'Outros / Obs.', largura: 2.2 },
    { titulo: 'Profissional', largura: 2 },
  ], sinais.map((s) => [
    formataDataHora(s.data_hora),
    s.pa_max || s.pa_min ? `${s.pa_max || '-'}x${s.pa_min || '-'}` : '',
    s.freq_cardiaca, s.freq_respiratoria, s.temperatura, s.sat_o2, s.glicemia, s.diurese,
    juntar(s.glasgow !== null && s.glasgow !== undefined ? `Glasgow ${s.glasgow}` : '', s.outros, s.obs),
    s.profissional,
  ]), { fonte: 7.5 });
}

function secaoEvolucoes(doc, evolucoes) {
  K.secao(doc, 'Anamnese e evoluções', evolucoes.length);
  if (!evolucoes.length) return K.vazio(doc, 'Nenhuma evolução registrada.');

  // As anamneses vêm em várias linhas (uma por tópico): agrupa pelo mesmo momento/profissional
  const blocos = [];
  evolucoes.forEach((e) => {
    const ult = blocos[blocos.length - 1];
    if (e.tipo === 'ANAMNESE' && ult && ult.tipo === 'ANAMNESE' && ult.data_hora === e.data_hora && ult.profissional === e.profissional) {
      ult.textos.push(e.evolucao);
    } else {
      blocos.push({ ...e, textos: [e.evolucao] });
    }
  });

  blocos.forEach((e, i) => {
    if (i > 0) K.separador(doc);
    const titulo = `${formataDataHora(e.data_hora)}  —  ${e.tipo === 'ANAMNESE' ? 'Anamnese' : 'Evolução'}${e.categoria ? ` (${e.categoria})` : ''}`;
    const prof = juntar(e.profissional, e.registro_profissional ? `— ${e.registro_profissional}` : '');
    K.subtitulo(doc, titulo, prof);
    if (e.reavaliacao || e.retroativa) {
      doc.font('Helvetica-Oblique').fontSize(8).fillColor(K.COR.suave)
        .text([e.reavaliacao ? 'Reavaliação' : '', e.retroativa ? 'Registro retroativo' : ''].filter(Boolean).join(' • '));
    }
    e.textos.forEach((t) => renderizarConteudo(doc, t));
  });
}

function descreverMedicamento(m) {
  const partes = [
    juntar(formataNumero(m.dose), m.unidade),
    m.via,
    m.intervalo,
    m.se_necessario ? 'se necessário' : '',
    m.acm ? 'ACM' : '',
    m.correr_em ? `correr em ${m.correr_em} ${m.correr_em_tempo || ''}`.trim() : '',
    m.velocidade_infusao ? `vel. ${formataNumero(m.velocidade_infusao)} ${m.velocidade_infusao_unidade || ''}`.trim() : '',
    m.medicamento_do_paciente ? 'medicamento do paciente' : '',
  ].filter((p) => p && String(p).trim());
  return partes.join(' • ');
}

function secaoPrescricoes(doc, prescricoes) {
  K.secao(doc, 'Prescrições', prescricoes.length);
  if (!prescricoes.length) return K.vazio(doc, 'Nenhuma prescrição registrada.');

  prescricoes.forEach((p, i) => {
    if (i > 0) K.separador(doc);
    const validade = p.hora_ini !== null && p.hora_ini !== undefined
      ? `início ${String(p.hora_ini).padStart(2, '0')}h${p.horas_validade ? `, ${p.horas_validade}h de validade` : ''}`
      : '';
    K.subtitulo(
      doc,
      `Prescrição nº ${p.id} — ${formataData(p.data)}${p.adicional ? ' (adicional)' : ''}${p.cancelada ? ' — CANCELADA' : ''}`,
      juntar(p.profissional, validade ? `• ${validade}` : '')
    );
    if (p.cancelada && p.motivo_cancelamento) {
      doc.font('Helvetica-Oblique').fontSize(8).fillColor(K.COR.alerta).text(`Motivo do cancelamento: ${limparTexto(p.motivo_cancelamento)}`);
    }

    if (p.medicamentos.length) {
      K.tabela(doc, [
        { titulo: 'Medicamento', largura: 3 },
        { titulo: 'Posologia', largura: 3 },
        { titulo: 'Observação', largura: 2.4 },
      ], p.medicamentos.map((m) => [m.medicamento, descreverMedicamento(m), limparTexto(m.obs)]));
    }
    if (p.dietas.length) {
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(K.COR.suave).text('Dieta');
      p.dietas.forEach((d) => {
        doc.font('Helvetica').fontSize(9).fillColor(K.COR.texto)
          .text(`• ${juntar(d.dieta, d.qtde ? `${formataNumero(d.qtde)} ${d.unidade || ''}` : '', d.intervalo)}${d.recomendacao ? ` — ${limparTexto(d.recomendacao)}` : ''}`);
      });
      doc.moveDown(0.2);
    }
    if (p.recomendacoes.length) {
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(K.COR.suave).text('Cuidados / recomendações');
      p.recomendacoes.forEach((r) => {
        doc.font('Helvetica').fontSize(9).fillColor(K.COR.texto)
          .text(`• ${limparTexto(juntar(r.recomendacao, r.complemento ? `— ${r.complemento}` : '', K.texto(r.intervalo) ? `(${K.texto(r.intervalo)})` : '', r.se_necessario ? '[se necessário]' : ''))}`);
      });
    }
    if (p.observacao) {
      doc.moveDown(0.2);
      doc.font('Helvetica-Oblique').fontSize(8.5).fillColor(K.COR.suave).text(`Observação: ${limparTexto(p.observacao)}`);
    }
    if (!p.medicamentos.length && !p.dietas.length && !p.recomendacoes.length) {
      K.vazio(doc, 'Sem itens ativos nesta prescrição.');
    }
  });
}

function secaoProcedimentos(doc, procedimentos) {
  if (!procedimentos.length) return;
  K.secao(doc, 'Procedimentos', procedimentos.length);
  K.tabela(doc, [
    { titulo: 'Data/hora', largura: 1.3 },
    { titulo: 'Procedimento', largura: 3 },
    { titulo: 'Qtde', largura: 0.5, alinhamento: 'center' },
    { titulo: 'Complemento / justificativa', largura: 2.6 },
    { titulo: 'Profissional', largura: 2 },
  ], procedimentos.map((p) => [
    formataDataHora(p.data_hora), p.procedimento, p.qtde,
    limparTexto(juntar(p.complemento, p.justificativa)), p.profissional,
  ]));
}

function secaoExames(doc, exames) {
  K.secao(doc, 'Exames solicitados', exames.length);
  if (!exames.length) return K.vazio(doc, 'Nenhum exame solicitado.');
  K.tabela(doc, [
    { titulo: 'Data', largura: 1.3 },
    { titulo: 'Exame', largura: 3 },
    { titulo: 'Hipótese diagnóstica / justificativa', largura: 2.8 },
    { titulo: 'Resultado', largura: 0.9, alinhamento: 'center' },
    { titulo: 'Solicitante', largura: 2 },
  ], exames.map((e) => [
    formataDataHora(e.data_solicitacao),
    juntar(e.exame, e.complemento ? `(${e.complemento})` : ''),
    limparTexto(juntar(e.hipoteses_diagnosticas, e.justificativa)),
    e.resultado_recebido ? 'Recebido' : '-',
    e.solicitante,
  ]));
}

function secaoTransferencias(doc, transferencias) {
  if (!transferencias.length) return;
  K.secao(doc, 'Movimentação de leitos', transferencias.length);
  K.tabela(doc, [
    { titulo: 'Data/hora', largura: 1.3 },
    { titulo: 'Origem', largura: 2.5 },
    { titulo: 'Destino', largura: 2.5 },
    { titulo: 'Motivo / obs.', largura: 3 },
  ], transferencias.map((t) => [dataEHora(t.data, t.hora), t.origem, t.destino, juntar(t.motivo, t.obs)]));
}

function secaoResumoAlta(doc, resumos) {
  if (!resumos.length) return;
  K.secao(doc, 'Resumo de alta', resumos.length);
  resumos.forEach((r, i) => {
    if (i > 0) K.separador(doc);
    K.subtitulo(doc, formataDataHora(r.data_hora), r.profissional || '');
    [['Resumo', r.resumo], ['Tratamento realizado', r.tratamento], ['Complicações', r.complicacao], ['Observações', r.observacoes]]
      .filter(([, v]) => v)
      .forEach(([rotulo, valor]) => {
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor(K.COR.suave).text(rotulo);
        renderizarConteudo(doc, valor);
        doc.moveDown(0.2);
      });
  });
}

function secaoReceitas(doc, receitas) {
  if (!receitas.length) return;
  K.secao(doc, 'Receitas de alta', receitas.length);
  receitas.forEach((r, i) => {
    if (i > 0) K.separador(doc);
    K.subtitulo(doc, formataDataHora(r.data_hora), juntar(r.profissional, r.registro_profissional ? `— ${r.registro_profissional}` : ''));
    if (r.itens.length) {
      r.itens.forEach((it, idx) => {
        K.garantirEspaco(doc, 30);
        doc.font('Helvetica-Bold').fontSize(9).fillColor(K.COR.texto)
          .text(`${idx + 1}. ${limparTexto(juntar(it.medicamento, it.qtde ? `— ${it.qtde}` : ''))}`);
        const pos = juntar(
          it.modo_usar,
          !it.modo_usar ? juntar(formataNumero(it.dose), it.unidade, it.via, it.intervalo) : '',
          it.duracao ? `por ${it.duracao}` : ''
        );
        if (pos) doc.font('Helvetica').fontSize(9).text(`    ${limparTexto(pos)}`);
      });
    } else if (r.receita_texto) {
      renderizarConteudo(doc, r.receita_texto);
    } else {
      K.vazio(doc, 'Receita sem itens registrados.');
    }
    if (r.obs) {
      doc.moveDown(0.2);
      doc.font('Helvetica-Oblique').fontSize(8.5).fillColor(K.COR.suave).text(`Obs.: ${limparTexto(r.obs)}`);
    }
  });
}

function secaoAtestados(doc, atestados) {
  if (!atestados.length) return;
  K.secao(doc, 'Atestados', atestados.length);
  K.tabela(doc, [
    { titulo: 'Emitido em', largura: 1.3 },
    { titulo: 'Período', largura: 2 },
    { titulo: 'Acompanhante', largura: 2 },
    { titulo: 'Observação', largura: 2.5 },
    { titulo: 'Profissional', largura: 2 },
  ], atestados.map((a) => [
    formataDataHora(a.data_hora),
    a.data_ini ? `${formataData(a.data_ini)} a ${formataData(a.data_fin)}${a.dias ? ` (${a.dias} dia(s))` : ''}` : (a.horas ? `${a.horas} hora(s)` : ''),
    a.acompanhante ? (a.nome_acompanhante || 'Sim') : '',
    limparTexto(a.obs),
    a.profissional,
  ]));
}

function secaoObito(doc, obito) {
  if (!obito) return;
  K.secao(doc, 'Óbito');
  K.grade(doc, [
    ['Data/hora', dataEHora(obito.data, obito.hora)],
    ['Declaração de óbito', obito.declaracao],
    ['Causa (CID)', cidTexto(obito.cid, obito.cid_desc), { span: 2 }],
  ], 4);
}

/* ============================== Documento ============================== */

function gerarPdf(prontuario) {
  const a = prontuario.atendimento;
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 30, bottom: 45, left: 32, right: 32 },
    bufferPages: true,
    info: {
      Title: `Prontuário - atendimento ${a.nro_intern}`,
      Author: 'GHosp - Consulta de prontuários',
      Subject: 'Prontuário do atendimento',
    },
  });

  K.configurarCabecalho(
    doc,
    'PRONTUÁRIO DO ATENDIMENTO',
    `Atendimento nº ${a.nro_intern}  •  ${a.nome_paciente}  •  Entrada ${dataEHora(a.data_intern, a.int_hora)}`
  );

  secaoIdentificacao(doc, a);
  secaoDiagnosticos(doc, a, prontuario.cids);
  secaoTriagens(doc, prontuario.triagens);
  secaoSinaisVitais(doc, prontuario.sinaisVitais);
  secaoEvolucoes(doc, prontuario.evolucoes);
  secaoPrescricoes(doc, prontuario.prescricoes);
  secaoProcedimentos(doc, prontuario.procedimentos);
  secaoExames(doc, prontuario.exames);
  secaoTransferencias(doc, prontuario.transferencias);
  secaoResumoAlta(doc, prontuario.resumosAlta);
  secaoReceitas(doc, prontuario.receitasAlta);
  secaoAtestados(doc, prontuario.atestados);
  secaoObito(doc, prontuario.obito);

  K.finalizarRodape(doc, `Atendimento nº ${a.nro_intern} — ${a.nome_paciente}`);
  doc.end();
  return doc;
}

module.exports = { gerarPdf, htmlParaParagrafos, prepararConteudo };
