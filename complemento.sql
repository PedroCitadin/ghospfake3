CREATE OR REPLACE VIEW public.atendimento_paciente_v AS
SELECT 
    i.nro_intern,
    t.des_tipopac AS tipo_pac,
    i.paciente,
    i.data_intern,
    i.int_hora,
    i.data_alta,
    i.alta_hora,
    i.cid_definitivo,
    c.descricao AS convenio,
    i.med_responsavel,
    m.nome AS medico,
    p.nome,
    p.data_nasc,
    p.sexo,
    p.cpf,
    p.mae
FROM public.intern i
LEFT JOIN tipopac t      ON t.tipo_pac  = i.tipo_pac
LEFT JOIN convenio c     ON c.convenio  = i.convenio
LEFT JOIN medicos  m     ON m.id        = i.med_responsavel
INNER JOIN public.paciente p ON p.paciente = i.paciente;




CREATE OR REPLACE VIEW prescricao.triagens_v AS
SELECT 
    id,
    intern_id,
    hora_triagem,
    enfermeiro_id,
    (SELECT nome FROM medicos WHERE id = enfermeiro_id) AS enf,
    queixa,
    peso_kg,
    estatura_cm,
    temperatura,
    pa_max,
    pa_min,
    freq_respiratoria,
    pulsacao,
    glicemia,
    sat_so2,
    anotacoes_enfermagem,
    escala_manchester
FROM prescricao.prtriagens;


CREATE OR REPLACE VIEW prescricao.evolucoes_v AS
SELECT 
    id,
    evolucao,
    user_id,
    (SELECT nome FROM medicos WHERE user_id = user_id limit 1) AS profissional,
	intern_id,
    data_hora
FROM prescricao.evolucaomeds
union
SELECT 
    id,
    evolucao,
    user_id,
    (SELECT nome FROM medicos WHERE user_id = user_id limit 1) AS profissional,
	intern_id,
    data_hora
FROM prescricao.evolucaomeds_auxs;

CREATE OR REPLACE VIEW prescricao.solicitacoes_exames_v AS
SELECT
    se.id,
    se.procedimento_id,
    p.nm_proc AS procedimento,
    se.intern_id,
    se.prescricao_id,
    se.solicitante_id,
    se.updated_at,
    m.nome AS profissional
FROM prescricao.solexames se
  LEFT JOIN public.proc p ON p.id_proc = se.procedimento_id
  LEFT JOIN medicos m ON m.id = se.solicitante_id
WHERE se.cancelado = false;




CREATE OR REPLACE VIEW prescricao.vw_prescricao_procedimentos AS
SELECT 
    pr.id,
    pr.prescricao_id,
    pr.intern_id,
    pr.procedimento_id,
    (SELECT nm_proc 
       FROM public.proc 
       WHERE id_proc = pr.procedimento_id) AS procedimento,
    pr.profissional_id,
    (SELECT nome 
       FROM medicos 
       WHERE id = pr.profissional_id) AS profissional,
    pr.complemento,
    pr.updated_at
FROM prescricao.presprocedimentos pr
WHERE pr.cancelado = false;


CREATE OR REPLACE VIEW prescricao.vw_prescricaos AS
SELECT 
    id,
    data, 
    intern_id,
    medico_id,
    (SELECT nome FROM medicos WHERE id = medico_id) AS profissional,
    hora_ini,
    horas_validade
FROM prescricao.prescricaos;

CREATE OR REPLACE VIEW prescricao.vw_pres_recs AS
SELECT 
    id,
    prescricao_id,
    recomendacao,
    complemento,
    intervalo_nm,
    hora_ini,
    intern_id
FROM prescricao.presrecs
WHERE cancelado = false;

CREATE OR REPLACE VIEW prescricao.vw_receitas AS
SELECT
    id,
    prescricao_id,
    matmed_nome,
    unidade_nm,
    dose,
    viaaplic_via,
    obs,
    intervalo_nm
FROM prescricao.receitas
WHERE cancelado = false;

CREATE OR REPLACE VIEW prescricao.vw_presdietas AS
SELECT 
    id,
    prescricao_id,
    nm_dieta,
    recomendacao
FROM prescricao.presdietas
WHERE cancelado = false;



