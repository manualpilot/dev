-- A small shop, for trying out Redis and Valkey data sources by hand. The other files have the same one for their databases.
local call = redis.call

local function pick(list, i)
  return list[i % #list + 1]
end

local names = { "Ada", "Björn", "Chloé", "Dmitri", "Emeka", "Fatima", "Giulia", "Hiroshi", "İpek", "João" }
local surnames = { "Andersen", "Brown", "Castillo", "Dubois", "Eze", "Fischer", "García" }
local countries = { "AU", "BR", "DE", "FR", "IN", "JP", "NG", "US" }
local categories = { "books", "garden", "kitchen", "toys" }
local sizes = { "Small", "Large", "Blue", "Wooden", "Folding" }
local things = {
  "Atlas", "Lantern", "Teapot", "Puzzle", "Notebook", "Trowel", "Whisk", "Kite", "Planter", "Mug", "Robot", "Cookbook",
}
local statuses = { "pending", "paid", "shipped", "shipped", "cancelled" }
local kinds = { "view", "search", "cart", "checkout" }

for i = 1, 200 do
  local country = pick(countries, i)
  call("HSET", "customer:" .. i,
    "name", pick(names, i) .. " " .. pick(surnames, i),
    "email", "customer" .. i .. "@example.com",
    "country", country,
    "is_active", i % 9 ~= 0 and 1 or 0,
    "created_at", 1735689600 + i * 37 * 3600)
  call("SADD", "customers:by-country:" .. country, i)
end

local prices = {}
for i = 1, 60 do
  local price = (i * 731 % 9000 + 99) / 100
  local category = pick(categories, i)
  prices[i] = price
  call("HSET", "product:" .. i,
    "sku", string.format("SKU-%04d", i),
    "name", pick(sizes, i) .. " " .. pick(things, i),
    "category", category,
    "price", string.format("%.2f", price),
    "stock", i * 17 % 120,
    "attributes", cjson.encode({ weight = i * 50, tags = { "tag" .. i % 3, "tag" .. i % 5 }, fragile = i % 2 == 1 }))
  call("SADD", "products:by-category:" .. category, i)
  call("ZADD", "products:by-price", string.format("%.2f", price), i)
end

local sales = {}
for i = 1, 800 do
  local customer = i * 7 % 200 + 1
  call("HSET", "order:" .. i,
    "customer", customer,
    "status", pick(statuses, i),
    "ordered_at", 1767225600 + i * 11 * 3600)
  if i % 10 == 0 then call("HSET", "order:" .. i, "note", "Leave it at the door") end
  call("LPUSH", "customer:" .. customer .. ":orders", i)
  for n = 0, i % 3 do
    local product = (i * 13 + n * 7) % 60 + 1
    local quantity = (i + n) % 4 + 1
    call("HSET", "order:" .. i .. ":items", product, quantity)
    call("ZINCRBY", "products:by-sales", quantity, product)
    local category = pick(categories, product)
    sales[category] = (sales[category] or 0) + quantity * prices[product]
  end
end

for category, total in pairs(sales) do
  call("HSET", "sales:by-category", category, string.format("%.2f", total))
end

-- More entries than a query shows.
for i = 1, 5000 do
  local fields = { "kind", pick(kinds, i), "page", "/products/" .. i % 60 + 1, "duration", i * 97 % 3000 }
  if i % 6 ~= 0 then
    fields[#fields + 1] = "customer"
    fields[#fields + 1] = i % 200 + 1
  end
  call("XADD", "events", string.format("%d-0", (1780272000 + i * 300) * 1000), unpack(fields))
end
call("XGROUP", "CREATE", "events", "reports", "0")
call("XREADGROUP", "GROUP", "reports", "worker-1", "COUNT", 5, "STREAMS", "events", ">")

-- These are gone after a day.
for i = 1, 20 do
  local value = cjson.encode({ customer = i * 9, cart = { i, i + 1 } })
  call("SET", "session:" .. redis.sha1hex("session" .. i):sub(1, 16), value, "EX", 86400)
end

call("SET", "config:site", cjson.encode({ name = "Shop", currency = "EUR", languages = { "de", "en" } }))
call("SET", "visits:total", 128734)
for i = 1, 500 do
  call("PFADD", "visits:unique", "customer" .. i)
  if i % 3 == 0 then call("SETBIT", "visits:days", i, 1) end
end
call("GEOADD", "stores", 13.4050, 52.5200, "Berlin", 2.3522, 48.8566, "Paris", 174.7633, -36.8485, "Auckland")

-- So large that a scan does not return all of them at once.
for i = 1, 3000 do
  call("SADD", "large:set", "member" .. i)
  call("HSET", "large:hash", "field" .. i, i)
  call("RPUSH", "large:list", i)
  call("ZADD", "large:sorted-set", i / 7, "member" .. i)
end

-- One key for each value that could show in a wrong way.
local samples = {
  ["empty"] = "",
  ["largest"] = "9223372036854775806",
  ["smallest"] = "-9223372036854775807",
  ["fraction"] = "0.30000000000000004",
  ["line breaks and tabs"] = "one\ntwo\r\nthree\ttab",
  ["spaces"] = "  two before, two after  ",
  ["emoji and accents"] = "👩‍👩‍👧 🇳🇿 naïve café",
  ["right to left"] = "שלום עולם مرحبا",
  ["wide characters"] = "日本語のテキスト",
  ["markup"] = "<b>not bold</b> &amp; <script>alert(1)</script>",
  ["the word null"] = "NULL",
  ["the word OK"] = "OK",
  ["long text"] = string.rep("long text ", 2000),
  ["one long word"] = string.rep("x", 500),
  ["binary"] = "\0\1\254\255",
  ["long binary"] = string.rep("\0", 4096),
}
for name, value in pairs(samples) do
  call("SET", "sample:" .. name, value)
end
call("HSET", "sample:hash", "", "a field without a name", "\255\254", "a field that is binary", "10", "ten", "9", "nine")
call("ZADD", "sample:scores", "-inf", "smallest", "inf", "largest", 0.1, "fraction", 1e100, "large")
call("XADD", "sample:stream", "1-0", "same", "one", "same", "two", "other", "three")

-- Names that are only right in quotes, or that are not in a prefix.
local odd = { "", ":", "odd:", "odd::name", "odd:with space", 'odd:with "quotes"', "odd:it's", "odd:back\\slash" }
for _, name in ipairs(odd) do
  call("SET", name, "the name is '" .. name .. "'")
end
call("SET", "odd:größe", "groß")
call("SET", "odd:line\nbreak", "two lines")
call("SET", "odd:\172\237\0\5", "the name is binary")
