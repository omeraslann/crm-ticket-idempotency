import { startDemo } from './server.mjs';

for (const key of [null, 'delivery-1']) {
  const app = await startDemo({ dropFirstResponse: true });
  try {
    const headers = { 'X-Client': 'shop' };
    if (key) headers['Idempotency-Key'] = key;
    const send = () => fetch(app.url, {
      method: 'POST', headers, body: 'Delivery delayed', signal: AbortSignal.timeout(5000)
    });
    try {
      await send();
      throw new Error('Expected a lost response');
    } catch (error) {
      if (error.cause?.code !== 'UND_ERR_SOCKET' || app.count() !== 1) throw error;
    }
    const retry = await send();
    const { id } = await retry.json();
    console.log(key ? 'Same key' : 'No key', { status: retry.status, id, tickets: app.count() });
  } finally {
    await app.close();
  }
}
