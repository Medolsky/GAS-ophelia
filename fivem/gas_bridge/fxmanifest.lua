fx_version 'cerulean'
game 'gta5'
lua54 'yes'

name 'gas_bridge'
author 'GAS Engineering'
description 'Gang Attendance System (GAS) — Lightweight Server-Side Qbox Bridge'
version '1.0.0'

-- Only requires Qbox Core. Zero local DB, zero client scripts, zero Node.js on FiveM RDP.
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
    'server/main.lua',
}
