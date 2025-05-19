const { Pool } = require('pg');
require('dotenv').config();
const pool = new Pool({
    user: process.env.DB_USER,
    host: 'localhost',
    database: 'ghosp',
    password: process.env.DB_PASS,
    port: process.env.port,
});

module.exports = {
    query: (text, params) => pool.query(text, params),
}; 