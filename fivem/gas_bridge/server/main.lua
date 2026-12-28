--[[
    server/main.lua
    Entrypoint for gas_bridge resource (Qbox v1.20 - v1.24+ compatible).
    Startup sequence:
      1. Validate server.cfg convars (gas_api_url, gas_api_key, gas_server_id)
      2. Load persisted offline queue from data/queue.json
      3. Register bridge instance with POST /api/v1/bridge/register
      4. Sync full Qbox gangs catalog (exports.qbx_core:GetGangs)
      5. Fetch remote gang & rule config from GET /api/v1/bridge/config
      6. Sync ALL existing gang key holders (online + offline) via exports.qbx_core:GetGroupMembers
      7. Reconcile active online sessions & start live event listeners + 15s safety scanner
]]

local function resolveSourceFromPlayerOrArg(arg, implicitSource)
    if type(arg) == 'table' and type(arg.PlayerData) == 'table' then
        return tonumber(arg.PlayerData.source)
    end
    return tonumber(arg) or tonumber(implicitSource)
end

local function registerQboxEventListeners()
    -- Primary Qbox v1.20+ server-side player loaded event (arg1 is player object)
    AddEventHandler('QBCore:Server:PlayerLoaded', function(player)
        local src = resolveSourceFromPlayerOrArg(player, source)
        if src and src > 0 then
            GAS.Sessions.HandlePlayerLoaded(src)
        end
    end)

    -- Legacy / alternate loaded events
    AddEventHandler('QBCore:Server:OnPlayerLoaded', function(argSrc)
        local src = resolveSourceFromPlayerOrArg(argSrc, source)
        if src and src > 0 then
            GAS.Sessions.HandlePlayerLoaded(src)
        end
    end)

    AddEventHandler('qbx_core:server:playerLoaded', function(player)
        local src = resolveSourceFromPlayerOrArg(player, source)
        if src and src > 0 then
            GAS.Sessions.HandlePlayerLoaded(src)
        end
    end)

    -- Character switched / logged out to multicharacter screen
    AddEventHandler('QBCore:Server:OnPlayerUnload', function(argSrc)
        local target = resolveSourceFromPlayerOrArg(argSrc, source)
        if target and target > 0 then
            GAS.Sessions.CloseForSource(target, 'CHARACTER_UNLOAD')
        end
    end)

    -- Qbox v1.20+ native group/gang update event (AddPlayerToGang / RemovePlayerFromGang / SetPlayerPrimaryGang)
    AddEventHandler('qbx_core:server:onGroupUpdate', function(argSrc, groupName, _groupGrade)
        local target = resolveSourceFromPlayerOrArg(argSrc, source)
        if target and target > 0 then
            SetTimeout(150, function()
                GAS.Sessions.HandleGangUpdate(target, nil)
            end)
        end
        if type(groupName) == 'string' and groupName ~= '' and groupName:lower() ~= 'none' then
            GAS.GangDetector.SyncSingleGangRoster(groupName)
        end
    end)

    -- Legacy QBCore gang update event
    AddEventHandler('QBCore:Server:OnGangUpdate', function(argSrc, gang)
        local target = resolveSourceFromPlayerOrArg(argSrc, source)
        if target and target > 0 then
            GAS.Sessions.HandleGangUpdate(target, gang)
        end
        if type(gang) == 'table' and type(gang.name) == 'string' then
            GAS.GangDetector.SyncSingleGangRoster(gang.name)
        end
    end)

    -- Auto-detect new gangs added dynamically via Qbox exports or when qbx_core restarts
    AddEventHandler('onResourceStart', function(resName)
        if resName == 'qbx_core' then
            GAS.Log('INFO', 'Detected qbx_core restart — auto-syncing updated gangs & rosters...')
            SetTimeout(3000, function()
                GAS.GangDetector.SyncQboxGangs(function()
                    GAS.GangDetector.FetchRemoteConfig(true, function()
                        GAS.GangDetector.SyncQboxRoster()
                    end)
                end, false)
            end)
        end
    end)

    AddEventHandler('qbx_core:server:onGangsUpdate', function()
        GAS.Log('INFO', 'Detected Qbox gangs catalog update — auto-syncing...')
        SetTimeout(1000, function()
            GAS.GangDetector.SyncQboxGangs(function(_ok, changed)
                if changed then
                    GAS.GangDetector.FetchRemoteConfig(true, function()
                        GAS.GangDetector.SyncQboxRoster()
                    end)
                end
            end, true)
        end)
    end)

    -- Player disconnected from FiveM server
    AddEventHandler('playerDropped', function(reason)
        local src = tonumber(source)
        if src and src > 0 then
            GAS.Sessions.CloseForSource(src, ('PLAYER_DROPPED: %s'):format(tostring(reason or 'disconnect'):sub(1, 40)))
        end
    end)

    -- Resource stop / restart safety flush
    AddEventHandler('onResourceStop', function(resName)
        if resName ~= GetCurrentResourceName() then
            return
        end
        GAS.Heartbeat.StopLoop()
        GAS.Recovery.SaveCheckpoints()
        GAS.Queue.Save(true)
        GAS.Log('INFO', 'Resource stopping — saved active checkpoints and offline queue.')
    end)
end

-- Admin console diagnostic commands (server console / txAdmin Live Console only)
RegisterCommand('gas_status', function(src)
    if src ~= 0 then return end
    GAS.Log('INFO', ('Status: backendOnline=%s | activeSessions=%d | rosterSynced=%d | queueDepth=%d | configV=%d'):format(
        tostring(GAS.Api.IsBackendOnline()),
        GAS.Sessions.CountActive(),
        GAS.GangDetector.GetLastRosterCount(),
        GAS.Queue.Depth(),
        GAS.GangDetector.GetConfigVersion()
    ))
    local nativePlayers = GetPlayers()
    GAS.Log('INFO', ('Connected FXServer players: %d'):format(#nativePlayers))
    for i = 1, #nativePlayers do
        local pSrc = tonumber(nativePlayers[i])
        local ok, p = pcall(function() return exports.qbx_core:GetPlayer(pSrc) end)
        if ok and p and p.PlayerData then
            local g = p.PlayerData.gang
            GAS.Log('INFO', ('  [%d] %s | cid=%s | primaryGang=%s (grade=%s)'):format(
                pSrc,
                tostring(GetPlayerName(pSrc)),
                tostring(p.PlayerData.citizenid),
                tostring(g and g.name or 'nil'),
                tostring(g and g.grade and g.grade.name or 'nil')
            ))
        end
    end
end, true)

RegisterCommand('gas_sync', function(src)
    if src ~= 0 then return end
    GAS.Log('INFO', 'Manual roster & online sync requested from console...')
    GAS.GangDetector.SyncQboxGangs(function()
        GAS.GangDetector.SyncQboxRoster(function()
            GAS.Sessions.SyncOnlineWithConfig()
        end)
    end)
end, true)

CreateThread(function()
    if not GAS.IsConfigured() then
        GAS.Log('ERROR', 'Missing or invalid convars in server.cfg! Required: gas_api_url, gas_api_key (gas_<id>.<secret>), gas_server_id.')
        return
    end

    GAS.Log('INFO', ('Starting gas_bridge v%s for server "%s" -> %s'):format(
        GAS.Version,
        GAS.Config.ServerSlug,
        GAS.Config.ApiUrl
    ))

    GAS.Queue.Load()
    registerQboxEventListeners()

    -- Step 1: Register bridge instance
    local qboxVersion = GetResourceMetadata('qbx_core', 'version', 0) or 'unknown'
    GAS.Api.Request('POST', '/bridge/register', {
        serverSlug = GAS.Config.ServerSlug,
        bridgeVersion = GAS.Version,
        qboxVersion = qboxVersion,
        onlinePlayerCount = #GetPlayers(),
    }, nil, function(regOk)
        if not regOk then
            GAS.Log('WARN', 'Initial /bridge/register failed (backend offline). Loops will continue and auto-reconnect.')
        else
            GAS.Log('INFO', 'Registered bridge instance with GAS Backend API.')
        end

        -- Step 2: Sync Qbox gangs -> Step 3: Fetch remote config -> Step 4: Sync ALL gang roster holders -> Step 5: Reconcile online sessions
        GAS.GangDetector.SyncQboxGangs(function()
            GAS.GangDetector.FetchRemoteConfig(true, function()
                GAS.GangDetector.SyncQboxRoster(function()
                    GAS.Recovery.ReconcileOnStartup(function()
                        if GAS.Queue.Depth() > 0 then
                            GAS.Api.FlushQueue()
                        end
                    end)
                end)
            end)
        end)

        GAS.Heartbeat.StartLoop()
        GAS.Recovery.StartCheckpointLoop()
        GAS.Sessions.StartOnlineScannerLoop()

        -- Periodic auto-discovery loop (every 2 minutes):
        -- 1. Detects newly added gang keys/grades in Qbox scripts automatically
        -- 2. Reconciles newly added AND removed gang holders (online + offline)
        CreateThread(function()
            while true do
                Wait(2 * 60 * 1000)
                GAS.GangDetector.SyncQboxGangs(function(_ok, changed)
                    if changed then
                        GAS.Log('INFO', 'Auto-detected new/updated gang key in Qbox! Refreshing config & full roster...')
                        GAS.GangDetector.FetchRemoteConfig(true, function()
                            GAS.GangDetector.SyncQboxRoster()
                        end)
                    else
                        GAS.GangDetector.SyncQboxRoster()
                    end
                end, true)
            end
        end)
    end)
end)
