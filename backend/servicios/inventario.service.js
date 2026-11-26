const { sql, getConnection } = require("./databaseLogin.service");
const { exigir, idValido, decimalValido } = require("./validacionComercial");

const consultaProductos = `SELECT i.*, CAST(CASE WHEN i.existencia <> 0
    OR EXISTS (SELECT 1 FROM dbo.detalleVenta d WHERE d.productoId=i.productoId)
    OR EXISTS (SELECT 1 FROM dbo.compras c WHERE c.productoId=i.productoId)
    OR EXISTS (SELECT 1 FROM dbo.ajustesInventario a WHERE a.productoId=i.productoId)
    OR EXISTS (SELECT 1 FROM dbo.produccion p WHERE p.materiaPrimaId=i.productoId OR p.productoId=i.productoId)
    THEN 0 ELSE 1 END AS bit) AS permiteCambiarUnidadTipo
    FROM dbo.inventario i`;

async function listarInventario() {
    const pool = await getConnection();
    return (await pool.request().query(`${consultaProductos} ORDER BY i.nombre, i.productoId`)).recordset.map(p => ({ ...p, productoId: Number(p.productoId) }));
}

async function obtenerProducto(productoId) {
    exigir(idValido(productoId), "Producto no válido.");
    const pool = await getConnection();
    const resultado = await pool.request().input("productoId", sql.Int, productoId)
        .query(`${consultaProductos} WHERE i.productoId = @productoId`);
    exigir(resultado.recordset.length, "Producto no encontrado.", 404);
    return { ...resultado.recordset[0], productoId: Number(resultado.recordset[0].productoId) };
}

// Crear admite existencias iniciales; editar actualiza todos los campos del producto.
async function guardarProducto(datos, productoId = null) {
    exigir(datos && typeof datos === "object", "Envía los datos del producto.");
    const { nombre, descripcion = null, unidad = "pieza", existencia = 0,
        stockMinimo = 0, precioVenta, tipo = "Terminado", isActive = true } = datos;
    exigir(typeof nombre === "string" && nombre.trim().length > 0 && nombre.trim().length <= 100,
        "El nombre debe tener entre 1 y 100 caracteres.");
    exigir(descripcion === null || (typeof descripcion === "string" && descripcion.length <= 255),
        "La descripción debe tener hasta 255 caracteres.");
    exigir(typeof unidad === "string" && unidad.trim().length > 0 && unidad.trim().length <= 20,
        "La unidad debe tener entre 1 y 20 caracteres.");
    exigir(decimalValido(existencia, 3) && decimalValido(stockMinimo, 3) && decimalValido(precioVenta, 2),
        "Revisa existencias, stock mínimo y precio: deben ser números no negativos, con hasta 3 decimales para cantidades y 2 para precios.");
    exigir(["Terminado", "Materia prima"].includes(tipo), "Tipo de inventario no válido.");
    exigir(typeof isActive === "boolean", "El estado debe ser verdadero o falso.");
    exigir(productoId === null || idValido(productoId), "Producto no válido.");
    const pool = await getConnection();
    const prepararPeticion = conexion => conexion.request()
        .input("nombre", sql.NVarChar(100), nombre.trim())
        .input("descripcion", sql.NVarChar(255), descripcion)
        .input("unidad", sql.NVarChar(20), unidad.trim())
        .input("existencia", sql.Decimal(12, 3), existencia)
        .input("stockMinimo", sql.Decimal(12, 3), stockMinimo)
        .input("precioVenta", sql.Decimal(12, 2), precioVenta)
        .input("tipo", sql.VarChar(20), tipo)
        .input("isActive", sql.Bit, isActive);
    let resultado;
    if (productoId === null) {
        resultado = await prepararPeticion(pool).query(`
            INSERT INTO dbo.inventario (nombre, descripcion, unidad, existencia, stockMinimo, precioVenta, tipo, isActive)
            OUTPUT INSERTED.*
            VALUES (@nombre, @descripcion, @unidad, @existencia, @stockMinimo, @precioVenta, @tipo, @isActive)
        `);
    } else {
        const tx = new sql.Transaction(pool);
        await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
        try {
            const consulta = await tx.request().input("productoId", sql.Int, productoId)
                .query(`${consultaProductos.replace('FROM dbo.inventario i', 'FROM dbo.inventario i WITH (UPDLOCK, HOLDLOCK)')} WHERE i.productoId=@productoId`);
            exigir(consulta.recordset.length, "Producto no encontrado.", 404);
            const actual = consulta.recordset[0];
            const cambiaUnidadTipo = actual.unidad !== unidad.trim() || actual.tipo !== tipo;
            exigir(!cambiaUnidadTipo || actual.permiteCambiarUnidadTipo,
                "No puedes cambiar la unidad ni el tipo de un producto con existencias o movimientos registrados. Crea un producto nuevo con la unidad correcta y desactiva el anterior cuando corresponda.", 409);
            resultado = await prepararPeticion(tx).input("productoId", sql.Int, productoId).query(`
            UPDATE dbo.inventario
            SET nombre=@nombre, descripcion=@descripcion, unidad=@unidad,
                stockMinimo=@stockMinimo, precioVenta=@precioVenta, tipo=@tipo, isActive=@isActive
            OUTPUT INSERTED.* WHERE productoId=@productoId
        `);
            exigir(resultado.recordset.length, "Producto no encontrado.", 404);
            await tx.commit();
        } catch (error) {
            await tx.rollback().catch(() => {});
            throw error;
        }
    }
    return { ...resultado.recordset[0], productoId: Number(resultado.recordset[0].productoId) };
}

async function listarAjustes(productoId = null, pagina = 1) {
    exigir(productoId === null || idValido(productoId), "Producto no valido.");
    exigir(idValido(pagina), "Pagina no valida.");
    const pool = await getConnection();
    const resultado = await pool.request().input("productoId", sql.Int, productoId)
        .input("offset", sql.BigInt, (pagina - 1) * 50).query(`
            SELECT ajusteId, CONVERT(varchar(19), fecha, 126) AS fecha,
                productoId, userId, productoNombre, usuarioNombre, unidad,
                cantidad, existenciaAnterior, existenciaNueva, motivo
            FROM dbo.ajustesInventario WHERE (@productoId IS NULL OR productoId=@productoId)
            ORDER BY ajusteId DESC OFFSET @offset ROWS FETCH NEXT 51 ROWS ONLY`);
    return { ajustes: resultado.recordset.slice(0, 50), pagina, hayMas: resultado.recordset.length > 50 };
}

async function agregarExistencia(productoId, cantidad, userId, motivo) {
    exigir(idValido(productoId), "Producto no valido.");
    exigir(decimalValido(cantidad, 3) && cantidad > 0, "La cantidad debe ser positiva y tener hasta 3 decimales.");
    exigir(idValido(userId), "Usuario no valido.");
    exigir(typeof motivo === "string" && motivo.trim().length > 0 && motivo.trim().length <= 255,
        "Escribe el motivo del ajuste (hasta 255 caracteres).");
    const tx = new sql.Transaction(await getConnection());
    await tx.begin();
    try {
        const resultado = await tx.request().input("productoId", sql.Int, productoId)
            .input("cantidad", sql.Decimal(12, 3), cantidad).query(`
                UPDATE dbo.inventario SET existencia = existencia + @cantidad
                OUTPUT INSERTED.*, DELETED.existencia AS existenciaAnterior
                WHERE productoId=@productoId`);
        exigir(resultado.recordset.length, "Producto no encontrado.", 404);
        const producto = resultado.recordset[0];
        await tx.request().input("productoId", sql.Int, productoId).input("userId", sql.Int, userId)
            .input("nombre", sql.NVarChar(100), producto.nombre).input("unidad", sql.NVarChar(20), producto.unidad)
            .input("cantidad", sql.Decimal(12,3), cantidad)
            .input("anterior", sql.Decimal(12,3), producto.existenciaAnterior)
            .input("nueva", sql.Decimal(12,3), producto.existencia)
            .input("motivo", sql.NVarChar(255), motivo.trim()).query(`
                INSERT dbo.ajustesInventario (productoId,userId,productoNombre,usuarioNombre,unidad,cantidad,existenciaAnterior,existenciaNueva,motivo)
                SELECT @productoId,@userId,@nombre,userName,@unidad,@cantidad,@anterior,@nueva,@motivo
                FROM dbo.users WHERE userId=@userId;
                IF @@ROWCOUNT <> 1 THROW 50001, 'Usuario no encontrado para el ajuste.', 1;`);
        await tx.commit();
        return { ...producto, productoId: Number(producto.productoId) };
    } catch (error) {
        await tx.rollback().catch(() => {});
        throw error;
    }
}

async function eliminarProducto(productoId) {
    exigir(idValido(productoId), "Producto no válido.");
    const pool = await getConnection();
    try {
        const eliminado = await pool.request().input("productoId", sql.Int, productoId).query(`
            DELETE FROM dbo.inventario OUTPUT DELETED.productoId
            WHERE productoId = @productoId
                AND NOT EXISTS (SELECT 1 FROM dbo.detalleVenta WHERE productoId = @productoId)
                AND NOT EXISTS (SELECT 1 FROM dbo.compras WHERE productoId = @productoId)
                AND NOT EXISTS (SELECT 1 FROM dbo.ajustesInventario WHERE productoId = @productoId)
                AND NOT EXISTS (SELECT 1 FROM dbo.produccion WHERE materiaPrimaId = @productoId OR productoId = @productoId)
        `);
        if (eliminado.recordset.length) return { productoId, mensaje: "Producto eliminado." };
    } catch (error) {
        const errores = [error, ...(error.precedingErrors || [])];
        const tieneReferencias = errores.some(e =>
            e.number === 547 || e.originalError?.info?.number === 547 || e.originalError?.code === 547);
        if (!tieneReferencias) throw error;
    }
    const desactivado = await pool.request().input("productoId", sql.Int, productoId)
        .query("UPDATE dbo.inventario SET isActive = 0 OUTPUT INSERTED.productoId WHERE productoId = @productoId");
    exigir(desactivado.recordset.length, "Producto no encontrado.", 404);
    return { productoId, mensaje: "Producto desactivado. Se conservó su historial." };
}

module.exports = {
    eliminarProducto,
    listarInventario, obtenerProducto,
    crearProducto: datos => guardarProducto(datos),
    editarProducto: (id, datos) => guardarProducto(datos, id),
    agregarExistencia, listarAjustes
};
