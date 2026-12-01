import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateEmail,
  validateEndpoint,
  validateEmailConfig,
  bytesToBase64,
  buildEmailPayload,
  sendEmailExport,
} from '../../js/lib/email.js';

test('Validação de e-mail e endpoint do relay', () => {
  assert.equal(validateEmail('contabilidade@empresa.pt'), true);
  assert.equal(validateEmail('invalido'), false);
  assert.equal(validateEmail(''), false);

  assert.equal(validateEndpoint('https://faturas.conta.workers.dev'), true);
  assert.equal(validateEndpoint('http://127.0.0.1:8787'), true);
  assert.equal(validateEndpoint('http://exemplo.pt/send'), false);
  assert.equal(validateEndpoint('nao-e-url'), false);

  assert.equal(validateEmailConfig({ to: 'a@b.pt', endpoint: 'https://x.workers.dev' }).ok, true);
  assert.equal(validateEmailConfig({ to: '', endpoint: '' }).ok, false);
});

test('bytesToBase64 e buildEmailPayload constroem anexo e resumo sem inventar dados', () => {
  const bytes = new Uint8Array([80, 75, 3, 4]);
  assert.equal(bytesToBase64(bytes), 'UEsDBA==');

  const recs = [
    { id: '1', fields: { supplierName: 'Fornecedor Teste', invoiceNumber: 'FT 1', issueDate: '2026-11-30', total: 123.45, currency: 'EUR' } },
    { id: '2', fields: {} },
  ];
  const cfg = { to: 'contab@teste.pt', endpoint: 'https://relay.workers.dev', accessCode: 'segredo' };
  const payload = buildEmailPayload(recs, bytes, 'faturas.xlsx', cfg);

  assert.equal(payload.to, 'contab@teste.pt');
  assert.equal(payload.filename, 'faturas.xlsx');
  assert.equal(payload.contentBase64, 'UEsDBA==');
  assert.match(payload.subject, /2 faturas/);
  assert.match(payload.text, /Fornecedor Teste - N\.º FT 1 - 2026-11-30 - 123,45 EUR/);
  assert.match(payload.text, /2\. Fornecedor por confirmar/);
});

test('sendEmailExport envia POST com X-Access-Code e trata erros HTTP', async () => {
  const cfg = { to: 'a@b.pt', endpoint: 'https://relay.workers.dev', accessCode: 'cod123' };
  const payload = { to: 'a@b.pt', subject: 'Teste', text: 'Corpo', filename: 'a.xlsx', contentBase64: 'QQ==' };

  let captured = null;
  const okFetch = async (url, init) => {
    captured = { url, init };
    return new Response(JSON.stringify({ ok: true, id: 'msg-1' }), { status: 200 });
  };

  const res = await sendEmailExport(payload, cfg, okFetch);
  assert.equal(res.ok, true);
  assert.equal(captured.url, 'https://relay.workers.dev');
  assert.equal(captured.init.method, 'POST');
  assert.equal(captured.init.headers['X-Access-Code'], 'cod123');

  const failFetch = async () => new Response(JSON.stringify({ error: 'Código de acesso inválido.' }), { status: 401 });
  await assert.rejects(() => sendEmailExport(payload, cfg, failFetch), /Código de acesso inválido/);

  await assert.rejects(() => sendEmailExport(payload, { to: '', endpoint: '' }, okFetch), /e-mail por defeito/);
});
