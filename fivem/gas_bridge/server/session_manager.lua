--[[
    server/session_manager.lua
    Tracks active monitored character sessions in memory per server source.
    Handles Qbox OnPlayerLoaded, OnPlayerUnload, OnGangUpdate (GANG_SWITCH / GRADE_CHANGE),
    and playerDropped without blocking game threads.
]]

GAS = GAS or {}
GAS.Sessions = {}

-- activeBySrc[src] = { sessionId, citizenId, gangKey, gangLabel, gradeName, gradeLevel, loginAt, seq, character, identifiers }
local activeBySrc = {}

function GAS.Sessions.GetAllActive()
    return activeBySrc
end

function GAS.Sessions.CountActive()
    local c = 0
    for _ in pairs(activeBySrc) do
        c = c + 1
    end
    return c
end

function GAS.Sessions.GetActive(src)
    return activeBySrc[src]
end

local function fetchQboxPlayer(src)
    local ok, player = pcall(function()
        return exports.qbx_core:GetPlayer(src)
    end)
    if ok and type(player) == 'table' and type(player.PlayerData) == 'table' then
        return player
    end
    return nil
end

function GAS.Sessions.StartForPlayer(src, playerData, providedSessionId)
    if type(playerData) ~= 'table' or not playerData.citizenid then
        return
    end

    local gang = GAS.GangDetector.ExtractFromPlayerData(playerData)
    if not gang or not GAS.GangDetector.IsMonitored(gang.name) then
        return
    end

    local existing = activeBySrc[src]
    if existing and existing.citizenId == tostring(playerData.citizenid) and existing.gangKey == gang.name then
        return -- Already tracking this exact character & gang
    end

    if existing then
        GAS.Sessions.CloseForSource(src, 'CHARACTER_SWITCH')
    end

    local character, identifiers = GAS.Identifiers.Extract(src, playerData)
    local sessionId = providedSessionId or GAS.GenerateUuidV4()
    local nowIso = GAS.NowIsoUtc()
    local idempotencyKey = ('start_%s_%s'):format(sessionId, tostring(os.time()))

    activeBySrc[src] = {
        sessionId = sessionId,
        citizenId = character.citizenId,
        gangKey = gang.name,
        gangLabel = gang.label,
        gradeName = gang.gradeName,
        gradeLevel = gang.gradeLevel,
        loginAt = nowIso,
        lastCheckpointAt = nowIso,
        seq = 0,
        character = character,
        identifiers = identifiers,
    }

    if GAS.Recovery then
        GAS.Recovery.SaveCheckpoints()
    end

    local payload = {
        idempotencyKey = idempotencyKey,
        sessionId = sessionId,
        serverSlug = GAS.Config.ServerSlug,
        eventAt = nowIso,
        bridgeVersion = GAS.Version,
        character = character,
        identifiers = identifiers,
        gang = gang,
    }

    GAS.Log('DEBUG', ('Starting session %s for %s [%s/%s]'):format(sessionId, character.characterName, gang.name, gang.gradeName))

    GAS.Api.Request('POST', '/bridge/sessions/start', payload, nil, function(ok)
        if not ok then
            GAS.Queue.Enqueue({
                idempotencyKey = idempotencyKey,
                eventType = 'SESSION_START',
                sessionId = sessionId,
                eventAt = nowIso,
                sequenceNo = 0,
                character = character,
                identifiers = identifiers,
                gang = gang,
            })
        end
    end)
end

function GAS.Sessions.CloseForSource(src, closeReason)
    local sess = activeBySrc[src]
    if not sess then
        return
    end

    activeBySrc[src] = nil
    if GAS.Recovery then
        GAS.Recovery.SaveCheckpoints()
    end

    local nowIso = GAS.NowIsoUtc()
    sess.seq = sess.seq + 1
    local idempotencyKey = ('close_%s_%d'):format(sess.sessionId, sess.seq)

    local payload = {
        idempotencyKey = idempotencyKey,
        sessionId = sess.sessionId,
        serverSlug = GAS.Config.ServerSlug,
        eventAt = nowIso,
        closeReason = closeReason or 'PLAYER_DROPPED',
        sequenceNo = sess.seq,
    }

    GAS.Log('DEBUG', ('Closing session %s (%s) reason=%s'):format(sess.sessionId, sess.citizenId, payload.closeReason))

    GAS.Api.Request('POST', '/bridge/sessions/close', payload, nil, function(ok)
        if not ok then
            GAS.Queue.Enqueue({
                idempotencyKey = idempotencyKey,
                eventType = 'SESSION_CLOSE',
                sessionId = sess.sessionId,
                eventAt = nowIso,
                sequenceNo = sess.seq,
                closeReason = payload.closeReason,
            })
        end
    end)
end

function GAS.Sessions.HandleGangUpdate(src, rawGang)
    local player = fetchQboxPlayer(src)
    if not player then
        return
    end
    local playerData = player.PlayerData
    local newGang = (type(rawGang) == 'table' and GAS.GangDetector.NormalizeGang(rawGang))
        or GAS.GangDetector.ExtractFromPlayerData(playerData)
    local existing = activeBySrc[src]
    local newIsMonitored = newGang ~= nil and GAS.GangDetector.IsMonitored(newGang.name)

    -- Case 1: Was not in monitored gang, now joined a monitored gang
    if not existing then
        if newIsMonitored then
            local syntheticData = {}
            for k, v in pairs(playerData) do syntheticData[k] = v end
            syntheticData.gang = rawGang or playerData.gang
            GAS.Sessions.StartForPlayer(src, syntheticData)
        end
        return
    end

    -- Case 2: Left gang or moved to an unmonitored gang
    if not newIsMonitored then
        GAS.Sessions.CloseForSource(src, 'GANG_REMOVED')
        return
    end

    -- Case 3: Same gang, grade updated -> emit GRADE_CHANGE without splitting session
    if existing.gangKey == newGang.name then
        if existing.gradeLevel ~= newGang.gradeLevel or existing.gradeName ~= newGang.gradeName then
            existing.gradeLevel = newGang.gradeLevel
            existing.gradeName = newGang.gradeName
            existing.seq = existing.seq + 1
            local nowIso = GAS.NowIsoUtc()
            local idempotencyKey = ('grade_%s_%d'):format(existing.sessionId, existing.seq)
            local evt = {
                idempotencyKey = idempotencyKey,
                eventType = 'GRADE_CHANGE',
                sessionId = existing.sessionId,
                eventAt = nowIso,
                sequenceNo = existing.seq,
                character = existing.character,
                gang = newGang,
            }
            GAS.Api.Request('POST', '/bridge/events', {
                serverSlug = GAS.Config.ServerSlug,
                bridgeVersion = GAS.Version,
                events = { evt },
            }, nil, function(ok)
                if not ok then
                    GAS.Queue.Enqueue(evt)
                end
            end)
        end
        return
    end

    -- Case 4: Switched between two monitored gangs -> atomic GANG_SWITCH at exact timestamp
    local oldSessionId = existing.sessionId
    local oldGangKey = existing.gangKey
    local newSessionId = GAS.GenerateUuidV4()
    local nowIso = GAS.NowIsoUtc()
    local character, identifiers = GAS.Identifiers.Extract(src, playerData)
    local idempotencyKey = ('switch_%s_%s'):format(oldSessionId, newSessionId)

    activeBySrc[src] = {
        sessionId = newSessionId,
        citizenId = character.citizenId,
        gangKey = newGang.name,
        gangLabel = newGang.label,
        gradeName = newGang.gradeName,
        gradeLevel = newGang.gradeLevel,
        loginAt = nowIso,
        lastCheckpointAt = nowIso,
        seq = 0,
        character = character,
        identifiers = identifiers,
    }

    if GAS.Recovery then
        GAS.Recovery.SaveCheckpoints()
    end

    local evt = {
        idempotencyKey = idempotencyKey,
        eventType = 'GANG_SWITCH',
        sessionId = oldSessionId,
        newSessionId = newSessionId,
        eventAt = nowIso,
        sequenceNo = existing.seq + 1,
        character = character,
        identifiers = identifiers,
        gang = newGang,
        previousGangKey = oldGangKey,
    }

    GAS.Log('INFO', ('Gang switch for %s: %s -> %s'):format(character.characterName, oldGangKey, newGang.name))

    GAS.Api.Request('POST', '/bridge/events', {
        serverSlug = GAS.Config.ServerSlug,
        bridgeVersion = GAS.Version,
        events = { evt },
    }, nil, function(ok)
        if not ok then
            GAS.Queue.Enqueue(evt)
        end
    end)
end

-- Scans all currently connected players via BOTH GetQBPlayers() and GetPlayers() + GetPlayer(src)
function GAS.Sessions.SyncOnlineWithConfig()
    local seenSources = {}

    local function evaluatePlayer(numSrc, playerData)
        if not numSrc or type(playerData) ~= 'table' or not playerData.citizenid then
            return
        end
        seenSources[numSrc] = true
        local gang = GAS.GangDetector.ExtractFromPlayerData(playerData)
        local existing = activeBySrc[numSrc]

        if gang and GAS.GangDetector.IsMonitored(gang.name) then
            if not existing then
                GAS.Sessions.StartForPlayer(numSrc, playerData)
            elseif existing.gangKey ~= gang.name or existing.gradeLevel ~= gang.gradeLevel or existing.gradeName ~= gang.gradeName then
                GAS.Sessions.HandleGangUpdate(numSrc, nil)
            end
        elseif existing then
            GAS.Sessions.CloseForSource(numSrc, 'GANG_MONITORING_DISABLED')
        end
    end

    -- 1. Try Qbox GetQBPlayers()
    local ok, players = pcall(function()
        return exports.qbx_core:GetQBPlayers()
    end)
    if ok and type(players) == 'table' then
        for src, player in pairs(players) do
            local numSrc = tonumber(src) or (player and player.PlayerData and tonumber(player.PlayerData.source))
            if numSrc and player and type(player.PlayerData) == 'table' then
                evaluatePlayer(numSrc, player.PlayerData)
            end
        end
    end

    -- 2. Fallback scan via native GetPlayers() + GetPlayer(src) so no loaded player is ever missed
    local nativePlayers = GetPlayers()
    if type(nativePlayers) == 'table' then
        for i = 1, #nativePlayers do
            local numSrc = tonumber(nativePlayers[i])
            if numSrc and not seenSources[numSrc] then
                local p = fetchQboxPlayer(numSrc)
                if p and p.PlayerData then
                    evaluatePlayer(numSrc, p.PlayerData)
                end
            end
        end
    end
end

-- Periodic 15-second live safety scanner guarantees 100% detection even across custom Qbox forks
function GAS.Sessions.StartOnlineScannerLoop()
    CreateThread(function()
        while true do
            Wait(15000)
            GAS.Sessions.SyncOnlineWithConfig()
        end
    end)
end

function GAS.Sessions.HandlePlayerLoaded(src)
    CreateThread(function()
        -- Wait until Qbox fully populates PlayerData & gang
        for attempt = 1, 6 do
            local player = fetchQboxPlayer(src)
            if player and player.PlayerData and player.PlayerData.citizenid then
                GAS.Sessions.StartForPlayer(src, player.PlayerData)
                return
            end
            Wait(250 * attempt)
        end
    end)
end
