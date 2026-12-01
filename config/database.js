const { Pool, types } = require('pg');
require('dotenv').config();

// Datas e timestamps "sem fuso" voltam como texto ("2024-03-05" / "2024-03-05 14:30:00").
// Evita o deslocamento de fuso ao converter para Date no Node/navegador
// (ex.: 05/03 aparecendo como 04/03).
types.setTypeParser(1082, (v) => v); // date
types.setTypeParser(1114, (v) => v); // timestamp without time zone

const pool = new Pool({
  user: process.env.DB_USER,
  host: process.env.DB_HOST || 'localhost',
  database: process.env.DB_NAME || 'ghosp',
  password: process.env.DB_PASS,
  port: Number(process.env.DB_PORT || process.env.port || 5432),
  max: 5,
  application_name: 'ghospfake3-consulta',
  // Proteção: a aplicação é somente consulta. Qualquer tentativa de escrita
  // é rejeitada pelo próprio PostgreSQL. Timeout evita consultas presas.
  options: '-c default_transaction_read_only=on -c statement_timeout=60000',
});

pool.on('error', (err) => {
  console.error('Erro inesperado na conexão com o banco:', err.message);
});

module.exports = {
  query: (text, params) => pool.query(text, params),
  pool,
};
