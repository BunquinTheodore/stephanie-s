import { initialState, reduce } from '../../src/ordering/reducer.js';
import { getCatalog } from '../../src/ordering/catalog.js';

export const T0 = Date.UTC(2026, 10, 23, 4, 0, 0); // 12:00 in Manila

export function makeEnv(start = T0) {
  let now = start;
  let n = 0;
  return {
    get now() {
      return now;
    },
    advance(ms) {
      now += ms;
    },
    env() {
      return { now, newId: (p = 'x') => `${p}${++n}` };
    },
  };
}

export function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    Object.values(o).forEach(deepFreeze);
  }
  return o;
}

export function firstItems(count = 2) {
  return getCatalog().items.slice(0, count);
}

/** Run an action against a frozen state, returning { state, result }. */
export function run(state, action, clock) {
  return reduce(deepFreeze(state), action, clock.env());
}

export function fresh() {
  return deepFreeze(initialState());
}
