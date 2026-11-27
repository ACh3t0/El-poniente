const horaRegistroSql = "CONVERT(datetime2, SYSUTCDATETIME() AT TIME ZONE 'UTC' AT TIME ZONE 'Central Standard Time (Mexico)')";

module.exports = { horaRegistroSql };
