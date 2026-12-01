// Acesso a dados do prontuário. Todas as consultas usam as views do schema
// "ghf" (ver sql/ghf_views.sql) e são somente leitura.
const db = require('../config/database');

const LIMITE_PACIENTES = 200;
const LIMITE_ATENDIMENTOS = 500;

// Tipos de atendimento usados por padrão no relatório
// (1 Interno, 2 Ambulatório, 7 Exames Diversos, 100 Ambulatório Eletiva)
const TIPOS_RELATORIO_PADRAO = [1, 2, 7, 100];
const CARATER_ELETIVO = 1;

class ErroValidacao extends Error {
  constructor(msg) {
    super(msg);
    this.status = 400;
  }
}

/* ----------------------------- utilitários ----------------------------- */

function removerAcentos(texto) {
  return String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

// "João  da Silva" -> ['%joao%', '%da%', '%silva%'] (padrões para LIKE ALL)
function padroesBuscaNome(texto) {
  const termos = removerAcentos(texto)
    .toLowerCase()
    .replace(/['´`^~]/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => t.replace(/[\\%_]/g, (c) => `\\${c}`));
  if (termos.length === 0 || termos.join('').length < 3) {
    throw new ErroValidacao('Digite ao menos 3 letras do nome.');
  }
  return termos.map((t) => `%${t}%`);
}

// Aceita "DD/MM/AAAA" ou "AAAA-MM-DD"; devolve "AAAA-MM-DD"
function dataIso(valor, campo = 'data') {
  const s = String(valor || '').trim();
  let a, m, d;
  let r = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (r) [, d, m, a] = r;
  r = r || s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (r && !a) [, a, m, d] = r;
  if (!a) throw new ErroValidacao(`Informe a ${campo} no formato DD/MM/AAAA.`);
  const dt = new Date(Date.UTC(+a, +m - 1, +d));
  if (dt.getUTCFullYear() !== +a || dt.getUTCMonth() !== +m - 1 || dt.getUTCDate() !== +d) {
    throw new ErroValidacao(`A ${campo} informada não existe.`);
  }
  return `${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function inteiro(valor, campo = 'código') {
  const n = Number(String(valor || '').trim());
  if (!Number.isInteger(n) || n <= 0 || n > 2147483647) {
    throw new ErroValidacao(`Informe um ${campo} numérico válido.`);
  }
  return n;
}

function listaInteiros(valor) {
  if (valor === undefined || valor === null || valor === '') return [];
  const lista = Array.isArray(valor) ? valor : String(valor).split(',');
  return lista.map((v) => Number(String(v).trim())).filter((n) => Number.isInteger(n));
}

function variantesCpf(valor) {
  const d = String(valor || '').replace(/\D/g, '');
  if (d.length !== 11) throw new ErroValidacao('O CPF deve ter 11 dígitos.');
  return [d, `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`];
}

/* ------------------------------ pacientes ------------------------------ */

async function buscarPacientes(tipo, valor) {
  let filtro;
  let params;

  switch (tipo) {
    case 'nome':
      filtro = `(ghf.fn_normaliza(p.nome) LIKE ALL ($1::text[])
                 OR ghf.fn_normaliza(p.nome_social) LIKE ALL ($1::text[]))`;
      params = [padroesBuscaNome(valor)];
      break;
    case 'cpf':
      filtro = 'p.cpf = ANY ($1::text[])';
      params = [variantesCpf(valor)];
      break;
    case 'nascimento':
      filtro = 'p.data_nasc = $1::date';
      params = [dataIso(valor, 'data de nascimento')];
      break;
    case 'cns': {
      const cns = String(valor || '').replace(/\D/g, '');
      if (cns.length < 15) throw new ErroValidacao('O CNS deve ter 15 dígitos.');
      filtro = 'p.cns = $1';
      params = [cns];
      break;
    }
    case 'mae':
      filtro = 'ghf.fn_normaliza(p.mae) LIKE ALL ($1::text[])';
      params = [padroesBuscaNome(valor)];
      break;
    case 'codigo':
      filtro = 'p.paciente = $1';
      params = [inteiro(valor, 'código de paciente')];
      break;
    default:
      throw new ErroValidacao('Tipo de busca inválido.');
  }

  const { rows } = await db.query(
    `SELECT v.paciente, v.nome, v.nome_social, v.data_nasc, v.idade, v.sexo, v.cpf,
            v.mae, v.cidade_nome, v.uf, v.total_atendimentos, v.ultimo_atendimento, v.data_obito
       FROM ghf.pacientes_v v
      WHERE v.paciente IN (
              SELECT p.paciente FROM public.paciente p
               WHERE NOT coalesce(p.inativo, false) AND ${filtro})
      ORDER BY v.nome, v.data_nasc
      LIMIT ${LIMITE_PACIENTES + 1}`,
    params
  );

  return {
    itens: rows.slice(0, LIMITE_PACIENTES),
    limitado: rows.length > LIMITE_PACIENTES,
  };
}

async function obterPaciente(id) {
  const { rows } = await db.query('SELECT * FROM ghf.pacientes_v WHERE paciente = $1', [
    inteiro(id, 'código de paciente'),
  ]);
  return rows[0] || null;
}

async function atendimentosDoPaciente(id) {
  const { rows } = await db.query(
    `SELECT nro_intern, tipo_atendimento, data_intern, int_hora, data_alta, alta_hora,
            convenio_nome, medico_responsavel, situacao, carater,
            cid_definitivo, cid_definitivo_desc, cid_provisorio, cid_provisorio_desc
       FROM ghf.atendimentos_v
      WHERE paciente = $1
      ORDER BY entrada DESC, nro_intern DESC`,
    [inteiro(id, 'código de paciente')]
  );
  return rows;
}

/* ---------------------------- atendimentos ----------------------------- */

const COLUNAS_LISTA_ATENDIMENTO = `
  nro_intern, paciente, nome_paciente, data_nasc, tipo_atendimento, data_intern, int_hora,
  data_alta, alta_hora, convenio_nome, medico_responsavel, situacao, carater,
  cid_definitivo, cid_provisorio`;

async function buscarAtendimentos(tipo, valor, valorFim) {
  let filtro;
  let params;

  switch (tipo) {
    case 'nome':
      filtro = `paciente IN (SELECT p.paciente FROM public.paciente p
                              WHERE ghf.fn_normaliza(p.nome) LIKE ALL ($1::text[])
                                 OR ghf.fn_normaliza(p.nome_social) LIKE ALL ($1::text[]))`;
      params = [padroesBuscaNome(valor)];
      break;
    case 'data': {
      const ini = dataIso(valor, 'data');
      const fim = valorFim ? dataIso(valorFim, 'data final') : ini;
      if (fim < ini) throw new ErroValidacao('A data final deve ser maior ou igual à inicial.');
      filtro = 'data_intern BETWEEN $1::date AND $2::date';
      params = [ini, fim];
      break;
    }
    case 'codigo':
      filtro = 'nro_intern = $1';
      params = [inteiro(valor, 'número de atendimento')];
      break;
    case 'cpf':
      filtro = `paciente IN (SELECT p.paciente FROM public.paciente p WHERE p.cpf = ANY ($1::text[]))`;
      params = [variantesCpf(valor)];
      break;
    case 'paciente':
      filtro = 'paciente = $1';
      params = [inteiro(valor, 'código de paciente')];
      break;
    default:
      throw new ErroValidacao('Tipo de busca inválido.');
  }

  const { rows } = await db.query(
    `SELECT ${COLUNAS_LISTA_ATENDIMENTO}
       FROM ghf.atendimentos_v
      WHERE ${filtro}
      ORDER BY entrada DESC, nro_intern DESC
      LIMIT ${LIMITE_ATENDIMENTOS + 1}`,
    params
  );

  return {
    itens: rows.slice(0, LIMITE_ATENDIMENTOS),
    limitado: rows.length > LIMITE_ATENDIMENTOS,
  };
}

async function obterAtendimento(id) {
  const { rows } = await db.query(
    `SELECT a.*, p.alergias, p.idade AS idade_atual, p.data_obito
       FROM ghf.atendimentos_v a
       JOIN ghf.pacientes_v p ON p.paciente = a.paciente
      WHERE a.nro_intern = $1`,
    [inteiro(id, 'número de atendimento')]
  );
  return rows[0] || null;
}

async function evolucoesDoAtendimento(id) {
  const { rows } = await db.query(
    `SELECT id, tipo, data_hora, evolucao, profissional, categoria, conselho, registro, registro_profissional,
            reavaliacao, retroativa
       FROM ghf.evolucoes_v
      WHERE intern_id = $1
      ORDER BY data_hora, linha, id`,
    [inteiro(id, 'número de atendimento')]
  );
  return rows;
}

function agruparPor(lista, chave) {
  return lista.reduce((acc, item) => {
    (acc[item[chave]] = acc[item[chave]] || []).push(item);
    return acc;
  }, {});
}

// Prontuário completo do atendimento (usado na tela e no PDF)
async function obterProntuario(id) {
  const nro = inteiro(id, 'número de atendimento');
  const q = (sql) => db.query(sql, [nro]).then((r) => r.rows);

  const [
    atendimento,
    evolucoes,
    triagens,
    sinaisVitais,
    prescricoes,
    medicamentos,
    dietas,
    recomendacoes,
    procedimentos,
    exames,
    cids,
    resumosAlta,
    receitasAlta,
    receitasAltaItens,
    atestados,
    transferencias,
    obitos,
  ] = await Promise.all([
    obterAtendimento(nro),
    evolucoesDoAtendimento(nro),
    q('SELECT * FROM ghf.triagens_v WHERE intern_id = $1 ORDER BY hora_triagem, id'),
    q('SELECT * FROM ghf.sinais_vitais_v WHERE intern_id = $1 ORDER BY data_hora, id'),
    q('SELECT * FROM ghf.prescricoes_v WHERE intern_id = $1 ORDER BY data, hora_ini, id'),
    q('SELECT * FROM ghf.prescricao_medicamentos_v WHERE intern_id = $1 ORDER BY prescricao_id, id'),
    q('SELECT * FROM ghf.prescricao_dietas_v WHERE intern_id = $1 ORDER BY prescricao_id, id'),
    q('SELECT * FROM ghf.prescricao_recomendacoes_v WHERE intern_id = $1 ORDER BY prescricao_id, id'),
    q('SELECT * FROM ghf.procedimentos_v WHERE intern_id = $1 ORDER BY data_hora, id'),
    q('SELECT * FROM ghf.exames_v WHERE intern_id = $1 ORDER BY data_solicitacao, id'),
    q('SELECT * FROM ghf.cids_v WHERE intern_id = $1 ORDER BY data, id'),
    q('SELECT * FROM ghf.resumos_alta_v WHERE intern_id = $1 ORDER BY data_hora, id'),
    q('SELECT * FROM ghf.receitas_alta_v WHERE intern_id = $1 ORDER BY data_hora, id'),
    q('SELECT * FROM ghf.receitas_alta_itens_v WHERE intern_id = $1 ORDER BY receitaalta_id, id'),
    q('SELECT * FROM ghf.atestados_v WHERE intern_id = $1 ORDER BY data_hora, id'),
    q('SELECT * FROM ghf.transferencias_v WHERE intern_id = $1 ORDER BY data, hora, id'),
    q('SELECT * FROM ghf.obitos_v WHERE intern_id = $1'),
  ]);

  if (!atendimento) return null;

  const medsPorPresc = agruparPor(medicamentos, 'prescricao_id');
  const dietasPorPresc = agruparPor(dietas, 'prescricao_id');
  const recsPorPresc = agruparPor(recomendacoes, 'prescricao_id');
  const itensPorReceita = agruparPor(receitasAltaItens, 'receitaalta_id');

  return {
    atendimento,
    evolucoes,
    triagens,
    sinaisVitais,
    prescricoes: prescricoes.map((p) => ({
      ...p,
      medicamentos: medsPorPresc[p.id] || [],
      dietas: dietasPorPresc[p.id] || [],
      recomendacoes: recsPorPresc[p.id] || [],
    })),
    procedimentos,
    exames,
    cids,
    resumosAlta,
    receitasAlta: receitasAlta.map((r) => ({ ...r, itens: itensPorReceita[r.id] || [] })),
    atestados,
    transferencias,
    obito: obitos[0] || null,
  };
}

/* ------------------------------ cadastros ------------------------------ */

async function listarConvenios() {
  const { rows } = await db.query(
    `SELECT convenio, descricao, coalesce(desativado, false) AS desativado
       FROM public.convenio
      ORDER BY coalesce(desativado, false), descricao`
  );
  return rows;
}

async function listarTiposAtendimento() {
  const { rows } = await db.query(
    `SELECT tipo_pac, des_tipopac AS descricao
       FROM public.tipopac
      WHERE NOT coalesce(inativo, false)
      ORDER BY des_tipopac`
  );
  return rows.map((r) => ({ ...r, padrao: TIPOS_RELATORIO_PADRAO.includes(r.tipo_pac) }));
}

// Médicos que aparecem como responsável ou solicitante em algum atendimento,
// com o número de atendimentos em cada papel e a data do último.
async function listarMedicos() {
  const { rows } = await db.query(
    `WITH uso AS (
       SELECT med_responsavel AS id, count(*) AS resp, 0::bigint AS sol, max(data_intern) AS ultimo
         FROM public.intern WHERE med_responsavel IS NOT NULL GROUP BY 1
       UNION ALL
       SELECT med_solicitante, 0, count(*), max(data_intern)
         FROM public.intern WHERE med_solicitante IS NOT NULL GROUP BY 1
     )
     SELECT m.id,
            ghf.fn_limpa(m.nome) AS nome,
            ghf.fn_registro_fmt(coalesce(ghf.fn_conselho(m.tb302_siglaclasse), 'CRM'),
                                ghf.fn_uf(m.uf_crm), ghf.fn_registro_numero(m.crm2)) AS registro,
            coalesce(m.inativo, false) AS inativo,
            sum(u.resp)::int AS qtd_responsavel,
            sum(u.sol)::int  AS qtd_solicitante,
            max(u.ultimo)    AS ultimo_atendimento
       FROM uso u
       JOIN public.medicos m ON m.id = u.id
      GROUP BY m.id, m.nome, m.tb302_siglaclasse, m.uf_crm, m.crm2, m.inativo
      ORDER BY ghf.fn_normaliza(ghf.fn_limpa(m.nome))`
  );
  return rows;
}

/* ------------------------------ relatório ------------------------------ */

const PAPEIS_MEDICO = ['responsavel', 'solicitante', 'qualquer'];

function filtrosRelatorio(query) {
  const dataInicio = dataIso(query.dataInicio, 'data inicial');
  const dataFim = dataIso(query.dataFim, 'data final');
  if (dataFim < dataInicio) throw new ErroValidacao('A data final deve ser maior ou igual à inicial.');

  const papelMedico = String(query.papelMedico || 'responsavel').toLowerCase();
  if (!PAPEIS_MEDICO.includes(papelMedico)) throw new ErroValidacao('Papel do médico inválido.');

  const tipos = listaInteiros(query.tipos);
  return {
    dataInicio,
    dataFim,
    convenios: listaInteiros(query.convenios),
    tipos: tipos.length ? tipos : TIPOS_RELATORIO_PADRAO,
    medicos: listaInteiros(query.medicos),
    papelMedico,
    incluirEletivos: ['1', 'true', 'sim', 'on'].includes(String(query.incluirEletivos || '').toLowerCase()),
  };
}

// Nomes dos itens selecionados nos filtros (para cabeçalho do PDF e da tela)
async function descreverFiltros(filtros) {
  const [medicos, convenios, tipos] = await Promise.all([
    filtros.medicos.length
      ? db.query(
        `SELECT ghf.fn_limpa(nome) AS nome FROM public.medicos WHERE id = ANY ($1::int[]) ORDER BY 1`,
        [filtros.medicos]
      )
      : { rows: [] },
    filtros.convenios.length
      ? db.query(
        `SELECT descricao AS nome FROM public.convenio WHERE convenio = ANY ($1::int[]) ORDER BY 1`,
        [filtros.convenios]
      )
      : { rows: [] },
    db.query(`SELECT des_tipopac AS nome FROM public.tipopac WHERE tipo_pac = ANY ($1::int[]) ORDER BY 1`, [filtros.tipos]),
  ]);
  const nomes = (r) => r.rows.map((x) => x.nome);
  return { medicos: nomes(medicos), convenios: nomes(convenios), tipos: nomes(tipos) };
}

async function relatorioAtendimentos(filtros) {
  const params = [filtros.dataInicio, filtros.dataFim, filtros.tipos];
  let extra = '';
  if (!filtros.incluirEletivos) extra += ` AND caracintern_id IS DISTINCT FROM ${CARATER_ELETIVO}`;
  if (filtros.convenios.length) {
    params.push(filtros.convenios);
    extra += ` AND convenio = ANY ($${params.length}::int[])`;
  }
  if (filtros.medicos.length) {
    params.push(filtros.medicos);
    const p = `$${params.length}::int[]`;
    extra += {
      responsavel: ` AND med_responsavel = ANY (${p})`,
      solicitante: ` AND med_solicitante = ANY (${p})`,
      qualquer: ` AND (med_responsavel = ANY (${p}) OR med_solicitante = ANY (${p}))`,
    }[filtros.papelMedico];
  }

  const [{ rows }, descricao] = await Promise.all([
    db.query(
      `SELECT nro_intern, paciente, nome_paciente, data_nasc, tipo_atendimento, data_intern, int_hora,
              data_alta, alta_hora, convenio_nome, clinica_nome, carater,
              med_responsavel, medico_responsavel, medico_responsavel_registro,
              med_solicitante, medico_solicitante,
              cid_definitivo, cid_definitivo_desc, cid_provisorio, motivo_alta, situacao
         FROM ghf.atendimentos_v
        WHERE data_intern BETWEEN $1::date AND $2::date
          AND tipo_pac = ANY ($3::int[])
          AND NOT inativo
          ${extra}
        ORDER BY data_intern, int_hora, nro_intern`,
      params
    ),
    descreverFiltros(filtros),
  ]);

  const contar = (campo) =>
    Object.entries(
      rows.reduce((acc, r) => {
        const k = r[campo] || 'Não informado';
        acc[k] = (acc[k] || 0) + 1;
        return acc;
      }, {})
    )
      .map(([nome, qtd]) => ({ nome, qtd, percentual: rows.length ? (qtd / rows.length) * 100 : 0 }))
      .sort((a, b) => b.qtd - a.qtd || a.nome.localeCompare(b.nome));

  const dias = Math.round((Date.parse(filtros.dataFim) - Date.parse(filtros.dataInicio)) / 86400000) + 1;

  return {
    filtros: { ...filtros, descricao },
    itens: rows,
    resumo: {
      total: rows.length,
      pacientesDistintos: new Set(rows.map((r) => r.paciente)).size,
      emAberto: rows.filter((r) => !r.data_alta).length,
      dias,
      mediaDia: rows.length / dias,
      porMedico: contar('medico_responsavel'),
      porConvenio: contar('convenio_nome'),
      porTipo: contar('tipo_atendimento'),
      porCarater: contar('carater'),
      porSituacao: contar('situacao'),
    },
  };
}

module.exports = {
  ErroValidacao,
  buscarPacientes,
  obterPaciente,
  atendimentosDoPaciente,
  buscarAtendimentos,
  obterAtendimento,
  evolucoesDoAtendimento,
  obterProntuario,
  listarConvenios,
  listarTiposAtendimento,
  listarMedicos,
  filtrosRelatorio,
  relatorioAtendimentos,
  TIPOS_RELATORIO_PADRAO,
};
