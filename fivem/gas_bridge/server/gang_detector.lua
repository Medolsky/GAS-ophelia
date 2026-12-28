--[[
    server/gang_detector.lua
    Reads Qbox PlayerData.gang AND PlayerData.gangs (multi-gang support for Qbox v1.24+).
    On startup:
      1. Syncs the full Qbox gang catalog via exports.qbx_core:GetGangs()
      2. Syncs ALL existing gang holders (online + offline) via exports.qbx_core:GetGroupMembers(gangKey, 'gang')
         + exports.qbx_core:GetOfflinePlayer(citizenid) so every gang key holder appears immediately in GAS!
    Any gang paused or archived in Web Dashboard is respected via GET /bridge/config.
]]

GAS = GAS or {}
GAS.GangDetector = {}

local remoteConfigVersion = 0
local lastEtag = nil
local autoDiscoverGangs = true
local monitoredGangs = {} -- [gangKey: lowercase] = { id, gangKey, label, monitoringEnabled, isArchived, minAttendanceMinutes }
local qboxCatalogCache = {} -- [gangKey: lowercase] = { label, grades = { [level] = { name, isboss } } }
local lastCatalogSignature = nil
local lastRosterCount = 0
local pendingSingleSyncTimers = {}

function GAS.GangDetector.GetConfigVersion()
    return remoteConfigVersion
end

function GAS.GangDetector.GetLastRosterCount()
    return lastRosterCount
end

function GAS.GangDetector.NormalizeGang(rawGang)
    if type(rawGang) ~= 'table' or type(rawGang.name) ~= 'string' or rawGang.name == '' then
        return nil
    end

    local gangKey = rawGang.name:lower()
    if gangKey == 'none' then
        return nil
    end

    local grade = type(rawGang.grade) == 'table' and rawGang.grade or {}
    local gradeLevel = tonumber(grade.level) or 0
    local gradeName = (type(grade.name) == 'string' and grade.name ~= '') and grade.name or 'Member'
    local label = (type(rawGang.label) == 'string' and rawGang.label ~= '') and rawGang.label or rawGang.name

    return {
        name = gangKey,
        label = label,
        gradeName = gradeName,
        gradeLevel = math.floor(gradeLevel),
    }
end

-- Extracts the active monitored gang from Qbox PlayerData (supports BOTH primary .gang AND multi-gang .gangs)
function GAS.GangDetector.ExtractFromPlayerData(playerData)
    if type(playerData) ~= 'table' then
        return nil
    end

    -- 1. Check primary PlayerData.gang first
    local primary = GAS.GangDetector.NormalizeGang(playerData.gang)
    if primary and GAS.GangDetector.IsMonitored(primary.name) then
        return primary
    end

    -- 2. Fallback: Qbox v1.20+ multi-gang table PlayerData.gangs = { [gangName] = gradeLevel }
    if type(playerData.gangs) == 'table' then
        local bestKey, bestLevel = nil, -1
        for rawKey, rawLvl in pairs(playerData.gangs) do
            local key = tostring(rawKey):lower()
            local lvl = tonumber(rawLvl) or 0
            if key ~= 'none' and GAS.GangDetector.IsMonitored(key) and lvl > bestLevel then
                bestKey = key
                bestLevel = math.floor(lvl)
            end
        end

        if bestKey then
            local cat = qboxCatalogCache[bestKey]
            local gradeInfo = cat and cat.grades and cat.grades[bestLevel]
            return {
                name = bestKey,
                label = (cat and cat.label) or bestKey,
                gradeName = (gradeInfo and gradeInfo.name) or ('Grade ' .. tostring(bestLevel)),
                gradeLevel = bestLevel,
            }
        end
    end

    return nil
end

function GAS.GangDetector.IsMonitored(gangKey)
    if type(gangKey) ~= 'string' or gangKey == '' then
        return false
    end
    local key = gangKey:lower()
    if key == 'none' then
        return false
    end

    local entry = monitoredGangs[key]
    if entry ~= nil then
        return entry.monitoringEnabled == true and entry.isArchived ~= true
    end

    return autoDiscoverGangs == true
end

function GAS.GangDetector.GetMonitoredCount()
    local c = 0
    for _, v in pairs(monitoredGangs) do
        if v.monitoringEnabled and not v.isArchived then c = c + 1 end
    end
    return c
end

-- Pulls every gang + grade defined in qbx_core/shared/gangs.lua (or added dynamically via CreateGangs)
-- When onlyIfChanged == true, skips HTTP upload if the Qbox gang catalog has not changed.
function GAS.GangDetector.SyncQboxGangs(callback, onlyIfChanged)
    local ok, qboxGangs = pcall(function()
        return exports.qbx_core:GetGangs()
    end)

    if not ok or type(qboxGangs) ~= 'table' then
        GAS.Log('WARN', 'exports.qbx_core:GetGangs() unavailable; gangs will auto-discover as players load.')
        if callback then callback(false, false) end
        return
    end

    local payloadList = {}
    local sigParts = {}
    local freshCache = {}

    for rawKey, gangDef in pairs(qboxGangs) do
        local gangKey = tostring(rawKey):lower()
        if gangKey ~= 'none' and type(gangDef) == 'table' then
            local grades = {}
            local gradeMap = {}
            local gradeSig = {}
            if type(gangDef.grades) == 'table' then
                for lvlKey, gInfo in pairs(gangDef.grades) do
                    local lvl = tonumber(lvlKey)
                    if lvl ~= nil and type(gInfo) == 'table' then
                        local fl = math.floor(lvl)
                        local gName = tostring(gInfo.name or ('Grade ' .. tostring(fl)))
                        local isBoss = gInfo.isboss == true
                        grades[#grades + 1] = {
                            level = fl,
                            name = gName,
                            isBoss = isBoss,
                        }
                        gradeMap[fl] = { name = gName, isboss = isBoss }
                        gradeSig[#gradeSig + 1] = ('%d:%s:%s'):format(fl, gName, isBoss and '1' or '0')
                    end
                end
            end

            table.sort(gradeSig)
            local lbl = tostring(gangDef.label or rawKey)
            freshCache[gangKey] = { label = lbl, grades = gradeMap }
            sigParts[#sigParts + 1] = ('%s=%s[%s]'):format(gangKey, lbl, table.concat(gradeSig, ','))
            payloadList[#payloadList + 1] = {
                gangKey = gangKey,
                label = lbl,
                grades = grades,
            }
        end
    end

    table.sort(sigParts)
    local signature = table.concat(sigParts, '|')
    local catalogChanged = (lastCatalogSignature ~= nil and signature ~= lastCatalogSignature)
    qboxCatalogCache = freshCache

    if onlyIfChanged and lastCatalogSignature == signature then
        if callback then callback(true, false) end
        return
    end

    lastCatalogSignature = signature

    if #payloadList == 0 then
        if callback then callback(true, false) end
        return
    end

    GAS.Api.Request('POST', '/bridge/gangs/sync', {
        serverSlug = GAS.Config.ServerSlug,
        gangs = payloadList,
    }, nil, function(reqOk, _status, body)
        local createdCount = 0
        if reqOk and type(body) == 'table' and type(body.data) == 'table' then
            createdCount = tonumber(body.data.created) or 0
            GAS.Log('INFO', ('Synced %d Qbox gang(s) to GAS Backend (created=%d, updated=%d).'):format(
                #payloadList,
                createdCount,
                tonumber(body.data.updated) or 0
            ))
        end
        if callback then callback(reqOk, catalogChanged or createdCount > 0) end
    end)
end

function GAS.GangDetector.HasGangInCatalog(gangKey)
    if type(gangKey) ~= 'string' or gangKey == '' then return false end
    return qboxCatalogCache[gangKey:lower()] ~= nil
end

-- Resolves character profile (firstName, lastName, license) for an online or offline Citizen ID via Qbox exports
local function resolveCitizenProfile(citizenId)
    local okOnline, onlinePlayer = pcall(function()
        return exports.qbx_core:GetPlayerByCitizenId(citizenId)
    end)
    if okOnline and type(onlinePlayer) == 'table' and type(onlinePlayer.PlayerData) == 'table' then
        local pd = onlinePlayer.PlayerData
        local ci = type(pd.charinfo) == 'table' and pd.charinfo or {}
        local fn = (type(ci.firstname) == 'string' and ci.firstname ~= '') and ci.firstname or nil
        local ln = (type(ci.lastname) == 'string' and ci.lastname ~= '') and ci.lastname or nil
        local full = (fn and ln) and (fn .. ' ' .. ln) or fn or ln or citizenId
        return full, fn, ln, pd.license
    end

    local okOff, offPlayer = pcall(function()
        return exports.qbx_core:GetOfflinePlayer(citizenId)
    end)
    if okOff and type(offPlayer) == 'table' and type(offPlayer.PlayerData) == 'table' then
        local pd = offPlayer.PlayerData
        local ci = type(pd.charinfo) == 'table' and pd.charinfo or {}
        local fn = (type(ci.firstname) == 'string' and ci.firstname ~= '') and ci.firstname or nil
        local ln = (type(ci.lastname) == 'string' and ci.lastname ~= '') and ci.lastname or nil
        local full = (fn and ln) and (fn .. ' ' .. ln) or fn or ln or citizenId
        return full, fn, ln, pd.license
    end

    return citizenId, nil, nil, nil
end

local function collectGangMembers(gangKey, cat)
    local members = {}
    local ok, rows = pcall(function()
        return exports.qbx_core:GetGroupMembers(gangKey, 'gang')
    end)
    if not ok or type(rows) ~= 'table' then
        return members, false
    end

    local processed = 0
    for k, row in pairs(rows) do
        local cid, rawGrade
        if type(row) == 'table' then
            cid = row.citizenid or row.citizenId
            rawGrade = row.grade
        elseif type(k) == 'string' then
            cid = k
            rawGrade = row
        end
        if type(cid) == 'string' and cid ~= '' then
            local lvl = math.floor(tonumber(rawGrade) or 0)
            local gInfo = cat.grades and cat.grades[lvl]
            local gName = (gInfo and gInfo.name) or ('Grade ' .. tostring(lvl))
            local fullName, fn, ln, license = resolveCitizenProfile(cid)

            members[#members + 1] = {
                citizenId = cid,
                characterName = fullName,
                firstName = fn,
                lastName = ln,
                primaryLicense = license,
                gangKey = gangKey,
                gangLabel = cat.label,
                gradeLevel = lvl,
                gradeName = gName,
            }

            processed = processed + 1
            if processed % 10 == 0 then
                Wait(0) -- Yield to prevent FXServer tick hitch
            end
        end
    end

    return members, true
end

local function uploadSingleGangRosterSync(gangKey, members)
    -- When the whole gang fits inside a single 250-member payload, send reconcileGangKey
    -- so backend automatically detects both newly added AND removed gang key holders.
    if #members <= 250 then
        local done = false
        local membersJson = (#members == 0) and '[]' or json.encode(members)
        local bodyStr = ('{"serverSlug":%s,"reconcileGangKey":%s,"members":%s}'):format(
            json.encode(GAS.Config.ServerSlug),
            json.encode(gangKey),
            membersJson
        )
        GAS.Api.Request('POST', '/bridge/roster/sync', bodyStr, nil, function(reqOk, _status, body)
            if reqOk and type(body) == 'table' and type(body.data) == 'table' then
                GAS.Log('DEBUG', ('Synced gang "%s" roster: synced=%d, removed=%d.'):format(
                    gangKey,
                    tonumber(body.data.syncedMembers) or #members,
                    tonumber(body.data.removedMembers) or 0
                ))
            end
            done = true
        end)
        local waitMs = 0
        while not done and waitMs < 15000 do
            Wait(100)
            waitMs = waitMs + 100
        end
        return
    end

    local batchSize = 100
    local idx = 1
    while idx <= #members do
        local chunk = {}
        for j = idx, math.min(idx + batchSize - 1, #members) do
            chunk[#chunk + 1] = members[j]
        end
        idx = idx + batchSize

        local done = false
        GAS.Api.Request('POST', '/bridge/roster/sync', {
            serverSlug = GAS.Config.ServerSlug,
            members = chunk,
        }, nil, function()
            done = true
        end)
        local waitMs = 0
        while not done and waitMs < 15000 do
            Wait(100)
            waitMs = waitMs + 100
        end
    end
end

-- Syncs one specific gang immediately (debounced) when a gang key is added/removed in FiveM
function GAS.GangDetector.SyncSingleGangRoster(rawGangKey)
    if type(rawGangKey) ~= 'string' or rawGangKey == '' then return end
    local gangKey = rawGangKey:lower()
    if gangKey == 'none' then return end
    if pendingSingleSyncTimers[gangKey] then return end
    pendingSingleSyncTimers[gangKey] = true

    SetTimeout(1500, function()
        pendingSingleSyncTimers[gangKey] = nil
        CreateThread(function()
            local function runUpload()
                local cat = qboxCatalogCache[gangKey]
                if not cat or not GAS.GangDetector.IsMonitored(gangKey) then return end
                local members, ok = collectGangMembers(gangKey, cat)
                if ok then
                    uploadSingleGangRosterSync(gangKey, members)
                end
            end

            -- If groupName is not in cache, check live Qbox gangs catalog (skips HTTP if unchanged, ignores jobs)
            if not qboxCatalogCache[gangKey] then
                GAS.GangDetector.SyncQboxGangs(function(_ok, changed)
                    if not qboxCatalogCache[gangKey] then return end
                    if changed then
                        GAS.GangDetector.FetchRemoteConfig(true, function()
                            runUpload()
                        end)
                    else
                        runUpload()
                    end
                end, true)
            else
                runUpload()
            end
        end)
    end)
end

-- Syncs ALL existing gang key holders (both online & offline) from Qbox GetGroupMembers() in non-blocking chunks
function GAS.GangDetector.SyncQboxRoster(callback)
    CreateThread(function()
        local totalSynced = 0
        local gangsScanned = 0

        for gangKey, cat in pairs(qboxCatalogCache) do
            if GAS.GangDetector.IsMonitored(gangKey) then
                local members, ok = collectGangMembers(gangKey, cat)
                if ok then
                    gangsScanned = gangsScanned + 1
                    totalSynced = totalSynced + #members
                    uploadSingleGangRosterSync(gangKey, members)
                end
            end
        end

        lastRosterCount = totalSynced
        if totalSynced == 0 then
            GAS.Log('WARN', 'Roster sync found 0 members via exports.qbx_core:GetGroupMembers(). Online players will still be detected live.')
        else
            GAS.Log('INFO', ('Qbox full gang roster sync complete (%d gang(s), %d member(s) synced).'):format(gangsScanned, totalSynced))
        end

        if callback then callback(true, totalSynced) end
    end)
end

function GAS.GangDetector.FetchRemoteConfig(force, callback)
    local headers = nil
    if not force and lastEtag then
        headers = { ['If-None-Match'] = lastEtag }
    end

    GAS.Api.Request('GET', '/bridge/config', nil, headers, function(ok, statusCode, body, respHeaders)
        if not ok then
            if callback then callback(false) end
            return
        end

        if statusCode == 304 then
            GAS.Log('DEBUG', ('Remote config unchanged (v%d).'):format(remoteConfigVersion))
            if callback then callback(true) end
            return
        end

        if type(body) ~= 'table' or type(body.data) ~= 'table' then
            if callback then callback(false) end
            return
        end

        local cfg = body.data
        if cfg.autoDiscoverGangs ~= nil then
            autoDiscoverGangs = cfg.autoDiscoverGangs == true
        end

        local newMap = {}
        if type(cfg.gangs) == 'table' then
            for i = 1, #cfg.gangs do
                local g = cfg.gangs[i]
                if g and type(g.gangKey) == 'string' then
                    newMap[g.gangKey:lower()] = {
                        id = g.id,
                        gangKey = g.gangKey:lower(),
                        label = g.label or g.gangKey,
                        monitoringEnabled = g.monitoringEnabled == true,
                        isArchived = g.isArchived == true,
                        minAttendanceMinutes = tonumber(g.minAttendanceMinutes) or 30,
                    }
                end
            end
        end

        monitoredGangs = newMap
        remoteConfigVersion = tonumber(cfg.configVersion) or remoteConfigVersion

        if tonumber(cfg.heartbeatIntervalSec) and tonumber(cfg.heartbeatIntervalSec) >= 15 then
            GAS.Config.HeartbeatIntervalSec = tonumber(cfg.heartbeatIntervalSec)
        end

        if type(respHeaders) == 'table' then
            lastEtag = respHeaders['ETag'] or respHeaders['etag'] or ('"cfg-v' .. tostring(remoteConfigVersion) .. '"')
        end

        GAS.Log('INFO', ('Applied remote config v%d (autoDiscover=%s, %d gang(s) registered, heartbeat=%ds).'):format(
            remoteConfigVersion,
            tostring(autoDiscoverGangs),
            GAS.GangDetector.GetMonitoredCount(),
            GAS.Config.HeartbeatIntervalSec
        ))

        if GAS.Sessions and GAS.Sessions.SyncOnlineWithConfig then
            GAS.Sessions.SyncOnlineWithConfig()
        end

        if callback then callback(true) end
    end)
end
