import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:http';
import { once } from 'node:events';

export async function startDemo({ dropFirstResponse = false } = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE tickets (
      id INTEGER PRIMARY KEY,
      client TEXT NOT NULL,
      request_key TEXT,
      subject TEXT NOT NULL,
      UNIQUE (client, request_key)
    )
  `);
  // A missing key becomes NULL, so the unprotected baseline allows repeats.
  const insert = db.prepare(`
    INSERT INTO tickets (client, request_key, subject) VALUES (?, ?, ?)
    ON CONFLICT (client, request_key) DO NOTHING RETURNING id
  `);
  const lookup = db.prepare(
    'SELECT id, subject FROM tickets WHERE client = ? AND request_key = ?'
  );
  const count = db.prepare('SELECT COUNT(*) AS n FROM tickets');

  const server = createServer(async (req, res) => {
    function reply(status, data) {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    }
    if (req.url !== '/tickets') return reply(404, { error: 'Unknown path' });
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return reply(405, { error: 'Use POST' });
    }
    const client = req.headers['x-client'];
    const key = req.headers['idempotency-key'] ?? null;
    if (!client || key === '') return reply(400, { error: 'Invalid client or key' });

    try {
      req.setEncoding('utf8');
      let subject = '';
      for await (const chunk of req) {
        subject += chunk;
        if (subject.length > 1024) return reply(413, { error: 'Subject too long' });
      }
      if (!subject.trim()) return reply(400, { error: 'Missing subject' });

      const created = insert.get(client, key, subject);
      if (created) {
        // Simulate a transport failure only after SQLite has committed.
        if (dropFirstResponse) {
          dropFirstResponse = false;
          return res.destroy();
        }
        return reply(201, created);
      }
      const existing = lookup.get(client, key);
      if (existing.subject !== subject) return reply(409, { error: 'Key conflict' });
      return reply(200, { id: existing.id });
    } catch {
      if (!res.destroyed) reply(500, { error: 'Request failed' });
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: 'http://127.0.0.1:' + server.address().port + '/tickets',
    count: () => count.get().n,
    async close() {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
      db.close();
    }
  };
}
