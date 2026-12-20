-- The PICO-8 API, as far as celeste.p8 uses it, for running the cart on
-- stock Lua 5.4 as a test oracle. Our own code (MIT).
--
-- Written from the PICO-8 manual, not from src/engine/p8math.ts, so the
-- differential tests check p8math.ts too. Numbers are doubles, as in the
-- port; PICO-8's 16.16 fixed point is deliberately not modelled.
--
-- The host (tests/diff/oracle.ts) provides, before this file runs:
--   __rnd(x), __srand(x)   the same seeded Rng the port's World uses
--   __host_sin(r)          the host's Math.sin, so both sides share one libm
--   __host_cos(r)          the host's Math.cos

local floor = math.floor
local tau = math.pi * 2

-- input: a bitmask the host sets before each tick -------------------------
__buttons = 0
function btn(i)
	return (__buttons >> i) & 1 == 1
end

-- maths -------------------------------------------------------------------
function flr(x) return floor(x) end
function abs(x) return x < 0 and -x or x end
-- PICO-8's min and max default their second argument to 0.
function min(a, b) b = b or 0 return a < b and a or b end
function max(a, b) b = b or 0 return a > b and a or b end
function mid(a, b, c)
	-- the median of three
	return max(min(a, b), min(max(a, b), c))
end
-- sgn(0) is 1 in PICO-8.
function sgn(x) return x < 0 and -1 or 1 end
-- Angles are in turns, and sin is inverted for screen space.
function sin(a) return -__host_sin(a * tau) end
function cos(a) return __host_cos(a * tau) end
function rnd(x) return __rnd(x or 1) end
function srand(x) __srand(x) end
function sub(s, i, j) return string.sub(s, i, j) end

-- tables ------------------------------------------------------------------
-- After zepto8's bios.p8 (github.com/samhocevar/zepto8, src/pico8/bios.p8),
-- which reproduces PICO-8's own: `all` re-reads the length every step, so
-- items added during a loop are visited, and it stays on the same index
-- when the current item was deleted, so deleting it skips nothing.
function count(c)
	local n = 0
	for i = 1, #c do if c[i] ~= nil then n = n + 1 end end
	return n
end

function add(c, x)
	c[#c + 1] = x
	return x
end

function del(c, v)
	local n = #c
	for i = 1, n do
		if c[i] == v then
			for j = i, n do c[j] = c[j + 1] end
			return v
		end
	end
end

function all(c)
	if c == nil or #c == 0 then return function() end end
	local i, prev = 1, nil
	return function()
		if c[i] == prev then i = i + 1 end
		while i <= #c and c[i] == nil do i = i + 1 end
		prev = c[i]
		return prev
	end
end

function foreach(c, f)
	for v in all(c) do f(v) end
end

-- audio: logged, so the host can compare it with the port's AudioSink ----
__audio = {}
function sfx(n) __audio[#__audio + 1] = "sfx " .. n end
function music(n, fade, mask)
	__audio[#__audio + 1] = "music " .. n .. " " .. (fade or 0) .. " " .. (mask or 0)
end

-- the camera: recorded, because the port keeps the shake offset as state --
__cam_x, __cam_y = 0, 0
function camera(x, y) __cam_x, __cam_y = x or 0, y or 0 end

-- drawing: nothing to draw ------------------------------------------------
local function nop() end
cls, pal, spr, sspr, map, rect, rectfill, circ, circfill, line, print, pset =
	nop, nop, nop, nop, nop, nop, nop, nop, nop, nop, nop, nop

-- reading state out -------------------------------------------------------
-- One line per value: `path<TAB>kind<TAB>value`. Numbers use %.17g, which
-- round-trips a double exactly.

local function fmt(v)
	local t = type(v)
	if t == "number" then return "n", string.format("%.17g", v) end
	if t == "boolean" then return "b", v and "1" or "0" end
	if t == "string" then return "s", v end
	if t == "nil" then return "z", "" end
	return nil
end

local type_names
local function type_name(ty)
	if not type_names then
		type_names = {}
		for _, name in ipairs({
			"player", "player_spawn", "spring", "balloon", "fall_floor", "smoke",
			"fruit", "fly_fruit", "lifeup", "fake_wall", "key", "chest", "platform",
			"message", "big_chest", "orb", "flag", "room_title",
		}) do
			type_names[_G[name]] = name
		end
	end
	return type_names[ty] or "?"
end

local function object_index(o)
	for i = 1, #objects do if objects[i] == o then return i end end
	return 0
end

local function walk(out, path, v, depth)
	local kind, s = fmt(v)
	if kind then
		out[#out + 1] = path .. "\t" .. kind .. "\t" .. s
		return
	end
	if type(v) ~= "table" or depth > 6 then return end
	if v.type ~= nil and v ~= _G then
		-- another game object: record which one, do not descend
		out[#out + 1] = path .. "\tr\t" .. object_index(v)
		return
	end
	local keys = {}
	for k in pairs(v) do keys[#keys + 1] = k end
	table.sort(keys, function(a, b) return tostring(a) < tostring(b) end)
	for _, k in ipairs(keys) do
		local child = v[k]
		if type(child) ~= "function" then
			local p = type(k) == "number" and (path .. "[" .. k .. "]") or (path .. "." .. k)
			walk(out, p, child, depth + 1)
		end
	end
end

local GLOBALS = {
	"room", "freeze", "shake", "will_restart", "delay_restart", "got_fruit",
	"has_dashed", "sfx_timer", "has_key", "pause_player", "flash_bg",
	"music_timer", "frames", "seconds", "minutes", "deaths", "max_djump",
	"start_game", "start_game_flash", "new_bg", "clouds", "particles",
	"dead_particles",
}

function __dump()
	local out = {}
	for _, name in ipairs(GLOBALS) do walk(out, name, _G[name], 0) end
	out[#out + 1] = "cam.x\tn\t" .. string.format("%.17g", __cam_x)
	out[#out + 1] = "cam.y\tn\t" .. string.format("%.17g", __cam_y)
	for i, o in ipairs(objects) do
		local base = "objects[" .. i .. "]"
		out[#out + 1] = base .. ".type\ts\t" .. type_name(o.type)
		local keys = {}
		for k in pairs(o) do keys[#keys + 1] = k end
		table.sort(keys)
		for _, k in ipairs(keys) do
			local v = o[k]
			if k ~= "type" and type(v) ~= "function" then walk(out, base .. "." .. k, v, 1) end
		end
	end
	return table.concat(out, "\n")
end

function __take_audio()
	local s = table.concat(__audio, "\n")
	__audio = {}
	return s
end

function __tick(buttons)
	__buttons = buttons
	_update()
	_draw()
end
