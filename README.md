# GHospFake3 — Consulta de prontuários

Sistema **somente leitura** para consultar pacientes, prontuários e atendimentos do
sistema hospitalar antigo (PostgreSQL `ghosp`).

## Como usar

1. Copie `.env.example` para `.env` e preencha usuário/senha do banco.
2. Na primeira instalação (ou após atualizar), crie as views de consulta:
   execute `sql/ghf_views.sql` no banco (ex.: pelo pgAdmin). O script só cria
   o schema `ghf` com views e funções — não altera nenhuma tabela.
3. `npm install` e depois `npm start` (ou `launch.vbs`). O navegador abre em
   `http://localhost:3000`.

## Telas

- **Pacientes** — busca por nome (partes do nome, sem acento), CPF, nascimento,
  CNS, nome da mãe ou código. Cadastro completo, alergias, telefones e lista de
  atendimentos.
- **Atendimentos** — prontuário completo em abas: resumo/diagnósticos, evoluções
  e anamneses (com filtro por categoria e busca no texto), sinais vitais e
  triagem, prescrições, exames e procedimentos, resumo de alta, receitas e
  atestados. Exporta PDF.
- **Relatório** — atendimentos por período, médico (responsável, solicitante
  ou qualquer um dos dois), tipo, convênio e caráter, com indicadores e totais
  por médico na tela, PDF e planilha CSV. Os filtros ficam na URL, então o
  link do navegador pode ser salvo ou compartilhado.

Links diretos: `atendimento.html?id=189390&aba=evolucoes`,
`paciente.html?id=75700`, `relatorio.html?dataInicio=2024-01-01&dataFim=2024-01-31`.

## Segurança

- A conexão com o banco é aberta em modo `default_transaction_read_only`:
  o próprio PostgreSQL recusa qualquer escrita feita pela aplicação.
- Por padrão o servidor só aceita conexões da própria máquina (`HOST=127.0.0.1`).

## Estrutura

| Caminho | Conteúdo |
|---|---|
| `sql/ghf_views.sql` | Views/funções do schema `ghf` (remoção: `DROP SCHEMA ghf CASCADE`) |
| `services/prontuarioRepo.js` | Todas as consultas SQL da aplicação |
| `services/pdfService.js` | PDF do prontuário |
| `services/gerarRelatorioAtendimentos.js` | PDF do relatório |
| `services/pdfKit.js`, `services/format.js` | Layout e formatação compartilhados |
| `public/` | Telas (HTML + `app.js` + `styles.css`) |
| `complemento.sql` | Views antigas (substituídas pelas do schema `ghf`; não usadas mais) |
