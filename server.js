const express = require('express');
const path = require('path');
const { spawn } = require('child_process');
const db = require('./config/database');
const { gerarPdf } = require('./services/pdfService');

const app = express();
const PORT = 3000;

// Caminho para os arquivos embutidos
const publicDir = path.join(__dirname, 'public');

// Middleware para processar JSON
app.use(express.json());

function abrirNavegador(url) {
  const plataforma = process.platform;
  if (plataforma === 'win32') {
    spawn('cmd', ['/c', 'start', url]);
  } else if (plataforma === 'darwin') {
    spawn('open', [url]);
  } else {
    spawn('xdg-open', [url]);
  }
}

app.use(express.static(publicDir));

app.get('/', (req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

// Rota para buscar pacientes
app.get('/api/pacientes', async (req, res) => {
  try {
    const { tipo, valor } = req.query;
    let query = '';
    let params = [];

    const campos = `
      paciente, nome, data_nasc, endereco, complemento, bairro, 
      estado, cidade, sexo, cpf, responsavel, cep, mae, pai, 
      cns, fone, ddd_fone
    `;

    switch (tipo) {
      case 'nome':
        query = `SELECT ${campos} FROM public.paciente WHERE nome ILIKE $1 AND inativo = false`;
        params = [`%${valor}%`];
        break;
      case 'cpf':
        query = `SELECT ${campos} FROM public.paciente WHERE cpf = $1 AND inativo = false`;
        params = [valor];
        break;
      case 'nascimento':
        // Formatar a data para o formato YYYY-MM-DD
        console.log (valor);
        const partes = valor.split('/');
        const dataFormatada = `${partes[0]}-${partes[1]}-${partes[2]}`;
        query = `SELECT ${campos} FROM public.paciente WHERE data_nasc = $1::date AND inativo = false`;
        params = [dataFormatada];
        break;
      default:
        return res.status(400).json({ error: 'Tipo de busca inválido' });
    }

    const result = await db.query(query, params);
    res.json(result.rows);
  } catch (error) {
    console.error('Erro ao buscar pacientes:', error);
    res.status(500).json({ error: 'Erro ao buscar pacientes' });
  }
});

// Rota para buscar detalhes de um paciente específico
app.get('/api/pacientes/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const query = `
      SELECT 
        paciente, nome, data_nasc, endereco, complemento, bairro, 
        estado, cidade, sexo, cpf, responsavel, cep, mae, pai, 
        cns, fone, ddd_fone
      FROM public.paciente 
      WHERE paciente = $1 AND inativo = false
    `;
    const result = await db.query(query, [id]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Paciente não encontrado' });
    }

    res.json(result.rows[0]);
  } catch (error) {
    console.error('Erro ao buscar detalhes do paciente:', error);
    res.status(500).json({ error: 'Erro ao buscar detalhes do paciente' });
  }
});

// Rota para buscar atendimentos
app.get('/api/atendimentos', async (req, res) => {
  try {
    const { tipo, valor } = req.query;
    let query = '';
    let params = [];

    switch (tipo) {
      case 'nome':
        query = `
          SELECT i.*, p.nome as nome_paciente 
          FROM public.intern i
          JOIN public.paciente p ON i.paciente = p.paciente
          WHERE p.nome ILIKE $1
          ORDER BY i.data_intern DESC
        `;
        params = [`%${valor}%`];
        break;
      case 'data':
        const partes = valor.split('/');
        const dataFormatada = `${partes[0]}-${partes[1]}-${partes[2]}`;
        query = `
          SELECT i.*, p.nome as nome_paciente 
          FROM public.intern i
          JOIN public.paciente p ON i.paciente = p.paciente
          WHERE DATE(i.data_intern) = $1::date
          ORDER BY i.data_intern DESC
        `;
        params = [dataFormatada];
        break;
      case 'codigo':
        query = `
          SELECT i.*, p.nome as nome_paciente 
          FROM public.intern i
          JOIN public.paciente p ON i.paciente = p.paciente
          WHERE i.nro_intern = $1
        `;
        params = [valor];
        break;
      default:
        return res.status(400).json({ error: 'Tipo de busca inválido' });
    }

    const result = await db.query(query, params);
    res.json(result.rows);
  } catch (error) {
    console.error('Erro ao buscar atendimentos:', error);
    res.status(500).json({ error: 'Erro ao buscar atendimentos' });
  }
});

// Rota para buscar detalhes de um atendimento específico
app.get('/api/atendimentos/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const query = `
      SELECT i.*, p.nome as nome_paciente 
      FROM public.intern i
      JOIN public.paciente p ON i.paciente = p.paciente
      WHERE i.nro_intern = $1
    `;
    const result = await db.query(query, [id]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Atendimento não encontrado' });
    }

    res.json(result.rows[0]);
  } catch (error) {
    console.error('Erro ao buscar detalhes do atendimento:', error);
    res.status(500).json({ error: 'Erro ao buscar detalhes do atendimento' });
  }
});

// Rota para buscar evoluções de um atendimento
app.get('/api/atendimentos/:id/evolucoes', async (req, res) => {
  try {
    const { id } = req.params;
    const query = `
      SELECT 
        e.evolucao,
        e.data_hora,
        COALESCE(m.nome, u.email) as usuario
      FROM prescricao.evolucaomeds_auxs e
      LEFT JOIN gestho.users u ON e.user_id = u.id
      LEFT JOIN public.medicos m ON u.id = m.user_id
      WHERE e.intern_id = $1
      ORDER BY e.data_hora DESC
    `;
    const result = await db.query(query, [id]);
    res.json(result.rows);
  } catch (error) {
    console.error('Erro ao buscar evoluções:', error);
    res.status(500).json({ error: 'Erro ao buscar evoluções' });
  }
});

// Rota para gerar PDF do atendimento
app.get('/api/atendimentos/:id/pdf', async (req, res) => {
  try {
    const { id } = req.params;
    const doc = await gerarPdf(id);
    
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=atendimento_${id}.pdf`);
    
    doc.pipe(res);
  } catch (error) {
    console.error('Erro ao gerar PDF:', error);
    res.status(500).json({ error: 'Erro ao gerar PDF' });
  }
});


app.get('/api/relatorio-atendimentos', async (req, res) => {
  try {
    const { dataInicio, dataFim } = req.query;

    if (!dataInicio || !dataFim) {
      return res.status(400).json({ error: 'Parâmetros dataInicio e dataFim são obrigatórios.' });
    }

    const query = `
      SELECT 
        nome_paciente, 
        nro_intern, 
        data_intern, 
        int_hora, 
        data_alta, 
        alta_hora,
        (SELECT descricao FROM public.convenio pc WHERE pc.convenio = ate.convenio) AS convenio,
        (SELECT nome FROM public.medicos WHERE id = med_responsavel) AS medico,
        (SELECT descricao FROM public.clinica WHERE clinica = ate.clinica) AS convenio_clinica,
        (SELECT descricao FROM gestho.caracinterns WHERE id = caracintern_id) AS caract
      FROM public.intern ate 
      WHERE tipo_pac = 2 
        AND caracintern_id NOT IN (1)
        AND data_intern BETWEEN $1::date AND $2::date
      ORDER BY data_intern
    `;

    const params = [dataInicio, dataFim];
    const result = await db.query(query, params);
    res.json(result.rows);
  } catch (error) {
    console.error('Erro ao buscar relatório de atendimentos:', error);
    res.status(500).json({ error: 'Erro ao buscar relatório de atendimentos' });
  }
});
const { gerarRelatorioAtendimentos } = require('./services/gerarRelatorioAtendimentos');

app.get('/api/relatorio-atendimentos/pdf', async (req, res) => {
  try {
    const { dataInicio, dataFim } = req.query;

    if (!dataInicio || !dataFim) {
      return res.status(400).json({ error: 'Parâmetros dataInicio e dataFim são obrigatórios.' });
    }

    const doc = await gerarRelatorioAtendimentos(dataInicio, dataFim);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=relatorio_atendimentos.pdf`);
    doc.pipe(res);
  } catch (error) {
    console.error('Erro ao gerar relatório PDF:', error);
    res.status(500).json({ error: 'Erro ao gerar relatório PDF' });
  }
});



// Rota para encerrar o servidor
app.post('/sair', (req, res) => {
  res.sendStatus(200);
  setTimeout(() => {
    process.exit(0);
  }, 1000);
});

app.listen(PORT, () => {
  console.log(`Servidor rodando em http://localhost:${PORT}`);
  abrirNavegador(`http://localhost:${PORT}`);
});



