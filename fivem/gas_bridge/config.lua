--[[
    GAS Bridge Configuration (Server-Side Only)
    Tambahkan 3 baris berikut di server.cfg FiveM Anda:

        set gas_api_url "https://api.example.com/api/v1"
        set gas_api_key "gas_<keyId>.<secret>"
        set gas_server_id "main-city"

        ensure qbx_core
        ensure gas_bridge

    Bridge tidak memerlukan database lokal (oxmysql/MariaDB) pada RDP FiveM.
    Daftar gang, target absensi, dan interval heartbeat ditarik otomatis dari Backend API.
]]

GAS = GAS or {}
GAS.Version = '1.1.0'

local function trimSlash(url)
    return (url:gsub('/+$', ''))
end

local function parseApiKey(raw)
    if type(raw) ~= 'string' or raw == '' then
        return nil, nil
    end
    local stripped = raw:gsub('^gas_', '')
    local dotPos = stripped:find('.', 1, true)
    if not dotPos then
        return nil, nil
    end
    local keyId = stripped:sub(1, dotPos - 1)
    local secret = stripped:sub(dotPos + 1)
    if keyId == '' or secret == '' then
        return nil, nil
    end
    return keyId, secret
end

local rawApiUrl = GetConvar('gas_api_url', '')
local rawApiKey = GetConvar('gas_api_key', '')
local rawServerId = GetConvar('gas_server_id', 'main-city')
local rawDebug = GetConvar('gas_debug', 'false')

local parsedKeyId, parsedSecret = parseApiKey(rawApiKey)

GAS.Config = {
    ApiUrl = trimSlash(rawApiUrl),
    KeyId = parsedKeyId,
    ApiSecret = parsedSecret, -- Never logged to console
    ServerSlug = rawServerId,
    Debug = (rawDebug == 'true' or rawDebug == '1'),

    -- Default operational parameters (overridden automatically by GET /bridge/config)
    HeartbeatIntervalSec = 60,
    ConfigRefreshIntervalSec = 300,
    CheckpointIntervalSec = 30,
    HttpTimeoutMs = 10000,

    -- Offline persistent queue limits (stored via SaveResourceFile)
    QueueFile = 'data/queue.json',
    CheckpointFile = 'data/active_sessions.json',
    MaxQueueSize = 5000,
    QueueTtlSec = 72 * 3600,
    QueueBatchSize = 50,

    -- Reconnect exponential backoff
    BackoffInitialSec = 2,
    BackoffMaxSec = 60,
}

function GAS.Log(level, msg)
    if level == 'DEBUG' and not GAS.Config.Debug then
        return
    end
    print(('[gas_bridge][%s] %s'):format(level, tostring(msg)))
end

function GAS.NowIsoUtc()
    return os.date('!%Y-%m-%dT%H:%M:%S.000Z')
end

-- RFC 4122 UUIDv4 generator (pure Lua 5.4)
local uuidSeeded = false
function GAS.GenerateUuidV4()
    if not uuidSeeded then
        math.randomseed(os.time() ~ (GetGameTimer() or 12345))
        uuidSeeded = true
    end
    local template = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'
    return (template:gsub('[xy]', function(c)
        local v = (c == 'x') and math.random(0, 15) or math.random(8, 11)
        return ('%x'):format(v)
    end))
end

function GAS.GenerateNonce()
    if not uuidSeeded then
        math.randomseed(os.time() ~ (GetGameTimer() or 12345))
        uuidSeeded = true
    end
    local chars = {}
    for i = 1, 24 do
        chars[i] = ('%x'):format(math.random(0, 15))
    end
    return table.concat(chars)
end

function GAS.IsConfigured()
    return GAS.Config.ApiUrl ~= ''
        and GAS.Config.KeyId ~= nil
        and GAS.Config.ApiSecret ~= nil
        and GAS.Config.ServerSlug ~= ''
end
