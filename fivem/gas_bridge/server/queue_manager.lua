--[[
    server/queue_manager.lua
    Local Persistent Offline Queue using FiveM native SaveResourceFile / LoadResourceFile.
    Zero external database required on Windows RDP.
    Eviction policy: drop oldest HEARTBEAT/CHECKPOINT first while preserving
    SESSION_START, SESSION_CLOSE, and GANG_SWITCH events.
]]

GAS = GAS or {}
GAS.Queue = {}

local resourceName = GetCurrentResourceName()
local items = {}
local dirty = false

local LOW_PRIORITY_TYPES = {
    HEARTBEAT = true,
    CHECKPOINT = true,
}

function GAS.Queue.Load()
    local raw = LoadResourceFile(resourceName, GAS.Config.QueueFile)
    if not raw or raw == '' then
        items = {}
        return
    end
    local ok, decoded = pcall(json.decode, raw)
    if ok and type(decoded) == 'table' then
        items = decoded
        GAS.Queue.PruneExpired()
        GAS.Log('INFO', ('Loaded %d queued event(s) from disk.'):format(#items))
    else
        GAS.Log('WARN', 'Failed to parse persisted queue file; starting with clean queue.')
        items = {}
    end
end

function GAS.Queue.Save(force)
    if not dirty and not force then
        return
    end
    local encoded = (#items == 0) and '[]' or json.encode(items)
    SaveResourceFile(resourceName, GAS.Config.QueueFile, encoded, -1)
    dirty = false
end

function GAS.Queue.PruneExpired()
    local now = os.time()
    local ttl = GAS.Config.QueueTtlSec
    local kept = {}
    for i = 1, #items do
        local entry = items[i]
        if entry and entry.queuedAt and (now - entry.queuedAt) <= ttl then
            kept[#kept + 1] = entry
        else
            dirty = true
        end
    end
    items = kept
end

local function evictIfFull()
    local maxSize = GAS.Config.MaxQueueSize
    if #items < maxSize then
        return
    end

    -- First pass: drop oldest low-priority event
    for i = 1, #items do
        if items[i] and LOW_PRIORITY_TYPES[items[i].eventType] then
            table.remove(items, i)
            dirty = true
            return
        end
    end

    -- Fallback: FIFO drop oldest
    table.remove(items, 1)
    dirty = true
end

function GAS.Queue.Enqueue(eventPayload)
    if type(eventPayload) ~= 'table' or not eventPayload.idempotencyKey then
        return
    end

    -- Local deduplication guard
    for i = 1, #items do
        if items[i].idempotencyKey == eventPayload.idempotencyKey then
            return
        end
    end

    evictIfFull()
    eventPayload.queuedAt = os.time()
    items[#items + 1] = eventPayload
    dirty = true
    GAS.Queue.Save(false)
end

function GAS.Queue.Depth()
    return #items
end

function GAS.Queue.PeekBatch(limit)
    GAS.Queue.PruneExpired()
    local count = math.min(#items, limit or GAS.Config.QueueBatchSize)
    local batch = {}
    for i = 1, count do
        local copy = {}
        for k, v in pairs(items[i]) do
            if k ~= 'queuedAt' then
                copy[k] = v
            end
        end
        batch[i] = copy
    end
    return batch
end

function GAS.Queue.AcknowledgeBatch(count)
    if count <= 0 then
        return
    end
    local remaining = {}
    for i = count + 1, #items do
        remaining[#remaining + 1] = items[i]
    end
    items = remaining
    dirty = true
    GAS.Queue.Save(true)
end
