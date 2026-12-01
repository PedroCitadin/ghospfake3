const express = require('express');
const path = require('path');
const { spawn } = require('child_process');
const repo = require('./services/prontuarioRepo');
const { gerarPdf } = require('./services/pdfService');
const { gerarRelatorioAtendimentos } = require('./services/gerarRelatorioAtendimentos');

const app = express();
// Atenção: no Windows variáveis de ambiente não diferenciam maiúsculas de
// minúsculas, então "PORT" seria a mesma variável "port" do .env (porta do
// PostgreSQL). Por isso a porta da aplicação usa APP_PORT.
const PORT = Number(process.env.APP_PORT || 3000);
// Por padrão só aceita conexões da própria máquina (dados de pacientes).
// Para liberar na rede, defina HOST=0.0.0.0 no .env.
const HOST = process.env.HOST || '127.0.0.1';

const publicDir = path.join(__dirname, 'public');

app.disable('x-powered-by');
app.use(express.json());
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use(express.static(publicDir));

function abrirNavegador(url) {
  const plataforma = process.platform;
  if (plataforma === 'win32') {
    spawn('cmd', ['/c', 'start', '', url]);
  } else if (plataforma === 'darwin') {
    spawn('open', [url]);
  } else {
    spawn('xdg-open', [url]);
  }
}

// Encapsula handlers assíncronos e centraliza o tratamento de erro
const rota = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function enviarPdf(res, doc, nomeArquivo) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${nomeArquivo}"`);
  doc.pipe(res);
}

app.get('/', (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

/* ------------------------------ cadastros ------------------------------ */

app.get('/api/convenios', rota(async (req, res) => {
  res.json(await repo.listarConvenios());
}));

app.get('/api/tipos-atendimento', rota(async (req, res) => {
  res.json(await repo.listarTiposAtendimento());
}));

app.get('/api/medicos', rota(async (req, res) => {
  res.json(await repo.listarMedicos());
}));

/* ------------------------------ pacientes ------------------------------ */

app.get('/api/pacientes', rota(async (req, res) => {
  const { tipo, valor } = req.query;
  const resultado = await repo.buscarPacientes(tipo, valor);
  res.setHeader('X-Resultado-Limitado', resultado.limitado ? '1' : '0');
  res.json(resultado.itens);
}));

app.get('/api/pacientes/:id', rota(async (req, res) => {
  const paciente = await repo.obterPaciente(req.params.id);
  if (!paciente) return res.status(404).json({ error: 'Paciente não encontrado' });
  res.json(paciente);
}));

app.get('/api/pacientes/:id/atendimentos', rota(async (req, res) => {
  res.json(await repo.atendimentosDoPaciente(req.params.id));
}));

/* ---------------------------- atendimentos ----------------------------- */

app.get('/api/atendimentos', rota(async (req, res) => {
  const { tipo, valor, valorFim } = req.query;
  const resultado = await repo.buscarAtendimentos(tipo, valor, valorFim);
  res.setHeader('X-Resultado-Limitado', resultado.limitado ? '1' : '0');
  res.json(resultado.itens);
}));

app.get('/api/atendimentos/:id', rota(async (req, res) => {
  const atendimento = await repo.obterAtendimento(req.params.id);
  if (!atendimento) return res.status(404).json({ error: 'Atendimento não encontrado' });
  res.json(atendimento);
}));

app.get('/api/atendimentos/:id/prontuario', rota(async (req, res) => {
  const prontuario = await repo.obterProntuario(req.params.id);
  if (!prontuario) return res.status(404).json({ error: 'Atendimento não encontrado' });
  res.json(prontuario);
}));

// Mantida por compatibilidade
app.get('/api/atendimentos/:id/evolucoes', rota(async (req, res) => {
  const evolucoes = await repo.evolucoesDoAtendimento(req.params.id);
  res.json(evolucoes.map((e) => ({ ...e, usuario: e.profissional })));
}));

app.get('/api/atendimentos/:id/pdf', rota(async (req, res) => {
  const prontuario = await repo.obterProntuario(req.params.id);
  if (!prontuario) return res.status(404).json({ error: 'Atendimento não encontrado' });
  enviarPdf(res, gerarPdf(prontuario), `atendimento_${prontuario.atendimento.nro_intern}.pdf`);
}));

/* ------------------------------ relatório ------------------------------ */

app.get('/api/relatorio-atendimentos', rota(async (req, res) => {
  const filtros = repo.filtrosRelatorio(req.query);
  res.json(await repo.relatorioAtendimentos(filtros));
}));

app.get('/api/relatorio-atendimentos/pdf', rota(async (req, res) => {
  const filtros = repo.filtrosRelatorio(req.query);
  const relatorio = await repo.relatorioAtendimentos(filtros);
  enviarPdf(
    res,
    gerarRelatorioAtendimentos(relatorio),
    `relatorio_atendimentos_${filtros.dataInicio}_a_${filtros.dataFim}.pdf`
  );
}));

app.get('/api/relatorio-atendimentos/csv', rota(async (req, res) => {
  const filtros = repo.filtrosRelatorio(req.query);
  const { itens } = await repo.relatorioAtendimentos(filtros);

  const colunas = [
    ['nro_intern', 'Atendimento'], ['nome_paciente', 'Paciente'], ['data_nasc', 'Nascimento'],
    ['tipo_atendimento', 'Tipo'], ['data_intern', 'Data entrada'], ['int_hora', 'Hora entrada'],
    ['data_alta', 'Data alta'], ['alta_hora', 'Hora alta'], ['convenio_nome', 'Convênio'],
    ['clinica_nome', 'Clínica'], ['carater', 'Caráter'], ['medico_responsavel', 'Médico responsável'],
    ['medico_responsavel_registro', 'Registro médico responsável'], ['medico_solicitante', 'Médico solicitante'],
    ['cid_definitivo', 'CID'], ['cid_definitivo_desc', 'Descrição CID'], ['motivo_alta', 'Motivo alta'],
    ['situacao', 'Situação'],
  ];
  const celula = (v) => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s = s.split('-').reverse().join('/');
    if (/^[=+\-@]/.test(s)) s = `'${s}`; // evita fórmulas no Excel
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const linhas = [colunas.map(([, t]) => t).join(';')]
    .concat(itens.map((r) => colunas.map(([c]) => celula(r[c])).join(';')));

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="relatorio_atendimentos_${filtros.dataInicio}_a_${filtros.dataFim}.csv"`
  );
  res.send('﻿' + linhas.join('\r\n')); // BOM para o Excel reconhecer UTF-8
}));

/* ------------------------------- sistema ------------------------------- */

app.post('/sair', (req, res) => {
  res.sendStatus(200);
  setTimeout(() => process.exit(0), 1000);
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Rota não encontrada' }));

// Tratamento central de erros
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof repo.ErroValidacao) {
    return res.status(400).json({ error: err.message });
  }
  console.error(`Erro em ${req.method} ${req.originalUrl}:`, err);
  if (res.headersSent) return res.end();
  res.status(500).json({ error: 'Erro interno ao consultar o banco de dados.' });
});

app.listen(PORT, HOST, () => {
  const url = `http://localhost:${PORT}`;
  console.log(`Servidor rodando em ${url} (escutando em ${HOST})`);
  if (process.env.ABRIR_NAVEGADOR !== '0') abrirNavegador(url);
});
