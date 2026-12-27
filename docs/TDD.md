# TECHNICAL DESIGN DOCUMENT (TDD)

# GANG ATTENDANCE SYSTEM (GAS)

**FiveM Gang Activity & Attendance Monitoring Platform**

| Document Information | Description                                          |
| -------------------- | ---------------------------------------------------- |
| Product Name         | Gang Attendance System (GAS)                         |
| Document Version     | 1.0.0                                                |
| Document Type        | Master Technical Design Document                     |
| Reference PRD        | [Master PRD v1.0.0](./PRD.md)                        |
| Repository Model     | pnpm Monorepo + Standalone FiveM Resource            |
| Backend Runtime      | Node.js 22 LTS + TypeScript 5.x + Fastify 5          |
| Database & ORM       | PostgreSQL 16 + Prisma 6                             |
| Cache & Queue        | Redis 7 + BullMQ                                     |
| Frontend Stack       | Next.js 15 (App Router) + Tailwind CSS v4 + Recharts |
| Discord Integration  | Discord.js 14                                        |
| FiveM Bridge         | Lua 5.4 Server-Side Resource (`qbx_core`)            |
| Primary Timezone     | `Asia/Jakarta` (WIB / UTC+7)                         |
| Status               | Ready for Implementation                             |

---

## Non-Negotiable Architectural Invariants

Seluruh desain dan implementasi wajib mematuhi tiga prinsip berikut:

1. **FiveM RDP sebagai Pure Data Collector:** Server Windows RDP yang menjalankan FXServer/Qbox hanya memasang satu resource Lua (`fivem/gas_bridge`). Dilarang memasang Node.js, PostgreSQL, Redis, Docker, Python, atau Discord Bot di RDP FiveM.
2. **Raw Session sebagai Single Source of Truth:** Website tidak pernah menghitung atau mengirim playtime dari browser. Backend menyimpan seluruh `sessions` dan `session_events` mentah dalam UTC agar agregasi harian, mingguan, dan bulanan dapat dihitung ulang secara deterministik kapan saja (misalnya saat admin mengubah target absensi atau menyetujui exemption).
3. **Fault Isolation & Zero Direct DB Access:** Bridge, Browser, dan Discord Bot **tidak pernah** terhubung langsung ke PostgreSQL. Seluruh akses data wajib melewati `apps/api` (`/api/v1/*`). Jika backend atau web restart, FiveM tetap berjalan normal tanpa blocking thread dan menahan event di persistent local queue.

---

# 1. MONOREPO & REPOSITORY ARCHITECTURE

## 1.1 Struktur Direktori Lengkap

```text
GAS/
├── docs/
│   ├── PRD.md                              # Master Product Requirements Document v1.0.0
│   └── TDD.md                              # Master Technical Design Document v1.0.0
├── fivem/
│   └── gas_bridge/                         # Standalone resource (copy langsung ke resources/[standalone]/gas_bridge)
│       ├── fxmanifest.lua
│       ├── config.lua
│       ├── data/                           # Runtime persistent queue & checkpoint (auto-created, gitignored)
│       │   └── .gitkeep
│       └── server/
│           ├── main.lua
│           ├── identifiers.lua
│           ├── gang_detector.lua
│           ├── session_manager.lua
│           ├── heartbeat.lua
│           ├── api_client.lua
│           ├── queue_manager.lua
│           └── recovery.lua
├── apps/
│   ├── api/                                # Fastify REST/SSE API + Attendance Engine + BullMQ Workers
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── server.ts
│   │       ├── app.ts
│   │       ├── config/
│   │       │   └── env.ts
│   │       ├── plugins/
│   │       │   ├── prisma.ts
│   │       │   ├── redis.ts
│   │       │   ├── auth.ts
│   │       │   ├── rbac.ts
│   │       │   ├── bridge-auth.ts
│   │       │   ├── bot-auth.ts
│   │       │   ├── rate-limit.ts
│   │       │   └── error-handler.ts
│   │       ├── modules/
│   │       │   ├── auth/
│   │       │   ├── bridge/
│   │       │   ├── servers/
│   │       │   ├── gangs/
│   │       │   ├── players/
│   │       │   ├── sessions/
│   │       │   ├── attendance/
│   │       │   ├── analytics/
│   │       │   ├── ranking/
│   │       │   ├── exemptions/
│   │       │   ├── reports/
│   │       │   ├── discord/
│   │       │   ├── users/
│   │       │   ├── roles/
│   │       │   ├── audit/
│   │       │   └── settings/
│   │       ├── jobs/
│   │       │   ├── queues.ts
│   │       │   ├── scheduler.ts
│   │       │   └── workers/
│   │       │       ├── attendance-rollup.worker.ts
│   │       │       ├── stale-session.worker.ts
│   │       │       ├── bridge-health.worker.ts
│   │       │       ├── report-export.worker.ts
│   │       │       └── discord-dispatch.worker.ts
│   │       └── lib/
│   │           ├── time-wib.ts
│   │           ├── crypto.ts
│   │           ├── audit-logger.ts
│   │           └── sse-bus.ts
│   ├── web/                                # Next.js 15 App Router Web Dashboard
│   │   ├── package.json
│   │   ├── next.config.ts
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── app/
│   │       │   ├── layout.tsx
│   │       │   ├── globals.css
│   │       │   ├── (auth)/
│   │       │   │   ├── login/page.tsx
│   │       │   │   ├── forgot-password/page.tsx
│   │       │   │   └── reset-password/page.tsx
│   │       │   └── (dashboard)/
│   │       │       ├── layout.tsx
│   │       │       ├── page.tsx                    # Overview Dashboard
│   │       │       ├── gangs/
│   │       │       │   ├── page.tsx                # Gang Management
│   │       │       │   └── [id]/page.tsx           # Gang Detail
│   │       │       ├── members/
│   │       │       │   ├── page.tsx                # Member Management
│   │       │       │   └── [id]/page.tsx           # Member Profile
│   │       │       ├── attendance/page.tsx         # Daily/Weekly/Monthly/Custom Attendance
│   │       │       ├── analytics/page.tsx          # Playtime Analytics
│   │       │       ├── ranking/page.tsx            # Gang & City Ranking
│   │       │       ├── inactivity/page.tsx         # Inactivity Monitoring
│   │       │       ├── sessions/page.tsx           # Session History
│   │       │       ├── reports/page.tsx            # Reports & Export
│   │       │       ├── discord/
│   │       │       │   ├── page.tsx                # Discord Integration & Notifications
│   │       │       │   └── link/page.tsx           # OAuth Link Result
│   │       │       ├── servers/page.tsx            # Server & Bridge Management
│   │       │       ├── users/page.tsx              # User Management
│   │       │       ├── roles/page.tsx              # Roles & Permissions
│   │       │       ├── audit-logs/page.tsx         # Audit Logs
│   │       │       └── settings/page.tsx           # System Settings
│   │       ├── components/
│   │       │   ├── ui/                             # Customized shadcn/ui primitives
│   │       │   ├── layout/                         # Sidebar, CommandBar, ThemeToggle
│   │       │   ├── charts/                         # Recharts wrappers with 3:1 contrast palette
│   │       │   └── tables/                         # TanStack Table reusable filters/pagination
│   │       ├── hooks/
│   │       └── lib/
│   └── bot/                                # Discord.js 14 Bot Service (API-only client)
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── index.ts
│           ├── deploy-commands.ts
│           ├── client/
│           │   └── api-client.ts
│           ├── commands/
│           │   ├── general/                        # 5 general commands
│           │   ├── leader/                         # 6 gang leader commands
│           │   └── admin/                          # 6 admin commands
│           ├── workers/
│           │   └── notification-poller.ts          # Webhook/Redis-pub/API notification listener
│           └── embeds/
│               └── formatters.ts
├── packages/
│   ├── shared/                             # Shared Zod schemas, DTO types, RBAC constants, WIB helpers
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── index.ts
│   │       ├── constants/
│   │       │   ├── rbac.ts
│   │       │   ├── session.ts
│   │       │   └── timezone.ts
│   │       ├── schemas/
│   │       │   ├── bridge.schema.ts
│   │       │   ├── gang.schema.ts
│   │       │   ├── attendance.schema.ts
│   │       │   ├── report.schema.ts
│   │       │   └── common.schema.ts
│   │       └── utils/
│   │           └── wib.ts
│   └── db/                                 # Prisma schema, migrations, seed scripts (ONLY imported by apps/api)
│       ├── package.json
│       ├── tsconfig.json
│       └── prisma/
│           ├── schema.prisma
│           ├── migrations/
│           └── seed.ts
├── infra/
│   ├── docker/
│   │   ├── api.Dockerfile
│   │   ├── web.Dockerfile
│   │   ├── bot.Dockerfile
│   │   └── nginx/
│   │       ├── nginx.conf
│   │       └── conf.d/gas.conf
│   └── scripts/
│       ├── backup-db.sh
│       ├── restore-db.sh
│       └── verify-backup.sh
├── .env.example
├── .gitignore
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── docker-compose.yml
└── docker-compose.dev.yml
```

## 1.2 Matriks Dependensi Workspace

| Package / App | Bergantung Pada | Aturan Batasan |
| --- | --- | --- |
| `packages/shared` | Tidak ada (pure TypeScript + `zod`) | Berisi konstanta RBAC, tipe DTO, schema Zod, dan utilitas konversi WIB. |
| `packages/db` | `@prisma/client`, `prisma` | Hanya berisi skema Prisma, migrasi SQL, dan seed data awal. |
| `apps/api` | `packages/shared`, `packages/db` | Satu-satunya service yang boleh mengimpor `PrismaClient`. |
| `apps/web` | `packages/shared` | Berkomunikasi ke `apps/api` via HTTPS + cookie HTTP-only. Dilarang mengimpor `packages/db`. |
| `apps/bot` | `packages/shared` | Berkomunikasi ke `apps/api` via internal/HTTPS API + `X-GAS-Bot-Token`. Dilarang mengimpor `packages/db`. |
| `fivem/gas_bridge` | `qbx_core` (FXServer runtime) | Resource Lua mandiri. Zero dependency ke npm/pnpm/Docker/Node.js. |

## 1.3 Katalog Environment Variables

| Variable | Pemilik | Deskripsi | Contoh / Format |
| --- | --- | --- | --- |
| `NODE_ENV` | All Node Apps | Mode runtime aplikasi | `production` |
| `DATABASE_URL` | `packages/db`, `apps/api` | Koneksi PostgreSQL (UTC session timezone) | `postgresql://gas:pass@postgres:5432/gas?schema=public` |
| `REDIS_URL` | `apps/api` | Koneksi Redis untuk BullMQ, rate limit, nonce replay cache, SSE pub/sub | `redis://redis:6379/0` |
| `API_PORT` | `apps/api` | Port internal Fastify API | `4000` |
| `API_PUBLIC_URL` | `apps/api`, `apps/web`, `apps/bot` | URL publik API | `https://api.example.com/api/v1` |
| `WEB_PUBLIC_URL` | `apps/api`, `apps/web` | URL publik dashboard (untuk CORS, cookie domain, OAuth redirect) | `https://attendance.example.com` |
| `JWT_ACCESS_SECRET` | `apps/api` | Secret HMAC-SHA256 minimal 32 byte untuk access token | `64-char hex` |
| `JWT_REFRESH_SECRET` | `apps/api` | Secret untuk refresh token rotation | `64-char hex` |
| `APP_ENCRYPTION_KEY` | `apps/api` | Kunci AES-256-GCM (32 byte hex) untuk TOTP 2FA & secret terenkripsi | `64-char hex` |
| `BOT_INTERNAL_SECRET` | `apps/api`, `apps/bot` | Shared secret untuk autentikasi service-to-service Discord Bot -> API | `64-char hex` |
| `DISCORD_BOT_TOKEN` | `apps/bot` | Token bot Discord dari Discord Developer Portal | `MTI...` |
| `DISCORD_CLIENT_ID` | `apps/api`, `apps/bot` | Application ID untuk OAuth2 account linking & slash command deploy | `123456789012345678` |
| `DISCORD_CLIENT_SECRET` | `apps/api` | Client Secret untuk Discord OAuth2 authorization code exchange | `secret` |
| `DISCORD_GUILD_ID` | `apps/bot` | Guild ID utama server FiveM untuk sinkronisasi command & role | `987654321098765432` |
| `DISCORD_OAUTH_REDIRECT_URI` | `apps/api` | Callback URL OAuth2 linking | `https://api.example.com/api/v1/discord/link/callback` |
| `EXPORT_STORAGE_DIR` | `apps/api` | Direktori penyimpanan sementara file export PDF/XLSX | `/var/lib/gas/exports` |
| `NEXT_PUBLIC_API_URL` | `apps/web` | Base URL API untuk request browser client | `https://api.example.com/api/v1` |
| `INTERNAL_API_URL` | `apps/web`, `apps/bot` | URL internal Docker network agar tidak memutar lewat internet publik | `http://api:4000/api/v1` |
| `gas_api_url` | FiveM `server.cfg` | Endpoint dasar API untuk bridge | `https://api.example.com/api/v1` |
| `gas_api_key` | FiveM `server.cfg` | Kredensial bridge format `gas_<keyId>.<secret>` | `gas_01JXYZ.9f8e...` |
| `gas_server_id` | FiveM `server.cfg` | Slug unik server FiveM yang terdaftar di tabel `servers` | `main-city` |

---

# 2. SYSTEM & DEPLOYMENT ARCHITECTURE

## 2.1 Topologi & Batas Isolasi Sistem

```mermaid
flowchart LR
    subgraph RDP["Windows Server RDP (FiveM Host)"]
        QBX["Qbox Core (qbx_core)"]
        BRG["GAS Bridge Lua Resource (gas_bridge)"]
        LQ["Local Persistent Queue (data/queue.json)"]
        QBX --> BRG
        BRG <--> LQ
    end

    subgraph VPS["Cloud VPS (Separate Backend Host)"]
        NGX["Nginx Reverse Proxy (TLS 1.3)"]
        WEB["Web Dashboard (Next.js 15)"]
        API["Backend API & Workers (Fastify 5 + BullMQ)"]
        BOT["Discord Bot (Discord.js 14)"]
        PG[("PostgreSQL 16 (UTC Storage)")]
        RDS[("Redis 7 (Cache / Queue / Nonce)")]

        NGX --> WEB
        NGX --> API
        WEB -->|"HTTPS / Cookie"| API
        BOT -->|"Internal HTTP + Bot Token"| API
        API --> PG
        API <--> RDS
    end

    BRG -->|"HTTPS + HMAC-SHA256 (/api/v1/bridge/*)"| NGX
    NGX -->|"HTTPS SSE / REST"| USR["Browser Pengguna (Owner / Leader / Member)"]
    BOT <-->|"Discord Gateway / REST"| DSC["Discord Server"]
```

## 2.2 Siklus Data End-to-End (Login, Heartbeat, Gang Switch, Logout)

```mermaid
sequenceDiagram
    autonumber
    participant P as Player FiveM
    participant Q as qbx_core
    participant B as gas_bridge
    participant A as apps/api
    participant DB as PostgreSQL
    participant W as Web Dashboard
    participant D as Discord Bot

    P->>Q: Pilih karakter & spawn
    Q-->>B: QBCore:Server:OnPlayerLoaded
    B->>B: Baca GetPlayerIdentifiers & PlayerData.gang
    B->>A: POST /bridge/sessions/start (HMAC + Idempotency-Key)
    A->>DB: Tx: Upsert player/identifiers, tutup sesi lama jika ada, buat ACTIVE session
    A-->>B: 201 Created (sessionId, configVersion)
    A-->>W: SSE event (session.started)

    loop Setiap 60 detik
        B->>A: POST /bridge/heartbeat (batch sesi aktif + seq)
        A->>DB: Update last_heartbeat_at & bridge_instances.last_heartbeat_at
        A-->>B: 200 OK (configOutdated: false)
    end

    Note over P,Q: Admin/Boss memindahkan karakter dari Ballas ke Families
    Q-->>B: QBCore:Server:OnGangUpdate (families)
    B->>A: POST /bridge/events (GANG_SWITCH pada timestamp T)
    A->>DB: Tx: Tutup sesi Ballas & membership di T, buka sesi Families & membership di T
    A->>A: Enqueue Rollup & Discord Notification (gang_change)
    A-->>D: Dispatch notifikasi perubahan gang

    P->>Q: Disconnect dari kota
    Q-->>B: playerDropped / OnPlayerUnload
    B->>A: POST /bridge/sessions/close (logoutAt = T_out)
    A->>DB: Tx: Hitung durasi, split segmen WIB, set CLOSED
    A->>A: Enqueue incremental attendance_daily update
    A-->>W: SSE event (session.closed)
```

## 2.3 Matriks Komunikasi Jaringan

| Sumber | Tujuan | Protokol | Autentikasi | Kebijakan Keamanan |
| --- | --- | --- | --- | --- |
| `gas_bridge` (Windows RDP) | `api.example.com` (Cloud VPS) | HTTPS TLS 1.2/1.3 | `X-GAS-Key-Id` + HMAC-SHA256 + Nonce | Tidak ada akses DB langsung; payload divalidasi Zod; replay window max 300 detik. |
| Browser User | `attendance.example.com` / `api.example.com` | HTTPS TLS 1.3 | Cookie `HttpOnly` JWT + CSRF Double-Submit/Origin check | API Key server FiveM tidak pernah dikirim ke browser (selalu di-mask kecuali saat dibuat/dirotasi sekali). |
| `apps/bot` | `apps/api` (`http://api:4000/api/v1`) | HTTP internal Docker / HTTPS | `X-GAS-Bot-Token` + `X-GAS-Discord-User-Id` | Backend tetap memverifikasi hak akses RBAC per pengguna Discord. |
| `apps/api` | PostgreSQL 16 | TCP 5432 (internal Docker network) | Username/Password SCRAM-SHA-256 | Port 5432 tidak diekspos ke publik (`0.0.0.0`). |

---

# 3. DATABASE DESIGN & ERD (POSTGRESQL 16 + PRISMA)

## 3.1 Entity Relationship Diagram (Core Domain)

```mermaid
erDiagram
    servers ||--o{ server_api_keys : "has keys"
    servers ||--o{ bridge_instances : "runs bridge"
    servers ||--o{ players : "hosts characters"
    servers ||--o{ gangs : "configures gangs"
    servers ||--o{ sessions : "records sessions"

    users ||--o{ user_roles : "assigned"
    roles ||--o{ user_roles : "granted to"
    roles ||--o{ role_permissions : "includes"
    permissions ||--o{ role_permissions : "mapped to"
    users ||--o{ user_sessions : "owns auth sessions"
    users ||--o| discord_accounts : "links via OAuth2"

    players ||--o{ player_identifiers : "identified by"
    players ||--o{ gang_memberships : "belongs over time"
    players ||--o{ sessions : "plays"
    players ||--o{ attendance_daily : "summarized daily"
    players ||--o{ attendance_exemptions : "granted exemptions"

    gangs ||--o{ gang_grades : "defines ranks"
    gangs ||--o{ gang_memberships : "has members"
    gangs ||--o{ sessions : "attributed to"
    gangs ||--o| attendance_rules : "overrides rules"
    gangs ||--o{ attendance_daily : "tracked per gang"
    gangs ||--o{ attendance_summaries : "aggregated per period"

    sessions ||--o{ session_events : "emits events"
    sessions ||--o{ session_daily_segments : "splits by WIB date"
```

## 3.2 PostgreSQL Enum Types

```sql
CREATE TYPE user_status AS ENUM ('ACTIVE', 'LOCKED', 'DISABLED');
CREATE TYPE server_status AS ENUM ('ACTIVE', 'INACTIVE', 'MAINTENANCE');
CREATE TYPE bridge_status AS ENUM ('ONLINE', 'DEGRADED', 'OFFLINE');
CREATE TYPE identifier_type AS ENUM ('STEAM_HEX', 'LICENSE', 'LICENSE2', 'DISCORD_ID', 'FIVEM_ID', 'CITIZEN_ID');
CREATE TYPE session_status AS ENUM ('ACTIVE', 'CLOSED', 'INTERRUPTED', 'RECOVERED', 'INVALID');
CREATE TYPE session_event_type AS ENUM ('SESSION_START', 'HEARTBEAT', 'CHECKPOINT', 'GANG_SWITCH', 'GRADE_CHANGE', 'SESSION_CLOSE', 'RECOVERY_CLOSE', 'ADMIN_INVALIDATE');
CREATE TYPE attendance_status AS ENUM ('PRESENT', 'PARTIAL', 'ABSENT', 'EXEMPT');
CREATE TYPE summary_period_type AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY');
CREATE TYPE exemption_status AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'REVOKED');
CREATE TYPE report_format AS ENUM ('PDF', 'XLSX', 'CSV');
CREATE TYPE report_job_status AS ENUM ('QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED');
CREATE TYPE notification_category AS ENUM (
  'PLAYER_LOGIN', 'PLAYER_LOGOUT', 'GANG_CHANGE',
  'GANG_MEMBER_ADDED', 'GANG_MEMBER_REMOVED',
  'DAILY_REPORT', 'WEEKLY_REPORT', 'MONTHLY_REPORT',
  'INACTIVE_ALERT', 'BRIDGE_OFFLINE', 'BRIDGE_RECONNECTED', 'API_ERROR'
);
```

## 3.3 Spesifikasi Lengkap Tabel Database (22 Core PRD + 5 Support Tables)

Seluruh tabel menggunakan `UUID` (v7 di application layer atau `gen_random_uuid()`) sebagai primary key dan menyimpan seluruh timestamp dalam `TIMESTAMPTZ` (UTC).

### A. Identity, Auth & RBAC Tables

#### 1. `users` (PRD Core)
Menyimpan akun pengguna web dashboard.

| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Primary ID user |
| `username` | `VARCHAR(64)` | `NOT NULL, UNIQUE` | - | Username login unik |
| `email` | `VARCHAR(255)` | `NOT NULL, UNIQUE` | - | Email untuk reset password & notifikasi |
| `password_hash` | `TEXT` | `NOT NULL` | - | Hash Argon2id |
| `display_name` | `VARCHAR(120)` | `NOT NULL` | - | Nama tampilan UI |
| `status` | `user_status` | `NOT NULL` | `'ACTIVE'` | Status akun |
| `totp_secret_enc` | `TEXT` | `NULL` | `NULL` | Secret TOTP 2FA terenkripsi AES-256-GCM |
| `totp_enabled` | `BOOLEAN` | `NOT NULL` | `false` | Status aktivasi 2FA |
| `failed_login_attempts` | `INTEGER` | `NOT NULL` | `0` | Counter kegagalan login beruntun |
| `locked_until` | `TIMESTAMPTZ` | `NULL` | `NULL` | Batas waktu lockout |
| `linked_player_id` | `UUID` | `FK -> players(id) ON DELETE SET NULL` | `NULL` | Karakter utama milik user (jika Member/Leader) |
| `last_login_at` | `TIMESTAMPTZ` | `NULL` | `NULL` | Login sukses terakhir |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu dibuat |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu diperbarui |

#### 2. `roles` (PRD Core)
| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Primary ID role |
| `code` | `VARCHAR(48)` | `NOT NULL, UNIQUE` | - | `SUPER_ADMIN`, `ADMIN`, `FACTION_MANAGEMENT`, `GANG_LEADER`, `GANG_CO_LEADER`, `MEMBER` |
| `name` | `VARCHAR(100)` | `NOT NULL` | - | Label role |
| `hierarchy_level` | `INTEGER` | `NOT NULL` | - | Tingkat otoritas (`100` Super Admin ... `10` Member) |
| `is_system` | `BOOLEAN` | `NOT NULL` | `true` | Mencegah penghapusan role bawaan |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu dibuat |

#### 3. `permissions` (PRD Core)
| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Primary ID permission |
| `code` | `VARCHAR(80)` | `NOT NULL, UNIQUE` | - | Kunci permission, mis. `gangs:write`, `attendance:read:own_gang` |
| `module` | `VARCHAR(48)` | `NOT NULL` | - | Kelompok modul (`dashboard`, `gangs`, `members`, `attendance`, `reports`, `admin`) |
| `description` | `TEXT` | `NOT NULL` | - | Penjelasan fungsi permission |

#### 4. `role_permissions` (Engineering Support Table — Join Table RBAC)
| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `role_id` | `UUID` | `PK, FK -> roles(id) ON DELETE CASCADE` | - | Referensi role |
| `permission_id` | `UUID` | `PK, FK -> permissions(id) ON DELETE CASCADE` | - | Referensi permission |

#### 5. `user_roles` (PRD Core)
Mendukung role global maupun role terikat ke gang tertentu (untuk `GANG_LEADER` / `GANG_CO_LEADER`).

| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Primary ID assignment |
| `user_id` | `UUID` | `NOT NULL, FK -> users(id) ON DELETE CASCADE` | - | User penerima role |
| `role_id` | `UUID` | `NOT NULL, FK -> roles(id) ON DELETE RESTRICT` | - | Role yang diberikan |
| `gang_id` | `UUID` | `NULL, FK -> gangs(id) ON DELETE CASCADE` | `NULL` | Scope gang jika role terbatas pada satu gang (`NULL` untuk role global) |
| `assigned_by` | `UUID` | `NULL, FK -> users(id) ON DELETE SET NULL` | `NULL` | Admin pemberi akses |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu assignment |

#### 6. `user_sessions` (Engineering Support Table — Rotating Auth Sessions)
| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | ID sesi web |
| `user_id` | `UUID` | `NOT NULL, FK -> users(id) ON DELETE CASCADE` | - | Pemilik sesi |
| `refresh_token_hash` | `TEXT` | `NOT NULL, UNIQUE` | - | SHA-256 hash refresh token aktif |
| `user_agent` | `TEXT` | `NULL` | `NULL` | Browser/perangkat |
| `ip_address` | `INET` | `NULL` | `NULL` | Alamat IP klien |
| `expires_at` | `TIMESTAMPTZ` | `NOT NULL` | - | Kedaluwarsa refresh token |
| `revoked_at` | `TIMESTAMPTZ` | `NULL` | `NULL` | Diisi saat logout atau reuse detection |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu login |

---

### B. Server & FiveM Bridge Tables

#### 7. `servers` (PRD Core)
| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Internal server UUID |
| `server_slug` | `VARCHAR(64)` | `NOT NULL, UNIQUE` | - | Cocok dengan convar `gas_server_id` (mis. `main-city`) |
| `name` | `VARCHAR(120)` | `NOT NULL` | - | Nama tampilan kota/server |
| `framework` | `VARCHAR(32)` | `NOT NULL` | `'qbox'` | Framework FiveM (`qbox`) |
| `status` | `server_status` | `NOT NULL` | `'ACTIVE'` | Status server |
| `config_version` | `INTEGER` | `NOT NULL` | `1` | Naik setiap kali config gang/rule server berubah |
| `heartbeat_interval_sec` | `INTEGER` | `NOT NULL` | `60` | Interval heartbeat yang dikirim ke bridge |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu registrasi |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu diperbarui |

#### 8. `server_api_keys` (PRD Core)
| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Primary ID key |
| `server_id` | `UUID` | `NOT NULL, FK -> servers(id) ON DELETE CASCADE` | - | Server pemilik key |
| `key_id` | `VARCHAR(24)` | `NOT NULL, UNIQUE` | - | Public prefix dari format `gas_<keyId>.<secret>` |
| `secret_hash` | `TEXT` | `NOT NULL` | - | Hash/enkripsi secret untuk verifikasi HMAC |
| `secret_enc` | `TEXT` | `NOT NULL` | - | Secret terenkripsi AES-256-GCM agar API dapat menghitung HMAC-SHA256 |
| `label` | `VARCHAR(80)` | `NOT NULL` | `'Primary Key'` | Label key |
| `is_active` | `BOOLEAN` | `NOT NULL` | `true` | Status aktif |
| `expires_at` | `TIMESTAMPTZ` | `NULL` | `NULL` | Diisi saat rotasi (grace period key lama) |
| `revoked_at` | `TIMESTAMPTZ` | `NULL` | `NULL` | Waktu pencabutan paksa |
| `revoked_by` | `UUID` | `NULL, FK -> users(id) ON DELETE SET NULL` | `NULL` | Admin pencabut key |
| `last_used_at` | `TIMESTAMPTZ` | `NULL` | `NULL` | Terakhir dipakai request valid |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu dibuat |

#### 9. `bridge_instances` (PRD Core)
| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Primary ID instance |
| `server_id` | `UUID` | `NOT NULL, UNIQUE, FK -> servers(id) ON DELETE CASCADE` | - | Satu instance aktif per server |
| `bridge_version` | `VARCHAR(32)` | `NOT NULL` | - | Versi `gas_bridge` dari header/register |
| `qbox_version` | `VARCHAR(32)` | `NULL` | `NULL` | Versi `qbx_core` jika tersedia |
| `status` | `bridge_status` | `NOT NULL` | `'OFFLINE'` | `ONLINE`, `DEGRADED`, `OFFLINE` |
| `applied_config_version` | `INTEGER` | `NOT NULL` | `0` | Versi config terakhir yang diterima bridge |
| `online_player_count` | `INTEGER` | `NOT NULL` | `0` | Jumlah karakter termonitor saat heartbeat terakhir |
| `queue_depth` | `INTEGER` | `NOT NULL` | `0` | Jumlah antrean tertunda di bridge |
| `last_heartbeat_at` | `TIMESTAMPTZ` | `NULL` | `NULL` | Heartbeat terakhir |
| `last_sync_at` | `TIMESTAMPTZ` | `NULL` | `NULL` | Sinkronisasi event/config sukses terakhir |
| `last_ip` | `INET` | `NULL` | `NULL` | IP keluar RDP FiveM |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu update |

---

### C. Players, Identifiers & Gangs Tables

#### 10. `players` (PRD Core)
Satu baris merepresentasikan satu karakter FiveM (`citizen_id` unik per server).

| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Internal character UUID |
| `server_id` | `UUID` | `NOT NULL, FK -> servers(id) ON DELETE RESTRICT` | - | Server asal karakter |
| `citizen_id` | `VARCHAR(64)` | `NOT NULL` | - | Citizen ID dari `PlayerData.citizenid` |
| `primary_license` | `VARCHAR(128)` | `NULL` | `NULL` | FiveM license utama penghubung multi-karakter |
| `character_name` | `VARCHAR(150)` | `NOT NULL` | - | Nama lengkap karakter |
| `first_name` | `VARCHAR(75)` | `NULL` | `NULL` | `charinfo.firstname` |
| `last_name` | `VARCHAR(75)` | `NULL` | `NULL` | `charinfo.lastname` |
| `current_gang_id` | `UUID` | `NULL, FK -> gangs(id) ON DELETE SET NULL` | `NULL` | Cache gang aktif saat ini |
| `current_grade_level` | `INTEGER` | `NULL` | `NULL` | Level grade saat ini |
| `current_grade_name` | `VARCHAR(80)` | `NULL` | `NULL` | Nama grade saat ini |
| `is_online` | `BOOLEAN` | `NOT NULL` | `false` | Status online real-time |
| `first_seen_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Pertama kali terdeteksi |
| `last_seen_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Aktivitas terakhir |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu dibuat |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu diperbarui |

Constraint: `UNIQUE (server_id, citizen_id)`.

#### 11. `player_identifiers` (PRD Core)
| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Primary ID |
| `player_id` | `UUID` | `NOT NULL, FK -> players(id) ON DELETE CASCADE` | - | Karakter pemilik |
| `server_id` | `UUID` | `NOT NULL, FK -> servers(id) ON DELETE CASCADE` | - | Server |
| `identifier_type` | `identifier_type` | `NOT NULL` | - | `STEAM_HEX`, `LICENSE`, `LICENSE2`, `DISCORD_ID`, `FIVEM_ID`, `CITIZEN_ID` |
| `identifier_value` | `VARCHAR(128)` | `NULL` | `NULL` | Nilai identifier (atau `NULL` sesuai PRD §4.6 jika tidak tersedia) |
| `last_seen_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Terakhir terlihat |

Constraint: `UNIQUE (player_id, identifier_type)`.

#### 12. `gangs` (PRD Core)
| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Internal gang UUID |
| `server_id` | `UUID` | `NOT NULL, FK -> servers(id) ON DELETE RESTRICT` | - | Server pemilik gang |
| `gang_key` | `VARCHAR(64)` | `NOT NULL` | - | Cocok dengan `PlayerData.gang.name` (mis. `ballas`) |
| `label` | `VARCHAR(120)` | `NOT NULL` | - | Nama tampilan (mis. `Ballas`) |
| `color_hex` | `VARCHAR(7)` | `NULL` | `NULL` | Warna badge/grafik opsional |
| `monitoring_enabled` | `BOOLEAN` | `NOT NULL` | `true` | Toggle monitoring aktif/nonaktif dari dashboard |
| `discord_role_id` | `VARCHAR(32)` | `NULL` | `NULL` | ID Discord Role untuk integrasi/mention |
| `discord_channel_id` | `VARCHAR(32)` | `NULL` | `NULL` | Channel laporan khusus gang (opsional) |
| `is_archived` | `BOOLEAN` | `NOT NULL` | `false` | Soft-archive; histori sesi tidak boleh dihapus |
| `archived_at` | `TIMESTAMPTZ` | `NULL` | `NULL` | Waktu diarsipkan |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu dibuat |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu diperbarui |

Constraint: `UNIQUE (server_id, gang_key)`.

#### 13. `gang_grades` (PRD Core)
| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Primary ID grade |
| `gang_id` | `UUID` | `NOT NULL, FK -> gangs(id) ON DELETE CASCADE` | - | Gang pemilik |
| `grade_level` | `INTEGER` | `NOT NULL` | - | Level pangkat dari Qbox |
| `grade_name` | `VARCHAR(80)` | `NOT NULL` | - | Nama pangkat (mis. `Leader`) |
| `is_leadership` | `BOOLEAN` | `NOT NULL` | `false` | Penanda pangkat pimpinan |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu disinkronkan |

Constraint: `UNIQUE (gang_id, grade_level)`.

#### 14. `gang_memberships` (PRD Core)
Menyimpan histori keanggotaan karakter di setiap gang dari waktu ke waktu.

| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Primary ID membership |
| `server_id` | `UUID` | `NOT NULL, FK -> servers(id) ON DELETE RESTRICT` | - | Server |
| `player_id` | `UUID` | `NOT NULL, FK -> players(id) ON DELETE RESTRICT` | - | Karakter |
| `gang_id` | `UUID` | `NOT NULL, FK -> gangs(id) ON DELETE RESTRICT` | - | Gang (RESTRICT agar histori terjaga) |
| `grade_level` | `INTEGER` | `NOT NULL` | `0` | Grade terbaru pada membership ini |
| `grade_name` | `VARCHAR(80)` | `NOT NULL` | `'Member'` | Nama grade terbaru |
| `joined_at` | `TIMESTAMPTZ` | `NOT NULL` | - | Waktu mulai masuk gang |
| `left_at` | `TIMESTAMPTZ` | `NULL` | `NULL` | `NULL` jika masih aktif |
| `is_current` | `BOOLEAN` | `NOT NULL` | `true` | Penanda keanggotaan aktif |
| `leave_reason` | `VARCHAR(48)` | `NULL` | `NULL` | `GANG_SWITCH`, `REMOVED`, `ARCHIVED` |

Partial Unique Index: `CREATE UNIQUE INDEX uq_gang_memberships_current ON gang_memberships (player_id) WHERE is_current = true;`

---

### D. Session & Playtime Tables

#### 15. `sessions` (PRD Core)
Setiap segmen gang pada satu sesi login memiliki tepat satu baris `sessions`.

| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | - | Session UUID (dibuat bridge/backend) |
| `server_id` | `UUID` | `NOT NULL, FK -> servers(id) ON DELETE RESTRICT` | - | Server FiveM |
| `player_id` | `UUID` | `NOT NULL, FK -> players(id) ON DELETE RESTRICT` | - | Karakter |
| `gang_id` | `UUID` | `NOT NULL, FK -> gangs(id) ON DELETE RESTRICT` | - | Gang aktif pada segmen ini |
| `membership_id` | `UUID` | `NULL, FK -> gang_memberships(id) ON DELETE SET NULL` | `NULL` | Referensi histori keanggotaan |
| `grade_level` | `INTEGER` | `NOT NULL` | `0` | Pangkat saat sesi berjalan |
| `grade_name` | `VARCHAR(80)` | `NOT NULL` | `'Member'` | Nama pangkat saat sesi berjalan |
| `primary_identifier` | `VARCHAR(128)` | `NULL` | `NULL` | Snapshot license/identifier utama saat sesi dimulai |
| `login_at` | `TIMESTAMPTZ` | `NOT NULL` | - | Timestamp mulai segmen/login (UTC) |
| `last_heartbeat_at` | `TIMESTAMPTZ` | `NOT NULL` | - | Timestamp verifikasi online terakhir (UTC) |
| `logout_at` | `TIMESTAMPTZ` | `NULL` | `NULL` | Timestamp selesai segmen/logout (UTC) |
| `duration_sec` | `INTEGER` | `NOT NULL` | `0` | Durasi terverifikasi dalam detik |
| `status` | `session_status` | `NOT NULL` | `'ACTIVE'` | `ACTIVE`, `CLOSED`, `INTERRUPTED`, `RECOVERED`, `INVALID` |
| `close_reason` | `VARCHAR(64)` | `NULL` | `NULL` | `PLAYER_DROPPED`, `CHARACTER_UNLOAD`, `GANG_SWITCH`, `HEARTBEAT_TIMEOUT`, `RECOVERY`, `ADMIN_INVALIDATE` |
| `bridge_version` | `VARCHAR(32)` | `NOT NULL` | - | Versi bridge saat sesi dibuat |
| `last_seq` | `BIGINT` | `NOT NULL` | `0` | Sequence number terakhir untuk deteksi packet out-of-order |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu insert |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu update |

#### 16. `session_events` (PRD Core)
Append-only log event mentah dari bridge & audit internal sesi untuk idempotency dan auditabilitas penuh.

| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Primary ID |
| `server_id` | `UUID` | `NOT NULL, FK -> servers(id) ON DELETE RESTRICT` | - | Server pengirim |
| `session_id` | `UUID` | `NULL, FK -> sessions(id) ON DELETE CASCADE` | `NULL` | Sesi terkait |
| `player_id` | `UUID` | `NULL, FK -> players(id) ON DELETE SET NULL` | `NULL` | Karakter terkait |
| `event_type` | `session_event_type` | `NOT NULL` | - | Jenis event |
| `idempotency_key` | `VARCHAR(128)` | `NOT NULL` | - | Unique event ID dari bridge queue |
| `event_at` | `TIMESTAMPTZ` | `NOT NULL` | - | Timestamp kejadian di FiveM (UTC) |
| `received_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Timestamp diterima backend |
| `sequence_no` | `BIGINT` | `NULL` | `NULL` | Urutan event per sesi/bridge |
| `payload` | `JSONB` | `NOT NULL` | `'{}'` | Snapshot data event (gang lama/baru, grade, identifiers) |

#### 17. `session_daily_segments` (Engineering Support Table — Midnight-Split Storage)
Menyimpan hasil pemotongan sesi yang melewati pukul `00:00:00 WIB` per tanggal kalender WIB agar agregasi harian dan query range selalu akurat tanpa menghitung ulang di UI.

| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Primary ID segmen |
| `session_id` | `UUID` | `NOT NULL, FK -> sessions(id) ON DELETE CASCADE` | - | Sesi sumber |
| `server_id` | `UUID` | `NOT NULL, FK -> servers(id) ON DELETE RESTRICT` | - | Server |
| `player_id` | `UUID` | `NOT NULL, FK -> players(id) ON DELETE RESTRICT` | - | Karakter |
| `gang_id` | `UUID` | `NOT NULL, FK -> gangs(id) ON DELETE RESTRICT` | - | Gang segmen ini |
| `attendance_date` | `DATE` | `NOT NULL` | - | Tanggal kalender `Asia/Jakarta` (`YYYY-MM-DD`) |
| `segment_start_at` | `TIMESTAMPTZ` | `NOT NULL` | - | Awal segmen pada tanggal tersebut (UTC) |
| `segment_end_at` | `TIMESTAMPTZ` | `NOT NULL` | - | Akhir segmen pada tanggal tersebut (UTC) |
| `duration_sec` | `INTEGER` | `NOT NULL` | `0` | `EXTRACT(EPOCH FROM segment_end_at - segment_start_at)` |

Constraint: `UNIQUE (session_id, attendance_date)`.

---

### E. Attendance, Rules & Exemptions Tables

#### 18. `attendance_rules` (PRD Core)
| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Primary ID rule |
| `server_id` | `UUID` | `NOT NULL, FK -> servers(id) ON DELETE CASCADE` | - | Server |
| `gang_id` | `UUID` | `NULL, UNIQUE, FK -> gangs(id) ON DELETE CASCADE` | `NULL` | `NULL` = default server; non-null = override khusus gang |
| `min_daily_minutes` | `INTEGER` | `NOT NULL` | `30` | Ambang menit minimum agar terhitung hadir |
| `weekly_target_minutes` | `INTEGER` | `NOT NULL` | `600` | Target playtime mingguan (10 jam = 600 menit) |
| `monthly_target_minutes` | `INTEGER` | `NOT NULL` | `2400` | Target playtime bulanan (40 jam = 2400 menit) |
| `required_days_per_week` | `INTEGER` | `NOT NULL` | `5` | Jumlah hari wajib aktif per minggu |
| `active_weekdays` | `INTEGER[]` | `NOT NULL` | `'{1,2,3,4,5,6,7}'` | ISO weekday wajib aktif (`1`=Senin .. `7`=Minggu) |
| `inactivity_warning_days` | `INTEGER` | `NOT NULL` | `3` | Ambang status `Warning` |
| `inactivity_inactive_days` | `INTEGER` | `NOT NULL` | `7` | Ambang status `Inactive` |
| `inactivity_critical_days` | `INTEGER` | `NOT NULL` | `14` | Ambang status `Critical` |
| `updated_by` | `UUID` | `NULL, FK -> users(id) ON DELETE SET NULL` | `NULL` | Admin pengubah rule |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu update |

#### 19. `attendance_exemptions` (PRD Core)
| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Primary ID exemption |
| `server_id` | `UUID` | `NOT NULL, FK -> servers(id) ON DELETE RESTRICT` | - | Server |
| `player_id` | `UUID` | `NOT NULL, FK -> players(id) ON DELETE RESTRICT` | - | Karakter penerima izin |
| `gang_id` | `UUID` | `NOT NULL, FK -> gangs(id) ON DELETE RESTRICT` | - | Gang tempat izin berlaku |
| `start_date` | `DATE` | `NOT NULL` | - | Tanggal mulai WIB (inklusif) |
| `end_date` | `DATE` | `NOT NULL` | - | Tanggal selesai WIB (inklusif) |
| `reason` | `TEXT` | `NOT NULL` | - | Alasan izin |
| `status` | `exemption_status` | `NOT NULL` | `'APPROVED'` | `PENDING` (jika diajukan Leader), `APPROVED`, `REJECTED`, `REVOKED` |
| `requested_by` | `UUID` | `NOT NULL, FK -> users(id) ON DELETE RESTRICT` | - | Pengaju izin |
| `approved_by` | `UUID` | `NULL, FK -> users(id) ON DELETE SET NULL` | `NULL` | Approver |
| `review_note` | `TEXT` | `NULL` | `NULL` | Catatan reviewer |
| `reviewed_at` | `TIMESTAMPTZ` | `NULL` | `NULL` | Waktu review |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu dibuat |

Constraint: `CHECK (end_date >= start_date)`.

#### 20. `attendance_daily` (PRD Core)
Catatan harian per karakter per gang per tanggal WIB.

| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Primary ID |
| `server_id` | `UUID` | `NOT NULL, FK -> servers(id) ON DELETE RESTRICT` | - | Server |
| `player_id` | `UUID` | `NOT NULL, FK -> players(id) ON DELETE RESTRICT` | - | Karakter |
| `gang_id` | `UUID` | `NOT NULL, FK -> gangs(id) ON DELETE RESTRICT` | - | Gang |
| `attendance_date` | `DATE` | `NOT NULL` | - | Tanggal kalender WIB |
| `total_playtime_sec` | `INTEGER` | `NOT NULL` | `0` | Total detik valid dari `session_daily_segments` |
| `session_count` | `INTEGER` | `NOT NULL` | `0` | Jumlah segmen/sesi pada tanggal ini |
| `min_required_sec` | `INTEGER` | `NOT NULL` | `1800` | Snapshot ambang minimum saat dihitung |
| `status` | `attendance_status` | `NOT NULL` | `'ABSENT'` | `PRESENT`, `PARTIAL`, `ABSENT`, `EXEMPT` |
| `exemption_id` | `UUID` | `NULL, FK -> attendance_exemptions(id) ON DELETE SET NULL` | `NULL` | Izin yang berlaku jika `EXEMPT` |
| `first_login_at` | `TIMESTAMPTZ` | `NULL` | `NULL` | Awal aktivitas hari itu |
| `last_seen_at` | `TIMESTAMPTZ` | `NULL` | `NULL` | Akhir aktivitas hari itu |
| `computed_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu kalkulasi terakhir |

Constraint: `UNIQUE (player_id, gang_id, attendance_date)`.

#### 21. `attendance_summaries` (PRD Core)
Ringkasan periodik per gang (dan global server jika `gang_id IS NULL`) untuk Daily, Weekly, dan Monthly.

| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Primary ID summary |
| `server_id` | `UUID` | `NOT NULL, FK -> servers(id) ON DELETE RESTRICT` | - | Server |
| `gang_id` | `UUID` | `NULL, FK -> gangs(id) ON DELETE RESTRICT` | `NULL` | `NULL` untuk ringkasan global kota |
| `period_type` | `summary_period_type` | `NOT NULL` | - | `DAILY`, `WEEKLY`, `MONTHLY` |
| `period_start` | `DATE` | `NOT NULL` | - | Awal periode WIB |
| `period_end` | `DATE` | `NOT NULL` | - | Akhir periode WIB |
| `registered_members` | `INTEGER` | `NOT NULL` | `0` | Anggota terdaftar pada periode tersebut |
| `present_members` | `INTEGER` | `NOT NULL` | `0` | Anggota memenuhi hadir |
| `absent_members` | `INTEGER` | `NOT NULL` | `0` | Anggota tidak hadir |
| `exempt_members` | `INTEGER` | `NOT NULL` | `0` | Anggota izin |
| `total_playtime_sec` | `BIGINT` | `NOT NULL` | `0` | Total durasi bermain seluruh anggota |
| `avg_playtime_sec` | `INTEGER` | `NOT NULL` | `0` | Rata-rata durasi per anggota |
| `attendance_rate` | `NUMERIC(5,2)` | `NOT NULL` | `0.00` | Persentase kehadiran `0.00 - 100.00` |
| `total_sessions` | `INTEGER` | `NOT NULL` | `0` | Jumlah sesi valid |
| `metrics_json` | `JSONB` | `NOT NULL` | `'{}'` | Top member, delta vs periode lalu, distribusi status |
| `computed_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu agregasi |

Partial Unique Indexes:
- `CREATE UNIQUE INDEX uq_summary_gang ON attendance_summaries (server_id, gang_id, period_type, period_start) WHERE gang_id IS NOT NULL;`
- `CREATE UNIQUE INDEX uq_summary_global ON attendance_summaries (server_id, period_type, period_start) WHERE gang_id IS NULL;`

---

### F. Discord, Reporting, Audit & System Tables

#### 22. `discord_accounts` (PRD Core)
| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Primary ID link |
| `user_id` | `UUID` | `NOT NULL, UNIQUE, FK -> users(id) ON DELETE CASCADE` | - | Akun aplikasi web |
| `discord_user_id` | `VARCHAR(32)` | `NOT NULL, UNIQUE` | - | Discord Snowflake ID terverifikasi OAuth2 |
| `discord_username` | `VARCHAR(100)` | `NOT NULL` | - | Username/global name Discord |
| `discord_avatar_hash` | `VARCHAR(128)` | `NULL` | `NULL` | Hash avatar |
| `verified_via` | `VARCHAR(32)` | `NOT NULL` | `'OAUTH2'` | Hanya `'OAUTH2'` yang diakui sebagai linked account |
| `linked_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu verifikasi |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Terakhir refresh profil Discord |

#### 23. `discord_link_tokens` (Engineering Support Table — OAuth2 State)
| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Primary ID |
| `user_id` | `UUID` | `NOT NULL, FK -> users(id) ON DELETE CASCADE` | - | Pemohon link |
| `state_token_hash` | `TEXT` | `NOT NULL, UNIQUE` | - | Hash state parameter OAuth2 anti-CSRF |
| `expires_at` | `TIMESTAMPTZ` | `NOT NULL` | - | TTL 10 menit |
| `used_at` | `TIMESTAMPTZ` | `NULL` | `NULL` | Penanda single-use |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu dibuat |

#### 24. `notification_settings` (PRD Core)
| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Primary ID |
| `server_id` | `UUID` | `NOT NULL, FK -> servers(id) ON DELETE CASCADE` | - | Server |
| `gang_id` | `UUID` | `NULL, FK -> gangs(id) ON DELETE CASCADE` | `NULL` | `NULL` untuk notifikasi global server |
| `category` | `notification_category` | `NOT NULL` | - | Kategori event notifikasi |
| `discord_channel_id` | `VARCHAR(32)` | `NOT NULL` | - | Channel tujuan |
| `is_enabled` | `BOOLEAN` | `NOT NULL` | `true` | Status aktif |
| `batch_interval_sec` | `INTEGER` | `NOT NULL` | `0` | Untuk `PLAYER_LOGIN`/`LOGOUT`, mis. `300` detik ringkasan anti-spam |
| `mention_role_id` | `VARCHAR(32)` | `NULL` | `NULL` | Role opsional untuk alert kritikal |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu update |

Partial Unique Indexes:
- `CREATE UNIQUE INDEX uq_notif_gang_cat ON notification_settings (server_id, gang_id, category) WHERE gang_id IS NOT NULL;`
- `CREATE UNIQUE INDEX uq_notif_global_cat ON notification_settings (server_id, category) WHERE gang_id IS NULL;`

#### 25. `report_jobs` (Engineering Support Table — Async Export Tracking)
| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | ID job export |
| `server_id` | `UUID` | `NOT NULL, FK -> servers(id) ON DELETE RESTRICT` | - | Server |
| `requested_by` | `UUID` | `NOT NULL, FK -> users(id) ON DELETE RESTRICT` | - | User peminta export |
| `report_type` | `VARCHAR(64)` | `NOT NULL` | - | `GANG_DAILY`, `GANG_WEEKLY`, `GANG_MONTHLY`, `MEMBER`, `GLOBAL`, `INACTIVE`, `RANKING` |
| `format` | `report_format` | `NOT NULL` | - | `PDF`, `XLSX`, `CSV` |
| `filters_json` | `JSONB` | `NOT NULL` | `'{}'` | Filter periode, gangId, memberId, status |
| `status` | `report_job_status` | `NOT NULL` | `'QUEUED'` | Status antrean |
| `file_path` | `TEXT` | `NULL` | `NULL` | Path lokal file hasil generate |
| `file_size_bytes` | `BIGINT` | `NULL` | `NULL` | Ukuran file |
| `error_message` | `TEXT` | `NULL` | `NULL` | Pesan error jika gagal |
| `expires_at` | `TIMESTAMPTZ` | `NULL` | `NULL` | Batas retensi 24 jam |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu request |
| `completed_at` | `TIMESTAMPTZ` | `NULL` | `NULL` | Waktu selesai |

#### 26. `audit_logs` (PRD Core)
| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `id` | `UUID` | `PK` | `gen_random_uuid()` | Primary ID audit |
| `actor_user_id` | `UUID` | `NULL, FK -> users(id) ON DELETE SET NULL` | `NULL` | User pelaku (`NULL` jika system scheduler) |
| `actor_type` | `VARCHAR(32)` | `NOT NULL` | `'USER'` | `USER`, `SYSTEM`, `BRIDGE`, `DISCORD_BOT` |
| `action` | `VARCHAR(96)` | `NOT NULL` | - | Mis. `GANG_UPDATE`, `EXEMPTION_APPROVE`, `API_KEY_ROTATE` |
| `target_type` | `VARCHAR(64)` | `NOT NULL` | - | Nama entitas target |
| `target_id` | `VARCHAR(128)` | `NOT NULL` | - | ID entitas target |
| `previous_value` | `JSONB` | `NULL` | `NULL` | Nilai sebelum perubahan (ter-redact untuk field sensitif) |
| `new_value` | `JSONB` | `NULL` | `NULL` | Nilai sesudah perubahan |
| `reason` | `TEXT` | `NULL` | `NULL` | Alasan perubahan administratif |
| `ip_address` | `INET` | `NULL` | `NULL` | Alamat IP pemanggil |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Timestamp kejadian (immutable) |

#### 27. `system_settings` (PRD Core)
| Column | PostgreSQL Type | Constraints | Default | Description |
| --- | --- | --- | --- | --- |
| `key` | `VARCHAR(96)` | `PK` | - | Kunci konfigurasi global |
| `value_json` | `JSONB` | `NOT NULL` | - | Nilai konfigurasi terstruktur |
| `description` | `TEXT` | `NOT NULL` | - | Dokumentasi setting |
| `updated_by` | `UUID` | `NULL, FK -> users(id) ON DELETE SET NULL` | `NULL` | Terakhir diubah oleh |
| `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | `now()` | Waktu pembaruan |

## 3.4 Indeks Kritis & Integritas Data

```sql
-- 1. Cegah dua sesi ACTIVE bersamaan untuk satu karakter di server yang sama
CREATE UNIQUE INDEX uq_sessions_one_active_per_player
  ON sessions (server_id, player_id)
  WHERE status = 'ACTIVE';

-- 2. Idempotency event dari FiveM offline queue
CREATE UNIQUE INDEX uq_session_events_idempotency
  ON session_events (server_id, idempotency_key);

-- 3. Lookup cepat identifier dari FiveM (Steam Hex, License, Discord ID)
CREATE INDEX idx_player_identifiers_lookup
  ON player_identifiers (server_id, identifier_type, identifier_value)
  WHERE identifier_value IS NOT NULL;

-- 4. Query histori sesi dan dashboard timeline
CREATE INDEX idx_sessions_gang_login ON sessions (gang_id, login_at DESC);
CREATE INDEX idx_sessions_player_login ON sessions (player_id, login_at DESC);
CREATE INDEX idx_sessions_active_heartbeat ON sessions (server_id, last_heartbeat_at) WHERE status = 'ACTIVE';

-- 5. Agregasi absensi harian/mingguan/bulanan
CREATE INDEX idx_segments_gang_date ON session_daily_segments (gang_id, attendance_date);
CREATE INDEX idx_segments_player_date ON session_daily_segments (player_id, attendance_date);
CREATE INDEX idx_attendance_daily_gang_date ON attendance_daily (gang_id, attendance_date, status);

-- 6. Audit logs & exemptions
CREATE INDEX idx_audit_logs_created ON audit_logs (created_at DESC);
CREATE INDEX idx_audit_logs_target ON audit_logs (target_type, target_id, created_at DESC);
CREATE INDEX idx_exemptions_lookup ON attendance_exemptions (player_id, status, start_date, end_date);
```

## 3.5 Klasifikasi Privasi Data & Field Redaction

| Field / Column | Klasifikasi | Role yang Boleh Melihat | Perlakuan API Response |
| --- | --- | --- | --- |
| `steam_hex`, `license`, `license2`, `fivem_id` | Restricted PII | `SUPER_ADMIN`, `ADMIN` (dan `FACTION_MANAGEMENT` jika diizinkan setting) | Untuk `GANG_LEADER`, `GANG_CO_LEADER`, `MEMBER`, field di-omit atau dikembalikan `null` oleh serializer backend. |
| `ip_address` (`audit_logs`, `user_sessions`, `bridge_instances`) | Restricted Security | `SUPER_ADMIN`, `ADMIN` | Tidak pernah diekspos ke Leader/Member. |
| `server_api_keys.secret_enc`, `users.password_hash`, `totp_secret_enc` | Secret | Tidak ada role manusia | Tidak pernah keluar dari database ke API response mana pun. |
| `citizen_id`, `character_name`, `gang`, `grade`, `playtime` | Operational | Seluruh role sesuai scope (All / Own Gang / Self) | Aman ditampilkan sesuai scope RBAC. |

---

# 4. ATTENDANCE & PLAYTIME ENGINE SPECIFICATION

## 4.1 Timezone & Kalender Discipline

- **Storage:** Seluruh `TIMESTAMPTZ` disimpan dalam **UTC**.
- **Kalender Operasional:** `Asia/Jakarta` (`UTC+7` tetap, tanpa DST).
- **Batas Periode WIB:**
  - **Daily:** `00:00:00.000 WIB` s.d. `23:59:59.999 WIB` (setara `17:00:00 UTC H-1` s.d. `16:59:59.999 UTC H`).
  - **Weekly:** Senin `00:00:00 WIB` s.d. Minggu `23:59:59.999 WIB` (ISO Week).
  - **Monthly:** Tanggal 1 pukul `00:00:00 WIB` s.d. hari terakhir bulan pukul `23:59:59.999 WIB`.

## 4.2 Algoritma Midnight Split (`session_daily_segments`)

Setiap sesi yang ditutup atau direkonsiliasi dipecah ke tanggal kalender WIB sebelum agregasi. Untuk sesi `ACTIVE` yang tampil secara live, API menghitung segmen berjalan menggunakan `effectiveEnd = min(now(), last_heartbeat_at + graceBuffer)` tanpa mengubah raw `sessions.logout_at`.

```typescript
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

export interface DailySegment {
  attendanceDate: string; // YYYY-MM-DD in Asia/Jakarta
  segmentStartAt: Date;   // UTC
  segmentEndAt: Date;     // UTC
  durationSec: number;
}

export function splitSessionByWibDate(loginAtUtc: Date, endAtUtc: Date): DailySegment[] {
  if (endAtUtc <= loginAtUtc) return [];
  const segments: DailySegment[] = [];
  let cursorMs = loginAtUtc.getTime();
  const endMs = endAtUtc.getTime();

  while (cursorMs < endMs) {
    const wibMs = cursorMs + WIB_OFFSET_MS;
    const wibDate = new Date(wibMs);
    const yyyy = wibDate.getUTCFullYear();
    const mm = String(wibDate.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(wibDate.getUTCDate()).padStart(2, '0');
    const attendanceDate = `${yyyy}-${mm}-${dd}`;

    // Hitung tengah malam WIB berikutnya dalam UTC ms
    const nextWibMidnightMs = Date.UTC(wibDate.getUTCFullYear(), wibDate.getUTCMonth(), wibDate.getUTCDate() + 1, 0, 0, 0, 0);
    const nextUtcBoundaryMs = nextWibMidnightMs - WIB_OFFSET_MS;
    const sliceEndMs = Math.min(endMs, nextUtcBoundaryMs);

    segments.push({
      attendanceDate,
      segmentStartAt: new Date(cursorMs),
      segmentEndAt: new Date(sliceEndMs),
      durationSec: Math.floor((sliceEndMs - cursorMs) / 1000),
    });

    cursorMs = sliceEndMs;
  }

  return segments;
}
```

## 4.3 Atomic Gang-Switching Transaction

Saat bridge mengirim event `GANG_SWITCH` (mis. pukul `12:00:00 WIB`, Player A pindah dari `ballas` ke `families`):

1. Backend membuka `prisma.$transaction`.
2. Mengunci baris `sessions` yang berstatus `ACTIVE` milik `player_id` dengan `SELECT ... FOR UPDATE`.
3. Menutup sesi lama (`ballas`) dengan `logout_at = eventAt`, `duration_sec = max(0, eventAt - login_at)`, `status = 'CLOSED'`, `close_reason = 'GANG_SWITCH'`.
4. Menulis `session_daily_segments` untuk sesi lama.
5. Menutup `gang_memberships` lama dengan `left_at = eventAt`, `is_current = false`, `leave_reason = 'GANG_SWITCH'`.
6. Jika gang baru terdaftar dan `monitoring_enabled = true`:
   - Membuka `gang_memberships` baru (`joined_at = eventAt`, `is_current = true`).
   - Membuka baris `sessions` baru (`gang_id = newGangId`, `login_at = eventAt`, `last_heartbeat_at = eventAt`, `status = 'ACTIVE'`).
7. Jika gang baru tidak dipantau (`none` atau `monitoring_enabled = false`), hanya memperbarui `players.current_gang_id` dan menutup membership lama tanpa membuka sesi baru.
8. Commit transaksi, lalu enqueue job inkremental untuk memperbarui `attendance_daily` kedua gang dan notifikasi Discord `GANG_CHANGE`.

## 4.4 Resolusi Aturan & Kalkulasi Attendance

### Hirarki Resolusi Aturan
1. `attendance_rules` spesifik `gang_id` (jika ada).
2. `attendance_rules` default server (`gang_id IS NULL`).
3. Fallback global di `system_settings` (`min_daily_minutes = 30`, `weekly_target_minutes = 600`, `monthly_target_minutes = 2400`, `required_days_per_week = 5`).

### Klasifikasi Status Harian (`attendance_daily.status`)
Untuk setiap anggota aktif di gang pada tanggal `D` (atau yang memiliki sesi pada tanggal `D`):
1. Jika terdapat `attendance_exemptions` dengan `status = 'APPROVED'` dan `start_date <= D <= end_date` -> **`EXEMPT`**.
2. Else if `total_playtime_sec >= min_daily_minutes * 60` -> **`PRESENT`**.
3. Else if `total_playtime_sec > 0` -> **`PARTIAL`**.
4. Else (tidak ada playtime sama sekali pada hari wajib aktif) -> **`ABSENT`**.

### Formula Metrik Periode (Weekly / Monthly / Custom)
- `total_playtime_sec` = `SUM(duration_sec)` dari `session_daily_segments` dalam rentang tanggal WIB `[start, end]`.
- `present_days` = jumlah hari dalam rentang dengan status `PRESENT`.
- `exempt_days` = jumlah hari wajib aktif dalam rentang dengan status `EXEMPT`.
- `scheduled_required_days` = jumlah hari dalam rentang yang masuk `active_weekdays` (dibatasi proporsional untuk periode berjalan, mis. jika mingguan baru berjalan 3 hari atau berdasarkan `required_days_per_week` untuk minggu penuh).
- `effective_required_days = max(0, scheduled_required_days - exempt_days)`.
- **Attendance Rate (%):**
  - Jika `effective_required_days === 0` (seluruh periode izin), `attendance_rate = 100.00` (ditandai `EXEMPT`).
  - Selain itu: `min(100, round((present_days / effective_required_days) * 100, 2))`.
- **Average Daily Playtime:** `Math.floor(total_playtime_sec / max(1, elapsed_days_in_period))`.

## 4.5 Inactivity Monitoring Algorithm

Dijalankan setiap hari (00:10 WIB) dan on-demand via API:
1. Untuk setiap anggota dengan `gang_memberships.is_current = true`:
2. Ambil `last_present_or_active_date` (tanggal terakhir anggota memiliki sesi valid atau tanggal `joined_at` jika anggota baru belum pernah login).
3. Hitung `non_exempt_gap_days` = jumlah hari kalender WIB setelah `last_present_or_active_date` hingga `today_wib` yang **masuk `active_weekdays`** dan **tidak tercakup `attendance_exemptions` (`APPROVED`)**.
4. Klasifikasikan:
   - `gap < inactivity_warning_days` (default `< 3`): **`NORMAL`**
   - `warning <= gap < inactive` (`3 - 6`): **`WARNING`**
   - `inactive <= gap < critical` (`7 - 13`): **`INACTIVE`**
   - `gap >= critical` (`>= 14`): **`CRITICAL`**
5. Jika status berubah naik ke `INACTIVE` atau `CRITICAL`, terbitkan event `INACTIVE_ALERT` ke worker notifikasi Discord (hanya sekali per transisi tier agar tidak spam).

## 4.6 Ranking System (Period-Isolated)

Query `/ranking` wajib menerima parameter `period` (`daily`, `weekly`, `monthly`, `custom`) dan `date`/`range`. Data antarperiode tidak pernah dicampur.

| Ranking Metric | Formula |
| --- | --- |
| `total_playtime` | Urut menurun berdasarkan `SUM(duration_sec)` pada periode terpilih. |
| `attendance_rate` | Urut menurun berdasarkan `(present_days / effective_required_days) * 100`. Tie-breaker: `total_playtime`. |
| `attendance_days` | Urut menurun berdasarkan `present_days`. Tie-breaker: `total_playtime`. |
| `consistency` | Skor komposit `0 - 100`: `0.50 * attendance_rate + 0.30 * min(100, (total_playtime / target_playtime) * 100) + 0.20 * max(0, 100 - (stddev_daily_sec / max(1, avg_daily_sec)) * 50)`. |

## 4.7 Deterministic Recomputation

Setiap kali admin mengubah `attendance_rules`, menyetujui/mencabut `attendance_exemptions`, atau menandai sesi sebagai `INVALID`:
- Sistem memicu job `recomputeAttendanceRange(serverId, gangId, startDate, endDate)`.
- Worker membaca ulang `session_daily_segments` dan `attendance_exemptions` lalu melakukan `UPSERT` pada `attendance_daily` dan `attendance_summaries` secara idempoten.

---

# 5. FIVEM QBOX BRIDGE SPECIFICATION (`fivem/gas_bridge`)

## 5.1 `fxmanifest.lua` & Konfigurasi Server

```lua
fx_version 'cerulean'
game 'gta5'
lua54 'yes'

name 'gas_bridge'
author 'GAS Engineering'
description 'Gang Attendance System Server-Side Bridge for Qbox'
version '1.0.0'

dependency 'qbx_core'

server_scripts {
    'config.lua',
    'server/queue_manager.lua',
    'server/api_client.lua',
    'server/identifiers.lua',
    'server/gang_detector.lua',
    'server/session_manager.lua',
    'server/heartbeat.lua',
    'server/recovery.lua',
    'server/main.lua'
}
```

### Convars di `server.cfg`
- `gas_api_url`: URL dasar API (contoh: `https://api.example.com/api/v1`)
- `gas_api_key`: Format `gas_<keyId>.<secret>`
- `gas_server_id`: Slug server (contoh: `main-city`)
- `gas_debug`: `"false"` default (tidak pernah mencetak `gas_api_key` atau secret walau debug aktif)

## 5.2 Spesifikasi Modul Lua

| File | Tanggung Jawab Utama |
| --- | --- |
| `config.lua` | Membaca `GetConvar`, mem-parsing `keyId` dan `secret` di memory, menyimpan default fallback timeout (`10000 ms`), queue cap (`5000` events), dan TTL (`72` jam). |
| `server/identifiers.lua` | Ekstraksi server-side murni via `GetPlayerIdentifiers(src)` (`steam:`, `license:`, `license2:`, `discord:`, `fivem:`) + `PlayerData.citizenid`, `PlayerData.charinfo.firstname`, `PlayerData.charinfo.lastname`. Identifier hilang dikembalikan sebagai `nil` (diserialisasi menjadi JSON `null`). |
| `server/gang_detector.lua` | Membaca `PlayerData.gang` (`name`, `label`, `grade.name`, `grade.level`). Mencocokkan `gang.name` dengan cache `registeredGangs` dari remote config (`/bridge/config`) untuk memutuskan apakah karakter harus dipantau. |
| `server/session_manager.lua` | Memelihara tabel state sesi aktif di memory per `src` (`sessionId` UUIDv4 generator Lua, `citizenId`, `gangKey`, `gradeLevel`, `loginAt`, `seq`). Menangani transisi `OnPlayerLoaded`, `OnPlayerUnload`, `OnGangUpdate`, dan `playerDropped`. |
| `server/heartbeat.lua` | Thread non-blocking (`CreateThread`) yang berjalan setiap `remoteConfig.heartbeatIntervalSec` (default `60` detik). Mengirim batch heartbeat untuk seluruh sesi aktif dengan `seq` yang selalu naik. |
| `server/api_client.lua` | Implementasi pure-Lua 5.4 SHA-256 & HMAC-SHA256. Membentuk header `X-GAS-Key-Id`, `X-GAS-Timestamp`, `X-GAS-Nonce`, `X-GAS-Signature`, `X-GAS-Bridge-Version`. Mengelola exponential backoff (`2s, 4s, 8s, 16s, 32s, 60s` + random jitter) dan circuit breaker saat backend unreachable. |
| `server/queue_manager.lua` | Mengelola antrean persisten di `data/queue.json` menggunakan `SaveResourceFile` / `LoadResourceFile`. Menyimpan maksimal `5000` event dengan TTL `72` jam. Ketika penuh, menghapus event `HEARTBEAT` lama terlebih dahulu sebelum menyentuh event kritikal (`SESSION_START`, `SESSION_CLOSE`, `GANG_SWITCH`). |
| `server/recovery.lua` | Menyimpan snapshot sesi aktif ke `data/active_sessions.json` setiap `30` detik (checkpoint). Saat resource/server start, membaca snapshot lama, mengirim `/bridge/sessions/reconcile` untuk menutup sesi yatim menggunakan `lastCheckpointAt` (bukan `now()`), lalu memindai `exports.qbx_core:GetQBPlayers()` untuk membuka sesi karakter yang sedang online. |
| `server/main.lua` | Orkestrasi startup: validasi convar -> `POST /bridge/register` -> `GET /bridge/config` -> jalankan `recovery.ReconcileOnStartup()` -> daftarkan event listener Qbox & FiveM -> mulai heartbeat & remote config sync loop. |

## 5.3 Qbox Event Integration & Proteksi Client

- **Event Qbox yang dipantau (Server-Side Only):**
  - `QBCore:Server:OnPlayerLoaded` -> Tunggu 1 tick (`Wait(0)`), ambil `exports.qbx_core:GetPlayer(src)`, pastikan `PlayerData.citizenid` dan `PlayerData.gang` valid, lalu mulai sesi jika `gang.name` dipantau.
  - `QBCore:Server:OnPlayerUnload` -> Tutup sesi aktif karena perpindahan karakter (`CHARACTER_UNLOAD`).
  - `QBCore:Server:OnGangUpdate(src, gang)` -> Bandingkan dengan state sesi saat ini:
    - Jika `gang.name` berubah: emit event `GANG_SWITCH`.
    - Jika hanya `gang.grade.level` atau `gang.grade.name` berubah: emit event `GRADE_CHANGE`.
  - `playerDropped(reason)` -> Tutup sesi aktif (`PLAYER_DROPPED`).
  - `onResourceStop(resourceName)` -> Jika `resourceName == GetCurrentResourceName()`, flush queue sinkron best-effort dan simpan `data/active_sessions.json`.
- **Zero Client Script:** Tidak ada `client_scripts` di `fxmanifest.lua`, dan bridge tidak mendaftarkan `RegisterNetEvent` yang dapat dipicu oleh client exploit.

## 5.4 Session State Machine & Crash Recovery

```mermaid
stateDiagram-v2
    [*] --> ACTIVE: "OnPlayerLoaded (gang monitored)"
    ACTIVE --> CLOSED: "playerDropped / OnPlayerUnload / GANG_SWITCH"
    ACTIVE --> INTERRUPTED: "Heartbeat timeout (>3x interval) or Crash detected"
    INTERRUPTED --> RECOVERED: "Bridge reconnects & reconciles last valid checkpoint"
    RECOVERED --> CLOSED: "Finalized with verified duration"
    ACTIVE --> INVALID: "Admin invalidates session"
    CLOSED --> INVALID: "Admin invalidates session"
```

**Aturan Non-Inflation pada Recovery:**
- Ketika FXServer crash pukul `14:05` (checkpoint terakhir `14:04:30`) lalu menyala kembali pukul `14:20`, `recovery.lua` mengirimkan `lastCheckpointAt = 14:04:30` ke `/bridge/sessions/reconcile`.
- Backend menandai sesi lama sebagai `RECOVERED` (atau `CLOSED` dengan `close_reason = 'RECOVERY'`) berakhir pada `14:04:30`, dan membuka sesi baru mulai saat player benar-benar kembali terdeteksi di `GetQBPlayers()` atau `OnPlayerLoaded` (`14:22`). Selang waktu `14:04:30 - 14:22` **tidak pernah dihitung** sebagai playtime.

---

# 6. BACKEND API CONTRACT (`/api/v1/`)

## 6.1 Fastify Architecture & Standard Envelope

Seluruh request & response divalidasi dengan `zod` (`fastify-type-provider-zod`).

### Standard Success Envelope
```json
{
  "success": true,
  "data": {},
  "meta": {
    "page": 1,
    "limit": 25,
    "total": 140,
    "timezone": "Asia/Jakarta"
  }
}
```

### Standard Error Envelope & Error Codes
```json
{
  "success": false,
  "error": {
    "code": "FORBIDDEN_GANG_SCOPE",
    "message": "You do not have permission to access data outside your assigned gang.",
    "details": {},
    "requestId": "req_01JXYZ..."
  }
}
```

| HTTP Status | Error Code | Kondisi |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` | Payload/query gagal validasi Zod |
| `401` | `AUTH_INVALID_CREDENTIALS` | Username/password salah atau 2FA code tidak valid |
| `401` | `BRIDGE_INVALID_SIGNATURE` | HMAC signature tidak cocok atau key tidak ditemukan |
| `401` | `BRIDGE_REPLAY_DETECTED` | Timestamp di luar window `±300s` atau `X-GAS-Nonce` sudah pernah dipakai |
| `403` | `AUTH_ACCOUNT_LOCKED` | Akun terkunci akibat gagal login beruntun |
| `403` | `FORBIDDEN_PERMISSION` | Role tidak memiliki permission yang diminta |
| `403` | `FORBIDDEN_GANG_SCOPE` | Leader/Member mencoba mengakses gang/player di luar cakupannya |
| `404` | `RESOURCE_NOT_FOUND` | Gang, player, session, atau report job tidak ditemukan |
| `409` | `CONFLICT_DUPLICATE` | Gang key/username sudah ada atau konflik state |
| `429` | `RATE_LIMIT_EXCEEDED` | Melebihi batas rate limiter |
| `500` | `INTERNAL_ERROR` | Error server tak terduga (detail internal disembunyikan) |

## 6.2 Protokol Autentikasi Bridge (HMAC-SHA256)

Setiap request ke `/api/v1/bridge/*` wajib menyertakan header:
- `X-GAS-Key-Id`: `<keyId>`
- `X-GAS-Timestamp`: Unix timestamp detik (UTC)
- `X-GAS-Nonce`: Random string/UUID minimal 16 karakter (disimpan di Redis `SET NX EX 360` untuk replay protection)
- `X-GAS-Bridge-Version`: Versi resource (mis. `1.0.0`)
- `X-GAS-Signature`: Hex lowercase `HMAC-SHA256(secret, canonicalString)`

**Canonical String:**
```text
METHOD + "\n" + PATH_WITH_QUERY + "\n" + TIMESTAMP + "\n" + NONCE + "\n" + SHA256_HEX(RAW_BODY)
```

## 6.3 Spesifikasi Endpoint Lengkap

### A. Authentication (`/api/v1/auth/*`)

| Method | Endpoint | Auth | Fungsi |
| --- | --- | --- | --- |
| `POST` | `/auth/login` | Public | Login username/email + password (+ `totpCode` jika 2FA aktif); set `HttpOnly` access & refresh cookie |
| `POST` | `/auth/logout` | User | Revoke `user_sessions` saat ini dan hapus cookie |
| `POST` | `/auth/refresh` | Cookie | Rotasi refresh token; deteksi reuse memicu revoke semua sesi user |
| `GET` | `/auth/me` | User | Profil user, daftar role, permission keys, gang scope, status Discord link |
| `POST` | `/auth/password/forgot` | Public | Mengirim token reset password sekali pakai ke email |
| `POST` | `/auth/password/reset` | Public | Reset password menggunakan token valid |
| `POST` | `/auth/2fa/setup` | User | Menghasilkan `otpauth://` URI + QR data URL |
| `POST` | `/auth/2fa/verify` | User | Verifikasi kode TOTP dan mengaktifkan 2FA |
| `POST` | `/auth/2fa/disable` | User | Mematikan 2FA (wajib konfirmasi password + kode TOTP) |

### B. FiveM Bridge Endpoints (`/api/v1/bridge/*`)

| Method | Endpoint | Auth | Fungsi |
| --- | --- | --- | --- |
| `POST` | `/bridge/register` | Bridge HMAC | Registrasi startup instance bridge, mencatat `bridgeVersion`, `qboxVersion`, mengembalikan `serverId` & `configVersion` |
| `GET` | `/bridge/config` | Bridge HMAC | Mengambil daftar gang terpantau (`gangKey`, `label`, `monitoringEnabled`), `heartbeatIntervalSec`, `minBridgeVersion`, dan `configVersion` (mendukung `If-None-Match` -> `304`) |
| `POST` | `/bridge/heartbeat` | Bridge HMAC | Menerima array sesi aktif + `queueDepth`; memperbarui `last_heartbeat_at`; mengembalikan `configOutdated: boolean` |
| `POST` | `/bridge/events` | Bridge HMAC | Batch event dari offline queue (`max 100` event/request). Diproses berurutan dengan deduplikasi `idempotency_key` |
| `POST` | `/bridge/sessions/start` | Bridge HMAC | Memulai sesi saat karakter load; upsert `players`, `player_identifiers`, `gang_memberships`; mencegah sesi ganda |
| `POST` | `/bridge/sessions/close` | Bridge HMAC | Menutup sesi saat disconnect/unload; menghitung `duration_sec` dan `session_daily_segments` |
| `POST` | `/bridge/sessions/checkpoint` | Bridge HMAC | Memperbarui checkpoint periodik sesi aktif |
| `POST` | `/bridge/sessions/reconcile` | Bridge HMAC | Dipanggil saat bridge start untuk menutup sesi yatim pada `lastCheckpointAt` dan menyinkronkan daftar player yang benar-benar online |

#### Contoh Request & Response `POST /api/v1/bridge/sessions/start`
```json
// Request
{
  "idempotencyKey": "evt_main-city_1765798800_91a2c3",
  "sessionId": "01941234-abcd-7000-8000-112233445566",
  "serverSlug": "main-city",
  "eventAt": "2026-12-15T10:00:00.000Z",
  "character": {
    "citizenId": "QBX88210",
    "firstName": "Marcus",
    "lastName": "Vance",
    "characterName": "Marcus Vance"
  },
  "identifiers": {
    "steamHex": "steam:110000112345678",
    "license": "license:aabbccddeeff00112233445566778899",
    "license2": "license2:aabbccddeeff00112233445566778899",
    "discordId": "discord:298374928374928374",
    "fivemId": "fivem:991122"
  },
  "gang": {
    "name": "ballas",
    "label": "Ballas",
    "gradeName": "Leader",
    "gradeLevel": 3
  }
}

// Response 201 Created
{
  "success": true,
  "data": {
    "sessionId": "01941234-abcd-7000-8000-112233445566",
    "playerId": "01941234-0000-7000-8000-abcdef123456",
    "gangId": "01941000-0000-7000-8000-000000000001",
    "status": "ACTIVE",
    "configVersion": 14,
    "deduplicated": false
  }
}
```

### C. Dashboard & Analytics Endpoints (`/api/v1/dashboard/*`)

| Method | Endpoint | Permission | Fungsi |
| --- | --- | --- | --- |
| `GET` | `/dashboard/overview` | `dashboard:read` | Summary KPI (total gang, member, online/offline, playtime hari/minggu/bulan, attendance rate, most/least active gang, recent activity) ter-scope role |
| `GET` | `/dashboard/analytics` | `analytics:read` | Series grafik daily/weekly/monthly playtime, perbandingan antar-gang, tren attendance, histori online member; filter `startDate`, `endDate`, `gangId`, `playerId`, `period`, `status` |
| `GET` | `/dashboard/live` | `dashboard:read` | Server-Sent Events (SSE) stream untuk pembaruan real-time `player.online`, `player.offline`, `gang.switch`, `bridge.status` |

### D. Gang Management Endpoints (`/api/v1/gangs/*`)

| Method | Endpoint | Permission | Fungsi |
| --- | --- | --- | --- |
| `GET` | `/gangs` | `gangs:read` / `gangs:read:own` | Daftar gang + jumlah member aktif, online count, playtime periode berjalan, attendance rate |
| `POST` | `/gangs` | `gangs:write` | Tambah gang baru (`gangKey`, `label`, `discordRoleId`, target opsional); menaikkan `servers.config_version` |
| `GET` | `/gangs/:id` | `gangs:read` / `gangs:read:own` | Detail lengkap gang, target, ranking saat ini, activity chart |
| `PUT` | `/gangs/:id` | `gangs:write` | Update label, `gangKey`, `discordRoleId`, `discordChannelId`, `colorHex`; menaikkan `config_version` |
| `PATCH` | `/gangs/:id/monitoring` | `gangs:write` | Toggle `monitoringEnabled` dan naikkan `config_version` |
| `POST` | `/gangs/:id/archive` | `gangs:archive` | Soft-archive gang (`is_archived = true`, `monitoring_enabled = false`); histori sesi tetap utuh |
| `PUT` | `/gangs/:id/rules` | `gangs:write` | Atur override `attendance_rules` gang; memicu recompute periode berjalan |
| `GET` | `/gangs/:id/members` | `members:read` / `members:read:own_gang` | Daftar anggota gang saat ini & histori anggota terdahulu |
| `POST` | `/gangs/:id/leaders` | `gangs:write` | Assign/revoke user web sebagai `GANG_LEADER` atau `GANG_CO_LEADER` pada gang ini |

### E. Member / Player Endpoints (`/api/v1/players/*`)

| Method | Endpoint | Permission | Fungsi |
| --- | --- | --- | --- |
| `GET` | `/players` | `members:read` / `members:read:own_gang` | Pencarian & filter karakter (`search`, `gangId`, `online`, `inactivityStatus`, pagination) |
| `GET` | `/players/:id` | `members:read` / `members:read:own_gang` / `self` | Profil karakter lengkap (identitas ter-redact sesuai role, current gang, first/last seen, ringkasan playtime) |
| `GET` | `/players/:id/memberships` | `members:read` / `own_gang` / `self` | Histori perpindahan gang karakter |
| `GET` | `/players/:id/sessions` | `sessions:read` / `own_gang` / `self` | Histori sesi karakter dengan paginasi |
| `GET` | `/players/:id/attendance` | `attendance:read` / `own_gang` / `self` | Histori kehadiran harian karakter |

### F. Attendance, Inactivity, Exemptions & Ranking (`/api/v1/attendance/*`, `/exemptions/*`, `/ranking`)

| Method | Endpoint | Permission | Fungsi |
| --- | --- | --- | --- |
| `GET` | `/attendance/daily` | `attendance:read` / `own_gang` / `self` | Laporan absensi harian WIB (`?date=YYYY-MM-DD&gangId=&status=&search=&sort=&page=&limit=`) |
| `GET` | `/attendance/weekly` | `attendance:read` / `own_gang` / `self` | Laporan mingguan WIB (`?week=YYYY-Www` atau `startDate=`) |
| `GET` | `/attendance/monthly` | `attendance:read` / `own_gang` / `self` | Laporan bulanan WIB (`?month=YYYY-MM`) |
| `GET` | `/attendance/custom` | `attendance:read` / `own_gang` / `self` | Agregasi rentang tanggal WIB kustom (`startDate`, `endDate`, max 93 hari per query) |
| `GET` | `/attendance/inactivity` | `attendance:read` / `own_gang` | Daftar anggota berdasarkan tier inaktivitas (`NORMAL`, `WARNING`, `INACTIVE`, `CRITICAL`) |
| `GET` | `/exemptions` | `exemptions:read` / `own_gang` | Daftar pengajuan & izin absensi |
| `POST` | `/exemptions` | `exemptions:create` / `exemptions:request` | Admin langsung `APPROVED`; Leader membuat status `PENDING` untuk anggotanya |
| `PATCH` | `/exemptions/:id/review` | `exemptions:approve` | Approve/Reject/Revoke exemption + audit log + trigger recompute `attendance_daily` |
| `GET` | `/ranking` | `ranking:read` / `own_gang` | Ranking terisolasi per periode (`period`, `metric=total_playtime|attendance_rate|attendance_days|consistency`, `scope=city|gang`) |

### G. Sessions & Reports (`/api/v1/sessions/*`, `/api/v1/reports/*`)

| Method | Endpoint | Permission | Fungsi |
| --- | --- | --- | --- |
| `GET` | `/sessions` | `sessions:read` / `own_gang` / `self` | Tabel histori sesi mentah dengan filter server, gang, player, status, rentang tanggal |
| `GET` | `/sessions/:id` | `sessions:read` / `own_gang` / `self` | Detail sesi + `session_events` + `session_daily_segments` |
| `PATCH` | `/sessions/:id/invalidate` | `sessions:invalidate` | Menandai sesi corrupt/abuse sebagai `INVALID` + reason (wajib audit log + recompute) |
| `GET` | `/reports/export` | `reports:export_global` / `export_own_gang` | Untuk `format=csv`, langsung stream file CSV (`200`). Untuk `pdf`/`xlsx`, mendukung redirect/ pembuatan job async |
| `POST` | `/reports/jobs` | `reports:export_global` / `export_own_gang` | Membuat job async export PDF/XLSX di BullMQ (`202 Accepted` dengan `jobId`) |
| `GET` | `/reports/jobs/:jobId` | Pembuat job / Admin | Cek status job (`QUEUED`, `PROCESSING`, `COMPLETED`, `FAILED`) |
| `GET` | `/reports/jobs/:jobId/download` | Pembuat job / Admin | Download file hasil generate |

### H. Discord & Admin Endpoints (`/api/v1/discord/*`, `/servers/*`, `/users/*`, `/roles/*`, `/audit-logs`, `/settings`)

| Method | Endpoint | Auth / Permission | Fungsi |
| --- | --- | --- | --- |
| `GET` | `/discord/status` | `discord:read` | Status koneksi bot, guild, jumlah akun ter-link |
| `POST` | `/discord/link/initiate` | Authenticated User | Membuat state token dan mengembalikan URL Discord OAuth2 authorize |
| `GET` | `/discord/link/callback` | Public (OAuth state validated) | Tukar `code` -> Discord user ID -> simpan ke `discord_accounts` (`verified_via = 'OAUTH2'`) |
| `POST` | `/discord/link` | User / Bot Internal | Endpoint verifikasi/binding linking akun Discord terverifikasi |
| `DELETE` | `/discord/link` | User | Memutuskan link akun Discord pribadi |
| `GET` | `/discord/member` | User / Bot Internal | Data anggota ter-link milik `discordUserId` |
| `GET` | `/discord/report` | Bot Internal / Leader+ | Payload ringkas report siap render Discord Embed |
| `GET` / `PUT` | `/discord/notifications` | `discord:manage` | Kelola konfigurasi channel & batch interval untuk 12 kategori notifikasi |
| `POST` | `/discord/bot/sync` | Bot Internal (`ADMIN`+) | Memicu sinkronisasi ulang status bridge/config dari command `/gas-admin-sync` |
| `GET` / `POST` | `/servers` | `servers:manage` | Daftar & registrasi server FiveM baru |
| `POST` | `/servers/:id/keys` | `servers:keys` | Generate API key baru (`gas_<keyId>.<secret>` dikembalikan **sekali** saat pembuatan) |
| `POST` | `/servers/:id/keys/:keyId/rotate` | `servers:keys` | Buat key baru & beri grace period pada key lama |
| `POST` | `/servers/:id/keys/:keyId/revoke` | `servers:keys` | Cabut paksa API key seketika |
| `GET`/`POST`/`PUT` | `/users`, `/users/:id` | `users:manage` | CRUD pengguna web, reset password, unlock akun, assign role |
| `GET`/`PUT` | `/roles`, `/roles/:id/permissions` | `roles:manage` | Daftar role & pemetaan permission |
| `GET` | `/audit-logs` | `audit:read` | Pencarian audit log (actor, action, target, tanggal, diff before/after) |
| `GET` / `PUT` | `/settings` | `settings:read` / `settings:write` | Pengaturan global timezone, default rule, retensi data, lockout policy |

## 6.4 Rate Limiting Tiers

| Endpoint Group | Batas Default | Key Rate Limit |
| --- | --- | --- |
| `POST /auth/login`, `/auth/password/*` | `10 req / 1 menit` | IP + username |
| `/bridge/heartbeat`, `/bridge/sessions/*`, `/bridge/events` | `300 req / 1 menit` | `server_id` (`X-GAS-Key-Id`) |
| `/dashboard/*`, `/gangs/*`, `/attendance/*`, `/players/*` | `120 req / 1 menit` | `user_id` (atau IP) |
| `/reports/export`, `POST /reports/jobs` | `10 req / 5 menit` | `user_id` |
| `/discord/bot/*` | `200 req / 1 menit` | `BOT_INTERNAL_SECRET` + `discordUserId` |

---

# 7. AUTHENTICATION, RBAC & SECURITY ARCHITECTURE

## 7.1 Web Authentication & Session Hardening

1. **Password Hashing:** `argon2id` (`memoryCost: 65536`, `timeCost: 3`, `parallelism: 1`).
2. **Cookies & Token Lifecycle:**
   - `gas_access`: JWT HS256 (`15 menit`), `HttpOnly`, `Secure` (production), `SameSite=Lax`, `Path=/`.
   - `gas_refresh`: Opaque random 64-byte token (`7 hari`), disimpan hash SHA-256-nya di `user_sessions`, `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/api/v1/auth`.
   - **Refresh Token Rotation & Reuse Detection:** Setiap `/auth/refresh` membatalkan token lama dan menerbitkan pasangan baru. Jika token yang sudah dipakai dikirim ulang, seluruh `user_sessions` milik `user_id` tersebut langsung di-revoke dan dicatat ke `audit_logs`.
3. **Optional 2FA (TOTP):** Secret RFC 6238 dienkripsi `AES-256-GCM` menggunakan `APP_ENCRYPTION_KEY` sebelum masuk kolom `users.totp_secret_enc`.
4. **Account Lockout Policy:** 5 kali gagal login berturut-turut dalam 15 menit -> `users.status = 'LOCKED'`, `locked_until = now() + 15 menit` (dapat dibuka manual lebih awal oleh Admin).

## 7.2 Role-Based Access Control (RBAC) & Gang Scope Enforcement

Seluruh pemeriksaan izin dilakukan di **backend Fastify `preHandler` hook**, termasuk isolasi data berdasarkan `gang_id` dan `player_id`.

### Matriks Permission Backend

| Permission / Feature | `SUPER_ADMIN` | `ADMIN` | `FACTION_MANAGEMENT` | `GANG_LEADER` | `GANG_CO_LEADER` | `MEMBER` |
| --- | --- | --- | --- | --- | --- | --- |
| `dashboard:global` | Yes | Yes | Limited (tanpa PII/server key) | No | No | No |
| `gangs:read_all` | Yes | Yes | Yes | No | No | No |
| `gangs:read_own` | Yes | Yes | Yes | Yes | Yes | Yes |
| `gangs:create_edit_archive` | Yes | Yes | Limited (edit target/monitoring, no archive) | No | No | No |
| `members:manage` | Yes | Yes | Limited (no PII export) | Own Gang (assign/note) | Own Gang (read/note) | No |
| `attendance:read` | All | All | All | Own Gang | Own Gang | Self |
| `exemptions:manage` | Approve/Create | Approve/Create | Approve/Create | Request (`PENDING`) | Request (`PENDING`) | No |
| `reports:export_global` | Yes | Yes | Limited (tanpa PII) | No | No | No |
| `reports:export_own_gang` | Yes | Yes | Yes | Yes | Yes | No |
| `servers_keys:manage` | Yes | Limited (view status, no secret/revoke) | No | No | No | No |
| `users_roles:manage` | Yes | Limited (tidak bisa ubah `SUPER_ADMIN`) | No | No | No | No |
| `settings:write` | Yes | Limited (aturan absensi, bukan security/retensi) | No | No | No | No |
| `audit_logs:read` | Yes | Limited (filter non-security/user-admin) | No | No | No | No |

### Algoritma Scope Resolver (`resolveAccessScope(user)`)
- Jika user memiliki `SUPER_ADMIN`, `ADMIN`, atau `FACTION_MANAGEMENT` -> `scope = { type: 'GLOBAL' }`.
- Else jika user memiliki `GANG_LEADER` atau `GANG_CO_LEADER` pada `user_roles` -> `scope = { type: 'GANGS', gangIds: [...] }`.
- Else -> `scope = { type: 'SELF', playerId: user.linked_player_id }`.
- Setiap query service menerima `scope` sebagai parameter wajib sehingga query SQL selalu menambahkan `WHERE gang_id = ANY(...)` atau `WHERE player_id = ...` di level database.

## 7.3 API Key Rotation & Audit Trail

- **Format API Key:** `gas_<12-char-keyId>.<48-char-hex-secret>`.
- **Dual-Key Grace Rotation:** Saat admin menekan Rotate Key pada `/servers/:id/keys/:keyId/rotate`:
  1. API membuat key baru (`is_active = true`, `expires_at = NULL`) dan mengembalikan plaintext key **tepat satu kali** di modal UI.
  2. Key lama diset `expires_at = now() + 24 jam` (configurable) sehingga admin punya waktu memperbarui `server.cfg` di RDP Windows dan restart `gas_bridge` tanpa downtime.
  3. Key lama otomatis ditolak setelah melewati `expires_at`, atau langsung ditolak seketika jika `Revoke` ditekan.
- **Immutable Audit Logs:** Setiap mutasi pada `gangs`, `attendance_rules`, `attendance_exemptions`, `sessions.invalidate`, `server_api_keys`, `users`, `roles`, dan `system_settings` memanggil `auditLogger.record()` di dalam transaksi yang sama.

---

# 8. WEB DASHBOARD UI/UX SPECIFICATION (`apps/web`)

## 8.1 Design Read & Aesthetic System

> **Design Read:** *"Reading this as: real-time faction operations & attendance dashboard for FiveM server owners, faction managers, gang leaders, and members, with an understated tactical-editorial dark-first (with full light-mode parity) language, leaning toward Tailwind v4 + custom shadcn/ui primitives + Geist & Geist Mono + Phosphor Icons."*

### Prinsip Anti-Slop & Restraint
- **No AI Cliché:** Dilarang menggunakan gradien ungu/mesh, neon glow pada setiap kartu, `backdrop-blur` pada container yang di-scroll, `lucide-react`, font `Inter`/`Roboto`, atau emoji dekoratif di judul/tombol.
- **No Generic "4 Cards + Chart + Table" Shell:** Setiap halaman disusun berdasarkan **keputusan operasional utama** pengguna pada layar tersebut (mis. halaman *Inactivity* memprioritaskan anggota tier `CRITICAL` & `INACTIVE` di baris teratas, bukan 4 KPI generik).
- **Charts Must Answer a Question:** Setiap judul grafik ditulis sebagai pertanyaan operasional spesifik (mis. *"Total playtime harian per gang, 14 hari terakhir (WIB)"*), bukan label generik *"Overview"*.
- **Truthful Metrics:** Tidak ada angka delta palsu (`+12%`) jika seri pembanding periode sebelumnya tidak benar-benar dihitung dari PostgreSQL.

## 8.2 Design Tokens (`globals.css` / Tailwind v4)

| Token | Dark Mode (Default) | Light Mode | Penggunaan |
| --- | --- | --- | --- |
| `--bg-canvas` | `#09090B` (Zinc 950) | `#FAFAFA` (Zinc 50) | Latar belakang utama viewport |
| `--bg-surface` | `#111114` | `#FFFFFF` | Panel, tabel, container utama |
| `--bg-elevated` | `#18181B` (Zinc 900) | `#F4F4F5` (Zinc 100) | Hover row, popover, header tabel |
| `--border-subtle` | `#27272A` (Zinc 800) | `#E4E4E7` (Zinc 200) | Garis pembatas `1px` datar (tanpa drop shadow berat) |
| `--text-primary` | `#F4F4F5` | `#09090B` | Teks utama, angka KPI |
| `--text-secondary` | `#A1A1AA` | `#52525B` | Label sekunder, timestamp, header kolom |
| `--accent-primary` | `#3B82F6` (Cobalt) | `#2563EB` | Satu-satunya warna aksen brand: CTA utama, active nav, focus ring |
| `--status-present` | `#10B981` (Emerald) | `#059669` | Status `ONLINE`, `PRESENT`, `ACTIVE` |
| `--status-warning` | `#F59E0B` (Amber) | `#D97706` | Status `PARTIAL`, `WARNING`, `PENDING` |
| `--status-critical` | `#F43F5E` (Rose) | `#E11D48` | Status `ABSENT`, `CRITICAL`, `OFFLINE`, `REVOKED` |
| `--status-exempt` | `#64748B` (Slate) | `#475569` | Status `EXEMPT` / izin disetujui |

- **Tipografi:** `Geist` (UI & headings) via `next/font/google` + `Geist Mono` (`font-variant-numeric: tabular-nums`) untuk seluruh durasi (`14j 25m`), Citizen ID, timestamp WIB, dan persentase.
- **Ikonografi:** `@phosphor-icons/react` (`weight="regular"`, stroke konsisten).
- **Corner Radius Lock:** `8px` (`rounded-lg`) untuk panel/kartu, `6px` (`rounded-md`) untuk button/input/select, `4px` (`rounded`) untuk status badge.
- **Motion (`MOTION_INTENSITY: 3`):** Transisi fungsional `150ms–220ms` dengan kurva `cubic-bezier(0.22, 1, 0.36, 1)`. Titik status hijau hanya muncul pada indikator koneksi nyata (Bridge `ONLINE` / Member `is_online = true`) tanpa efek glow berdenyut terus-menerus.

## 8.3 Arsitektur Frontend Next.js 15

- **Server Components (RSC):** Layout shell, verifikasi session awal (`/auth/me`), dan initial data prefetching.
- **Client Leaves (`'use client'`):** Tabel interaktif (`@tanstack/react-table`), grafik (`recharts` dengan palet kontras >= 3:1), form filter tersinkronisasi ke `URLSearchParams`, dan hook `useLiveEvents()` yang terhubung ke `EventSource('/api/v1/dashboard/live')` untuk meng-invalidate cache TanStack Query saat ada login/logout/gang-switch.
- **State Wajib per Layar:**
  - **Loading:** Skeleton sesuai geometri tabel/panel (bukan spinner kosong).
  - **Empty State:** Menjelaskan penyebab + 1 CTA perbaikan (mis. *"Belum ada sesi tercatat hari ini. Pastikan resource `gas_bridge` aktif di FiveM."*).
  - **Error State:** Pesan kesalahan spesifik + tombol *Retry*.
  - **Destructive Action:** `AlertDialog` konfirmasi eksplisit (Archive Gang, Revoke API Key, Invalidate Session, Reject Exemption).
- **Responsivitas (`< 768px`):** Sidebar menjadi slide-over drawer; grid multi-kolom turun menjadi `grid-cols-1`; tabel data lebar mendukung horizontal scroll terisolasi dengan kolom nama karakter sticky di kiri.

## 8.4 Spesifikasi Lengkap 15 Navigasi Utama & Halaman Detail

| # | Route | Menu Navigasi | Keputusan Utama Pengguna & Komponen Kunci |
| --- | --- | --- | --- |
| 0 | `/login`, `/forgot-password`, `/reset-password` | Auth | Login split minimalis (identitas GAS + form berlabel eksplisit di atas input, dukungan 2FA TOTP step, pesan lockout yang jelas). |
| 1 | `/` | **Overview Dashboard** | Memantau kesehatan kota & aktivitas hari ini secara live: bar status Bridge + strip ringkas metrik inti (Total Gang, Online/Offline, Playtime Hari/Minggu/Bulan, Attendance Rate), sorotan *Most & Least Active Gang*, dan feed aktivitas real-time (Login/Logout/Gang Switch) via SSE. |
| 2 | `/gangs` | **Gang Management** | Menambah/mengelola gang tanpa menyentuh Lua: tabel gang dengan status `monitoring_enabled`, `gang_key`, jumlah anggota, target mingguan, Discord Role ID, tombol Create/Edit/Toggle Monitoring/Archive. |
| 2b | `/gangs/[id]` | **Gang Detail** | Mengevaluasi performa 1 gang: header identitas gang (`gang_key`, target, rank kota), grafik tren aktivitas gang, tab *Anggota Aktif*, *Riwayat Absensi*, dan *Aturan Target Gang*. |
| 3 | `/members` | **Member Management** | Mencari dan memantau seluruh anggota lintas/dalam gang: search Citizen ID/Nama, filter gang/status online/tier inaktivitas, tabel status & ringkasan playtime. |
| 3b | `/members/[id]` | **Member Profile** | Mengaudit 1 karakter: kartu identitas (PII seperti Steam Hex & License hanya dirender jika backend mengizinkan role), tab *Gang Assignment History*, *Session History*, *Daily Attendance*, dan *Exemptions*. |
| 4 | `/attendance` | **Attendance** | Mengaudit kepatuhan absensi lewat sub-tab *Daily*, *Weekly*, *Monthly*, *Custom Period*, plus tab *Exemption Requests* (approve/reject/ajukan izin) dan tombol Export CSV/XLSX/PDF sesuai permission. |
| 5 | `/analytics` | **Playtime Analytics** | Menganalisis tren dan perbandingan: grafik Daily/Weekly/Monthly Playtime, Gang Comparison Bar, Attendance Trend, Online Member History (concurrency), filter rentang tanggal, gang, member, dan status. |
| 6 | `/ranking` | **Ranking** | Membandingkan performa anggota atau antar-gang dalam satu periode terisolasi: switcher scope (*City* vs *Gang*), period picker, dan metric selector (*Total Playtime*, *Attendance Rate*, *Attendance Days*, *Consistency*). |
| 7 | `/inactivity` | **Inactivity Monitoring** | Menindaklanjuti anggota pasif: daftar diprioritaskan dari tier `CRITICAL` -> `INACTIVE` -> `WARNING` -> `NORMAL`, menampilkan hari gap non-exempt, tanggal izin aktif (jika ada), dan tombol cepat *Give Exemption*. |
| 8 | `/sessions` | **Session History** | Mengaudit sesi mentah & mendiagnosis anomali: tabel sesi (`ACTIVE`, `CLOSED`, `INTERRUPTED`, `RECOVERED`, `INVALID`), drawer detail `session_events` & segmen midnight-split WIB, serta aksi *Invalidate Session* (Admin+). |
| 9 | `/reports` | **Reports & Export** | Membuat & mengunduh paket laporan formal (Gang Daily/Weekly/Monthly, Member, Global, Inactive, Ranking) dalam format PDF, XLSX, CSV; antrean job export dengan status live dan riwayat unduhan 24 jam. |
| 10 | `/discord` | **Discord Integration** | Menghubungkan akun Discord pribadi (OAuth2), memantau status koneksi bot, dan matriks konfigurasi 12 kategori notifikasi per channel + interval ringkasan anti-spam. |
| 11 | `/servers` | **Server & Bridge Management** | Memantau koneksi `gas_bridge` (versi, heartbeat terakhir, sync terakhir, queue depth, online count), registrasi server, serta buat/rotasi/cabut API Key (sekali-lihat saat dibuat). |
| 12 | `/users` | **User Management** | Mengelola akun dashboard: buat user, hubungkan `linked_player_id`, reset password, buka kunci akun terkunci (`Unlock`), dan assign role global/gang. |
| 13 | `/roles` | **Roles & Permissions** | Melihat/mengedit matriks permission 6 role secara granular (`SUPER_ADMIN` tidak dapat dikurangi akses kritisnya). |
| 14 | `/audit-logs` | **Audit Logs** | Menelusuri jejak perubahan administratif: filter actor, action, target, tanggal WIB, serta modal diff JSON (`previous_value` vs `new_value`). |
| 15 | `/settings` | **System Settings** | Mengatur konfigurasi global: timezone (`Asia/Jakarta`), default target absensi, heartbeat interval, kebijakan recovery sesi, retensi data, dan format export. |

---

# 9. DISCORD BOT ARCHITECTURE (`apps/bot`)

## 9.1 Prinsip Arsitektur & Keamanan Bot

- Menggunakan `discord.js` v14 dengan REST slash commands (`REST` + `Routes.applicationGuildCommands`).
- **API-Only Client:** Bot hanya memanggil `apps/api` lewat `INTERNAL_API_URL` menggunakan header `X-GAS-Bot-Token: <BOT_INTERNAL_SECRET>` dan `X-GAS-Discord-User-Id: <interaction.user.id>`.
- Backend melakukan lookup `discord_accounts` berdasarkan `discord_user_id`:
  - Jika user belum melakukan OAuth2 linking, command personal/leader/admin mengembalikan pesan ephemeral berisi tautan `/discord` untuk proses linking.
  - Jika sudah ter-link, backend menjalankan seluruh validasi RBAC dan gang scope yang identik dengan Web Dashboard.

## 9.2 Alur Verifikasi Account Linking (OAuth2)

```mermaid
sequenceDiagram
    autonumber
    participant U as User (Browser / Discord)
    participant W as Web Dashboard
    participant A as Backend API
    participant D as Discord OAuth2

    U->>W: Login ke Web Dashboard, buka menu Discord Integration
    W->>A: POST /discord/link/initiate
    A->>A: Simpan state_token_hash di discord_link_tokens (TTL 10m)
    A-->>W: Kembalikan Discord OAuth2 URL (scope identify)
    W->>D: Redirect user ke Discord Authorize
    U->>D: Klik Authorize
    D-->>A: GET /discord/link/callback?code=...&state=...
    A->>A: Validasi state_token (single-use, belum expired)
    A->>D: Exchange code -> access_token -> GET /users/@me
    A->>A: Upsert discord_accounts (verified_via = 'OAUTH2') + tulis audit_logs
    A-->>W: Redirect ke /discord/link?status=success
```

> **Catatan Keamanan:** Identifier `discord:` yang dikirim dari FiveM (`player_identifiers`) **tidak pernah** mengisi tabel `discord_accounts`. Hanya alur OAuth2 di atas yang sah sebagai verified application link.

## 9.3 Spesifikasi Lengkap 17 Slash Commands

### A. General Commands (5 Commands)
| Command | Options | Role Minimum | Endpoint API | Perilaku & Output |
| --- | --- | --- | --- | --- |
| `/gas-status` | - | Publik di Guild / Verified | `GET /discord/bot/status` | Embed ringkasan server FiveM (status bridge, player termonitor online, total gang aktif, update WIB). |
| `/gas-gangs` | - | `MEMBER` (linked) | `GET /discord/bot/gangs` | Daftar gang terdaftar yang aktif dipantau beserta jumlah member & status monitoring. |
| `/gas-my-attendance` | `period` (`daily`/`weekly`/`monthly`) | `MEMBER` (linked) | `GET /discord/member?section=attendance` | Ephemeral embed: status hadir hari ini, jumlah hari hadir periode, target, dan persentase kehadiran pribadi. |
| `/gas-my-playtime` | `period` | `MEMBER` (linked) | `GET /discord/member?section=playtime` | Ephemeral embed: total playtime hari ini, minggu ini, bulan ini, dan rata-rata harian WIB. |
| `/gas-my-history` | `limit` (default 5) | `MEMBER` (linked) | `GET /discord/member?section=history` | Ephemeral embed: 5–10 sesi terakhir (gang, grade, login WIB, logout WIB, durasi, status). |

### B. Gang Leader Commands (6 Commands)
| Command | Options | Role Minimum | Endpoint API | Perilaku & Output |
| --- | --- | --- | --- | --- |
| `/gas-members` | `gang` (opsional jika Admin+), `status` | `GANG_CO_LEADER`+ | `GET /discord/bot/gang-members` | Embed paginasi daftar anggota gang (hanya gang miliknya untuk Leader), status online/offline, grade. |
| `/gas-attendance` | `period`, `date`, `gang` (Admin+) | `GANG_CO_LEADER`+ | `GET /discord/report?type=attendance` | Ringkasan absensi gang pada periode WIB terpilih (hadir, partial, absen, izin, rate %). |
| `/gas-ranking` | `period`, `metric`, `gang` | `GANG_CO_LEADER`+ | `GET /discord/bot/ranking` | Top 10 ranking anggota dalam gang (atau kota jika Admin+) sesuai periode terpilih. |
| `/gas-inactive` | `tier` (`all`/`warning`/`inactive`/`critical`), `gang` | `GANG_CO_LEADER`+ | `GET /discord/bot/inactive` | Daftar anggota tidak aktif beserta jumlah hari gap non-exempt dan status izin. |
| `/gas-report` | `period` (`daily`/`weekly`/`monthly`), `gang` | `GANG_LEADER`+ | `GET /discord/report?type=summary` | Ringkasan laporan resmi gang dalam format embed siap arsip. |
| `/gas-member` | `query` (Citizen ID / Nama) | `GANG_CO_LEADER`+ | `GET /discord/bot/member-lookup` | Profil anggota yang berada di dalam gang milik pemanggil (tanpa PII restricted seperti License/Steam Hex). |

### C. Admin Commands (6 Commands)
| Command | Options | Role Minimum | Endpoint API | Perilaku & Output |
| --- | --- | --- | --- | --- |
| `/gas-admin-overview` | - | `FACTION_MANAGEMENT`+ | `GET /discord/bot/admin-overview` | Ringkasan seluruh kota: gang paling aktif/pasif, total online, playtime harian/mingguan, attendance rate global. |
| `/gas-admin-player` | `query` (Citizen ID / Nama / License) | `ADMIN`+ | `GET /discord/bot/admin-player` | Ephemeral detail profil lengkap player termasuk status sesi aktif dan histori gang. |
| `/gas-admin-gang` | `gang_key` | `FACTION_MANAGEMENT`+ | `GET /discord/bot/admin-gang` | Detail performa 1 gang secara mendalam termasuk aturan target yang berlaku. |
| `/gas-admin-report` | `period` (`daily`/`weekly`/`monthly`) | `ADMIN`+ | `GET /discord/report?scope=global` | Laporan agregat seluruh gang di kota untuk periode terpilih. |
| `/gas-admin-sync` | - | `ADMIN`+ | `POST /discord/bot/sync` | Memicu rekonsiliasi/refresh status bridge dan menaikkan sinkronisasi config; mengembalikan status hasil. |
| `/gas-admin-health` | - | `ADMIN`+ | `GET /discord/bot/health` | Ephemeral status kesehatan PostgreSQL, Redis, BullMQ workers, `bridge_instances`, last heartbeat, dan queue depth. |

## 9.4 Notifikasi Event-Driven & Anti-Spam Digest

Seluruh 12 kategori pada `notification_settings` dikirim melalui BullMQ queue `discord-dispatch`:
1. **Immediate Alerts:** `GANG_CHANGE`, `GANG_MEMBER_ADDED`, `GANG_MEMBER_REMOVED`, `INACTIVE_ALERT`, `BRIDGE_OFFLINE`, `BRIDGE_RECONNECTED`, `API_ERROR` dikirim langsung dalam hitungan detik ke `discord_channel_id` terkonfigurasi.
2. **Batch Digest Anti-Spam (`PLAYER_LOGIN`, `PLAYER_LOGOUT`):** Jika `batch_interval_sec > 0` (default `300` detik / 5 menit), event login/logout ditampung sementara di Redis list per `(serverId, gangId, channelId)`. Saat jendela 5 menit berakhir, bot mengirim **1 embed ringkasan** berisi daftar karakter yang login/logout beserta jam WIB agar channel Discord tidak terkena rate limit.
3. **Scheduled Reports (WIB):**
   - **Daily Report:** `00:05 WIB` untuk tanggal `H-1`.
   - **Weekly Report:** Setiap Senin `00:15 WIB` untuk Senin–Minggu minggu sebelumnya.
   - **Monthly Report:** Setiap tanggal `1` pukul `00:30 WIB` untuk bulan sebelumnya.

---

# 10. REPORTING & EXPORT ENGINE

## 10.1 Strategi Synchronous vs Asynchronous Export

| Format | Library | Mekanisme Eksekusi | Cakupan & Spesifikasi |
| --- | --- | --- | --- |
| **CSV** | `fast-csv` | Streaming langsung pada `GET /reports/export?format=csv` (atau via `report_jobs` jika > 25.000 baris) | Mendukung filter `gangId`, `playerId`, `startDate`, `endDate`, `status`. Menyertakan UTF-8 BOM agar terbuka rapi di Microsoft Excel Windows. |
| **XLSX** | `exceljs` | Asynchronous BullMQ worker (`report-export.worker.ts`) | Menghasilkan workbook dengan **5 sheet wajib** (PRD §16.2): `1. Summary`, `2. Member Attendance`, `3. Session History`, `4. Gang Ranking`, `5. Inactive Members`. Header freeze pane & format durasi terbaca. |
| **PDF** | `pdfmake` (pure Node.js, tanpa Chromium) | Asynchronous BullMQ worker (`report-export.worker.ts`) | Memuat **10 bagian wajib** (PRD §16.1): Report Title, Reporting Period (WIB), Gang Information, Total Members, Attendance Summary, Playtime Summary, Member Ranking, Inactive Members, Generated Date (WIB), Generated By. |

## 10.2 Keamanan & Retensi Export

- Setiap request export menerapkan `resolveAccessScope(user)` yang sama dengan API dashboard; Leader hanya dapat mengekspor data gang miliknya, dan kolom Restricted PII (`steam_hex`, `license`) hanya disertakan untuk `SUPER_ADMIN`/`ADMIN`.
- File XLSX/PDF disimpan di `EXPORT_STORAGE_DIR` dengan nama acak UUID dan `expires_at = now() + 24 jam`. Download `/reports/jobs/:jobId/download` memverifikasi kepemilikan `requested_by === user.id` atau role `ADMIN`+.

---

# 11. SCHEDULER, RELIABILITY & OBSERVABILITY

## 11.1 Inventaris Scheduler & Background Jobs (BullMQ)

Seluruh jadwal menggunakan timezone eksplisit `Asia/Jakarta` dan `jobId` deterministik agar eksekusi ulang tidak pernah menghasilkan duplikasi laporan maupun duplikasi agregasi.

| Job Name | Jadwal / Trigger | Idempotency Key (`jobId`) | Fungsi |
| --- | --- | --- | --- |
| `daily-rollup-and-report` | Setiap hari `00:05 WIB` | `daily:<serverId>:<YYYY-MM-DD>` | Finalisasi `attendance_daily` tanggal H-1, update `attendance_summaries(DAILY)`, evaluasi inaktivitas, dan kirim `DAILY_REPORT` ke Discord. |
| `weekly-rollup-and-report` | Setiap Senin `00:15 WIB` | `weekly:<serverId>:<YYYY-Www>` | Agregasi `attendance_summaries(WEEKLY)` Senin–Minggu lalu, hitung ranking mingguan, kirim `WEEKLY_REPORT`. |
| `monthly-rollup-and-report` | Tanggal 1 tiap bulan `00:30 WIB` | `monthly:<serverId>:<YYYY-MM>` | Agregasi `attendance_summaries(MONTHLY)` bulan lalu, hitung ranking bulanan, kirim `MONTHLY_REPORT`. |
| `stale-session-sweeper` | Setiap `60 detik` | Repeatable singleton | Mencari sesi `ACTIVE` dengan `last_heartbeat_at < now() - (heartbeat_interval_sec * 3 + 30s)`. Menandai status menjadi `INTERRUPTED` (berhenti tepat di `last_heartbeat_at`, tidak menambah waktu mati). |
| `bridge-health-monitor` | Setiap `60 detik` | Repeatable singleton | Mengecek `bridge_instances.last_heartbeat_at`. Jika lewat `3x heartbeat_interval_sec`, ubah status `ONLINE` -> `OFFLINE` dan kirim alert `BRIDGE_OFFLINE`. Saat pulih, kirim `BRIDGE_RECONNECTED`. |
| `login-logout-digest-flusher` | Setiap `300 detik` | Repeatable singleton | Menggabungkan buffer login/logout dari Redis menjadi ringkasan pesan per channel. |
| `export-cleanup` | Setiap hari `03:00 WIB` | `cleanup:<YYYY-MM-DD>` | Menghapus file PDF/XLSX di `EXPORT_STORAGE_DIR` yang melewati `expires_at` dan membersihkan token kadaluarsa. |

## 11.2 Structured Logging & Health Probes

- **Logger:** Pino JSON logger dengan redaction otomatis pada `req.headers.authorization`, `req.headers['x-gas-signature']`, `req.headers['x-gas-bot-token']`, `password`, `apiKey`, dan `totpCode`.
- **Health Endpoints:**
  - `GET /health/live` -> `200 OK` jika event loop Node.js responsif.
  - `GET /health/ready` -> `200 OK` hanya jika koneksi PostgreSQL (`SELECT 1`) dan Redis (`PING`) sehat; mengembalikan `503` jika salah satu down agar Nginx/Docker tidak mengirim trafik ke instance yang rusak.

---

# 12. DEPLOYMENT, BACKUP & DISASTER RECOVERY

## 12.1 Docker Compose Topology (Cloud VPS)

`docker-compose.yml` menjalankan 6 layanan terisolasi pada jaringan internal `gas_internal`:

| Service | Image / Build | Port Internal | Healthcheck | Catatan Operasional |
| --- | --- | --- | --- | --- |
| `postgres` | `postgres:16-alpine` | `5432` | `pg_isready -U gas` | Volume persisten `pg_data`; `TZ=UTC`; tidak terekspos ke `0.0.0.0`. |
| `redis` | `redis:7-alpine` | `6379` | `redis-cli ping` | AOF persistence aktif (`--appendonly yes`) untuk antrean BullMQ. |
| `api` | `infra/docker/api.Dockerfile` | `4000` | `wget -qO- http://localhost:4000/health/ready` | Menjalankan Fastify + BullMQ workers (atau dipisah via `WORKER_MODE` saat scale). |
| `web` | `infra/docker/web.Dockerfile` | `3000` | `wget -qO- http://localhost:3000` | Next.js standalone output. |
| `bot` | `infra/docker/bot.Dockerfile` | - | Process check | Terhubung ke `http://api:4000/api/v1` + Discord Gateway. |
| `nginx` | `nginx:1.27-alpine` | `80`, `443` | `nginx -t` | Terminasi TLS (Let's Encrypt), rate limit edge, proxy SSE dengan `proxy_buffering off`. |

## 12.2 Konfigurasi Nginx Reverse Proxy

- `attendance.example.com` -> `http://web:3000`
- `api.example.com` -> `http://api:4000`
- Aturan khusus pada `location /api/v1/dashboard/live`:
  ```nginx
  proxy_http_version 1.1;
  proxy_set_header Connection "";
  proxy_buffering off;
  proxy_cache off;
  proxy_read_timeout 3600s;
  ```

## 12.3 Strategi Migrasi & Environment Separation

| Environment | Database | Bridge & Bot | Deployment Flow |
| --- | --- | --- | --- |
| `development` | Postgres lokal / `docker-compose.dev.yml` | Test FXServer + Test Discord App | `pnpm --filter @gas/db prisma migrate dev` |
| `staging` | Staging Postgres VPS | Staging FiveM + Staging Bot | `prisma migrate deploy` + recovery & load test |
| `production` | Production Postgres (WAL/Backup aktif) | Live FXServer + Production Bot | Backup pre-deploy -> `prisma migrate deploy` -> rolling container restart |

## 12.4 Backup & Disaster Recovery Runbook

1. **Jadwal Backup (`infra/scripts/backup-db.sh` via host cron):**
   - **Hourly Incremental / Snapshot:** `pg_dump -Fc` setiap 6 jam (opsional tiap 1 jam) -> kompres `zstd` -> enkripsi simetris `age`/`gpg` -> simpan lokal + sync offsite (`rclone` ke S3/Backblaze B2). Memberikan RPO praktis <= 6 jam (jauh di bawah batas maksimum PRD 24 jam).
   - **Daily Full Backup:** Setiap pukul `02:00 WIB`, disertai verifikasi checksum SHA-256.
   - **Weekly Archive & Restore Drill:** Setiap Minggu, `verify-backup.sh` memulihkan dump ke container sementara dan menjalankan sanity count tabel `sessions` & `attendance_daily`.
2. **Prosedur Pemulihan (Target RTO <= 4 jam):**
   - **Skema 1 — VPS Backend Rusak Total:** Provision VPS baru -> pasang Docker + `.env` -> `restore-db.sh` dari snapshot offsite terbaru -> `docker compose up -d` -> `gas_bridge` di RDP Windows otomatis reconnect dan menguras `data/queue.json` tanpa perlu menyentuh RDP FiveM.
   - **Skema 2 — Kebocoran API Key FiveM:** Admin menekan `Revoke` pada key lama di `/servers` -> generate key baru -> perbarui `set gas_api_key` di `server.cfg` FiveM -> `restart gas_bridge`.
   - **Skema 3 — Rekonsiliasi Setelah Outage:** Jalankan endpoint/script `recomputeAttendanceRange` untuk tanggal selama outage guna memastikan `attendance_daily` dan `attendance_summaries` sinkron 100% dengan `sessions`.

---

# 13. TESTING STRATEGY & ACCEPTANCE VERIFICATION

## 13.1 Automated Test Suite (Vitest)

| Layer | Target Pengujian | Skenario Kritis |
| --- | --- | --- |
| **Unit Tests** (`packages/shared`, `apps/api`) | Engine kalkulasi & validasi | Midnight split (mis. `23:10` s.d. `01:20 WIB`), `GANG_SWITCH` (Ballas 2j + Families 3j), kalkulasi `Attendance Rate` dengan hari `EXEMPT`, tier inaktivitas melewati akhir pekan/izin, HMAC canonical signature verification, dan RBAC scope resolver. |
| **Integration Tests** (Vitest + PostgreSQL Testcontainers) | API + DB transactions | Penolakan sesi ganda (`uq_sessions_one_active_per_player`), idempotency replay `/bridge/events` dengan `idempotency_key` sama tidak menggandakan playtime, `/bridge/sessions/reconcile` tidak menghitung durasi downtime, `archive` gang menjaga histori sesi tetap queryable, redaksi PII untuk role Leader/Member. |
| **Export Tests** | PDF / XLSX / CSV | Verifikasi struktur 5 sheet XLSX, kelengkapan 10 section PDF, dan konsistensi filter/permission CSV. |

## 13.2 FiveM Qbox Live Test Matrix (PRD §19.1)

| # | Skenario | Kondisi Uji | Hasil yang Diharapkan |
| --- | --- | --- | --- |
| 1 | Player login & character load | Player join -> pilih karakter anggota `ballas` | `OnPlayerLoaded` memicu `sessions/start`, `players.is_online = true`, `player_identifiers` lengkap (`NULL` jika ada yang absen). |
| 2 | Character tidak terpantau | Karakter warga sipil (`gang = none`) atau gang `monitoring_enabled = false` | Tidak membuat session di backend. |
| 3 | Gang grade update | Leader menaikkan pangkat anggota via Qbox | `OnGangUpdate` mengirim `GRADE_CHANGE` tanpa memutus sesi berjalan. |
| 4 | Gang switching | Karakter pindah dari `ballas` ke `families` | Sesi `ballas` ditutup pada timestamp switch, sesi `families` langsung dimulai di timestamp yang sama. |
| 5 | Character switch | Player logout karakter 1 -> pilih karakter 2 (license sama) | Sesi karakter 1 ditutup; sesi karakter 2 terbuka di `player_id` berbeda tanpa mencampur histori. |
| 6 | Player disconnect | Player quit / timeout | `playerDropped` menutup sesi; durasi terhitung hingga waktu disconnect. |
| 7 | `restart gas_bridge` | Admin restart resource saat player online | `recovery.lua` menutup sesi lama di `lastCheckpointAt` dan membuka sesi baru dari `GetQBPlayers()` tanpa duplikasi. |
| 8 | FiveM server crash/restart | Matikan FXServer mendadak lalu nyalakan lagi 15 menit kemudian | Waktu mati 15 menit tidak dihitung sebagai playtime. |
| 9 | Backend down sementara | Matikan `apps/api` selama 10 menit saat player bermain | FXServer tidak lag; event masuk `data/queue.json`; setelah API hidup, event terkirim dengan backoff dan diterima idempoten. |
| 10 | Remote config update | Tambah gang baru di Web Dashboard | Dalam <= 1 siklus config/heartbeat, `gas_bridge` mulai memantau gang baru tanpa edit Lua atau restart FiveM. |
| 11 | API Key rotation & revoke | Rotate key lalu revoke key lama | Request dengan key lama ditolak `401`; key baru langsung diterima. |

## 13.3 Target Performa & Kriteria Produksi (PRD §12.1 & §19.5)

- **Web Dashboard:** Initial load (LCP) `< 3.0 detik` pada koneksi standar.
- **API Latency:** `p95 < 500 ms` untuk endpoint operasional harian/dashboard.
- **FiveM Impact:** Tick server FXServer tidak mengalami blocking I/O; seluruh HTTP call asinkron melalui `PerformHttpRequest`.
- **Checklist Siap Produksi:** Seluruh 16 poin Acceptance Criteria di PRD §19.5 terverifikasi lolos di environment Staging sebelum cutover ke Production.

---

# 14. IMPLEMENTATION ROADMAP (PHASE 1–7 / P0–P2)

Urutan implementasi menjaga prioritas **P0 -> P1 -> P2** dari PRD agar fondasi data dari FiveM ke PostgreSQL stabil sebelum UI dan fitur pelengkap dibangun:

| Prioritas | Phase | Paket / Direktori Target | Exit Criteria |
| --- | --- | --- | --- |
| **P0** | **Phase 1 — Foundation** | `pnpm-workspace.yaml`, `packages/shared`, `packages/db`, `apps/api` (skeleton + auth + `/servers`), `fivem/gas_bridge` (`fxmanifest`, `api_client`, `main`) | Monorepo build bersih, migrasi Prisma berjalan di PostgreSQL 16, registrasi server + HMAC handshake berhasil. |
| **P0** | **Phase 2 — Core Integration** | `fivem/gas_bridge` (seluruh 8 modul Lua), `apps/api/src/modules/bridge` & `sessions` | `OnPlayerLoaded`, `OnGangUpdate`, `playerDropped`, heartbeat, offline `queue.json`, dan crash recovery lolos seluruh uji FiveM Qbox. |
| **P0** | **Phase 3 — Attendance Engine** | `apps/api/src/modules/attendance`, `ranking`, `exemptions`, `jobs/workers/*` | Midnight split WIB, gang switching, daily/weekly/monthly rollup, inactivity tiering, dan recomputation lulus 100% unit + integration test. |
| **P1** | **Phase 4 — Web Dashboard** | `apps/web` (Design System, Auth, Overview, Gangs, Members, Attendance, Analytics, Ranking, Inactivity, Sessions, Servers) | Seluruh layar terhubung ke API nyata via TanStack Query + SSE live updates, responsif di desktop & mobile, dark/light mode aktif. |
| **P1** | **Phase 5 — Discord Bot** | `apps/bot`, `apps/api/src/modules/discord` | Discord OAuth2 linking bekerja, 17 slash commands aktif dengan RBAC backend, 12 kategori notifikasi + jadwal laporan WIB terverifikasi. |
| **P2** | **Phase 6 — Reporting & Export** | `apps/api/src/modules/reports`, `apps/web/src/app/(dashboard)/reports` | Export CSV sinkron, job async XLSX (5 sheet) & PDF (10 section) terverifikasi sesuai permission role. |
| **P2** | **Phase 7 — Security & Production** | `apps/web` (Users, Roles, Audit Logs, Settings), `docker-compose.yml`, `infra/docker/nginx`, `infra/scripts/*` | Security audit (RBAC, redaction, rate limit, lockout, 2FA), load test, simulasi backup & restore sukses, dokumentasi deployment lengkap. |
