// packages/db/scripts/export-heidisql.mjs
// Generates a clean standalone MySQL/MariaDB SQL file ready to import in HeidiSQL.

import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, '..');
const schemaPath = resolve(pkgRoot, 'prisma/schema.prisma');
const outPath = resolve(pkgRoot, 'sql/gas_mysql_heidisql.sql');

const ddl = execSync(
  `pnpm exec prisma migrate diff --from-empty --to-schema-datamodel "${schemaPath}" --script`,
  { cwd: pkgRoot, encoding: 'utf8' }
);

const header = `-- ============================================================================
-- GANG ATTENDANCE SYSTEM (GAS) - MySQL / MariaDB Schema for HeidiSQL
-- Generated automatically from packages/db/prisma/schema.prisma
-- Cara import di HeidiSQL:
--   1. Buka koneksi MySQL/MariaDB (Laragon/XAMPP 127.0.0.1:3306)
--   2. Menu File -> Load SQL file -> pilih file ini -> tekan F9 (Execute)
--   3. Jalankan "pnpm db:seed" untuk mengisi role, permission, & akun superadmin
-- ============================================================================

CREATE DATABASE IF NOT EXISTS \`gas_attendance\`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE \`gas_attendance\`;

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

`;

const footer = `
SET FOREIGN_KEY_CHECKS = 1;
`;

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, header + ddl + footer, 'utf8');
console.log(`[GAS DB] HeidiSQL script exported to ${outPath}`);
