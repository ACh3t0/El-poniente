const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');

test('bitacora pagina 50 registros y valida filtros antes de consultar', async () => {
    const parametros = {};
    let consultas = 0;
    const context = { module: { exports: {} }, require(name) {
        if (name === './validacionComercial') return require('../servicios/validacionComercial');
        return { sql: { Int: 1, BigInt: 1 }, getConnection: async () => ({ request: () => ({
            input(k, t, v) { parametros[k] = v; return this; },
            async query(sql) {
                consultas++;
                assert.match(sql, /ORDER BY ajusteId DESC OFFSET/);
                return { recordset: Array.from({ length: 51 }, (_, ajusteId) => ({ ajusteId })) };
            }
        }) }) };
    } };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../servicios/inventario.service.js'), 'utf8'), context);
    const listar = context.module.exports.listarAjustes;
    const result = await listar(4, 2);
    assert.equal(result.ajustes.length, 50);
    assert.equal(result.hayMas, true);
    assert.equal(parametros.productoId, 4);
    assert.equal(parametros.offset, 50);
    for (const [id, pagina] of [[0, 1], [null, 0], [null, 1.5]]) {
        await assert.rejects(listar(id, pagina), e => e.status === 400);
    }
    assert.equal(consultas, 1);
});

test('solo administrador consulta la bitacora y el actor del ajuste procede de sesion', async () => {
    const express = require('express');
    const inventario = require('../servicios/inventario.service');
    const originalListar = inventario.listarAjustes;
    const originalAgregar = inventario.agregarExistencia;
    let actor;
    inventario.listarAjustes = async () => ({ ajustes: [], pagina: 1, hayMas: false });
    inventario.agregarExistencia = async (id, cantidad, userId) => { actor = userId; return {}; };
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        const role = Number(req.get('x-test-role'));
        req.session = role ? { user: { accountType: role, userId: 7 } } : {};
        next();
    });
    app.use('/api', require('../rutas/comercial'));
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const url = 'http://127.0.0.1:' + server.address().port;
    try {
        for (const [role, status] of [[0, 401], [1, 403], [3, 403], [2, 200]]) {
            const r = await fetch(url + '/api/inventario/bitacora', { headers: { 'x-test-role': String(role) } });
            assert.equal(r.status, status);
        }
        const r = await fetch(url + '/api/inventario/4/existencia', { method: 'PATCH',
            headers: { 'x-test-role': '2', 'Content-Type': 'application/json' },
            body: JSON.stringify({ cantidad: 1, motivo: 'Conteo', userId: 999 }) });
        assert.equal(r.status, 200);
        assert.equal(actor, 7);
    } finally {
        await new Promise(resolve => server.close(resolve));
        inventario.listarAjustes = originalListar;
        inventario.agregarExistencia = originalAgregar;
    }
});
