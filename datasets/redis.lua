-- What only Redis has. This runs after valkey.lua, which has all the rest.
for i = 1, 60 do
  local product = redis.call("HGETALL", "product:" .. i)
  local document = {}
  for n = 1, #product, 2 do document[product[n]] = product[n + 1] end
  document.attributes = cjson.decode(document.attributes)
  redis.call("JSON.SET", "document:" .. i, "$", cjson.encode(document))
  redis.call("VADD", "products:similar", "VALUES", 3, i % 3, i % 5, i % 7 + 1, "product:" .. i)
  redis.call("BF.ADD", "products:seen", i)
end

for i = 0, 364 do
  redis.call("TS.ADD", "sales:daily", (1767225600 + i * 86400) * 1000, 100 + i * 37 % 90)
end
