const crypto = require('crypto');

const STRIPE_API_BASE = 'https://api.stripe.com/v1';

function secretKey() {
  return String(process.env.STRIPE_SECRET_KEY || '').trim();
}

function webhookSecret() {
  return String(process.env.STRIPE_WEBHOOK_SECRET || '').trim();
}

function isConfigured() {
  return secretKey().startsWith('sk_');
}

function configuration() {
  return {
    configured: isConfigured(),
    webhookConfigured: webhookSecret().startsWith('whsec_'),
    currency: String(process.env.STRIPE_CURRENCY || 'usd').toLowerCase(),
  };
}

async function stripeRequest(method, path, fields = {}, idempotencyKey = '') {
  if (!isConfigured()) throw Object.assign(new Error('Stripe is not configured. Add STRIPE_SECRET_KEY to the server environment.'), { status: 503 });
  const body = new URLSearchParams();
  Object.entries(fields).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') body.append(key, String(value));
  });
  const headers = { Authorization: `Bearer ${secretKey()}` };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  if (method !== 'GET') headers['Content-Type'] = 'application/x-www-form-urlencoded';
  const response = await fetch(`${STRIPE_API_BASE}${path}`, {
    method,
    headers,
    body: method === 'GET' ? undefined : body,
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error?.message || `Stripe request failed with HTTP ${response.status}`);
    error.status = response.status >= 400 && response.status < 500 ? 400 : 502;
    error.stripeCode = result.error?.code;
    throw error;
  }
  return result;
}

async function ensureCustomer(quote) {
  if (quote.stripeCustomerId) return quote.stripeCustomerId;
  const email = String(quote.account || quote.customer?.email || quote.customer?.account || '').trim().toLowerCase();
  if (!email.includes('@')) throw Object.assign(new Error('A valid customer email is required before creating an invoice.'), { status: 400 });
  const customer = await stripeRequest('POST', '/customers', {
    email,
    name: quote.customer?.name || email,
    'metadata[quote_id]': quote.id,
    'metadata[quote_reference]': quote.reference,
  }, `customer:${quote.id}`);
  return customer.id;
}

async function createHostedInvoice({ quote, payment, description, dueDays = 7, onInvoiceCreated }) {
  const customerId = payment.providerCustomerId || await ensureCustomer(quote);
  let invoice;
  if (payment.providerInvoiceId) {
    invoice = await stripeRequest('GET', `/invoices/${payment.providerInvoiceId}`);
  } else {
    invoice = await stripeRequest('POST', '/invoices', {
      customer: customerId,
      collection_method: 'send_invoice',
      days_until_due: Math.max(1, Math.min(90, Number(dueDays) || 7)),
      auto_advance: 'false',
      'payment_settings[payment_method_types][0]': 'card',
      'payment_settings[payment_method_types][1]': payment.currency === 'usd' ? 'us_bank_account' : undefined,
      'metadata[quote_id]': quote.id,
      'metadata[quote_reference]': quote.reference,
      'metadata[payment_id]': payment.id,
      'metadata[payment_type]': payment.type,
      description,
      footer: 'Payment is subject to the accepted Vendora quotation and terms.',
    }, `invoice:${payment.id}`);
    await onInvoiceCreated(invoice.id, customerId);
  }

  if (invoice.status === 'draft') {
    const hasItem = invoice.lines?.data.some((line) => line.metadata?.payment_id === payment.id);
    if (!hasItem) {
      await stripeRequest('POST', '/invoiceitems', {
        customer: customerId,
        invoice: invoice.id,
        currency: payment.currency,
        amount: payment.amount,
        description,
        'metadata[quote_id]': quote.id,
        'metadata[payment_id]': payment.id,
      }, `invoice-item:${payment.id}`);
    }
    invoice = await stripeRequest('POST', `/invoices/${invoice.id}/finalize`, { auto_advance: 'false' }, `finalize:${payment.id}`);
  }
  if (invoice.status === 'open') {
    invoice = await stripeRequest('POST', `/invoices/${invoice.id}/send`, {}, `send:${payment.id}`);
  }
  if (!['open', 'paid'].includes(invoice.status) || !invoice.hosted_invoice_url) {
    throw Object.assign(new Error('Stripe did not return a payable invoice.'), { status: 502 });
  }
  return {
    customerId,
    invoiceId: invoice.id,
    hostedInvoiceUrl: invoice.hosted_invoice_url,
    invoicePdf: invoice.invoice_pdf,
  };
}

function verifyWebhook(rawBody, signatureHeader, toleranceSeconds = 300) {
  const secret = webhookSecret();
  if (!secret) throw new Error('STRIPE_WEBHOOK_SECRET is not configured');
  const parts = String(signatureHeader || '').split(',').map((part) => part.split('='));
  const timestamp = parts.find(([key]) => key === 't')?.[1];
  const signatures = parts.filter(([key]) => key === 'v1').map(([, value]) => value);
  if (!/^\d+$/.test(timestamp || '') || !signatures.length) throw new Error('Invalid Stripe-Signature header');
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > toleranceSeconds) throw new Error('Webhook timestamp is outside the allowed tolerance');
  const payload = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex');
  const valid = signatures.some((signature) => {
    const left = Buffer.from(signature, 'hex');
    const right = Buffer.from(expected, 'hex');
    return left.length === right.length && crypto.timingSafeEqual(left, right);
  });
  if (!valid) throw new Error('Webhook signature verification failed');
  return JSON.parse(payload);
}

module.exports = { configuration, isConfigured, ensureCustomer, createHostedInvoice, verifyWebhook, _internals: { stripeRequest } };
