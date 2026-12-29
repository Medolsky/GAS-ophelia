# Panduan Deploy: Vercel (Web) + Windows RDP (MariaDB + HeidiSQL, Tanpa Install Aplikasi Baru)

Setup ini dirancang khusus untuk **RDP Windows FiveM** yang sudah memiliki **MariaDB + HeidiSQL** dan **tidak boleh install aplikasi baru** (tanpa XAMPP, tanpa Laragon, tanpa PM2, tanpa Nginx/Caddy, tanpa Cloudflare Tunnel).

---

## Kenapa Tidak Perlu Install SSL / Nginx / Cloudflared di RDP?

`apps/web/next.config.ts` sudah dipasangi **built-in server-side API proxy (`/api/v1/*`)**:
- Browser player & admin hanya mengakses **HTTPS same-origin** ke Vercel (`https://web-anda.vercel.app/api/v1/...`).
- Server Vercel otomatis meneruskan request secara server-to-server ke **`http://IP_PUBLIC_RDP_ANDA:4000/api/v1/...`**.
- **Hasilnya:** Zero Mixed Content error, zero SSL/Nginx/Cloudflared di RDP, cookie login admin berjalan mulus, dan **IP asli RDP tetap tersembunyi** dari browser player.

---

## 1. Yang Ditaruh di VERCEL (`apps/web`)

1. Push repo ke GitHub → Import Project di Vercel.
2. **Root Directory:** `apps/web` *(build otomatis mengikuti `apps/web/vercel.json`)*.
3. **Environment Variables di Vercel (cukup 2 ini saja):**
   ```env
   NEXT_PUBLIC_API_URL=/api/v1
   BACKEND_API_URL=http://IP_PUBLIC_RDP_ANDA:4000/api/v1
   ```
4. Pastikan port **4000 TCP Inbound** di Windows Firewall RDP terbuka agar server Vercel bisa mengakses API RDP.

---

## 2. Yang Ditaruh di WINDOWS RDP (`MariaDB + HeidiSQL`)

Gunakan hasil dari **`rdp\7-pack-for-rdp.bat`** di folder `dist-deploy\`:
- **`dist-deploy\gas_mysql_heidisql.sql`** → Import di **HeidiSQL** (`File -> Load SQL file -> F9 / Execute`). Otomatis membuat database `gas_attendance` dan semua tabelnya di MariaDB.
- **`dist-deploy\gas-rdp\`** → Upload ke RDP (hanya `apps/api`, `apps/bot`, `packages/shared`, `packages/db`, dan `rdp/` — tanpa `apps/web`).
- **`dist-deploy\fivem-gas_bridge\gas_bridge\`** → Salin ke folder `resources/` server FiveM.

> **Catatan jika di RDP belum ada Node.js terpasang dan tidak boleh pakai installer `.msi`:**
> Anda cukup download **Node.js Windows Binary Portable (`.zip`)** dari nodejs.org, ekstrak ke 1 folder (mis. `C:\node`), lalu tambahkan folder tersebut ke PATH user (tidak butuh install/admin).

### Daftar Script `.bat` di Folder `rdp/` (100% Native Windows, 0 Aplikasi Tambahan)

| File | Fungsi |
|---|---|
| `1-setup-rdp.bat` | Setup awal 1x: buat `.env` dari template MariaDB, install deps, generate Prisma, build `shared/db/api/bot`, sinkron tabel, & opsional `db:seed`. |
| `2-start-rdp.bat` | Jalankan **GAS-API (:4000)** + **GAS-BOT** di 2 jendela CMD terlihat dengan auto-restart. |
| `3-start-background.bat` | Jalankan **GAS-API** + **GAS-BOT** di **background tanpa jendela CMD** (native PowerShell + auto-restart, log tersimpan di `rdp\logs\api.log` & `bot.log`, tanpa PM2). |
| `4-stop-all.bat` | Matikan **khusus** proses GAS-API & GAS-BOT (aman, tidak menyentuh server FiveM atau proses lain). |
| `5-cek-status.bat` | Cek status service **MariaDB (:3306)**, API `/health/live`, `/health/ready`, dan PID proses GAS yang aktif. |
| `6-deploy-bot-commands.bat` | Daftarkan / update slash commands Discord Bot. |
| `7-pack-for-rdp.bat` | Bungkus ulang paket siap upload di `dist-deploy\` (untuk RDP, FiveM, & file SQL HeidiSQL). |

### Urutan Setup di RDP (Pertama Kali)

1. **HeidiSQL:** Buka MariaDB di HeidiSQL → `File -> Load SQL file` → pilih `gas_mysql_heidisql.sql` → tekan **F9 (Execute)**.
2. **Setup `.env`:** Klik **`rdp\1-setup-rdp.bat`** → file `.env` otomatis dibuat di root folder `gas-rdp\`. Edit `.env`:
   - `DATABASE_URL` → sesuaikan user & password MariaDB/HeidiSQL Anda (`mysql://user:pass@127.0.0.1:3306/gas_attendance`)
   - `WEB_PUBLIC_URL` → `https://nama-project-anda.vercel.app`
   - `API_PUBLIC_URL` → `https://nama-project-anda.vercel.app/api/v1`
   - `DISCORD_OAUTH_REDIRECT_URI` → `https://nama-project-anda.vercel.app/api/v1/discord/link/callback`
   - `COOKIE_SECURE=true`
   - `PLAYTIME_RESET_PASSWORD` → password reset playtime pilihan Anda
   - `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_GUILD_ID`
3. **Build & Seed:** Klik **`rdp\1-setup-rdp.bat`** lagi → ketik `y` saat ditanya seed awal (catatan: simpan **Bridge API Key** `gas_xxx.yyy` yang muncul untuk `server.cfg` FiveM!).
4. **Slash Commands Bot:** Klik **`rdp\6-deploy-bot-commands.bat`** (1x).
5. **Jalankan Service:** Klik **`rdp\3-start-background.bat`** (background 24/7) atau **`rdp\2-start-rdp.bat`** (2 jendela CMD).
6. **Cek Kesehatan:** Klik **`rdp\5-cek-status.bat`** — pastikan MariaDB, `/health/live`, dan `/health/ready` semuanya `[OK]`.

---

## 3. Konfigurasi FiveM (`server.cfg` di RDP yang sama)

```cfg
set gas_api_url "http://127.0.0.1:4000/api/v1"
set gas_api_key "gas_<keyId>.<secret>"
set gas_server_id "main-city"

ensure qbx_core
ensure gas_bridge
```
