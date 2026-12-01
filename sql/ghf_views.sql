-- =====================================================================
--  GHospFake3 - Views e funções de consulta de prontuário (SOMENTE LEITURA)
-- ---------------------------------------------------------------------
--  * Nenhuma tabela é criada, alterada ou tem dados modificados.
--  * Todos os objetos ficam no schema "ghf" para não se misturarem com o
--    sistema legado. Para remover tudo:  DROP SCHEMA ghf CASCADE;
--  * O script é idempotente (pode ser executado várias vezes).
--
--  Convenções de chave de profissional descobertas na análise do banco:
--    - public.medicos.id é igual ao CRM/registro (medicos.id = medicos.crm)
--    - intern.med_responsavel / med_solicitante  -> medicos.id
--    - prtriagens.enfermeiro_id                  -> medicos.id
--    - prescricaos.medico_id, solexames.solicitante_id,
--      presprocedimentos.profissional_id, receitaaltas.medico_id,
--      resumoaltas.medico_id, presatestados.user_id, intcids.user_id,
--      prafericoes.profissional_id, evolucaomeds.user_id -> gestho.users.id
--    (as views antigas de complemento.sql usavam medicos.id para colunas
--     que guardam user_id, exibindo profissional errado ou vazio)
-- =====================================================================

CREATE SCHEMA IF NOT EXISTS ghf;
COMMENT ON SCHEMA ghf IS
  'Views/funções somente leitura do sistema de consulta de prontuários (GHospFake3). Pode ser removido com DROP SCHEMA ghf CASCADE sem afetar dados.';

-- Recria as views do schema ghf a cada execução (permite mudar colunas/tipos).
-- Afeta SOMENTE views do schema ghf.
DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'ghf' AND c.relkind = 'v'
  LOOP
    EXECUTE format('DROP VIEW IF EXISTS ghf.%I CASCADE', r.relname);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------
-- Funções utilitárias
-- ---------------------------------------------------------------------

-- Remove TAB/quebras/espaços duplicados e devolve NULL se vazio
-- (há nomes no cadastro com TAB e espaços sobrando no final)
CREATE OR REPLACE FUNCTION ghf.fn_limpa(p_texto text)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT NULLIF(btrim(regexp_replace(p_texto, '\s+', ' ', 'g')), '')
$$;

-- Texto em minúsculas e sem acentos (para busca "joao" encontrar "JOÃO").
-- Uso recomendado: ghf.fn_normaliza(nome) LIKE ALL (ARRAY['%joao%','%silva%'])
-- (sem regex de propósito: é avaliada em ~48 mil linhas a cada busca)
CREATE OR REPLACE FUNCTION ghf.fn_normaliza(p_texto text)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT lower(translate(coalesce(p_texto, ''),
    'ÁÀÂÃÄÅáàâãäåÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñÝýÿ''´`^~',
    'AAAAAAaaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNnYyy'))
$$;

-- Apenas os dígitos de um texto (CPF, CNS, telefone...)
CREATE OR REPLACE FUNCTION ghf.fn_digitos(p_texto text)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT regexp_replace(coalesce(p_texto, ''), '\D', '', 'g')
$$;

-- Idade por extenso: "34 anos", "1 ano", "5 meses", "12 dias"
CREATE OR REPLACE FUNCTION ghf.fn_idade(p_nasc date, p_ref date DEFAULT current_date)
RETURNS text
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT CASE
    WHEN p_nasc IS NULL OR p_ref IS NULL OR p_ref < p_nasc THEN NULL
    WHEN date_part('year', age(p_ref, p_nasc)) >= 1 THEN
      date_part('year', age(p_ref, p_nasc))::int ||
      CASE WHEN date_part('year', age(p_ref, p_nasc)) = 1 THEN ' ano' ELSE ' anos' END
    WHEN date_part('month', age(p_ref, p_nasc)) >= 1 THEN
      date_part('month', age(p_ref, p_nasc))::int ||
      CASE WHEN date_part('month', age(p_ref, p_nasc)) = 1 THEN ' mês' ELSE ' meses' END
    ELSE (p_ref - p_nasc) || CASE WHEN p_ref - p_nasc = 1 THEN ' dia' ELSE ' dias' END
  END
$$;

-- ---------------------------------------------------------------------
-- Profissionais (chave = gestho.users.id)
-- ---------------------------------------------------------------------
-- ---------------------------------------------------------------------
-- Registro profissional (conselho / UF / número)
--   ATENÇÃO: medicos.crm (smallint) é um código interno (= medicos.id),
--   NÃO é o número do conselho. O número real está em medicos.crm2.
-- ---------------------------------------------------------------------

-- Sigla do conselho padronizada (corrige minúsculas e o erro "CMR")
CREATE OR REPLACE FUNCTION ghf.fn_conselho(p_sigla text)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE upper(btrim(coalesce(p_sigla, '')))
           WHEN '' THEN NULL
           WHEN 'CMR' THEN 'CRM'
           ELSE upper(btrim(p_sigla))
         END
$$;

-- Conselho deduzido pela função do profissional (gestho.roles.tipo_profissional),
-- usado só quando o cadastro não tem a sigla preenchida
CREATE OR REPLACE FUNCTION ghf.fn_conselho_por_tipo(p_tipo text)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE p_tipo
           WHEN 'medico'             THEN 'CRM'
           WHEN 'enfermeiro'         THEN 'COREN'
           WHEN 'tecnico_enfermagem' THEN 'COREN'
           WHEN 'psicologo'          THEN 'CRP'
           WHEN 'fisioterapeuta'     THEN 'CREFITO'
           WHEN 'assistente_social'  THEN 'CRESS'
           WHEN 'nutricionista'      THEN 'CRN'
           WHEN 'farmaceutico'       THEN 'CRF'
         END
$$;

-- Número do registro: só aceita valores com dígitos (descarta "CRM", "COREN", vazio)
CREATE OR REPLACE FUNCTION ghf.fn_registro_numero(p_numero text)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN btrim(coalesce(p_numero, '')) ~ '\d' THEN btrim(p_numero) END
$$;

-- UF válida (2 letras) ou NULL
CREATE OR REPLACE FUNCTION ghf.fn_uf(p_uf text)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE WHEN upper(btrim(coalesce(p_uf, ''))) ~ '^[A-Z]{2}$' THEN upper(btrim(p_uf)) END
$$;

-- Registro no formato usual: "COREN-SC 676225", "CRM-SC 6811", "CRM 6811" (sem UF)
CREATE OR REPLACE FUNCTION ghf.fn_registro_fmt(p_conselho text, p_uf text, p_numero text)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT CASE
           WHEN p_numero IS NULL THEN NULL
           WHEN p_conselho IS NULL THEN 'Reg. ' || p_numero
           ELSE p_conselho || coalesce('-' || p_uf, '') || ' ' || p_numero
         END
$$;

CREATE OR REPLACE VIEW ghf.profissionais_v AS
SELECT
  u.id                                                          AS user_id,
  m.id                                                          AS medico_id,
  COALESCE(ghf.fn_limpa(m.nome), ghf.fn_limpa(uc.nome), u.email::text) AS nome,
  ghf.fn_conselho(m.tb302_siglaclasse)                          AS conselho,
  ghf.fn_registro_numero(m.crm2)                                AS registro,
  ghf.fn_uf(m.uf_crm)                                           AS uf_registro,
  ghf.fn_registro_fmt(ghf.fn_conselho(m.tb302_siglaclasse), ghf.fn_uf(m.uf_crm),
                      ghf.fn_registro_numero(m.crm2))           AS registro_profissional
FROM gestho.users u
LEFT JOIN public.medicos m    ON m.user_id  = u.id
LEFT JOIN gestho.userconfs uc ON uc.user_id = u.id;

COMMENT ON VIEW ghf.profissionais_v IS 'Nome e registro no conselho (ex.: COREN-SC 676225) do profissional a partir do user_id (gestho.users).';

-- ---------------------------------------------------------------------
-- Pacientes
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW ghf.pacientes_v AS
SELECT
  p.paciente,
  ghf.fn_limpa(p.nome)                           AS nome,
  ghf.fn_limpa(p.nome_social)                    AS nome_social,
  p.data_nasc,
  ghf.fn_idade(p.data_nasc)                       AS idade,
  p.sexo,
  CASE upper(p.sexo) WHEN 'M' THEN 'Masculino' WHEN 'F' THEN 'Feminino'
                     WHEN 'I' THEN 'Ignorado' ELSE p.sexo END AS sexo_desc,
  p.cpf,
  NULLIF(ghf.fn_digitos(p.cpf), '')               AS cpf_digitos,
  p.rg,
  p.cns,
  ghf.fn_limpa(p.mae)                            AS mae,
  ghf.fn_limpa(p.pai)                            AS pai,
  ghf.fn_limpa(p.responsavel)                    AS responsavel,
  p.responsavel_legal_nome,
  p.conjuge,
  p.profissao,
  p.email,
  p.endereco,
  p.nro_endereco,
  p.complemento,
  p.bairro,
  p.cep,
  cid.descricao                                   AS cidade_nome,
  est.sigla                                       AS uf,
  p.ddd_fone,
  p.fone,
  (SELECT string_agg(
            concat_ws(' ', CASE WHEN f.ddd IS NOT NULL THEN '(' || f.ddd || ')' END, f.numero,
                      CASE WHEN NULLIF(btrim(f.tipo), '') IS NOT NULL THEN '- ' || f.tipo END),
            ' | ' ORDER BY f.id)
     FROM gestho.pacientefones f
    WHERE f.paciente_id = p.paciente
      AND NULLIF(btrim(f.numero), '') IS NOT NULL) AS outros_telefones,
  p.tipo_sangue,
  cor.descricao                                   AS raca_cor,
  ec.descricao                                    AS estado_civil,
  p.naturalidade,
  p.inativo,
  (SELECT count(*)        FROM public.intern i WHERE i.paciente = p.paciente) AS total_atendimentos,
  (SELECT max(i.data_intern) FROM public.intern i WHERE i.paciente = p.paciente) AS ultimo_atendimento,
  (SELECT string_agg(DISTINCT coalesce(NULLIF(btrim(s.nome), ''), NULLIF(btrim(mm.nome), ''),
                                        NULLIF(btrim(a.alergias), '')), '; ')
     FROM gestho.alergias a
     LEFT JOIN gestho.substancias s   ON s.id  = a.substancia_id
     LEFT JOIN prescricao.matmeds mm  ON mm.id = a.matmed_id
    WHERE a.paciente_id = p.paciente
      AND NOT coalesce(a.inativo, false))         AS alergias,
  (SELECT o.data FROM public.obitos o WHERE o.paciente_id = p.paciente LIMIT 1) AS data_obito
FROM public.paciente p
LEFT JOIN public.cidade  cid ON cid.estado = p.estado AND cid.cidade = p.cidade
LEFT JOIN public.estado  est ON est.estado = p.estado
LEFT JOIN public.cor     cor ON cor.cor    = p.cor
LEFT JOIN public.estciv  ec  ON ec.estciv  = p.estciv;

COMMENT ON VIEW ghf.pacientes_v IS 'Cadastro completo do paciente com cidade/UF, alergias ativas, telefones e resumo de atendimentos.';

-- ---------------------------------------------------------------------
-- Atendimentos (cabeçalho completo)
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW ghf.atendimentos_v AS
SELECT
  i.nro_intern,
  i.paciente,
  ghf.fn_limpa(p.nome)                           AS nome_paciente,
  ghf.fn_limpa(p.nome_social)                    AS nome_social,
  p.data_nasc,
  ghf.fn_idade(p.data_nasc, i.data_intern)       AS idade_no_atendimento,
  p.sexo,
  p.cpf,
  p.cns,
  ghf.fn_limpa(p.mae)                            AS mae,
  i.tipo_pac,
  tp.des_tipopac                                 AS tipo_atendimento,
  i.data_intern,
  i.int_hora,
  (i.data_intern + coalesce(i.int_hora, time '00:00'))  AS entrada,
  i.data_alta,
  i.alta_hora,
  CASE WHEN i.data_alta IS NOT NULL
       THEN i.data_alta + coalesce(i.alta_hora, time '00:00') END AS saida,
  i.data_alta_med,
  i.alta_med_hora,
  CASE WHEN coalesce(i.inativo, false) THEN 'Inativo'
       WHEN i.data_alta IS NULL         THEN 'Em aberto'
       ELSE 'Com alta' END                       AS situacao,
  (coalesce(i.data_alta, current_date) - i.data_intern) AS dias_permanencia,
  i.convenio,
  c.descricao                                    AS convenio_nome,
  i.clinica,
  cl.descricao                                   AS clinica_nome,
  i.setor,
  st.descricao                                   AS setor_nome,
  i.caracintern_id,
  ca.descricao                                   AS carater,
  i.med_responsavel,
  ghf.fn_limpa(mr.nome)                          AS medico_responsavel,
  ghf.fn_registro_fmt(coalesce(ghf.fn_conselho(mr.tb302_siglaclasse), 'CRM'), ghf.fn_uf(mr.uf_crm),
                      ghf.fn_registro_numero(mr.crm2)) AS medico_responsavel_registro,
  i.med_solicitante,
  ghf.fn_limpa(ms.nome)                          AS medico_solicitante,
  i.cid_provisorio,
  cp.descricao                                   AS cid_provisorio_desc,
  i.cid_definitivo,
  cd.descricao                                   AS cid_definitivo_desc,
  i.cidsecundario_id                             AS cid_secundario,
  cs.descricao                                   AS cid_secundario_desc,
  i.diagnostico,
  i.id_motsusnovo                                AS motivo_alta_id,
  ma.descricao                                   AS motivo_alta,
  NULLIF(btrim(i.local_transf_alta), '')         AS local_transferencia,
  i.cid_obito,
  i.obito_numerodeclaracao,
  i.nro_guia,
  i.nro_intern_origem,
  q.quarto,
  l.leito,
  i.obs,
  coalesce(i.inativo, false)                     AS inativo
FROM public.intern i
JOIN public.paciente p            ON p.paciente   = i.paciente
LEFT JOIN public.tipopac tp       ON tp.tipo_pac  = i.tipo_pac
LEFT JOIN public.convenio c       ON c.convenio   = i.convenio
LEFT JOIN public.clinica cl       ON cl.clinica   = i.clinica
LEFT JOIN public.setor st         ON st.setor     = i.setor
LEFT JOIN gestho.caracinterns ca  ON ca.id        = i.caracintern_id
LEFT JOIN public.medicos mr       ON mr.id        = i.med_responsavel
LEFT JOIN public.medicos ms       ON ms.id        = i.med_solicitante
LEFT JOIN public.tcid cp          ON cp.cid       = i.cid_provisorio
LEFT JOIN public.tcid cd          ON cd.cid       = i.cid_definitivo
LEFT JOIN public.tcid cs          ON cs.cid       = i.cidsecundario_id
LEFT JOIN gestho.motivoscobrs ma  ON ma.codigo_sus = btrim(i.id_motsusnovo)
LEFT JOIN gestho.leitos l         ON l.id         = i.leito_id
LEFT JOIN gestho.quartos q        ON q.id         = l.quarto_id;

COMMENT ON VIEW ghf.atendimentos_v IS 'Atendimento com paciente, tipo, convênio, clínica, setor, caráter, médicos, CIDs (com descrição), motivo de alta e leito.';

-- ---------------------------------------------------------------------
-- Evoluções (multiprofissionais + anamneses), sem as canceladas
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW ghf.evolucoes_v AS
SELECT
  e.id,
  e.intern_id,
  e.tipo,                                   -- 'EVOLUCAO' ou 'ANAMNESE'
  e.linha,
  e.data_hora,
  e.evolucao,
  e.user_id,
  pr.nome                                   AS profissional,
  -- Sigla do cadastro; se vazia, deduzida pela função do profissional no registro
  coalesce(pr.conselho, ghf.fn_conselho_por_tipo(r.tipo_profissional)) AS conselho,
  pr.uf_registro,
  pr.registro,
  ghf.fn_registro_fmt(coalesce(pr.conselho, ghf.fn_conselho_por_tipo(r.tipo_profissional)),
                      pr.uf_registro, pr.registro) AS registro_profissional,
  r.title                                   AS categoria,
  coalesce(e.reavaliacao, false)            AS reavaliacao,
  coalesce(e.retroativa, false)             AS retroativa
FROM prescricao.evolucaomeds_auxs e
LEFT JOIN ghf.profissionais_v pr ON pr.user_id = e.user_id
LEFT JOIN gestho.roles r         ON r.id       = e.role_id
WHERE NOT coalesce(e.cancelado, false);

COMMENT ON VIEW ghf.evolucoes_v IS 'Evoluções não canceladas + anamneses, com nome e categoria (médico, enfermeiro...) do profissional.';

-- ---------------------------------------------------------------------
-- Triagens
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW ghf.triagens_v AS
SELECT
  t.id,
  t.intern_id,
  t.hora_triagem,
  ghf.fn_limpa(m.nome)                      AS profissional,
  t.queixa,
  t.peso_kg,
  t.estatura_cm,
  CASE WHEN t.peso_kg > 0 AND t.estatura_cm > 0
       THEN round((t.peso_kg / ((t.estatura_cm / 100.0) ^ 2))::numeric, 1) END AS imc,
  t.temperatura,
  t.pa_max,
  t.pa_min,
  t.freq_respiratoria,
  t.pulsacao,
  t.glicemia,
  t.sat_so2,
  CASE WHEN t.glasgow_ocular IS NOT NULL OR t.glasgow_motor IS NOT NULL OR t.glasgow_verbal IS NOT NULL
       THEN coalesce(t.glasgow_ocular, 0) + coalesce(t.glasgow_motor, 0) + coalesce(t.glasgow_verbal, 0)
  END                                       AS glasgow,
  t.gestante,
  t.escala_manchester,
  fm.nome                                   AS fluxo_manchester,
  t.anotacoes_enfermagem
FROM prescricao.prtriagens t
LEFT JOIN public.medicos m                 ON m.id  = t.enfermeiro_id
LEFT JOIN prescricao.fluxomanchesters fm   ON fm.id = t.fluxomanchester_id;

-- ---------------------------------------------------------------------
-- Sinais vitais (aferições de enfermagem), uma linha por aferição
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW ghf.sinais_vitais_v AS
SELECT
  a.id,
  a.intern_id,
  a.data_hora,
  pr.nome                                                         AS profissional,
  max(i.valor) FILTER (WHERE i.prindafericao_id = 4)              AS pa_max,
  max(i.valor) FILTER (WHERE i.prindafericao_id = 5)              AS pa_min,
  max(i.valor) FILTER (WHERE i.prindafericao_id = 7)              AS freq_cardiaca,
  max(i.valor) FILTER (WHERE i.prindafericao_id = 6)              AS freq_respiratoria,
  max(i.valor) FILTER (WHERE i.prindafericao_id = 9)              AS temperatura,
  max(i.valor) FILTER (WHERE i.prindafericao_id = 8)              AS sat_o2,
  max(i.valor) FILTER (WHERE i.prindafericao_id = 3)              AS glicemia,
  max(i.valor) FILTER (WHERE i.prindafericao_id = 14)             AS diurese,
  CASE WHEN a.glasgow_ocular IS NOT NULL OR a.glasgow_motor IS NOT NULL OR a.glasgow_verbal IS NOT NULL
       THEN coalesce(a.glasgow_ocular, 0) + coalesce(a.glasgow_motor, 0) + coalesce(a.glasgow_verbal, 0)
  END                                                             AS glasgow,
  string_agg(ind.nome || ': ' || i.valor, '; ' ORDER BY ind.nome)
    FILTER (WHERE i.prindafericao_id NOT IN (3,4,5,6,7,8,9,14)
              AND NULLIF(btrim(i.valor), '') IS NOT NULL)        AS outros,
  string_agg(NULLIF(btrim(i.obs), ''), '; ')                      AS obs
FROM prescricao.prafericoes a
JOIN prescricao.prafericaois i            ON i.prafericao_id = a.id
LEFT JOIN prescricao.prindafericoes ind   ON ind.id = i.prindafericao_id
LEFT JOIN ghf.profissionais_v pr          ON pr.user_id = a.profissional_id
WHERE NOT EXISTS (SELECT 1 FROM prescricao.prafericaoicanceladas c WHERE c.prafericaoi_id = i.id)
GROUP BY a.id, a.intern_id, a.data_hora, pr.nome, a.glasgow_ocular, a.glasgow_motor, a.glasgow_verbal;

COMMENT ON VIEW ghf.sinais_vitais_v IS 'Aferições de sinais vitais pivotadas (PA, FC, FR, Tax, SatO2, glicemia, diurese, Glasgow), sem itens cancelados.';

-- ---------------------------------------------------------------------
-- Prescrições e seus itens
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW ghf.prescricoes_v AS
SELECT
  p.id,
  p.intern_id,
  p.data,
  p.hora_ini,
  p.horas_validade,
  p.validade,
  p.data_liberacao,
  coalesce(p.adicional, false)              AS adicional,
  p.tipo_prescricao,
  NULLIF(btrim(p.observacao), '')           AS observacao,
  p.peso,
  p.altura,
  pr.nome                                   AS profissional,
  pl.nome                                   AS liberado_por,
  cp.motivo                                 AS motivo_cancelamento,
  (cp.id IS NOT NULL)                       AS cancelada
FROM prescricao.prescricaos p
LEFT JOIN ghf.profissionais_v pr ON pr.user_id = p.medico_id
LEFT JOIN ghf.profissionais_v pl ON pl.user_id = p.medicoliberou_id
LEFT JOIN LATERAL (
  SELECT c.id, c.motivo FROM prescricao.prcancelaprescs c
   WHERE c.prescricao_id = p.id ORDER BY c.id DESC LIMIT 1
) cp ON true;

CREATE OR REPLACE VIEW ghf.prescricao_medicamentos_v AS
SELECT
  r.id,
  r.prescricao_id,
  p.intern_id,
  r.matmed_nome                             AS medicamento,
  r.dose,
  r.unidade_nm                              AS unidade,
  r.viaaplic_via                            AS via,
  r.intervalo_nm                            AS intervalo,
  coalesce(r.se_necessario, false)          AS se_necessario,
  coalesce(r.acm, false)                    AS acm,
  coalesce(r.medicamento_do_paciente, false) AS medicamento_do_paciente,
  r.correr_em,
  r.correr_em_tempo,
  r.velocidade_infusao,
  r.velocidade_infusao_unidade,
  NULLIF(btrim(r.obs), '')                  AS obs
FROM prescricao.receitas r
JOIN prescricao.prescricaos p ON p.id = r.prescricao_id
WHERE NOT coalesce(r.cancelado, false);

CREATE OR REPLACE VIEW ghf.prescricao_dietas_v AS
SELECT
  d.id,
  d.prescricao_id,
  p.intern_id,
  d.nm_dieta                                AS dieta,
  d.qtde,
  d.unidade,
  d.intervalo_nm                            AS intervalo,
  NULLIF(btrim(d.recomendacao), '')         AS recomendacao
FROM prescricao.presdietas d
JOIN prescricao.prescricaos p ON p.id = d.prescricao_id
WHERE NOT coalesce(d.cancelado, false);

CREATE OR REPLACE VIEW ghf.prescricao_recomendacoes_v AS
SELECT
  r.id,
  r.prescricao_id,
  p.intern_id,
  r.recomendacao,
  NULLIF(btrim(r.complemento), '')          AS complemento,
  r.intervalo_nm                            AS intervalo,
  coalesce(r.senecessario, false)           AS se_necessario
FROM prescricao.presrecs r
JOIN prescricao.prescricaos p ON p.id = r.prescricao_id
WHERE NOT coalesce(r.cancelado, false);

CREATE OR REPLACE VIEW ghf.procedimentos_v AS
SELECT
  pp.id,
  pp.prescricao_id,
  pp.intern_id,
  pp.created_at                             AS data_hora,
  pp.procedimento_id,
  pc.nm_proc                                AS procedimento,
  pp.qtde,
  NULLIF(btrim(pp.complemento), '')         AS complemento,
  NULLIF(btrim(pp.justificativa), '')       AS justificativa,
  pr.nome                                   AS profissional
FROM prescricao.presprocedimentos pp
LEFT JOIN public.proc pc          ON pc.id_proc  = pp.procedimento_id
LEFT JOIN ghf.profissionais_v pr  ON pr.user_id  = pp.profissional_id
WHERE NOT coalesce(pp.cancelado, false);

-- ---------------------------------------------------------------------
-- Exames solicitados
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW ghf.exames_v AS
SELECT
  se.id,
  se.intern_id,
  se.prescricao_id,
  se.solcab_id,
  se.created_at                             AS data_solicitacao,
  se.procedimento_id,
  pc.nm_proc                                AS exame,
  NULLIF(btrim(se.complemento), '')         AS complemento,
  se.status,
  coalesce(se.particular, false)            AS particular,
  sc.tipo_exame,
  sc.horario_coleta,
  NULLIF(btrim(sc.hipoteses_diagnosticas), '') AS hipoteses_diagnosticas,
  NULLIF(btrim(sc.justificativa), '')       AS justificativa,
  coalesce(pr.nome, sc.solicitante_nome)    AS solicitante,
  EXISTS (SELECT 1 FROM prescricao.solexameresults rs
           WHERE rs.solexame_id = se.id AND coalesce(rs.recebido, false)) AS resultado_recebido
FROM prescricao.solexames se
LEFT JOIN public.proc pc           ON pc.id_proc = se.procedimento_id
LEFT JOIN prescricao.solcabs sc    ON sc.id      = se.solcab_id
LEFT JOIN ghf.profissionais_v pr   ON pr.user_id = se.solicitante_id
WHERE NOT coalesce(se.cancelado, false);

-- ---------------------------------------------------------------------
-- CIDs registrados no atendimento
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW ghf.cids_v AS
SELECT
  ic.id,
  ic.intern_id,
  ic.data,
  ic.cid_id                                 AS cid,
  t.descricao                               AS descricao,
  NULLIF(btrim(ic.obs), '')                 AS obs,
  pr.nome                                   AS profissional
FROM prescricao.intcids ic
LEFT JOIN public.tcid t           ON t.cid      = ic.cid_id
LEFT JOIN ghf.profissionais_v pr  ON pr.user_id = ic.user_id
WHERE NOT coalesce(ic.cancelado, false);

-- ---------------------------------------------------------------------
-- Documentos de alta: resumo, receitas e atestados
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW ghf.resumos_alta_v AS
SELECT
  ra.id,
  ra.intern_id,
  ra.created_at                             AS data_hora,
  pr.nome                                   AS profissional,
  NULLIF(btrim(ra.resumoalta), '')          AS resumo,
  NULLIF(btrim(ra.tratamento), '')          AS tratamento,
  NULLIF(btrim(ra.complicacao), '')         AS complicacao,
  NULLIF(btrim(ra.observacoes), '')         AS observacoes
FROM prescricao.resumoaltas ra
LEFT JOIN ghf.profissionais_v pr ON pr.user_id = ra.medico_id
WHERE NOT coalesce(ra.cancelado, false);

CREATE OR REPLACE VIEW ghf.receitas_alta_v AS
SELECT
  ra.id,
  ra.intern_id,
  ra.created_at                             AS data_hora,
  pr.nome                                   AS profissional,
  pr.conselho,
  pr.registro,
  pr.registro_profissional,
  NULLIF(btrim(ra.obs), '')                 AS obs,
  NULLIF(btrim(ra.receita_bloco), '')       AS receita_texto
FROM prescricao.receitaaltas ra
LEFT JOIN ghf.profissionais_v pr ON pr.user_id = ra.medico_id
WHERE NOT coalesce(ra.inativo, false);

CREATE OR REPLACE VIEW ghf.receitas_alta_itens_v AS
SELECT
  it.id,
  it.receitaalta_id,
  ra.intern_id,
  it.matmed_nome                            AS medicamento,
  it.dose,
  it.unidade_nm                             AS unidade,
  it.viaaplic_nm                            AS via,
  it.intervalo_nm                           AS intervalo,
  it.duracao_trat                           AS duracao,
  it.qtde,
  it.uso,
  NULLIF(btrim(it.modo_usar), '')           AS modo_usar
FROM prescricao.receitaaltaitens it
JOIN prescricao.receitaaltas ra ON ra.id = it.receitaalta_id
WHERE NOT coalesce(ra.inativo, false);

CREATE OR REPLACE VIEW ghf.atestados_v AS
SELECT
  a.id,
  a.intern_id,
  a.created_at                              AS data_hora,
  pr.nome                                   AS profissional,
  a.data_ini,
  a.data_fin,
  CASE WHEN a.data_ini IS NOT NULL AND a.data_fin IS NOT NULL
       THEN a.data_fin - a.data_ini + 1 END AS dias,
  a.horas,
  coalesce(a.acompanhante, false)           AS acompanhante,
  NULLIF(btrim(a.nome_acompanhante), '')    AS nome_acompanhante,
  NULLIF(btrim(a.obs), '')                  AS obs
FROM prescricao.presatestados a
LEFT JOIN ghf.profissionais_v pr ON pr.user_id = a.user_id;

-- ---------------------------------------------------------------------
-- Transferências de leito e óbitos
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW ghf.transferencias_v AS
SELECT
  t.id_inttrf                               AS id,
  t.nro_intern                              AS intern_id,
  t.data,
  t.hora,
  concat_ws(' / ', so.descricao, qo.quarto, lo.leito) AS origem,
  concat_ws(' / ', sd.descricao, qd.quarto, ld.leito) AS destino,
  mt.descricao                              AS motivo,
  NULLIF(btrim(t.obs), '')                  AS obs
FROM public.inttrf t
LEFT JOIN gestho.leitos  lo ON lo.id = t.leitoorig_id
LEFT JOIN gestho.quartos qo ON qo.id = lo.quarto_id
LEFT JOIN public.setor   so ON so.setor = qo.setor_id
LEFT JOIN gestho.leitos  ld ON ld.id = t.leitodest_id
LEFT JOIN gestho.quartos qd ON qd.id = ld.quarto_id
LEFT JOIN public.setor   sd ON sd.setor = qd.setor_id
LEFT JOIN gestho.motivotransfs mt ON mt.id = t.motivotransf_id;

CREATE OR REPLACE VIEW ghf.obitos_v AS
SELECT
  o.id,
  o.intern_id,
  o.paciente_id,
  o.data,
  o.hora,
  o.docobito                                AS declaracao,
  o.tcid                                    AS cid,
  t.descricao                               AS cid_desc
FROM public.obitos o
LEFT JOIN public.tcid t ON t.cid = o.tcid;
