// PDF do relatório de atendimentos por período.
// Recebe o objeto montado por prontuarioRepo.relatorioAtendimentos().
const PDFDocument = require('pdfkit');
const { formataData, dataEHora, formataNumero } = require('./format');
const K = require('./pdfKit');

function percentual(valor) {
  return `${valor.toFixed(2).replace('.', ',')}%`;
}

function tabelaResumo(doc, titulo, linhas, total) {
  K.secao(doc, titulo);
  K.tabela(doc, [
    { titulo: 'Descrição', largura: 5 },
    { titulo: 'Atendimentos', largura: 1.2, alinhamento: 'right' },
    { titulo: '%', largura: 1, alinhamento: 'right' },
  ], linhas.map((l) => [l.nome, formataNumero(l.qtd), percentual(l.percentual)])
    .concat([['TOTAL', formataNumero(total), '100,00%']]), { fonte: 8.5 });
}

function gerarRelatorioAtendimentos(relatorio) {
  const { filtros, itens, resumo } = relatorio;
  const periodo = `${formataData(filtros.dataInicio)} a ${formataData(filtros.dataFim)}`;

  const doc = new PDFDocument({
    size: 'A4',
    layout: 'landscape',
    margins: { top: 30, bottom: 45, left: 28, right: 28 },
    bufferPages: true,
    info: {
      Title: `Relatório de atendimentos ${periodo}`,
      Author: 'GHosp - Consulta de prontuários',
      Subject: 'Relatório de atendimentos',
    },
  });

  const desc = filtros.descricao || { medicos: [], convenios: [], tipos: [] };
  const papel = { responsavel: 'responsável', solicitante: 'solicitante', qualquer: 'responsável ou solicitante' }[filtros.papelMedico];
  const descFiltros = [
    `Período: ${periodo}`,
    filtros.incluirEletivos ? 'inclui eletivos' : 'sem eletivos',
    filtros.convenios.length ? `${filtros.convenios.length} convênio(s)` : 'todos os convênios',
    filtros.medicos.length ? `${filtros.medicos.length} médico(s) (${papel})` : 'todos os médicos',
  ].join('  •  ');

  K.configurarCabecalho(doc, 'RELATÓRIO DE ATENDIMENTOS', descFiltros);

  // Indicadores e filtros aplicados
  const linhasGrade = [
    ['Total de atendimentos', formataNumero(resumo.total), { negrito: true }],
    ['Pacientes distintos', formataNumero(resumo.pacientesDistintos), { negrito: true }],
    ['Em aberto (sem alta)', formataNumero(resumo.emAberto)],
    ['Média por dia', (resumo.mediaDia || 0).toFixed(1).replace('.', ',')],
    ['Tipos de atendimento', desc.tipos.join(', ') || '-', { span: 4 }],
  ];
  if (desc.medicos.length) linhasGrade.push([`Médicos (${papel})`, desc.medicos.join(', '), { span: 4 }]);
  if (desc.convenios.length) linhasGrade.push(['Convênios', desc.convenios.join(', '), { span: 4 }]);
  K.grade(doc, linhasGrade, 4);

  if (!itens.length) {
    K.secao(doc, 'Atendimentos');
    K.vazio(doc, 'Nenhum atendimento encontrado com os filtros informados.');
  } else {
    K.secao(doc, 'Atendimentos', itens.length);
    K.tabela(doc, [
      { titulo: 'Entrada', largura: 1.15 },
      { titulo: 'Atend.', largura: 0.7 },
      { titulo: 'Paciente', largura: 2.6 },
      { titulo: 'Tipo', largura: 1.1 },
      { titulo: 'Convênio', largura: 1.5 },
      { titulo: 'Clínica', largura: 1.05 },
      { titulo: 'Caráter', largura: 0.85 },
      { titulo: 'Médico responsável', largura: 2.35 },
      { titulo: 'CID', largura: 0.6 },
      { titulo: 'Alta', largura: 1.15 },
    ], itens.map((r) => [
      dataEHora(r.data_intern, r.int_hora),
      r.nro_intern,
      r.nome_paciente,
      r.tipo_atendimento,
      r.convenio_nome,
      r.clinica_nome,
      r.carater,
      r.medico_responsavel,
      r.cid_definitivo || r.cid_provisorio,
      r.data_alta ? dataEHora(r.data_alta, r.alta_hora) : 'Em aberto',
    ]), { fonte: 7.5 });

    doc.addPage();
    tabelaResumo(doc, 'Quantidade por médico responsável', resumo.porMedico, resumo.total);
    tabelaResumo(doc, 'Quantidade por convênio', resumo.porConvenio, resumo.total);
    tabelaResumo(doc, 'Quantidade por tipo de atendimento', resumo.porTipo, resumo.total);
    tabelaResumo(doc, 'Quantidade por caráter', resumo.porCarater, resumo.total);
    tabelaResumo(doc, 'Situação', resumo.porSituacao, resumo.total);
  }

  K.finalizarRodape(doc, `Relatório de atendimentos — ${periodo}`);
  doc.end();
  return doc;
}

module.exports = { gerarRelatorioAtendimentos };
