# Relatório de melhorias — GHospFake3 (consulta de prontuários)

**Data:** 01/12/2026
**Escopo:** análise do código e do banco `ghosp` (PostgreSQL 12.20, ~31 GB), correção de consultas, inclusão de informações clínicas que não eram exibidas, nova interface e novos PDFs.

---

## 1. Resumo

- **Nenhum dado de tabela foi alterado.** No banco foram criados apenas 1 schema (`ghf`), 19 views e 4 funções, todos somente leitura.
- **Profissionais errados no PDF.** Foram corrigidas 4 views antigas (de `complemento.sql`) que mostravam o profissional errado ou em branco. Isso acontecia em 100% das prescrições, exames e procedimentos.
- **Mais informações no prontuário.** Agora ele mostra alergias, CIDs com descrição, sinais vitais, anamnese, categoria do profissional (médico, enfermeiro, psicólogo…) com conselho e registro, motivo da alta, leito, transferências, resumo de alta, receitas de alta, atestados e óbito.
- **Buscas mais precisas.** A busca por nome funciona sem acento e com as partes do nome em qualquer ordem. Também é possível buscar por CNS, nome da mãe, código e período de datas.
- **Nova interface.** O visual segue a identidade do hospital, o prontuário fica organizado em abas e o relatório tem visualização na tela e exportação em CSV.
- **Segurança.** A conexão com o banco ficou em modo somente leitura (garantido pelo próprio PostgreSQL), o acesso é só pela máquina local e o HTML das evoluções é sanitizado.

---

## 2. Garantia de que nenhum dado foi alterado

| Medida | Como foi feita |
|---|---|
| Análise do banco | Toda a análise usou conexões com `default_transaction_read_only=on`. |
| Criação de objetos | O script `sql/ghf_views.sql` contém apenas `CREATE SCHEMA`, `CREATE VIEW` e `CREATE FUNCTION`. Ele só apaga e recria views do próprio schema `ghf`. |
| Validação antes de aplicar | O script rodou primeiro dentro de uma transação com **ROLLBACK**, para testar sintaxe e desempenho. Só depois foi aplicado de verdade. |
| Bloqueio automático | O executor do script recusava qualquer `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `ALTER TABLE`, `DROP TABLE`, `CREATE TABLE` ou `CREATE INDEX`. |
| Aplicação | `config/database.js` abre todas as conexões em modo somente leitura. Teste feito: uma tentativa de `CREATE TABLE` foi recusada com *"cannot execute CREATE TABLE in a read-only transaction"*. |
| Reversão | Para remover tudo o que foi criado: `DROP SCHEMA ghf CASCADE;`. Nenhuma tabela é afetada. |

As views antigas de `complemento.sql` **não foram alteradas nem removidas**. A aplicação simplesmente deixou de usá-las.

---

## 3. Problemas encontrados e corrigidos

### 3.1 No banco e nas consultas

| # | Problema | Impacto | Correção |
|---|---|---|---|
| 1 | Em `prescricao.evolucoes_v`, a subconsulta `WHERE medicos.user_id = medicos.user_id` compara a coluna com ela mesma. | Toda evolução recebia o nome do **mesmo** profissional. O PDF só escapava porque recalculava o nome. | Nova view `ghf.evolucoes_v`, com o profissional ligado pelo `user_id` correto. |
| 2 | `vw_prescricaos`, `solicitacoes_exames_v` e `vw_prescricao_procedimentos` ligavam `medicos.id`, que é igual ao CRM, a colunas que na verdade guardam o **user_id** do sistema. | Profissional errado ou vazio em **100%** dos registros: 185.958 prescrições, 167.634 exames e 29.679 procedimentos. | As chaves de cada coluna foram mapeadas por taxa de correspondência, e foi criada a view `ghf.profissionais_v`. |
| 3 | Evoluções canceladas apareciam na tela e no PDF. | 1.195 evoluções canceladas eram exibidas como válidas. | Filtro `cancelado = false`. |
| 4 | O nome do paciente vinha de `intern.nome_paciente`, que é uma cópia gravada na abertura do atendimento. | Em 75 atendimentos esse nome estava diferente do cadastro atual. | O nome agora vem sempre de `paciente.nome`. |
| 5 | O relatório da tela usava `tipo_pac = 2` e o PDF usava `(1, 2, 7, 100)`. | A tela e o PDF davam totais diferentes. | Os tipos viraram filtro, com padrão `1, 2, 7, 100`, igual à sua alteração mais recente do PDF. |
| 6 | O filtro `caracintern_id NOT IN (1)` descartava sem aviso os atendimentos sem caráter preenchido (NULL). | Faltavam 3 atendimentos no relatório. | Trocado por `IS DISTINCT FROM 1`. Também passou a existir a opção "incluir eletivos". |
| 7 | Atendimentos inativos (99) entravam no relatório. | Totais inflados. | Agora são excluídos do relatório. Na tela continuam aparecendo, marcados como "Inativo". |
| 8 | 23 nomes de profissionais tinham TAB e espaços sobrando. | Aparecia um "•" estranho no PDF. | Nova função `ghf.fn_limpa()`. |
| 8a | **Número do CRM/COREN errado.** A coluna `medicos.crm` é um código interno (de 1 a 519, igual a `medicos.id`), e não o número do conselho. O número real está em `medicos.crm2`. Além disso, 132 cadastros estão sem sigla, há erros de digitação ("CMR", "crm") e alguns `crm2` contêm só a palavra "CRM" ou "COREN". | As evoluções mostravam, por exemplo, "CRM 15" quando o registro real era "CRM-SC 12767". | Novas funções `fn_conselho`, `fn_conselho_por_tipo`, `fn_registro_numero`, `fn_uf` e `fn_registro_fmt`. O registro agora sai no formato padrão "CONSELHO-UF número". Quando a sigla não está no cadastro, ela é deduzida pela função do profissional no registro (médico → CRM, enfermagem → COREN, psicólogo → CRP, fisioterapeuta → CREFITO, assistente social → CRESS, nutricionista → CRN, farmacêutico → CRF). Se não houver número válido, o registro não é exibido. |

### 3.2 Na aplicação

| # | Problema | Correção |
|---|---|---|
| 9 | A busca por nome exigia acento e ordem exatos ("joao" não achava "JOÃO"). | Busca sem acento e por partes do nome (`LIKE ALL`). Também procura no nome social. |
| 10 | A busca por data montava `DD-MM-AAAA` e só funcionava porque o servidor do banco está com `DateStyle = DMY`. | A data é validada e enviada em formato ISO. Datas inexistentes, como 31/02, são recusadas. |
| 11 | A busca por CPF falhava se o CPF estivesse gravado com pontuação. | São buscadas as duas formas, com e sem pontuação. |
| 12 | Datas eram convertidas com `new Date()` no Node e no navegador. | Risco de mostrar o dia anterior por causa do fuso, que foi a causa do commit "correção na data do relatório". Agora o banco devolve as datas como texto e elas são formatadas sem conversão de fuso. |
| 13 | **No Windows, a variável `port` do `.env` (porta do Postgres) é a mesma que `PORT`**, porque o Windows não diferencia maiúsculas de minúsculas. | A porta da aplicação passou a ser `APP_PORT`, e a do banco aceita `DB_PORT` (a chave `port` continua funcionando). |
| 14 | O servidor escutava em todas as interfaces, sem autenticação. | Qualquer computador da rede conseguia ler prontuários e encerrar o sistema pelo `/sair`. Agora escuta só em `127.0.0.1`; para liberar na rede, defina `HOST=0.0.0.0`. |
| 15 | O HTML das evoluções era inserido na página sem tratamento (risco de XSS). | Sanitização por lista de tags permitidas, sem nenhum atributo. Também trata os registros antigos gravados com HTML "escapado". |
| 16 | No PDF, o caminho do logo dependia da pasta de onde o sistema era iniciado. O layout era fixo (quebra a cada 13 linhas, `doc.y - 75`). O rodapé só aparecia na última página. | Layout reescrito: tabelas com quebra automática e cabeçalho repetido, "Página X de Y" em todas as páginas e caminho do logo absoluto. |
| 17 | Erros de validação voltavam como erro 500 genérico. | Mensagens claras com código 400 (ex.: "O CPF deve ter 11 dígitos") e tratamento central de erros. |

---

## 4. Objetos criados no banco (schema `ghf`)

| Objeto | Finalidade |
|---|---|
| `fn_normaliza(text)` | Minúsculas e sem acentos, para as buscas. |
| `fn_digitos(text)` | Só os dígitos (CPF, CNS). |
| `fn_idade(date, date)` | Idade por extenso ("34 anos", "5 meses", "3 dias"). |
| `fn_limpa(text)` | Remove TAB e espaços duplicados; devolve NULL se ficar vazio. |
| `profissionais_v` | user_id → nome, conselho (CRM, COREN, CRP…) e registro. |
| `pacientes_v` | Cadastro completo com cidade/UF, raça/cor, estado civil, **alergias ativas**, outros telefones, total de atendimentos, último atendimento e óbito. |
| `atendimentos_v` | Atendimento com tipo, convênio, clínica, setor, **caráter**, médico responsável e solicitante, **CIDs com descrição**, **motivo da alta**, leito, permanência, situação e idade no atendimento. |
| `evolucoes_v` | Evoluções multiprofissionais e anamneses, sem as canceladas, com **categoria do profissional** e conselho. |
| `triagens_v` | Triagem com IMC, Glasgow e fluxograma de Manchester. |
| `sinais_vitais_v` | Aferições de enfermagem em colunas (PA, FC, FR, Tax, SatO2, glicemia, diurese, Glasgow), sem itens cancelados. |
| `prescricoes_v` | Prescrição com profissional, quem liberou, se é adicional e se foi cancelada (com motivo). |
| `prescricao_medicamentos_v` | Medicamentos com dose, via, intervalo, SN/ACM, infusão e observação. |
| `prescricao_dietas_v`, `prescricao_recomendacoes_v` | Dietas e cuidados prescritos. |
| `procedimentos_v` | Procedimentos com profissional, quantidade e justificativa. |
| `exames_v` | Exames com hipótese diagnóstica, justificativa, solicitante e indicação de resultado recebido. |
| `cids_v` | CIDs registrados durante o atendimento, com descrição. |
| `resumos_alta_v` | Resumo de alta: tratamento, complicações e observações. |
| `receitas_alta_v`, `receitas_alta_itens_v` | Receitas de alta e seus itens. |
| `atestados_v` | Atestados: período, dias e acompanhante. |
| `transferencias_v` | Movimentação de leitos: origem, destino e motivo. |
| `obitos_v` | Óbito com CID. |

---

## 5. Interface

- **Visual unificado**, com as cores e o logo do hospital, barra de navegação fixa e um único `styles.css`. Os arquivos `paciente.css` e `atendimento.css` foram removidos.
- **Pacientes:** 6 tipos de busca com máscaras e dicas. O cadastro aparece organizado em grupos, com alerta de **alergias** em destaque, avisos de óbito e de cadastro inativo, e a lista de atendimentos com link direto para cada prontuário.
- **Atendimentos:** busca por nome, número, data ou período, ou CPF. O prontuário é dividido em abas:
  - Resumo
  - Evoluções, com filtro por categoria, busca no texto com destaque e ordem cronológica invertível
  - Sinais vitais e triagem
  - Prescrições, que podem ser expandidas e recolhidas
  - Exames e procedimentos
  - Alta e documentos
- **Relatório:** atalhos de período, filtros de tipo, convênio e caráter, indicadores (total e pacientes distintos), gráficos de barras por convênio, tipo e caráter, e tabela com link para cada atendimento. Exporta **PDF** e **CSV** (abre direto no Excel, com acentos corretos).
- **Relatório (2ª rodada):**
  - Filtro de **médicos** com busca por nome ou CRM, escolha de vários, e papel no atendimento: responsável, solicitante ou qualquer um.
  - A lista mostra o registro (CRM-UF nº), quantos atendimentos o médico tem naquele papel e a data do último atendimento. Os inativos ficam ocultos por padrão.
  - Filtros num painel lateral fixo, com os itens escolhidos em etiquetas removíveis, busca nos convênios e botão "Limpar".
  - Novos indicadores: em aberto (sem alta) e média por dia.
  - Novo gráfico **por médico responsável**. Clicar numa barra de qualquer gráfico filtra a tabela.
  - Tabela com busca (paciente, nº, médico, convênio, CID) e ordenação por coluna. Mostra o registro do médico responsável e, quando é outro, o solicitante.
  - Os filtros vão para a URL; o endereço do navegador pode ser salvo ou compartilhado.
  - PDF: lista os médicos, convênios e tipos filtrados, mais os novos indicadores e uma tabela "Quantidade por médico responsável".
  - CSV: novas colunas "Registro médico responsável" e "Médico solicitante".
  - Nova rota `GET /api/medicos`. Nenhum objeto novo no banco: usa as funções `ghf.fn_registro_*` já criadas.
- **Links diretos**, que podem ser salvos como favoritos: `atendimento.html?id=N&aba=evolucoes`, `paciente.html?id=N` e `relatorio.html?dataInicio=…&dataFim=…`.

### PDFs

- **Prontuário:** inclui todas as seções acima. Anamneses aparecem agrupadas, evoluções mostram categoria e conselho, medicamentos vêm em tabela por prescrição e sinais vitais também em tabela. Cabeçalho e rodapé em todas as páginas, com "Página X de Y".
- **Relatório:** em paisagem, em formato de tabela, com resumo por convênio, tipo, caráter e situação (quantidade e %). As suas alterações que ainda não estavam commitadas (filtro de convênio e percentuais) foram mantidas e incorporadas.

---

## 6. Desempenho medido

| Operação | Tempo |
|---|---|
| Busca de paciente por nome (sem acento, ~48 mil cadastros) | ~0,25 s |
| Prontuário completo (17 consultas em paralelo) | ~0,2 s; o maior do banco, com 256 evoluções, leva 0,4 s |
| PDF do prontuário | 0,1 a 0,9 s |
| Relatório de 1 mês (2.444 atendimentos) | 0,08 s na tela; CSV em 0,08 s |

---

## 7. Arquivos

| Arquivo | Situação |
|---|---|
| `sql/ghf_views.sql` | **Novo.** Views e funções. |
| `services/prontuarioRepo.js` | **Novo.** Todo o SQL da aplicação e as validações. |
| `services/pdfKit.js`, `services/format.js` | **Novos.** Layout e formatação dos PDFs. |
| `public/app.js` | **Novo.** Utilitários das telas: sanitização, máscaras, formatação. |
| `.env.example` | **Novo.** Modelo de configuração, sem senha. |
| `server.js` | Reescrito: novas rotas, CSV, erros 400/404/500, escuta só local. |
| `config/database.js` | Conexão somente leitura, datas como texto, variáveis configuráveis. |
| `services/pdfService.js`, `services/gerarRelatorioAtendimentos.js` | Reescritos. |
| `public/*.html`, `public/styles.css` | Nova interface. |
| `public/paciente.css`, `public/atendimento.css` | Removidos (substituídos por `styles.css`). |
| `README.md`, `package.json` | Atualizados. |

Nada foi commitado. As alterações estão no diretório de trabalho para você revisar.

---

## 8. Pontos de atenção e sugestões

1. **Escala de Manchester:** o campo `escala_manchester` tem valores de 0 a 5, mas o banco não tem uma tabela que diga o que cada número significa. Por isso o sistema mostra só o número, para não arriscar uma cor errada. Se você confirmar o mapeamento (ex.: 1 = vermelho … 5 = azul), basta incluir na view `ghf.triagens_v`.
2. **Acesso pela rede:** se outras máquinas acessavam o sistema, defina `HOST=0.0.0.0` no `.env`. Nesse caso, considere colocar autenticação: hoje não há login, e os dados são de pacientes (LGPD).
3. **Índices recomendados:** não foram criados, porque a orientação era só views e funções. Melhorariam receitas, atestados e procedimentos em bancos maiores; hoje o tempo já é aceitável (menos de 0,2 s).
   ```sql
   CREATE INDEX ON prescricao.receitaaltas (intern_id);
   CREATE INDEX ON prescricao.receitaaltaitens (receitaalta_id);
   CREATE INDEX ON prescricao.presatestados (intern_id);
   CREATE INDEX ON prescricao.presprocedimentos (intern_id);
   ```
4. **Views antigas:** as do `complemento.sql` (`prescricao.evolucoes_v`, `vw_prescricaos` etc.) continuam no banco, com os erros descritos na seção 3. Se nada mais as usar, podem ser removidas.
5. **Laudos de exames:** o banco só indica se o resultado foi recebido. Os laudos podem estar em `gestho.anexos` ou `gestho.filarelatoriofiles` (~4,8 GB), que não foram explorados. Fica como próximo passo, se for útil.
6. **`.env`:** recomendo renomear `port` para `DB_PORT` (ver o problema 13).
7. **Mudança nos números do relatório:** comparado à versão anterior, o total pode variar um pouco, porque agora os inativos são excluídos e os atendimentos sem caráter são incluídos.

---

## 9. Como foi verificado

- Todos os endpoints testados, incluindo os casos de erro: 26 chamadas, todas com o código esperado e sem erros no log.
- PDFs gerados e conferidos visualmente: prontuário curto, prontuário de 21 páginas e relatório de 31 páginas.
- Telas conferidas por captura em navegador headless: início, pacientes, cada aba do atendimento e relatório.
- Conexão somente leitura confirmada: o PostgreSQL recusou uma tentativa de escrita.
- Os arquivos temporários de teste com dados de pacientes (PDFs e capturas) foram apagados ao final.
