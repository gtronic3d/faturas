// Envio de extrações (.xlsx / .zip) por e-mail através de relay HTTPS configurado pelo utilizador.

const EMAIL_RX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmail(email) {
  return typeof email === 'string' && EMAIL_RX.test(email.trim());
}

export function validateEndpoint(url) {
  if (typeof url !== 'string' || !url.trim()) return false;
  try {
    const u = new URL(url.trim());
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
  } catch {
    return false;
  }
}

export function validateEmailConfig(cfg) {
  const errors = [];
  if (!cfg || !validateEmail(cfg.to)) errors.push('Indique um endereço de e-mail por defeito válido.');
  if (!cfg || !validateEndpoint(cfg.endpoint)) errors.push('Indique um URL HTTPS válido para o relay de envio.');
  return { ok: errors.length === 0, errors };
}

export function bytesToBase64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    bin += String.fromCharCode(...u8.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function formatRecordsSummary(records) {
  const count = records.length;
  const dateStamp = new Date().toISOString().slice(0, 10);
  const subject = count === 1
    ? `Extração de 1 fatura (${dateStamp})`
    : `Extração de ${count} faturas (${dateStamp})`;
  const lines = records.map((r, idx) => {
    const f = r.fields || {};
    const parts = [
      `${idx + 1}. ${f.supplierName || 'Fornecedor por confirmar'}`,
      f.invoiceNumber ? `N.º ${f.invoiceNumber}` : null,
      f.issueDate || null,
      typeof f.total === 'number' ? `${f.total.toFixed(2).replace('.', ',')} ${f.currency || 'EUR'}` : null,
    ].filter(Boolean);
    return parts.join(' - ');
  });
  const text = [
    `Segue em anexo a extração de ${count} fatura(s).`,
    '',
    ...lines,
  ].join('\n');
  return { subject, text };
}

export function buildEmailPayload(records, attachmentBytes, filename, cfg) {
  const check = validateEmailConfig(cfg);
  if (!check.ok) throw new Error(check.errors.join(' '));
  if (!records?.length) throw new Error('Selecione pelo menos uma fatura.');
  const { subject, text } = formatRecordsSummary(records);
  return {
    to: cfg.to.trim(),
    subject,
    text,
    filename,
    contentBase64: bytesToBase64(attachmentBytes),
  };
}

export async function sendEmailExport(payload, cfg, fetchImpl = globalThis.fetch) {
  const check = validateEmailConfig(cfg);
  if (!check.ok) throw new Error(check.errors.join(' '));
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Sem ligação à Internet. Ligue-se para enviar por e-mail.');
  }
  const headers = { 'Content-Type': 'application/json' };
  if (cfg.accessCode?.trim()) headers['X-Access-Code'] = cfg.accessCode.trim();

  const res = await fetchImpl(cfg.endpoint.trim(), {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  const raw = await res.text();
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }

  if (!res.ok) {
    const msg = data?.error || data?.message || `Erro HTTP ${res.status} ao enviar e-mail.`;
    throw new Error(msg);
  }
  return data || { ok: true };
}
