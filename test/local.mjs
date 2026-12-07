// Uso: node test/local.mjs ficheiro.html url [psi.json]
import { readFileSync } from 'node:fs';
import { analisar, extrairPSI } from '../api/src/analyze.js';
const [, , file, url, psiFile] = process.argv;
const html = readFileSync(file, 'utf8');
const psi = psiFile ? extrairPSI(JSON.parse(readFileSync(psiFile, 'utf8'))) : null;
const r = analisar({ url, urlFinal: url, estado: 200, html, tempoResposta: 1130, robotsOk: true, robotsTxt: 'User-agent: *\nDisallow: /wp-admin/\n', llmsOk: false, sitemapOk: true, psi });
console.log('NOTA', r.nota, '|', r.veredicto);
for (const [k, c] of Object.entries(r.categorias)) console.log(' ', c.nome.padEnd(26), c.nota);
for (const c of r.checks) console.log(c.estado.padEnd(7), c.cat.padEnd(12), c.titulo, '::', c.texto);
console.log('PRIORIDADES', r.prioridades, 'TEC', r.tecnologia);
