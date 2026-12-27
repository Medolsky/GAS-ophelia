--[[
    server/identifiers.lua
    Reads FiveM player identifiers strictly via server-side natives (GetPlayerIdentifiers)
    and extracts character identity from Qbox PlayerData. Missing identifiers become nil (JSON null).
]]

GAS = GAS or {}
GAS.Identifiers = {}

function GAS.Identifiers.Extract(src, playerData)
    local ids = {
        steamHex = nil,
        license = nil,
        license2 = nil,
        discordId = nil,
        fivemId = nil,
    }

    local rawList = GetPlayerIdentifiers(src)
    if type(rawList) == 'table' then
        for i = 1, #rawList do
            local entry = rawList[i]
            if type(entry) == 'string' then
                if entry:sub(1, 6) == 'steam:' then
                    ids.steamHex = entry
                elseif entry:sub(1, 8) == 'license:' then
                    ids.license = entry
                elseif entry:sub(1, 9) == 'license2:' then
                    ids.license2 = entry
                elseif entry:sub(1, 8) == 'discord:' then
                    ids.discordId = entry
                elseif entry:sub(1, 6) == 'fivem:' then
                    ids.fivemId = entry
                end
            end
        end
    end

    local charinfo = (type(playerData) == 'table' and type(playerData.charinfo) == 'table')
        and playerData.charinfo
        or {}

    local firstName = (type(charinfo.firstname) == 'string' and charinfo.firstname ~= '') and charinfo.firstname or nil
    local lastName = (type(charinfo.lastname) == 'string' and charinfo.lastname ~= '') and charinfo.lastname or nil

    local fullName
    if firstName and lastName then
        fullName = firstName .. ' ' .. lastName
    elseif firstName then
        fullName = firstName
    elseif lastName then
        fullName = lastName
    else
        fullName = GetPlayerName(src) or ('Citizen ' .. tostring(playerData and playerData.citizenid or src))
    end

    local character = {
        citizenId = tostring(playerData.citizenid),
        firstName = firstName,
        lastName = lastName,
        characterName = fullName,
    }

    return character, ids
end
