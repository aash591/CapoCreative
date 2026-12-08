export function createMemorySessionStore() {
  const sessions = new Map();
  return {
    async create(id, expires) {
      for (const [key, expiry] of sessions) if (expiry <= Date.now()) sessions.delete(key);
      sessions.set(id, expires);
    },
    async has(id, expires) { return sessions.get(id) === expires && expires > Date.now(); },
    async revoke(id) { sessions.delete(id); },
  };
}

const localSessionStore = createMemorySessionStore();

export function sessionStoreFor(env, local) {
  if (local) return localSessionStore;
  if (!env.ADMIN_SESSIONS) return null;
  if (!env.ADMIN_SESSIONS.prepare) throw Object.assign(new Error('Admin session storage is misconfigured.'), { status: 503 });
  // Queries without D1 read-replication sessions use the primary, so a logout
  // cannot be followed by an authentication read from a stale replica.
  const database = env.ADMIN_SESSIONS;
  const query = async operation => {
    try { return await operation(); }
    catch { throw Object.assign(new Error('Admin session storage is unavailable. Please try again.'), { status: 503 }); }
  };
  return {
    create: (id, expires) => query(async () => {
      await database.prepare('DELETE FROM admin_sessions WHERE expires <= ?').bind(Date.now()).run();
      await database.prepare('INSERT INTO admin_sessions (id, expires) VALUES (?, ?)').bind(id, expires).run();
    }),
    has: (id, expires) => query(async () => Boolean(await database.prepare('SELECT id FROM admin_sessions WHERE id = ? AND expires = ? AND expires > ?').bind(id, expires, Date.now()).first())),
    revoke: id => query(() => database.prepare('DELETE FROM admin_sessions WHERE id = ?').bind(id).run()),
  };
}
