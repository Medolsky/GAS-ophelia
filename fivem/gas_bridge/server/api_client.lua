--[[
    server/api_client.lua
    Pure-Lua 5.4 SHA-256 + HMAC-SHA256 signing & non-blocking PerformHttpRequest client
    with exponential backoff, health check, and automatic offline queue draining.
]]

GAS = GAS or {}
GAS.Api = {}

-- ============================================================================
-- Pure-Lua 5.4 SHA-256 & HMAC-SHA256 (zero external libraries)
-- ============================================================================

local K = {
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
}

local function rrot(x, n)
    x = x & 0xffffffff
    return ((x >> n) | (x << (32 - n))) & 0xffffffff
end

local function sha256Raw(msg)
    local len = #msg
    local bitLen = len * 8
    local padLen = (55 - len) % 64
    local padded = msg .. '\128' .. string.rep('\0', padLen) .. string.pack('>I8', bitLen)

    local h0 = 0x6a09e667
    local h1 = 0xbb67ae85
    local h2 = 0x3c6ef372
    local h3 = 0xa54ff53a
    local h4 = 0x510e527f
    local h5 = 0x9b05688c
    local h6 = 0x1f83d9ab
    local h7 = 0x5be0cd19

    local w = {}
    for chunk = 1, #padded, 64 do
        for i = 0, 15 do
            w[i] = string.unpack('>I4', padded, chunk + i * 4)
        end
        for i = 16, 63 do
            local s0 = rrot(w[i - 15], 7) ~ rrot(w[i - 15], 18) ~ (w[i - 15] >> 3)
            local s1 = rrot(w[i - 2], 17) ~ rrot(w[i - 2], 19) ~ (w[i - 2] >> 10)
            w[i] = (w[i - 16] + s0 + w[i - 7] + s1) & 0xffffffff
        end

        local a, b, c, d, e, f, g, h = h0, h1, h2, h3, h4, h5, h6, h7
        for i = 0, 63 do
            local S1 = rrot(e, 6) ~ rrot(e, 11) ~ rrot(e, 25)
            local ch = (e & f) ~ ((~e & 0xffffffff) & g)
            local temp1 = (h + S1 + ch + K[i + 1] + w[i]) & 0xffffffff
            local S0 = rrot(a, 2) ~ rrot(a, 13) ~ rrot(a, 22)
            local maj = (a & b) ~ (a & c) ~ (b & c)
            local temp2 = (S0 + maj) & 0xffffffff

            h = g
            g = f
            f = e
            e = (d + temp1) & 0xffffffff
            d = c
            c = b
            b = a
            a = (temp1 + temp2) & 0xffffffff
        end

        h0 = (h0 + a) & 0xffffffff
        h1 = (h1 + b) & 0xffffffff
        h2 = (h2 + c) & 0xffffffff
        h3 = (h3 + d) & 0xffffffff
        h4 = (h4 + e) & 0xffffffff
        h5 = (h5 + f) & 0xffffffff
        h6 = (h6 + g) & 0xffffffff
        h7 = (h7 + h) & 0xffffffff
    end

    return string.pack('>I4I4I4I4I4I4I4I4', h0, h1, h2, h3, h4, h5, h6, h7)
end

local function toHex(bin)
    return (bin:gsub('.', function(c)
        return ('%02x'):format(c:byte())
    end))
end

function GAS.Api.Sha256Hex(msg)
    return toHex(sha256Raw(msg))
end

function GAS.Api.HmacSha256Hex(secret, msg)
    local key = secret
    if #key > 64 then
        key = sha256Raw(key)
    end
    if #key < 64 then
        key = key .. string.rep('\0', 64 - #key)
    end

    local oPad = {}
    local iPad = {}
    for i = 1, 64 do
        local b = key:byte(i)
        oPad[i] = string.char(b ~ 0x5c)
        iPad[i] = string.char(b ~ 0x36)
    end

    local inner = sha256Raw(table.concat(iPad) .. msg)
    return toHex(sha256Raw(table.concat(oPad) .. inner))
end

-- Extract "/api/v1/bridge/..." from full URL so canonical string matches Fastify request.url
local function extractPathWithQuery(fullUrl)
    local path = fullUrl:match('^https?://[^/]+(/.*)$')
    return path or '/'
end

-- ============================================================================
-- Non-blocking HTTP Client + Reconnect / Backoff State
-- ============================================================================

local backendOnline = true
local backoffSec = GAS.Config.BackoffInitialSec
local nextRetryAt = 0
local flushingQueue = false

function GAS.Api.IsBackendOnline()
    return backendOnline
end

local function markFailure(statusCode, endpoint)
    backendOnline = false
    local jitter = math.random(0, 2)
    nextRetryAt = os.time() + backoffSec + jitter
    backoffSec = math.min(GAS.Config.BackoffMaxSec, backoffSec * 2)
    GAS.Log('WARN', ('Backend unreachable on %s (HTTP %s). Next retry in ~%ds.'):format(endpoint, tostring(statusCode), backoffSec))
end

local function markSuccess()
    local wasOffline = not backendOnline
    backendOnline = true
    backoffSec = GAS.Config.BackoffInitialSec
    nextRetryAt = 0
    if wasOffline then
        GAS.Log('INFO', 'Connection to GAS Backend API restored. Triggering queue flush & config sync.')
        CreateThread(function()
            GAS.Api.FlushQueue()
            if GAS.GangDetector and GAS.GangDetector.FetchRemoteConfig then
                GAS.GangDetector.FetchRemoteConfig(false)
            end
        end)
    end
end

function GAS.Api.Request(method, endpoint, bodyTable, extraHeaders, callback)
    if not GAS.IsConfigured() then
        if callback then callback(false, 0, nil) end
        return
    end

    local fullUrl = GAS.Config.ApiUrl .. endpoint
    local pathWithQuery = extractPathWithQuery(fullUrl)
    local rawBody = ''
    if bodyTable ~= nil then
        rawBody = type(bodyTable) == 'string' and bodyTable or json.encode(bodyTable)
    end

    local timestamp = tostring(os.time())
    local nonce = GAS.GenerateNonce()
    local bodyHash = GAS.Api.Sha256Hex(rawBody)
    local canonical = table.concat({
        method:upper(),
        pathWithQuery,
        timestamp,
        nonce,
        bodyHash,
    }, '\n')

    local signature = GAS.Api.HmacSha256Hex(GAS.Config.ApiSecret, canonical)

    local headers = {
        ['X-GAS-Key-Id'] = GAS.Config.KeyId,
        ['X-GAS-Timestamp'] = timestamp,
        ['X-GAS-Nonce'] = nonce,
        ['X-GAS-Bridge-Version'] = GAS.Version,
        ['X-GAS-Signature'] = signature,
    }
    if method:upper() ~= 'GET' then
        headers['Content-Type'] = 'application/json'
    end
    if type(extraHeaders) == 'table' then
        for k, v in pairs(extraHeaders) do
            headers[k] = v
        end
    end

    PerformHttpRequest(fullUrl, function(statusCode, responseText, responseHeaders)
        local ok = (statusCode >= 200 and statusCode < 300) or statusCode == 304
        local parsed = nil
        if responseText and responseText ~= '' then
            local decOk, data = pcall(json.decode, responseText)
            if decOk then parsed = data end
        end

        if ok then
            markSuccess()
            if callback then callback(true, statusCode, parsed, responseHeaders) end
            return
        end

        if statusCode == 0 or statusCode >= 500 or statusCode == 429 then
            markFailure(statusCode, endpoint)
        else
            GAS.Log('WARN', ('API %s %s rejected with HTTP %s: %s'):format(method, endpoint, tostring(statusCode), tostring(responseText)))
        end

        if callback then callback(false, statusCode, parsed, responseHeaders) end
    end, method:upper(), rawBody, headers)
end

function GAS.Api.FlushQueue()
    if flushingQueue or GAS.Queue.Depth() == 0 then
        return
    end
    if not backendOnline and os.time() < nextRetryAt then
        return
    end

    flushingQueue = true
    local batch = GAS.Queue.PeekBatch(GAS.Config.QueueBatchSize)
    if #batch == 0 then
        flushingQueue = false
        return
    end

    local payload = {
        serverSlug = GAS.Config.ServerSlug,
        bridgeVersion = GAS.Version,
        events = batch,
    }

    GAS.Api.Request('POST', '/bridge/events', payload, nil, function(ok, statusCode)
        flushingQueue = false
        if ok then
            GAS.Queue.AcknowledgeBatch(#batch)
            GAS.Log('INFO', ('Flushed %d queued event(s) to backend. Remaining: %d'):format(#batch, GAS.Queue.Depth()))
            if GAS.Queue.Depth() > 0 then
                SetTimeout(500, function()
                    GAS.Api.FlushQueue()
                end)
            end
        elseif statusCode >= 400 and statusCode < 500 and statusCode ~= 401 and statusCode ~= 429 then
            -- Malformed permanent 4xx payload: drop head batch so queue never deadlocks forever
            GAS.Log('ERROR', ('Dropping unrecoverable batch (HTTP %d) to unblock queue.'):format(statusCode))
            GAS.Queue.AcknowledgeBatch(#batch)
        end
    end)
end
