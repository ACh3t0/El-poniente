const fs = require('node:fs');
const path = require('node:path');
const { getConnection, closeConnection } = require('../servicios/databaseLogin.service');

(async () => {
    try {
        const pool = await getConnection();
        const script = fs.readFileSync(path.join(__dirname, '../bitacora-inventario.sql'), 'utf8');
        for (const batch of script.split(/^\s*GO\s*\r?$/mi).filter(s => s.trim())) {
            await pool.request().query(batch);
        }
        console.log('Bitácora de inventario preparada. Los registros existentes se conservan.');
    } finally {
        await closeConnection();
    }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
