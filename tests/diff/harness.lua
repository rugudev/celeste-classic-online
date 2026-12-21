-- The test harness around the original cart on z8lua. Our own code (MIT).
--
-- oracle.ts builds one program: zepto8's bios.p8 functions, `__case` and the
-- map, this file, the cart exactly as written, then `__run()`. z8lua gives
-- PICO-8 syntax and maths; bios.p8 and z8host give rnd, srand, all, foreach,
-- add, del and count. This file stands in for the rest of the emulator that
-- the cart touches, which is input, the map, sound and the camera, and it
-- reads the cart's state out after every tick. Drawing does nothing.

__out = print

-- input: the mask the driver sets before each tick
__buttons = 0
function btn(i)
 return band(shr(__buttons, i), 1) == 1
end

-- the map, from public/assets (the cart never calls mset)
function mget(x, y)
 x, y = flr(x), flr(y)
 if (x < 0 or y < 0 or x >= __map_w or y >= __map_h) return 0
 return __map_tiles[y * __map_w + x + 1]
end
function fget(n, f)
 local bits = __map_flags[n + 1] or 0
 if (f == nil) return bits
 return band(shr(bits, f), 1) == 1
end

-- sound: logged and compared with the port's AudioSink
__audio = {}
function sfx(n) add(__audio, "sfx " .. tostr(n)) end
function music(n, fade, mask)
 add(__audio, "music " .. tostr(n) .. " " .. tostr(fade or 0) .. " " .. tostr(mask or 0))
end

-- the camera: the port keeps the shake offset as state
__cam_x, __cam_y = 0, 0
function camera(x, y) __cam_x, __cam_y = x or 0, y or 0 end

-- drawing: nothing to draw
function cls() end
function pal() end
function spr() end
function sspr() end
function map() end
function rect() end
function rectfill() end
function circ() end
function circfill() end
function line() end
function pset() end
function print() end

-- reading the state out ---------------------------------------------------
-- One line per value: path, kind and value, tab-separated. Numbers are
-- their exact 16.16 bits, as tostr(v, true) writes them: 0x0000.a666.

local function fmt(v)
 local t = type(v)
 if (t == "number") return "x", tostr(v, true)
 if (t == "boolean") return "b", v and "1" or "0"
 if (t == "string") return "s", v
 if (t == "nil") return "z", ""
 return nil
end

local type_names
local function type_name(ty)
 if not type_names then
  type_names = {}
  for name in all({
   "player", "player_spawn", "spring", "balloon", "fall_floor", "smoke",
   "fruit", "fly_fruit", "lifeup", "fake_wall", "key", "chest", "platform",
   "message", "big_chest", "orb", "flag", "room_title",
  }) do
   type_names[_ENV[name]] = name
  end
 end
 return type_names[ty] or "?"
end

local function object_index(o)
 for i = 1, #objects do
  if (objects[i] == o) return i
 end
 return 0
end

local function sorted_keys(t)
 local keys = {}
 for k in pairs(t) do keys[#keys + 1] = k end
 table.sort(keys, function(a, b) return tostring(a) < tostring(b) end)
 return keys
end

local function walk(out, path, v, depth)
 local kind, s = fmt(v)
 if kind then
  out[#out + 1] = path .. "\t" .. kind .. "\t" .. s
  return
 end
 if (type(v) != "table" or depth > 6) return
 if v.type != nil then
  -- another game object: record which one, do not descend
  out[#out + 1] = path .. "\tr\t" .. object_index(v)
  return
 end
 for k in all(sorted_keys(v)) do
  local child = v[k]
  if type(child) != "function" then
   local p = type(k) == "number" and (path .. "[" .. tostr(k) .. "]") or (path .. "." .. k)
   walk(out, p, child, depth + 1)
  end
 end
end

local globals = {
 "room", "freeze", "shake", "will_restart", "delay_restart", "got_fruit",
 "has_dashed", "sfx_timer", "has_key", "pause_player", "flash_bg",
 "music_timer", "frames", "seconds", "minutes", "deaths", "max_djump",
 "start_game", "start_game_flash", "new_bg", "clouds", "particles",
 "dead_particles",
}

local function dump(tick)
 local out = { "@tick\t" .. tostr(tick) }
 for a in all(__audio) do out[#out + 1] = "@audio\t" .. a end
 __audio = {}
 for name in all(globals) do walk(out, name, _ENV[name], 0) end
 out[#out + 1] = "cam.x\tx\t" .. tostr(__cam_x, true)
 out[#out + 1] = "cam.y\tx\t" .. tostr(__cam_y, true)
 for i = 1, #objects do
  local o = objects[i]
  local base = "objects[" .. tostr(i) .. "]"
  out[#out + 1] = base .. ".type\ts\t" .. type_name(o.type)
  for k in all(sorted_keys(o)) do
   local v = o[k]
   -- type is written above; __ fields are the driver's (see set_fields)
   if (k != "type" and sub(k, 1, 2) != "__" and type(v) != "function") walk(out, base .. "." .. k, v, 1)
  end
 end
 __out(table.concat(out, "\n"))
end

-- the driver --------------------------------------------------------------

local function set_fields(tick)
 for f in all(__case.fields[tick] or {}) do
  objects[f[1]][f[2]] = f[3]
 end
end

-- A TAS chest seed (tests/diff/tas.ts): on the chest's last frame, rnd
-- returns seed+1 plus 0x0.0001, as in Celia's vanilla_seeds.lua.
local function seed_chests()
 local update = chest.update
 chest.update = function(this)
  if (this.__tas_seed == nil or this.timer > 1) return update(this)
  local real = rnd
  rnd = function() return this.__tas_seed + 1 + 0x0.0001 end
  update(this)
  rnd = real
 end
end

function __run()
 seed_chests()
 _init()
 if __case.level then
  -- The port starts seconds and minutes at 0; the cart only sets them in
  -- begin_game, and draw_time would fault on nil.
  seconds = 0
  minutes = 0
  max_djump = __case.max_djump
  load_room(__case.level % 8, flr(__case.level / 8))
 end
 set_fields(0)
 dump(0)
 for tick = 1, #__case.inputs do
  __buttons = __case.inputs[tick]
  _update()
  _draw()
  set_fields(tick)
  dump(tick)
 end
end
