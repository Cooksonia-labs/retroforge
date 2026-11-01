/*
 * rf_prelude.h -- forced to the top of every C file in this template.
 *
 * The Makefile passes `-include source/rf_prelude.h`, so this is read before
 * the first line of every translation unit, and it exists to settle one
 * ordering question for good.
 *
 * ---------------------------------------------------------------------------
 * WHY: SGDK STANDS ASIDE FOR <stdint.h>, BUT ONLY IF IT GOES FIRST.
 *
 * SGDK's types.h has its own 8/16/32-bit typedefs and then aliases the C
 * standard names onto them -- but only if the real header has not been seen:
 *
 *     #if !defined(uint8_t) && !defined(__int8_t_defined)
 *     #define uint8_t     u8
 *     #define int8_t      s8
 *     #endif
 *
 * That accommodation works in one direction. Include <stdint.h> BEFORE
 * <genesis.h> and SGDK skips its aliases. Include it AFTER and the macro is
 * already in place, so newlib's `typedef __int8_t int8_t;` expands to
 * `typedef __int8_t s8;` and the compiler reports `conflicting types for 's8'`
 * in a header that neither file mentions.
 *
 * This template includes it after, unavoidably: pad.h and draw.h use uint32_t
 * and uint16_t because they are ALSO compiled on the host by the root
 * Makefile's tdgen_ test group, where SGDK does not exist and u32 would not
 * resolve. So config.h pulls <stdint.h> in, and every .c that includes both
 * config.h and <genesis.h> had an include order it could get wrong. Two of
 * them did, in the first build that got far enough to find out.
 *
 * Forcing it to the top of the unit removes the ordering question instead of
 * documenting it in six files and hoping.
 *
 * ---------------------------------------------------------------------------
 * AND WHY THE GUARD, WHICH IS THE WHOLE REASON THIS IS A FILE AND NOT A FLAG.
 *
 * The first attempt was `-include stdint.h` in EXTRA_FLAGS. It broke the
 * build somewhere else entirely:
 *
 *     /usr/m68k-elf/include/stdint.h:51: Error: Unknown operator --
 *         statement `typedef int int_fast8_t' ignored
 *
 * because makefile.gen assembles SGDK's boot code with
 * `-x assembler-with-cpp` and the SAME flags, so thirty C typedefs were fed
 * to the assembler. EXTRA_FLAGS reaches CFLAGS and AFLAGS both and there is
 * no hook that separates them.
 *
 * `__ASSEMBLER__` is defined by the driver for exactly that mode, so the
 * guard below is what lets one flag serve both: the C compiler reads the
 * header, the assembler reads an empty file.
 *
 * ---------------------------------------------------------------------------
 * AND SGDK'S types.h, FOR A SECOND COLLISION IN THE OTHER DIRECTION.
 *
 * SGDK ships a <string.h> of its own and $GDK/inc is on the include path, so
 * an angle-bracket #include <string.h> anywhere in this build finds SGDK's
 * rather than newlib's -- the system directories come last. SGDK's is written
 * to be read after genesis.h and declares its functions in u16 and s16:
 *
 *     /sgdk/inc/string.h:49: error: unknown type name 'u16'
 *
 * which is what the SHARED, console-free templates/common/hiscore.c hit,
 * because line 4 of it is `#include <string.h>` and it has never heard of
 * SGDK. Shared code cannot be asked to include a console's SDK first, so the
 * typedefs are put in front of it here instead.
 *
 * <stdint.h> stays FIRST: that order is the whole point above.
 *
 * ---------------------------------------------------------------------------
 * AND WHY THESE ARE TYPED OUT RATHER THAN `#include <types.h>`.
 *
 * Including SGDK's types.h here was the obvious fix and it does not work,
 * because that header carries more than scalars:
 *
 *     /sgdk/inc/types.h:302   typedef struct { s16 x; s16 y; u16 ray; } Circle;
 *     templates/common/collide.h:39  typedef struct { float x, y, r; } Circle;
 *
 * Two different Circles, both load-bearing, neither one's to rename -- the
 * shared one is compiled on six consoles and the SDK's is the SDK's. So
 * SGDK's types.h and the shared game headers CANNOT share a translation unit,
 * on this console and no other, and the arrangement that follows from it is
 * the one this template has: the SDK is confined to the console layer --
 * gfx.c, draw.c, text.c, pad.c, rom_head.c -- and main.c, which is the rules,
 * includes no SDK header at all. gfx.h exposes the one thing it would have
 * reached for.
 *
 * What is left here is the scalar half, which collides with nothing. It is
 * SELF-CHECKING and so does not break CLAUDE.md's rule about transcribing an
 * SDK from memory: every file in the console layer includes <genesis.h> too,
 * so types.h redeclares all ten -- and C allows a repeated typedef only when
 * it names the SAME type. A wrong width here is a compile error naming the
 * typedef, which is exactly how the `conflicting types for 's8'` above was
 * found in the first place.
 * ---------------------------------------------------------------------------
 */

#ifndef RF_PRELUDE_H
#define RF_PRELUDE_H

#ifndef __ASSEMBLER__
#include <stdint.h>

/*
 * ---------------------------------------------------------------------------
 * AND bool, WHICH THE TWO LIBRARIES DEFINE IN INCOMPATIBLE WAYS.
 *
 * <stdbool.h> makes `bool` a MACRO for _Bool. SGDK's types.h:113 makes it a
 * TYPEDEF for u8, and unlike its false/true it is not guarded:
 *
 *     typedef u8 bool;      ->  typedef u8 _Bool;
 *     /sgdk/inc/types.h:114: error: two or more data types in declaration
 *
 * Both are needed in this template. pad.h's Controls struct reports its flags
 * as bool and is compiled on the host, where SGDK does not exist; pad.c and
 * gfx.c include that header AND <genesis.h>.
 *
 * So the macro is replaced by the typedef, once, here. <stdbool.h> is
 * included first so its include guard is set and a later include is a no-op;
 * the three macros are undefined; and `bool` is declared exactly as SGDK
 * declares it, which makes types.h's line a legal repeated typedef instead of
 * a conflict. SGDK's own false/true are `#ifndef`-guarded, so the two below
 * are what the build uses.
 * ---------------------------------------------------------------------------
 */
#include <stdbool.h>
#undef bool
#undef true
#undef false
typedef unsigned char bool;
#define true 1
#define false 0

typedef char s8;
typedef short s16;
typedef long s32;
typedef unsigned char u8;
typedef unsigned short u16;
typedef unsigned long u32;

/* SGDK's fixed-point scalars, which its <string.h> declares functions in. */
typedef s16 fix16;
typedef s32 fix32;
typedef s16 fastfix16;
typedef s32 fastfix32;

/*
 * ---------------------------------------------------------------------------
 * THE THREE C-LIBRARY FUNCTIONS SGDK DOES NOT HAVE.
 *
 * SGDK's <string.h> is the one on the include path, so it is the one the
 * SHARED game code gets -- and it is a Mega Drive string library, not a C
 * one. Measured with nm over libmd.a, it defines memcpy, sprintf, strcmp,
 * strlen and vsprintf, and declares strnlen and the fixed-point formatters.
 *
 * templates/common/hiscore.c calls snprintf and strncmp. templates-genesis's
 * own text.c calls vsnprintf. None of the three is declared by SGDK's header
 * or defined in its library, so each was an implicit declaration followed by
 * an undefined reference -- and the shared half cannot be asked to stop using
 * them, because it compiles on five other consoles where the C library is
 * simply present.
 *
 * Declared here, DEFINED IN source/rf_format.c. Linking newlib's libc for
 * them was tried first -- it is one overridable variable away -- and it fails
 * with ten undefined references of newlib's own, for sbrk, write, _exit and
 * seven more, because its snprintf arrives through the reentrant stdio layer
 * and wants a heap and a file system. That file carries the measurement and
 * the formatter.
 *
 * __SIZE_TYPE__ rather than size_t, and not for portability: these three are
 * GCC builtins, so a declaration that disagrees about the length parameter
 * raises -Wbuiltin-declaration-mismatch. Using the compiler's own size type
 * makes the declaration exact, so the warning the Makefile suppresses for
 * SGDK's headers is not also hiding something here.
 * ---------------------------------------------------------------------------
 */
int strncmp(const char *a, const char *b, __SIZE_TYPE__ n);
int snprintf(char *buf, __SIZE_TYPE__ size, const char *fmt, ...);
int vsnprintf(char *buf, __SIZE_TYPE__ size, const char *fmt,
              __builtin_va_list ap);
#endif

#endif /* RF_PRELUDE_H */
