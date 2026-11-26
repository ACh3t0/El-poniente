USE [Carbón El Poniente];
GO
IF OBJECT_ID(N'dbo.ajustesInventario', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.ajustesInventario (
        ajusteId int IDENTITY PRIMARY KEY,
        fecha datetime2 NOT NULL DEFAULT SYSDATETIME(),
        productoId int NOT NULL REFERENCES dbo.inventario(productoId),
        userId int NOT NULL REFERENCES dbo.users(userId),
        productoNombre nvarchar(100) NOT NULL,
        usuarioNombre varchar(50) NOT NULL,
        unidad nvarchar(20) NOT NULL,
        cantidad decimal(12,3) NOT NULL CHECK (cantidad > 0),
        existenciaAnterior decimal(12,3) NOT NULL CHECK (existenciaAnterior >= 0),
        existenciaNueva decimal(12,3) NOT NULL,
        motivo nvarchar(255) NOT NULL,
        CONSTRAINT CK_ajustesInventario_saldo CHECK (existenciaNueva = existenciaAnterior + cantidad),
        CONSTRAINT CK_ajustesInventario_motivo CHECK (LEN(LTRIM(RTRIM(motivo))) > 0)
    );
    CREATE INDEX IX_ajustesInventario_producto ON dbo.ajustesInventario(productoId, ajusteId DESC);
END;
GO
