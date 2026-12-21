// The differential tests' oracle host. Our own code (MIT).
//
// Runs a Lua file on z8lua (github.com/samhocevar/z8lua), the Lua fork at the
// heart of the zepto8 PICO-8 emulator: PICO-8 syntax, 16.16 fixed-point
// numbers and PICO-8's maths library. PICO-8 functions written in Lua come
// from zepto8's own bios.p8 (see oracle.ts). This file adds the two that
// zepto8 writes in C++ and the cart needs, `__rnd` (behind bios.p8's `rnd`)
// and `srand`, after zepto8's src/pico8/vm.cpp (WTFPL).
//
// Built by `npm run build-oracle`. Usage: z8host <file.lua>

#include <cstdint>
#include <cstdio>

#include "fix32.h"
#include "lauxlib.h"
#include "lua.h"
#include "lualib.h"

using z8::fix32;

static uint32_t prng_a = 0;
static uint32_t prng_b = 0;

// port of: vm::update_prng
static void update_prng()
{
    prng_a = ((prng_a >> 16) | (prng_a << 16)) + prng_b;
    prng_b += prng_a;
}

// port of: vm::api_private_rnd
static int api_rnd(lua_State *L)
{
    bool const has_range = !lua_isnoneornil(L, 1);
    fix32 const range = has_range ? lua_tonumber(L, 1) : fix32::frombits(0x10000);
    if (has_range && range.bits() == 0)
    {
        lua_pushnumber(L, fix32(0));
        return 1;
    }
    update_prng();
    uint32_t const r = uint32_t(range.bits());
    lua_pushnumber(L, fix32::frombits(int32_t(r > 0 ? prng_a % r : 0)));
    return 1;
}

// port of: vm::api_srand
static int api_srand(lua_State *L)
{
    // PICO-8 removes the seed's MSB
    int32_t const seed = lua_tonumber(L, 1).bits() & 0x7fffffff;
    prng_b = seed ? uint32_t(seed) : 0xdeadbeef;
    prng_a = prng_b ^ 0xbead29ba;
    for (int i = 0; i < 32; ++i)
        update_prng();
    return 0;
}

int main(int argc, char **argv)
{
    if (argc != 2)
    {
        fprintf(stderr, "usage: %s <file.lua>\n", argv[0]);
        return 2;
    }
    lua_State *L = luaL_newstate();
    luaL_openlibs(L);
    lua_register(L, "__rnd", api_rnd);
    lua_register(L, "srand", api_srand);
    if (luaL_dofile(L, argv[1]) != LUA_OK)
    {
        fprintf(stderr, "%s\n", lua_tostring(L, -1));
        lua_close(L);
        return 1;
    }
    lua_close(L);
    return 0;
}
