/**
 * Breaks the import cycles between object classes that reference each other.
 *
 * `is_solid` has to ask whether a platform, fall_floor or fake_wall is in the
 * way, so `GameObject` needs those constructors - but they extend it.
 * Likewise `break_fall_floor` looks for a spring above it while `spring`
 * looks for a fall_floor below it. Importing directly would evaluate a
 * subclass module before its base class exists.
 *
 * `src/game/objects/index.ts` fills these in once at module load. Only the
 * type is imported here, and type imports are erased.
 */

import type { ObjectCtor } from './object.ts';

export const typeRegistry: {
  platform: ObjectCtor | null;
  fallFloor: ObjectCtor | null;
  fakeWall: ObjectCtor | null;
  spring: ObjectCtor | null;
} = {
  platform: null,
  fallFloor: null,
  fakeWall: null,
  spring: null,
};
