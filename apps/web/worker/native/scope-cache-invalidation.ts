// Leaf registry (imports nothing) that lets the store announce source/pack
// writes to the scope-sources cache without an import cycle: model.ts
// registers its clear function here, store.ts calls invalidateScopeSources()
// after a successful source or pack mutation. In-memory and per-isolate,
// exactly like the cache it guards.
const listeners = new Set<() => void>();
export function onScopeSourcesInvalidated(listener: () => void): void { listeners.add(listener); }
export function invalidateScopeSources(): void { for (const listener of listeners) listener(); }
