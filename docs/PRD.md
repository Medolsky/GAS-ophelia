# PRODUCT REQUIREMENTS DOCUMENT (PRD)

# GANG ATTENDANCE SYSTEM (GAS)

**FiveM Gang Activity & Attendance Monitoring Platform**

Automated gang detection, member attendance, playtime analytics, faction management, and Discord reporting.

| Document Information | Description                                |
| -------------------- | ------------------------------------------ |
| Product Name         | Gang Attendance System                     |
| Product Abbreviation | GAS                                        |
| Document Version     | 1.0.0                                      |
| Document Type        | Master Product Requirements Document       |
| Platform             | Web Dashboard, Discord Bot, FiveM Resource |
| FiveM Framework      | Qbox                                       |
| Gang Data Source     | PlayerData.gang                            |
| Game Server OS       | Windows Server                             |
| Backend Hosting      | Separate Cloud VPS                         |
| Database             | PostgreSQL                                 |
| Timezone             | Asia/Jakarta (WIB)                         |
| Status               | Development Specification                  |

---

# 1. EXECUTIVE SUMMARY

## 1.1 Product Overview

Gang Attendance System (GAS) merupakan platform monitoring aktivitas dan absensi otomatis untuk seluruh gang atau faction yang terdapat di dalam server FiveM.

Sistem dirancang untuk membaca data gang secara otomatis melalui integrasi FiveM Qbox Framework menggunakan `PlayerData.gang`.

Setiap aktivitas anggota yang memenuhi ketentuan akan direkam dan diproses secara otomatis, mulai dari identitas karakter, status keanggotaan, waktu login, waktu logout, hingga total playtime.

Seluruh informasi tersebut akan dikirimkan ke backend terpusat dan ditampilkan melalui Web Dashboard serta Discord Bot.

GAS bertujuan menghilangkan kebutuhan absensi manual, screenshot playtime, pencatatan spreadsheet, dan pemeriksaan anggota secara satu per satu.

## 1.2 Konsep Utama

Sistem dibagi menjadi tiga komponen utama:

1. FiveM Bridge: Mengambil data dan mengirim aktivitas dari server FiveM.
2. Cloud Backend: Memvalidasi, mengolah, menghitung, dan menyimpan seluruh data.
3. Management Interface: Menampilkan hasil melalui website dan Discord.

Prinsip arsitektur:

**FiveM RDP hanya berfungsi sebagai data collector. Seluruh aplikasi monitoring berada di luar RDP FiveM.**

Tidak boleh ada kebutuhan untuk memasang Node.js, PostgreSQL, Docker, Python, atau Discord Bot pada RDP FiveM.

## 1.3 Tujuan Produk

- Mengotomatisasi absensi seluruh anggota gang.
- Membaca identitas karakter secara otomatis.
- Mendeteksi gang berdasarkan data Qbox.
- Menghitung playtime secara otomatis.
- Menyediakan laporan harian, mingguan, dan bulanan.
- Menampilkan statistik aktivitas masing-masing gang.
- Memantau anggota aktif dan tidak aktif.
- Menyediakan ranking anggota.
- Mempermudah evaluasi faction oleh pengurus kota.
- Menyediakan histori aktivitas yang dapat diaudit.
- Mengintegrasikan laporan dengan Discord.

---

# 2. PRODUCT VISION

## 2.1 Visi

Menjadi sistem monitoring faction yang terintegrasi, otomatis, akurat, dan mudah digunakan untuk pengelolaan komunitas roleplay FiveM.

## 2.2 Misi

1. Menghilangkan pencatatan absensi manual.
2. Menyediakan data aktivitas secara real-time.
3. Memberikan transparansi kehadiran anggota.
4. Mempermudah leader melakukan evaluasi.
5. Mempermudah Owner memantau seluruh gang.
6. Mengembangkan sistem yang dapat digunakan pada lebih dari satu server di masa mendatang.

## 2.3 Target Pengguna

- Server Owner.
- Super Administrator.
- Faction Management.
- Gang Management.
- Gang Leader.
- Gang Co-Leader.
- Gang Member.

---

# 3. SYSTEM ARCHITECTURE

## 3.1 Arsitektur Utama

Sistem menggunakan pendekatan distributed architecture.

### A. FiveM Environment

Berjalan pada Windows Server/RDP yang menjadi host FiveM.

Komponen:

- Qbox Framework.
- GAS Bridge Resource.
- Lua Server Script.
- HTTPS Client.
- Local Persistent Queue untuk data yang belum terkirim.

Tidak ada database absensi atau backend aplikasi di lingkungan FiveM.

### B. Cloud Backend Environment

Berjalan pada VPS atau cloud hosting terpisah.

Komponen:

- Backend API.
- PostgreSQL Database.
- Authentication Service.
- Attendance Engine.
- Session Manager.
- Reporting Engine.
- Analytics Engine.
- Discord Bot.
- Web Dashboard.
- Scheduler.
- Monitoring Service.

### C. Web Environment

Digunakan untuk mengelola gang, anggota, target absensi, laporan, dan konfigurasi sistem.

### D. Discord Environment

Digunakan untuk melihat aktivitas, menerima laporan otomatis, dan menjalankan command sesuai hak akses pengguna.

## 3.2 System Data Flow

1. Player masuk ke server FiveM.
2. Qbox memuat data karakter.
3. GAS Bridge mengambil `PlayerData`.
4. Bridge membaca `PlayerData.gang`.
5. Bridge membaca identifier pemain.
6. Bridge mengirim data ke backend.
7. Backend memvalidasi API Key dan payload.
8. Backend membuat atau memperbarui session.
9. Heartbeat dikirim secara berkala.
10. Backend menghitung durasi bermain.
11. Backend memperbarui agregasi laporan.
12. Dashboard menampilkan data.
13. Discord Bot menyediakan laporan dan notifikasi.

## 3.3 Network Communication

Komunikasi menggunakan HTTPS.

- FiveM Bridge -> Backend API.
- Backend -> PostgreSQL.
- Web Dashboard -> Backend API.
- Discord Bot -> Backend API.

Database tidak boleh diakses langsung oleh FiveM Bridge, browser, atau Discord Bot.

---

# 4. FIVEM BRIDGE RESOURCE

## 4.1 General Requirements

Bridge merupakan resource FiveM berbasis Lua yang berjalan di sisi server.

Bridge harus bersifat:

- Lightweight.
- Server-side.
- Automatic.
- Secure.
- Configurable remotely.
- Compatible dengan Qbox.
- Tidak membutuhkan resource client tambahan.

## 4.2 Installation Requirements

Instalasi harus sesederhana mungkin.

Struktur:

```text
resources/
└── [standalone]/
    └── gas_bridge/
        ├── fxmanifest.lua
        ├── config.lua
        └── server/
            ├── main.lua
            ├── identifiers.lua
            ├── gang_detector.lua
            ├── session_manager.lua
            ├── heartbeat.lua
            ├── api_client.lua
            ├── queue_manager.lua
            └── recovery.lua
```

Instalasi:

1. Upload folder `gas_bridge`.
2. Masukkan API Key dan API URL ke `server.cfg`.
3. Tambahkan `ensure gas_bridge`.
4. Restart resource atau server.

Contoh konfigurasi (`server.cfg`):

```cfg
set gas_api_url "https://api.example.com/api/v1"
set gas_api_key "YOUR_SERVER_API_KEY"
set gas_server_id "main-city"

ensure qbx_core
ensure gas_bridge
```

Bridge tidak boleh meminta konfigurasi database lokal.

## 4.3 Automatic Configuration

Konfigurasi operasional diperoleh dari backend.

Informasi yang dapat dikirim backend:

- Registered gangs.
- Internal gang keys.
- Gang labels.
- Gang monitoring status.
- Heartbeat interval.
- Attendance rules.
- Minimum attendance duration.
- Server configuration.
- Bridge version requirements.

Konfigurasi harus mempunyai versioning agar bridge dapat mendeteksi perubahan.

API Key hanya digunakan untuk autentikasi server, bukan untuk mengambil konfigurasi dari sembarang endpoint.

## 4.4 Player Detection

Bridge wajib mendeteksi:

- Player connected.
- Player loaded.
- Character loaded.
- Player disconnected.
- Character switched.
- Gang updated.
- Grade updated.

Bridge harus menunggu karakter selesai dimuat sebelum membaca `PlayerData`.

## 4.5 Gang Detection

Sumber utama:

`PlayerData.gang`

Contoh:

```json
{
  "name": "ballas",
  "label": "Ballas",
  "grade": {
    "name": "Leader",
    "level": 3
  }
}
```

Data yang diambil:

| Field            | Description       |
| ---------------- | ----------------- |
| gang.name        | Internal gang key |
| gang.label       | Nama tampilan     |
| gang.grade.name  | Nama pangkat      |
| gang.grade.level | Level pangkat     |

Internal key digunakan untuk pencocokan gang.

Bridge harus mendukung perubahan konfigurasi gang dari dashboard tanpa mengedit script.

## 4.6 Identifier Detection

Bridge wajib membaca identifier melalui server-side FiveM natives.

Identifier yang didukung:

- Steam Hex.
- FiveM License.
- License2.
- Discord ID.
- FiveM ID.
- Citizen ID.

Data karakter:

- Character Name.
- First Name.
- Last Name.
- Citizen ID.

Ketentuan:

- Identifier yang tidak tersedia disimpan sebagai `NULL`.
- Citizen ID digunakan untuk identitas karakter.
- License digunakan untuk menghubungkan akun game.
- Satu license dapat memiliki beberapa karakter.
- Riwayat karakter tidak boleh tertukar.

## 4.7 Session Management

Setiap karakter yang memenuhi kriteria monitoring mempunyai session.

Data session:

- Session ID.
- Character ID.
- Player Identifier.
- Gang ID.
- Gang Grade.
- Login Timestamp.
- Last Heartbeat.
- Logout Timestamp.
- Duration.
- Session Status.
- Server ID.

Status session:

- `ACTIVE`.
- `CLOSED`.
- `INTERRUPTED`.
- `RECOVERED`.
- `INVALID`.

## 4.8 Heartbeat System

Heartbeat digunakan untuk memastikan session masih terhubung.

Rekomendasi interval: 60 detik.

Setiap heartbeat memuat:

- Session ID.
- Server ID.
- Character ID.
- Gang ID.
- Timestamp.
- Sequence Number.
- Bridge Version.

Durasi playtime dihitung berdasarkan timestamp valid, bukan dengan menjumlahkan heartbeat secara buta.

## 4.9 Offline Queue

Ketika koneksi internet atau backend terputus:

1. Bridge menyimpan event penting ke persistent queue.
2. Event diberi unique ID.
3. Bridge melakukan retry.
4. Event dikirim ulang ketika koneksi pulih.
5. Backend melakukan idempotency validation.
6. Event yang sudah diterima tidak diproses ulang.

Queue harus mempunyai batas kapasitas dan kebijakan retensi.

## 4.10 Automatic Reconnect

Bridge harus:

- Mendeteksi koneksi API gagal.
- Melakukan exponential backoff.
- Mempunyai batas retry.
- Melakukan health check.
- Menjalankan ulang sinkronisasi setelah koneksi pulih.
- Tidak membuat session duplikat.

## 4.11 Restart Recovery

Bridge wajib menangani:

- Resource restart.
- FiveM restart.
- Backend restart.
- Network interruption.
- Player disconnect mendadak.

Waktu ketika server tidak dapat memastikan player online tidak boleh otomatis dihitung sebagai playtime.

Recovery harus menggunakan kombinasi session persistence, checkpoint, dan rekonsiliasi player aktif.

---

# 5. ATTENDANCE ENGINE

## 5.1 Attendance Definition

Attendance adalah catatan kehadiran karakter yang terdaftar dalam gang yang dipantau.

Sistem membedakan:

- Online duration.
- Valid playtime.
- Attendance days.
- Login sessions.
- Gang membership duration.

## 5.2 Playtime Rules

Ketentuan utama:

- Seluruh waktu online dihitung.
- AFK tidak dikurangi.
- Tidak ada pemotongan waktu hanya karena player diam.
- Durasi hanya dihitung ketika player terverifikasi online.
- Durasi harus mengikuti gang yang aktif pada waktu tersebut.
- Waktu server mati tidak dihitung.
- Session duplikat tidak boleh menghasilkan tambahan playtime.

## 5.3 Gang Switching

Contoh:

Player A:

- 10:00 masuk Ballas.
- 12:00 pindah Families.
- 15:00 logout.

Hasil:

- Ballas: 2 jam.
- Families: 3 jam.

Satu karakter dapat mempunyai histori keanggotaan gang yang berbeda.

## 5.4 Daily Attendance

Periode: 00:00–23:59 WIB.

Informasi:

- Total anggota terdaftar.
- Anggota hadir.
- Anggota tidak hadir.
- Total playtime.
- Rata-rata playtime.
- Total session.
- Gang paling aktif.
- Anggota paling aktif.
- Anggota belum memenuhi target.

## 5.5 Weekly Attendance

Periode: Senin–Minggu WIB.

Informasi:

- Total playtime mingguan.
- Hari hadir.
- Rata-rata playtime.
- Persentase kehadiran.
- Ranking anggota.
- Ranking gang.
- Perbandingan dengan minggu sebelumnya.

## 5.6 Monthly Attendance

Periode: tanggal 1 sampai akhir bulan.

Informasi:

- Total playtime bulanan.
- Jumlah hari hadir.
- Persentase kehadiran.
- Ranking bulanan.
- Rata-rata aktivitas.
- Gang paling aktif.
- Anggota tidak aktif.
- Perbandingan bulan sebelumnya.

## 5.7 Attendance Calculation

Total Playtime:

Jumlah durasi seluruh session valid pada periode yang dipilih.

Attendance Rate:

`(Jumlah hari hadir / Jumlah hari wajib aktif) x 100%`

Average Daily Playtime:

`Total Playtime / Jumlah hari perhitungan`

Hari hadir ditentukan berdasarkan ambang minimum durasi yang dikonfigurasi admin.

Contoh:

- Minimum hadir: 30 menit.
- Target mingguan: 10 jam.
- Target bulanan: 40 jam.

Target dapat berbeda antar gang.

## 5.8 Timezone

Timezone utama:

`Asia/Jakarta`

Ketentuan:

- Database menggunakan UTC.
- Perhitungan kalender menggunakan WIB.
- Tampilan dashboard menggunakan WIB.
- Discord report menggunakan WIB.
- Batas periode harus konsisten.

Session yang melewati tengah malam harus dibagi berdasarkan tanggal kalender.

---

# 6. WEB DASHBOARD

## 6.1 General Requirements

Website harus:

- Responsive.
- Desktop-first.
- Mobile-friendly.
- Modern.
- Fast loading.
- Role-based.
- Realtime atau near-realtime.
- Mudah digunakan oleh pengurus kota.

## 6.2 Dashboard Overview

Menampilkan:

- Total Gang.
- Total Members.
- Online Members.
- Offline Members.
- Total Playtime Today.
- Total Playtime This Week.
- Total Playtime This Month.
- Attendance Rate.
- Most Active Gang.
- Least Active Gang.
- Recent Activities.

## 6.3 Dashboard Analytics

Grafik:

- Daily Playtime.
- Weekly Playtime.
- Monthly Playtime.
- Gang Comparison.
- Member Activity.
- Attendance Trend.
- Online Member History.

Filter:

- Date Range.
- Gang.
- Member.
- Period.
- Attendance Status.

## 6.4 Gang Management

Fitur:

- Create Gang.
- Edit Gang.
- Delete/Archive Gang.
- Enable Monitoring.
- Disable Monitoring.
- Update Internal Gang Key.
- Update Gang Label.
- Set Attendance Target.
- Set Minimum Attendance.
- Set Discord Role.
- Assign Gang Leader.

Gang baru harus dapat ditambahkan tanpa mengedit Lua resource.

Penghapusan gang tidak boleh menghapus histori aktivitas.

## 6.5 Gang Detail Page

Setiap gang mempunyai halaman khusus.

Informasi:

- Nama Gang.
- Internal Key.
- Jumlah anggota.
- Jumlah anggota online.
- Total playtime.
- Attendance Rate.
- Target aktivitas.
- Ranking.
- Activity Chart.
- Attendance History.

## 6.6 Member Management

Fitur:

- Member List.
- Member Search.
- Member Filter.
- Member Profile.
- Member Status.
- Gang Assignment History.
- Attendance History.
- Playtime History.
- Exemption Management.

## 6.7 Member Profile

Setiap anggota mempunyai halaman profil.

Informasi:

Identity:

- Character Name.
- Citizen ID.
- Steam Hex.
- License.
- Discord ID.

Gang:

- Current Gang.
- Gang Grade.
- Join Date.
- Previous Gang.

Activity:

- Current Status.
- Last Seen.
- First Seen.
- Total Playtime.
- Daily Playtime.
- Weekly Playtime.
- Monthly Playtime.
- Attendance Rate.
- Total Sessions.

## 6.8 Attendance Management

Menu:

- Daily Attendance.
- Weekly Attendance.
- Monthly Attendance.
- Custom Date Range.

Fitur:

- Search.
- Sort.
- Filter.
- Pagination.
- Export CSV.
- Export XLSX.
- Export PDF.

## 6.9 Ranking System

Ranking berdasarkan:

1. Total Playtime.
2. Attendance Rate.
3. Total Attendance Days.
4. Weekly Activity.
5. Monthly Activity.
6. Consistency.

Ranking dapat dilihat berdasarkan gang atau seluruh kota.

Ranking harus dapat difilter berdasarkan periode dan tidak boleh mencampur data antarperiode.

## 6.10 Inactivity Monitoring

Sistem mendeteksi anggota yang tidak mempunyai aktivitas.

Contoh konfigurasi:

- 1 hari: Normal.
- 3 hari: Warning.
- 7 hari: Inactive.
- 14 hari: Critical.

Status harus mempertimbangkan tanggal wajib aktif, izin, dan pengecualian anggota.

## 6.11 Attendance Exemption

Admin dapat memberikan pengecualian absensi.

Data:

- Character ID.
- Gang ID.
- Start Date.
- End Date.
- Reason.
- Approved By.
- Created At.

Pengecualian harus masuk audit log.

## 6.12 Reports & Export

Jenis laporan:

- Gang Daily Report.
- Gang Weekly Report.
- Gang Monthly Report.
- Member Report.
- Global Attendance Report.
- Inactive Member Report.
- Ranking Report.

Format:

- PDF.
- XLSX.
- CSV.

---

# 7. USER AUTHENTICATION & AUTHORIZATION

## 7.1 Authentication

Website harus memiliki:

- Login.
- Logout.
- Password Hashing.
- Session Management.
- Password Reset.
- Optional Two-Factor Authentication.
- Account Lockout Policy.

## 7.2 Role-Based Access Control

Role:

1. Super Admin.
2. Administrator.
3. Faction Management.
4. Gang Leader.
5. Gang Co-Leader.
6. Member.

## 7.3 Permission Matrix

| Feature           | Super Admin | Admin   | Management | Leader   | Member |
| ----------------- | ----------- | ------- | ---------- | -------- | ------ |
| Global Dashboard  | Yes         | Yes     | Limited    | No       | No     |
| View All Gangs    | Yes         | Yes     | Yes        | No       | No     |
| View Own Gang     | Yes         | Yes     | Yes        | Yes      | Yes    |
| Member Management | Yes         | Yes     | Limited    | Own Gang | No     |
| Edit Gang         | Yes         | Yes     | Limited    | No       | No     |
| View Attendance   | Yes         | Yes     | Yes        | Own Gang | Self   |
| Export Global     | Yes         | Yes     | Limited    | No       | No     |
| Export Own Gang   | Yes         | Yes     | Yes        | Yes      | No     |
| Manage Exemption  | Yes         | Yes     | Yes        | Request  | No     |
| System Settings   | Yes         | Limited | No         | No       | No     |
| Audit Logs        | Yes         | Limited | No         | No       | No     |

Seluruh permission harus diperiksa di backend, bukan hanya menyembunyikan tombol di frontend.

---

# 8. DISCORD BOT

## 8.1 Overview

Discord Bot merupakan integrasi monitoring yang mengambil data melalui backend API.

Bot tidak boleh melakukan query langsung ke database.

## 8.2 Account Linking

Pengguna dapat menghubungkan akun Discord dengan karakter FiveM.

Mekanisme:

1. Pengguna login ke website.
2. Sistem menyediakan proses linking.
3. Discord OAuth atau mekanisme verifikasi digunakan.
4. Backend memvalidasi kepemilikan akun.
5. Akun Discord terhubung dengan karakter yang benar.

Discord ID yang ditemukan pada identifier FiveM tidak otomatis membuktikan bahwa pengguna Discord tersebut telah melakukan linking akun aplikasi.

## 8.3 General Commands

- `/gas-status`: Menampilkan ringkasan server.
- `/gas-gangs`: Menampilkan daftar gang.
- `/gas-my-attendance`: Menampilkan absensi pribadi.
- `/gas-my-playtime`: Menampilkan playtime pribadi.
- `/gas-my-history`: Menampilkan histori pribadi.

## 8.4 Gang Leader Commands

- `/gas-members`: Melihat anggota gang.
- `/gas-attendance`: Melihat absensi gang.
- `/gas-ranking`: Melihat ranking.
- `/gas-inactive`: Melihat anggota tidak aktif.
- `/gas-report`: Membuat laporan.
- `/gas-member`: Melihat profil anggota yang diizinkan.

## 8.5 Admin Commands

- `/gas-admin-overview`: Melihat aktivitas seluruh kota.
- `/gas-admin-player`: Melihat detail player.
- `/gas-admin-gang`: Melihat detail gang.
- `/gas-admin-report`: Membuat laporan global.
- `/gas-admin-sync`: Meminta sinkronisasi.
- `/gas-admin-health`: Melihat kondisi bridge dan backend.

## 8.6 Discord Notifications

Notifikasi:

- Player Login.
- Player Logout.
- Gang Change.
- Gang Member Added.
- Gang Member Removed.
- Daily Report.
- Weekly Report.
- Monthly Report.
- Inactive Member Alert.
- Bridge Offline.
- Bridge Reconnected.
- API Connection Error.

Notifikasi harus dapat diatur per channel dan per kategori.

Login/logout notifications dapat diringkas untuk mencegah spam.

## 8.7 Automatic Reports

- **Daily**: Dikirim setelah periode harian selesai.
- **Weekly**: Dikirim setiap Senin untuk periode minggu sebelumnya.
- **Monthly**: Dikirim pada tanggal 1 untuk periode bulan sebelumnya.

Jadwal menggunakan WIB.

---

# 9. BACKEND SYSTEM

## 9.1 Technology Stack

| Component     | Technology                           |
| ------------- | ------------------------------------ |
| Runtime       | Node.js LTS                          |
| Language      | TypeScript                           |
| Framework     | Fastify                              |
| Database      | PostgreSQL                           |
| ORM           | Prisma                               |
| Frontend      | Next.js                              |
| UI            | Tailwind CSS                         |
| Discord       | Discord.js                           |
| Cache         | Redis Optional                       |
| Reverse Proxy | Nginx                                |
| Deployment    | Docker or Native VPS                 |
| Monitoring    | System Monitoring + Application Logs |

## 9.2 Backend Modules

- Authentication.
- Authorization.
- Server Management.
- Bridge Management.
- Player Management.
- Identifier Management.
- Gang Management.
- Gang Membership.
- Session Management.
- Attendance Engine.
- Playtime Engine.
- Analytics Engine.
- Report Generator.
- Discord Integration.
- Audit Logging.
- System Settings.

## 9.3 API Architecture

Semua API menggunakan versioning.

Base URL: `/api/v1/`

### Bridge Endpoints

| Method | Endpoint                    | Function                      |
| ------ | --------------------------- | ----------------------------- |
| POST   | /bridge/register            | Register server               |
| GET    | /bridge/config              | Retrieve remote configuration |
| POST   | /bridge/heartbeat           | Server heartbeat              |
| POST   | /bridge/events              | Submit event batch            |
| POST   | /bridge/sessions/start      | Start session                 |
| POST   | /bridge/sessions/close      | Close session                 |
| POST   | /bridge/sessions/checkpoint | Update checkpoint             |

### Dashboard Endpoints

| Method | Endpoint             | Function          |
| ------ | -------------------- | ----------------- |
| GET    | /dashboard/overview  | Dashboard summary |
| GET    | /dashboard/analytics | Analytics         |
| GET    | /gangs               | Gang list         |
| POST   | /gangs               | Create gang       |
| PUT    | /gangs/:id           | Update gang       |
| GET    | /gangs/:id/members   | Gang members      |
| GET    | /players             | Player list       |
| GET    | /players/:id         | Player profile    |
| GET    | /attendance/daily    | Daily report      |
| GET    | /attendance/weekly   | Weekly report     |
| GET    | /attendance/monthly  | Monthly report    |
| GET    | /ranking             | Ranking           |
| GET    | /reports/export      | Export report     |

### Discord Endpoints

| Method | Endpoint        | Function                  |
| ------ | --------------- | ------------------------- |
| GET    | /discord/status | Bot integration status    |
| POST   | /discord/link   | Account linking           |
| GET    | /discord/member | Linked member information |
| GET    | /discord/report | Report data               |

Semua endpoint harus menerapkan authentication, authorization, input validation, dan rate limiting sesuai kebutuhan.

---

# 10. DATABASE DESIGN

## 10.1 Database Requirements

Database harus mendukung:

- Multiple characters per account.
- Multiple gang memberships.
- Session history.
- Historical gang assignment.
- Daily attendance.
- Weekly aggregation.
- Monthly aggregation.
- Discord linking.
- User permissions.
- Audit logs.
- Server registration.

## 10.2 Core Database Tables

| Table                 | Purpose                    |
| --------------------- | -------------------------- |
| users                 | Web application users      |
| roles                 | Application roles          |
| permissions           | Access permissions         |
| user_roles            | User role assignment       |
| servers               | FiveM server records       |
| server_api_keys       | API authentication         |
| bridge_instances      | Bridge status and versions |
| players               | Character profiles         |
| player_identifiers    | Player identifiers         |
| gangs                 | Gang registry              |
| gang_grades           | Gang ranks                 |
| gang_memberships      | Gang membership history    |
| sessions              | Playtime sessions          |
| session_events        | Session event history      |
| attendance_daily      | Daily attendance           |
| attendance_summaries  | Period summaries           |
| attendance_rules      | Attendance targets         |
| attendance_exemptions | Attendance exemptions      |
| discord_accounts      | Discord account links      |
| notification_settings | Notification preferences   |
| audit_logs            | Administrative audit       |
| system_settings       | Global settings            |

## 10.3 Data Relationships

- One server has multiple players.
- One player can have multiple identifiers.
- One player can have multiple gang memberships over time.
- One gang has multiple members.
- One player has multiple sessions.
- One session belongs to one gang segment.
- One player has multiple attendance records.
- One user can have multiple roles.
- One Discord account can be linked to a verified application identity.

## 10.4 Data Integrity

- Use unique session IDs.
- Use idempotency keys.
- Use database transactions for session transitions.
- Prevent overlapping active sessions for the same character and server.
- Keep historical records.
- Never delete playtime history when a gang is archived.
- Store UTC timestamps.
- Maintain referential integrity.

---

# 11. SECURITY REQUIREMENTS

## 11.1 API Security

- HTTPS only for production.
- Per-server API Key.
- API Key rotation.
- Key revocation.
- Request signature or equivalent authenticated request mechanism.
- Request timestamp validation.
- Replay protection.
- Idempotency validation.
- Rate limiting.
- Payload validation.

API Key must never be sent to the client-side browser.

## 11.2 Bridge Security

- Server-side data collection.
- No trust in client-supplied gang information.
- No trust in client-supplied playtime.
- Secure persistent queue.
- Restricted API destinations.
- No public database connection.
- No sensitive information in console logs.

## 11.3 Web Security

- Password hashing.
- Session security.
- CSRF protection where applicable.
- XSS protection.
- SQL injection protection.
- RBAC.
- Login rate limiting.
- Audit trails.
- Secure cookies.

## 11.4 Data Privacy

Sensitive identifiers such as License and Steam Hex must be visible only to authorized roles.

Member-facing pages should display only information necessary for their role.

---

# 12. NON-FUNCTIONAL REQUIREMENTS

## 12.1 Performance

- Dashboard initial loading target under 3 seconds under normal conditions.
- API responses should generally complete under 500 ms for ordinary requests.
- Reports should use optimized queries and pagination.
- Heavy reports must run asynchronously when necessary.
- Bridge must not create unnecessary load on FiveM.
- No blocking network requests on critical game-server threads.

## 12.2 Availability

Target application availability: 99.5% monthly, excluding planned maintenance and external provider outages.

## 12.3 Scalability

Initial target:

- 1 FiveM server.
- 50–500 registered members.
- Multiple gangs.
- Thousands of session records.
- Historical reports.

Architecture must allow future multi-server expansion.

## 12.4 Reliability

- Retry failed events.
- Avoid duplicate processing.
- Recover interrupted sessions.
- Database backup.
- Application health monitoring.
- Structured logging.
- Error reporting.

## 12.5 Maintainability

- Modular code.
- Documented APIs.
- Versioned migrations.
- Central configuration.
- Automated tests.
- Deployment documentation.

---

# 13. ADMINISTRATIVE FEATURES

## 13.1 Server Management

- Server registration.
- Server name.
- Server ID.
- API Key management.
- Bridge version.
- Connection status.
- Last heartbeat.
- Last successful sync.
- Server health.
- Key rotation.

## 13.2 System Settings

- Timezone.
- Default attendance target.
- Default minimum attendance.
- Heartbeat interval.
- Session recovery policy.
- Notification configuration.
- Data retention.
- Export settings.

## 13.3 Audit Logs

Record:

- Actor.
- Action.
- Target.
- Previous Value.
- New Value.
- Timestamp.
- IP Address where appropriate.
- Reason.

Semua perubahan administratif yang memengaruhi laporan harus dapat ditelusuri.

---

# 14. USER INTERFACE STRUCTURE

## 14.1 Main Navigation

1. Overview Dashboard.
2. Gang Management.
3. Member Management.
4. Attendance (Daily, Weekly, Monthly, Custom Period).
5. Playtime Analytics.
6. Ranking.
7. Inactivity Monitoring.
8. Session History.
9. Reports & Export.
10. Discord Integration.
11. Server & Bridge Management.
12. User Management.
13. Roles & Permissions.
14. Audit Logs.
15. System Settings.

## 14.2 Dashboard Design Guidelines

- Modern administrative dashboard.
- Clean visual hierarchy.
- Dark and light theme support.
- Consistent spacing.
- Responsive layouts.
- Data tables with filtering.
- Interactive charts.
- Clear status indicators.
- Loading and error states.
- Empty states.
- Confirmation dialogs for destructive actions.

## 14.3 Main Dashboard Cards

- Total Gangs.
- Total Members.
- Online Members.
- Offline Members.
- Daily Playtime.
- Weekly Playtime.
- Monthly Playtime.
- Attendance Percentage.

## 14.4 Data Visualization

- Daily Activity Chart.
- Weekly Activity Chart.
- Monthly Activity Chart.
- Gang Comparison.
- Member Ranking.
- Attendance Distribution.
- Playtime Trend.

---

# 15. AUTOMATION & SCHEDULER

## 15.1 Scheduled Tasks

- **Daily**: Calculate daily summaries, detect inactive members, generate daily reports, send Discord report.
- **Weekly**: Aggregate weekly activity, calculate ranking, generate weekly report, send Discord report.
- **Monthly**: Aggregate monthly activity, calculate monthly ranking, generate monthly report, send Discord report.

## 15.2 Event-Driven Tasks

- New player detected.
- Gang changed.
- Player disconnected.
- Bridge disconnected.
- Bridge reconnected.
- API key revoked.
- New gang registered.
- Attendance exemption created.

## 15.3 Scheduler Reliability

Scheduler must use timezone-aware scheduling and idempotency.

A repeated scheduler execution must not generate duplicate reports or duplicate attendance summaries.

---

# 16. EXPORT & REPORTING

## 16.1 PDF Report

Report sections:

- Report Title.
- Reporting Period.
- Gang Information.
- Total Members.
- Attendance Summary.
- Playtime Summary.
- Member Ranking.
- Inactive Members.
- Generated Date.
- Generated By.

## 16.2 Excel Report

Sheets:

1. Summary.
2. Member Attendance.
3. Session History.
4. Gang Ranking.
5. Inactive Members.

## 16.3 CSV Export

Support filtered exports based on:

- Gang.
- Member.
- Period.
- Status.

Export operations must follow user permissions.

---

# 17. DEPLOYMENT ARCHITECTURE

## 17.1 FiveM Server Deployment

Operating System: Windows Server.

Installation:

1. Upload GAS Bridge.
2. Configure API URL.
3. Configure API Key.
4. Add `ensure gas_bridge`.
5. Restart resource.

No additional application installation.

## 17.2 Cloud Backend Deployment

Backend may run on:

- Separate VPS.
- Cloud VM.
- Managed application hosting.

Required services:

- Node.js.
- PostgreSQL.
- Web Dashboard.
- Discord Bot.
- Reverse Proxy.
- HTTPS.
- Backup Service.

## 17.3 Domain Architecture

Example:

- `attendance.example.com`
- `api.example.com`

Dashboard and API must use HTTPS.

## 17.4 Environment Separation

- **Development**: Development backend, test database, test Discord bot, test FiveM server.
- **Staging**: Production-like configuration, test API keys, recovery testing.
- **Production**: Live backend, production database, production Discord bot, live FiveM bridge.

---

# 18. BACKUP & DISASTER RECOVERY

## 18.1 Backup

- Daily database backup.
- Weekly full backup.
- Offsite backup.
- Backup encryption.
- Backup verification.

## 18.2 Recovery

Must support:

- Database restoration.
- Backend restoration.
- API key revocation and replacement.
- Bridge reconnection.
- Session reconciliation.
- Report regeneration.

## 18.3 Recovery Targets

Initial objectives:

- RPO: 24 hours maximum for daily backups, with more frequent database backups recommended.
- RTO: 4 hours target for standard service restoration.

Session event durability should use more frequent persistence than the general daily backup schedule.

---

# 19. TESTING REQUIREMENTS

## 19.1 FiveM Testing

- Player login.
- Character loading.
- Gang detection.
- Identifier detection.
- Gang grade update.
- Gang change.
- Player disconnect.
- Resource restart.
- Server restart.
- Backend unavailable.
- Network interruption.

## 19.2 Attendance Testing

- Normal session.
- Long session.
- Session crossing midnight.
- Gang change during session.
- Multiple characters.
- Duplicate events.
- Missing identifiers.
- Interrupted session.
- Recovery.

## 19.3 Web Testing

- Authentication.
- RBAC.
- Dashboard.
- Gang CRUD.
- Member search.
- Attendance filtering.
- Report generation.
- Export.
- Mobile responsiveness.

## 19.4 Discord Testing

- Bot connection.
- Command permissions.
- Account linking.
- Daily reports.
- Weekly reports.
- Monthly reports.
- Notification delivery.
- Bot reconnection.

## 19.5 Acceptance Criteria

Project dapat dinyatakan siap produksi apabila:

- FiveM Bridge dapat dipasang dengan satu resource.
- Bridge tidak membutuhkan database lokal.
- Backend berjalan terpisah.
- Gang terdeteksi sesuai Qbox.
- Identitas karakter tercatat benar.
- Session tidak terduplikasi.
- Playtime dihitung berdasarkan waktu online yang terverifikasi.
- Gang switching tercatat dengan benar.
- Recovery tidak menggandakan durasi.
- Daily, weekly, monthly reports akurat.
- Website menampilkan data yang sama dengan database.
- Discord Bot menampilkan data yang sama dengan website.
- RBAC berfungsi.
- API Key dapat dirotasi dan dicabut.
- Backup dan restore berhasil diuji.
- Audit logs berjalan.

---

# 20. DEVELOPMENT ROADMAP

- **PHASE 1 — FOUNDATION**: System architecture, database schema, backend project, API authentication, server registration, initial FiveM Bridge.
- **PHASE 2 — CORE INTEGRATION**: Qbox integration, player identity detection, gang detection, session management, heartbeat, persistent queue, recovery.
- **PHASE 3 — ATTENDANCE ENGINE**: Playtime calculation, gang switching, daily attendance, weekly attendance, monthly attendance, attendance targets.
- **PHASE 4 — WEB DASHBOARD**: Login, dashboard overview, gang management, member management, member profile, attendance history, analytics, ranking.
- **PHASE 5 — DISCORD BOT**: Discord integration, account linking, slash commands, permission mapping, automatic reporting, notifications.
- **PHASE 6 — REPORTING & EXPORT**: PDF report, Excel report, CSV export, inactivity report, ranking report.
- **PHASE 7 — SECURITY & PRODUCTION**: Security audit, load testing, recovery testing, backup automation, monitoring, deployment documentation, production release.

---

# 21. OUT OF SCOPE — INITIAL VERSION

Fitur berikut tidak termasuk prioritas versi pertama:

- Automatic faction recruitment.
- In-game NUI.
- In-game attendance command.
- Gang economy monitoring.
- Gang territory monitoring.
- Gang war statistics.
- Automatic promotion/demotion.
- Player behavior tracking.
- Multiple FiveM server federation.
- Advanced fraud detection.

Fitur dapat ditambahkan pada versi selanjutnya.

---

# 22. SUCCESS METRICS

Keberhasilan sistem diukur berdasarkan:

1. 100% anggota gang yang memenuhi kriteria dapat terdeteksi.
2. Tidak ada session duplikat.
3. Akurasi durasi session terverifikasi.
4. Laporan harian, mingguan, dan bulanan konsisten.
5. Tidak membutuhkan absensi manual.
6. Tidak membutuhkan aplikasi tambahan pada RDP FiveM.
7. Dashboard mudah digunakan oleh Owner dan Gang Leader.
8. Discord Bot dapat mengirim laporan sesuai jadwal.
9. Seluruh perubahan administratif dapat diaudit.

---

# 23. FINAL PRODUCT DEFINITION

Gang Attendance System merupakan platform monitoring faction otomatis yang terdiri dari:

1. FiveM Bridge Resource.
2. Cloud Backend API.
3. PostgreSQL Database.
4. Web Management Dashboard.
5. Discord Bot.
6. Attendance & Analytics Engine.
7. Reporting & Export System.

Prinsip utama produk:

**INSTALL ONCE, MONITOR EVERYWHERE.**

FiveM server hanya bertugas mengumpulkan data melalui satu resource GAS Bridge.

Seluruh data dikirim secara aman ke backend terpisah, kemudian diolah menjadi laporan dan statistik yang dapat diakses melalui website dan Discord.

Owner dapat memantau seluruh gang, Gang Management dapat mengevaluasi faction, Gang Leader dapat memantau anggotanya, dan member dapat melihat aktivitas pribadi sesuai izin.

Produk dirancang modular, aman, scalable, dan siap dikembangkan untuk kebutuhan server FiveM jangka panjang.

---

## Rekomendasi Pembagian Pengerjaan

| Prioritas | Modul              | Output                     |
| --------- | ------------------ | -------------------------- |
| P0        | FiveM Bridge       | Deteksi gang dan identitas |
| P0        | Backend & Database | Penyimpanan session        |
| P0        | Attendance Engine  | Perhitungan playtime       |
| P1        | Web Dashboard      | Monitoring gang            |
| P1        | Member Management  | Profil dan histori anggota |
| P1        | Discord Bot        | Command dan laporan        |
| P2        | Analytics          | Ranking dan grafik         |
| P2        | Reporting          | PDF, Excel, CSV            |
| P2        | Security           | RBAC, audit, backup        |

## Prinsip Desain Wajib Sepanjang Development

1. **Jangan menjadikan website sebagai sumber playtime.** Sumber data harus berasal dari server FiveM.
2. **Jangan menyimpan hanya total playtime.** Simpan histori session mentah supaya laporan dapat dihitung ulang.
3. **Jangan membuat backend bergantung pada RDP FiveM.** Jika website atau backend mengalami restart, FiveM tetap bisa berjalan normal.

---

**END OF DOCUMENT**

**GANG ATTENDANCE SYSTEM — MASTER PRD V1.0.0**
