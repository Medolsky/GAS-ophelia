--[[
    server/heartbeat.lua
    Periodic non-blocking heartbeat loop (default 60s, configurable remotely from backend).
    Sends active session timestamps + sequence numbers and pulls new config when signaled.
]]

GAS = GAS or {}
GAS.Heartbeat = {}

local running = false

function GAS.Heartbeat.SendOnce()
    local nowIso = GAS.NowIsoUtc()
    local active = GAS.Sessions.GetAllActive()
    local list = {}

    for src, sess in pairs(active) do
        -- Sanity check: make sure player is still connected to FXServer
        if GetPlayerPing(src) <= 0 and GetPlayerEndpoint(src) == nil then
            GAS.Sessions.CloseForSource(src, 'DROPPED_DETECTED_ON_HEARTBEAT')
        else
            sess.seq = sess.seq + 1
            sess.lastCheckpointAt = nowIso
            list[#list + 1] = {
                sessionId = sess.sessionId,
                citizenId = sess.citizenId,
                gangKey = sess.gangKey,
                sequenceNo = sess.seq,
                timestamp = nowIso,
            }
        end
    end

    if GAS.Recovery then
        GAS.Recovery.SaveCheckpoints()
    end

    -- Build JSON safely so empty sessions list always serializes as [] instead of {}
    local sessionsJson = (#list == 0) and '[]' or json.encode(list)
    local bodyStr = ('{"serverSlug":%s,"bridgeVersion":%s,"queueDepth":%d,"sentAt":%s,"sessions":%s}'):format(
        json.encode(GAS.Config.ServerSlug),
        json.encode(GAS.Version),
        GAS.Queue.Depth(),
        json.encode(nowIso),
        sessionsJson
    )

    GAS.Api.Request('POST', '/bridge/heartbeat', bodyStr, nil, function(ok, _status, body)
        if not ok then
            return
        end

        -- Drain any buffered offline events once backend answers healthy
        if GAS.Queue.Depth() > 0 then
            GAS.Api.FlushQueue()
        end

        if type(body) == 'table' and type(body.data) == 'table' and body.data.configOutdated == true then
            GAS.Log('INFO', 'Backend signaled configOutdated=true; fetching latest gang configuration.')
            GAS.GangDetector.FetchRemoteConfig(true)
        end
    end)
end

function GAS.Heartbeat.StartLoop()
    if running then
        return
    end
    running = true

    CreateThread(function()
        while running do
            Wait((GAS.Config.HeartbeatIntervalSec or 60) * 1000)
            if running then
                GAS.Heartbeat.SendOnce()
            end
        end
    end)

    -- Periodic remote config poll fallback (every 5 minutes)
    CreateThread(function()
        while running do
            Wait((GAS.Config.ConfigRefreshIntervalSec or 300) * 1000)
            if running then
                GAS.GangDetector.FetchRemoteConfig(false)
            end
        end
    end)

    -- Periodic offline queue retry loop (every 15 seconds while queue has items)
    CreateThread(function()
        while running do
            Wait(15000)
            if running and GAS.Queue.Depth() > 0 then
                GAS.Api.FlushQueue()
            end
        end
    end)
end

function GAS.Heartbeat.StopLoop()
    running = false
end
