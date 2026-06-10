// Fixed-capacity object pool. Zero allocation after construction.
// Iterate: const a = pool.items; for (let i = 0; i < a.length; i++) { const o = a[i]; if (!o.active) continue; ... }
// Releasing during iteration is safe.

export function makePool(cap, factory) {
  const items = new Array(cap);
  const free = new Array(cap);
  for (let i = 0; i < cap; i++) {
    const o = factory();
    o.active = false;
    o._i = i;
    items[i] = o;
    free[i] = cap - 1 - i;
  }
  const pool = {
    items,
    cap,
    count: 0,
    _top: cap,
    // Returns a recycled object with active=true, or null when full. Caller must reset ALL fields it uses.
    spawn() {
      if (pool._top === 0) return null;
      const o = items[free[--pool._top]];
      o.active = true;
      pool.count++;
      return o;
    },
    release(o) {
      if (!o.active) return;
      o.active = false;
      free[pool._top++] = o._i;
      pool.count--;
    },
    clear() {
      for (let i = 0; i < cap; i++) {
        items[i].active = false;
        free[i] = cap - 1 - i;
      }
      pool._top = cap;
      pool.count = 0;
    },
  };
  return pool;
}
