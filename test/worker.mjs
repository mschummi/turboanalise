// Teste ponta a ponta da API em Node com KV simulado
import worker from '../api/src/index.js';
const kv = new Map();
const env = {
  ACCESS_KEY: 'teste',
  REPORTS: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => kv.set(k, v), list: async () => ({ keys: [] }) },
};
const call = async (p) => { const r = await worker.fetch(new Request('https://api.local' + p, { headers: { Origin: 'https://x.github.io' } }), env); return [r.status, await r.json()]; };

console.log('sem chave ->', (await call('/api/analisar?site=espiralsenior.pt'))[0]);
console.log('url má ->', (await call('/api/analisar?site=localhost&k=teste'))[0]);
const t0 = Date.now();
const [st, d] = await call('/api/analisar?site=' + (process.argv[2] || 'espiralsenior.pt') + '&k=teste');
console.log('analisar ->', st, d.erro || '', 'id', d.id, 'nota', d.relatorio?.nota, 'psi', !!d.relatorio?.psi, (Date.now() - t0) + 'ms');
const [st2, d2] = await call('/api/relatorio?id=' + d.id);
console.log('relatorio ->', st2, d2.dominio, d2.nota);
console.log('inexistente ->', (await call('/api/relatorio?id=nada'))[0]);
if (d.relatorio) (await import('node:fs')).writeFileSync(new URL('./ultimo.json', import.meta.url), JSON.stringify(d.relatorio, null, 1));
