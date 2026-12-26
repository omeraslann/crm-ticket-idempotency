# CRM ticket idempotency

A support portal sends a ticket. SQLite commits the row, then the connection
drops before the portal receives a response. What happens when it retries?

| Retry after a lost response | HTTP status | Total tickets |
| --- | --- | --- |
| No key | 201 Created | 2 |
| Original client and key | 200 OK | 1 |

## Run locally

Use Node.js 24 (tested with 24.24.0). Everything uses built-in modules,
including node:sqlite. No install, credentials or CRM account required.
Run these commands from the directory containing this README.

```sh
node demo.mjs
node --test
```

The demo starts a temporary loopback server for each case, prints the retry
result and exits. Each case starts with an empty database.

```text
No key { status: 201, id: 2, tickets: 2 }
Same key { status: 200, id: 1, tickets: 1 }
```

## Review the experiment

1. [demo.mjs](demo.mjs) sends the same subject twice. The first request
   loses its response after the write. The client verifies that a row exists
   before retrying.
2. [server.mjs](server.mjs) stores the operation key on the ticket itself.
   A unique constraint on (client, request_key) resolves duplicates at insert
   time. An omitted key maps to SQL NULL, allowing duplicate rows for comparison.
3. [server.test.mjs](server.test.mjs) starts a fresh server per test. The
   burst test submits 100 requests concurrently and checks for one 201,
   99 replay responses, one shared ID and exactly one database row.

## Request contract

```http
POST /tickets HTTP/1.1
Host: localhost
X-Client: shop
Idempotency-Key: delivery-1
Content-Type: text/plain

Delivery delayed
```

Use one key per intended operation and keep it across retries. A second
genuine issue can have exactly the same subject and a fresh key.

| Input | Result |
| --- | --- |
| New client/key pair or omitted key | 201 with a new JSON id |
| Same client, key and exact subject | 200 with the original JSON id |
| Same client and key, changed subject | 409, original ticket preserved |
| Missing client, empty key or blank subject | 400 |
| Subject over 1024 UTF-16 code units | 413 |
| Unknown path or unsupported method on /tickets | 404 or 405 |

## Scope

This local teaching example uses synthetic data. X-Client is a test label.
A deployed service would derive client identity from authenticated context.
The subject is the entire payload and is compared as decoded text.

One Node process executes synchronous SQLite writes sequentially. Parallel
HTTP requests exercise the retry contract in that setting. The database
disappears at shutdown. The experiment covers neither restart recovery nor
multiple workers, external notifications or a live Siebel integration.

A useful follow-up is to keep the database on disk, restart the server after
the first write and check whether the retry still returns the original ID.
