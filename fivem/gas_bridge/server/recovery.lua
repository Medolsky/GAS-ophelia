--[[
    server/recovery.lua
    Handles resource restart, FXServer crash recovery, and active player reconciliation.
    Ensures downtime gaps are NEVER credited as playtime: previous sessions close at their
    last verified checkpoint timestamp, and currently online monitored players open fresh sessions.
]]

GAS = GAS or {}
GAS.Recovery = {}

local resourceName = GetCurrentResourceName()

function GAS.Recovery.SaveCheckpoints()
    local active = GAS.Sessions.GetAllActive()
    local snapshot = {}
    for _, sess in pairs(active) do
        snapshot[#snapshot + 1] = {
            sessionId = sess.sessionId,
            lastCheckpointAt = sess.lastCheckpointAt or GAS.NowIsoUtc(),
        }
    end
    local encoded = (#snapshot == 0) and '[]' or json.encode(snapshot)
    SaveResourceFile(resourceName, GAS.Config.CheckpointFile, encoded, -1)
end

function GAS.Recovery.LoadPreviousCheckpoints()
    local raw = LoadResourceFile(resourceName, GAS.Config.CheckpointFile)
    if not raw or raw == '' then
        return {}
    end
    local ok, decoded = pcall(json.decode, raw)
    if ok and type(decoded) == 'table' then
        return decoded
    end
    return {}
end

function GAS.Recovery.ReconcileOnStartup(callback)
    local prevCheckpoints = GAS.Recovery.LoadPreviousCheckpoints()
    local reconciledAt = GAS.NowIsoUtc()
    local onlinePayloads = {}
    local pendingLocal = {}

    local ok, qbPlayers = pcall(function()
        return exports.qbx_core:GetQBPlayers()
    end)

    if ok and type(qbPlayers) == 'table' then
        for src, player in pairs(qbPlayers) do
            local numSrc = tonumber(src) or (player and player.PlayerData and tonumber(player.PlayerData.source))
            if numSrc and player and type(player.PlayerData) == 'table' and player.PlayerData.citizenid then
                local gang = GAS.GangDetector.ExtractFromPlayerData(player.PlayerData)
                if gang and GAS.GangDetector.IsMonitored(gang.name) then
                    local character, identifiers = GAS.Identifiers.Extract(numSrc, player.PlayerData)
                    local sessionId = GAS.GenerateUuidV4()
                    onlinePayloads[#onlinePayloads + 1] = {
                        sessionId = sessionId,
                        character = character,
                        identifiers = identifiers,
                        gang = gang,
                    }
                    pendingLocal[numSrc] = {
                        sessionId = sessionId,
                        citizenId = character.citizenId,
                        gangKey = gang.name,
                        gangLabel = gang.label,
                        gradeName = gang.gradeName,
                        gradeLevel = gang.gradeLevel,
                        loginAt = reconciledAt,
                        lastCheckpointAt = reconciledAt,
                        seq = 0,
                        character = character,
                        identifiers = identifiers,
                    }
                end
            end
        end
    end

    local prevJson = (#prevCheckpoints == 0) and '[]' or json.encode(prevCheckpoints)
    local onlineJson = (#onlinePayloads == 0) and '[]' or json.encode(onlinePayloads)

    local bodyStr = ('{"serverSlug":%s,"bridgeVersion":%s,"reconciledAt":%s,"previousCheckpoints":%s,"onlinePlayers":%s}'):format(
        json.encode(GAS.Config.ServerSlug),
        json.encode(GAS.Version),
        json.encode(reconciledAt),
        prevJson,
        onlineJson
    )

    GAS.Api.Request('POST', '/bridge/sessions/reconcile', bodyStr, nil, function(reqOk, _status, body)
        -- Populate in-memory active table regardless so local tracking continues seamlessly
        local active = GAS.Sessions.GetAllActive()
        for src, sess in pairs(pendingLocal) do
            active[src] = sess
        end
        GAS.Recovery.SaveCheckpoints()

        if reqOk and type(body) == 'table' and type(body.data) == 'table' then
            GAS.Log('INFO', ('Startup reconciliation complete: closed=%d previous, opened=%d active.'):format(
                tonumber(body.data.recoveredClosed) or 0,
                tonumber(body.data.reopened) or 0
            ))
        else
            -- Backend offline during startup: queue individual starts so nothing is lost
            for _, p in ipairs(onlinePayloads) do
                GAS.Queue.Enqueue({
                    idempotencyKey = ('reconcile_%s_%s'):format(GAS.Config.ServerSlug, p.sessionId),
                    eventType = 'SESSION_START',
                    sessionId = p.sessionId,
                    eventAt = reconciledAt,
                    sequenceNo = 0,
                    character = p.character,
                    identifiers = p.identifiers,
                    gang = p.gang,
                })
            end
        end

        if callback then callback(reqOk) end
    end)
end

-- Periodic checkpoint file snapshot every 30 seconds
function GAS.Recovery.StartCheckpointLoop()
    CreateThread(function()
        while true do
            Wait((GAS.Config.CheckpointIntervalSec or 30) * 1000)
            local nowIso = GAS.NowIsoUtc()
            for _, sess in pairs(GAS.Sessions.GetAllActive()) do
                sess.lastCheckpointAt = nowIso
            end
            GAS.Recovery.SaveCheckpoints()
        end
    end)
end
