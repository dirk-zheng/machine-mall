const assert = require('node:assert/strict');
const { createHmac, randomBytes } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const test = require('node:test');
const express = require('express');

const sandbox = process.argv.includes('--stripe-sandbox');
const stripeKey = process.env.STRIPE_SECRET_KEY;
const webhookSecret = `whsec_${randomBytes(24).toString('hex')}`;
if (sandbox && !stripeKey?.startsWith('sk_test_')) {
  console.error('Stripe sandbox requires STRIPE_SECRET_KEY (sk_test_…) in the shell environment.');
  process.exit(1);
}
process.env.STRIPE_SECRET_KEY = sandbox ? stripeKey : 'sk_test_local_quote_test';
process.env.STRIPE_WEBHOOK_SECRET = webhookSecret;
process.env.JWT_SECRET = 'local-quote-tests-isolated-session-signing-key';

const tables = { users: new Map(), quotes: new Map(), payments: new Map(), paymentEvents: new Map(), supportConversations: new Map() };
const paidNotifications = [];
let failNextBatch = false;
const database = {
  get: (name, key) => structuredClone(tables[name].get(key)),
  list: (name) => Array.from(tables[name].values(), (value) => structuredClone(value)),
  upsert: (name, key, value) => tables[name].set(key, structuredClone(value)),
  upsertBatch: async (operations) => {
    if (failNextBatch) {
      failNextBatch = false;
      throw new Error('Simulated database transaction failure');
    }
    for (const { name, key, value } of operations) database.upsert(name, key, value);
  },
  recordVisitorEvent: async () => {},
};
require.cache[require.resolve('../database')] = { exports: database };
require.cache[require.resolve('../services/larkNotifications')] = { exports: {
  notifyQuoteInquiry: () => {},
  notifyPaymentReceived: ({ payment }) => paidNotifications.push(payment.id),
} };

const { generateToken } = require('../middleware/auth');
const fetchHttp = globalThis.fetch;
const invoices = new Map();
const testCards = new Map();
let failFinalize = false;

if (!sandbox) {
  globalThis.fetch = async (url, options) => {
    const { pathname } = new URL(url);
    const fields = options.body;
    if (pathname === '/v1/customers') return Response.json({ id: 'cus_local' });
    if (pathname === '/v1/invoices') {
      const paymentId = fields.get('metadata[payment_id]');
      const invoice = {
        id: `in_${paymentId}`,
        status: 'draft',
        currency: 'usd',
        lines: { data: [] },
        metadata: { payment_id: paymentId },
      };
      assert.ok(!invoices.has(invoice.id), 'a local payment must reuse its invoice after a retry');
      invoices.set(invoice.id, invoice);
      return Response.json(invoice);
    }
    const invoiceId = fields?.get('invoice') || pathname.split('/')[3];
    const invoice = invoices.get(invoiceId);
    assert.ok(invoice, `unknown fake Stripe invoice for ${pathname}`);
    if (pathname === '/v1/invoiceitems') {
      assert.equal(invoice.lines.data.length, 0);
      invoice.lines.data.push({ metadata: { payment_id: fields.get('metadata[payment_id]') } });
      invoice.total = Number(fields.get('amount'));
      return Response.json({ id: 'ii_local' });
    }
    if (pathname.endsWith('/finalize')) {
      if (failFinalize) {
        failFinalize = false;
        return Response.json({ error: { message: 'Temporary finalization failure' } }, { status: 503 });
      }
      invoice.status = 'open';
      invoice.hosted_invoice_url = `https://invoice.stripe.com/${invoice.id}`;
    }
    return Response.json(invoice);
  };
}

async function start(t) {
  const app = express();
  app.use('/api/payments', require('../routes/payments'));
  app.use(express.json());
  app.use('/api/quotes', require('../routes/quotes'));
  app.use('/api/sales', require('../routes/sales'));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const admin = generateToken({ account: 'admin@example.com', role: 'admin' });
  const tokenFor = (account, role = 'user') => generateToken({ account, role });

  const request = async (path, { method = 'GET', token, data, signature } = {}) => {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (signature) headers['Stripe-Signature'] = signature;
    const res = await fetchHttp(origin + path, {
      method, headers, body: typeof data === 'string' ? data : JSON.stringify(data),
    });
    return { status: res.status, body: await res.json() };
  };
  const quoteRequest = (path, options) => request('/api/quotes' + path, options);
  const emit = async (event, valid = true) => {
    const data = JSON.stringify(event);
    const timestamp = Math.floor(Date.now() / 1000);
    const digest = createHmac('sha256', webhookSecret).update(`${timestamp}.${data}`).digest('hex');
    return request('/api/payments/stripe/webhook', { method: 'POST', data, signature: `t=${timestamp},v1=${valid ? digest : 'bad'}` });
  };

  const setupQuote = async (account, depositAmount) => {
    const result = await quoteRequest('/public', {
      method: 'POST', data: { name: 'Sandbox buyer', company: 'Test Company', country: 'US', email: account },
    });
    assert.equal(result.status, 201);
    const id = database.list('quotes').find((quote) => quote.reference === result.body.data.reference).id;
    const formalize = await quoteRequest(`/${id}/formalize`, { method: 'POST', token: admin, data: {
      lineItems: [{ description: 'Vending machine test project', quantity: 1, unitAmount: 500 }],
      currency: 'usd', depositAmount, expiresAt: new Date(Date.now() + 86400000).toISOString(),
    } });
    assert.equal(formalize.status, 200);
    return { id, buyer: tokenFor(account), version: formalize.body.data.formalQuote.version };
  };

  return { quoteRequest, request, emit, setupQuote, admin, tokenFor };
}

function fixtureEvent(paymentId, id, type = 'invoice.paid') {
  const payment = database.get('payments', paymentId);
  return { id, type, data: { object: {
    ...invoices.get(payment.providerInvoiceId),
    status: 'paid',
    amount_paid: payment.amount,
  } } };
}

async function sandboxPayment(paymentId) {
  const payment = database.get('payments', paymentId);
  const { _internals: { stripeRequest } } = require('../services/stripePayments');
  const customer = payment.providerCustomerId;
  if (!testCards.has(customer)) {
    const setup = await stripeRequest('POST', '/setup_intents', {
      customer, payment_method: 'pm_card_visa', 'payment_method_types[0]': 'card', confirm: 'true',
    });
    assert.equal(setup.status, 'succeeded');
    testCards.set(customer, setup.payment_method);
  }
  const since = Math.floor(Date.now() / 1000) - 10;
  const paid = await stripeRequest('POST', `/invoices/${payment.providerInvoiceId}/pay`, { payment_method: testCards.get(customer) }, `sandbox-pay:${paymentId}`);
  assert.equal(paid.livemode, false);
  assert.equal(paid.status, 'paid');
  assert.equal(paid.amount_paid, payment.amount);

  const query = new URLSearchParams({ type: 'invoice.paid', 'created[gte]': String(since), limit: '100' });
  for (let attempt = 0; attempt < 20; attempt++) {
    const { data } = await stripeRequest('GET', `/events?${query}`);
    const event = data.find((item) => item.data.object.id === paid.id);
    if (event) return event;
    await wait(1000);
  }
  assert.fail('Stripe did not return the invoice.paid event within 20 seconds');
}

test(sandbox ? 'Stripe sandbox deposit, balance and delivery' : 'Quote, invoice retries, payment callbacks and delivery over HTTP', async (t) => {
  const { quoteRequest, emit, setupQuote, admin, tokenFor } = await start(t);
  const { id, buyer, version } = await setupQuote('buyer@example.com', 200);
  const accept = (quoteVersion = version) => quoteRequest(`/${id}/accept`, { method: 'POST', token: buyer, data: { version: quoteVersion, acceptedTerms: true } });
  const delivery = (stage, token = admin, fields = {}) => quoteRequest(`/${id}/delivery`, {
    method: 'PATCH', token, data: { stage, updatedAt: database.get('quotes', id).delivery?.updatedAt ?? null, ...fields },
  });
  assert.equal((await delivery('production')).status, 409);
  assert.equal((await accept(version + 1)).status, 409);

  if (!sandbox) {
    failFinalize = true;
    assert.equal((await accept()).status, 502);
    assert.equal(database.get('quotes', id).status, 'accepted');
    assert.equal(invoices.size, 1);
  }

  const [accepted, repeated] = await Promise.all([accept(), accept()]);
  assert.equal(accepted.status, 200);
  assert.equal(repeated.body.data.payment.id, accepted.body.data.payment.id);
  assert.equal(accepted.body.data.quote.status, 'deposit_pending');
  const depositId = accepted.body.data.payment.id;
  const deposit = sandbox ? await sandboxPayment(depositId) : fixtureEvent(depositId, 'evt_deposit_paid');

  if (!sandbox) {
    assert.equal((await emit(deposit, false)).status, 400);
    const failed = fixtureEvent(depositId, 'evt_first_attempt_failed', 'invoice.payment_failed');
    assert.equal((await emit(failed)).status, 200);
    assert.equal(database.get('payments', depositId).status, 'failed');
    const partial = fixtureEvent(depositId, 'evt_partial');
    partial.data.object.amount_paid = 199;
    assert.equal((await emit(partial)).body.ignored, true);
    failNextBatch = true;
    assert.equal((await emit(deposit)).status, 500);
    assert.equal(database.get('paymentEvents', deposit.id), undefined);
  }

  const callbacks = await Promise.all([emit(deposit), emit(deposit), emit({ ...deposit, id: deposit.id + '_another', type: 'invoice.payment_succeeded' })]);
  assert.ok(callbacks.every(({ status }) => status === 200));
  assert.equal(paidNotifications.filter((id) => id === depositId).length, 1);
  assert.equal(database.get('quotes', id).status, 'deposit_paid');
  assert.equal((await delivery('inspection')).status, 400);
  assert.equal((await delivery('production', buyer)).status, 403);
  assert.equal((await delivery('production')).status, 200);
  assert.equal((await delivery('production', admin, { updatedAt: null })).status, 409);
  assert.equal((await delivery('inspection')).status, 200);
  assert.equal((await delivery('ready_to_ship')).status, 200);

  const balance = await quoteRequest(`/${id}/balance-invoice`, { method: 'POST', token: admin, data: {} });
  assert.equal(balance.status, 200);
  assert.equal(balance.body.data.quote.status, 'balance_due');
  const balanceId = balance.body.data.payment.id;
  const balanceEvent = sandbox ? await sandboxPayment(balanceId) : fixtureEvent(balanceId, 'evt_balance_paid');
  assert.equal((await emit(balanceEvent)).status, 200);
  assert.equal((await emit({ ...deposit, id: deposit.id + '_late' })).body.ignored, true);
  assert.equal((await emit({ ...balanceEvent, id: balanceEvent.id + '_late_failure', type: 'invoice.payment_failed' })).body.ignored, true);
  assert.equal(database.get('quotes', id).status, 'fully_paid');
  assert.equal(paidNotifications.filter((id) => id === balanceId).length, 1);

  const shipment = { carrier: 'Test Freight', trackingNumber: 'TRACK-001', expectedDelivery: '2030-01-15', customerNote: 'The machine has shipped.' };
  assert.equal((await delivery('shipped', admin, shipment)).status, 200);
  assert.equal((await delivery('shipped', admin, shipment)).body.data.delivery.milestones.length, 4);
  assert.equal((await delivery('delivered', admin, shipment)).status, 200);
  assert.equal((await delivery('after_sales', admin, shipment)).status, 200);

  const mine = await quoteRequest('/mine', { token: buyer });
  const delivered = mine.body.data.quotes.find((quote) => quote.id === id);
  assert.equal(delivered.delivery.stage, 'after_sales');
  assert.equal(delivered.delivery.trackingNumber, shipment.trackingNumber);
  assert.equal(delivered.delivery.milestones.length, 6);
  assert.equal(delivered.status, 'fully_paid');
  const other = await quoteRequest('/mine', { token: tokenFor('other@example.com') });
  assert.deepEqual(other.body.data.quotes, []);
});

test('Voided invoice can be replaced and full deposit marks the quote paid', { skip: sandbox }, async (t) => {
  const { quoteRequest, emit, setupQuote } = await start(t);
  const { id, buyer, version } = await setupQuote('prepaid@example.com', 500);
  const accept = () => quoteRequest(`/${id}/accept`, { method: 'POST', token: buyer, data: { version, acceptedTerms: true } });
  const first = (await accept()).body.data.payment.id;
  assert.equal((await emit(fixtureEvent(first, 'evt_void', 'invoice.voided'))).status, 200);
  assert.equal(database.get('quotes', id).status, 'accepted');
  const replacement = (await accept()).body.data.payment.id;
  assert.notEqual(replacement, first);

  await emit(fixtureEvent(replacement, 'evt_full'));
  assert.equal(database.get('quotes', id).status, 'fully_paid');

  const legacyQuote = { ...database.get('quotes', id), status: 'deposit_paid' };
  const legacyPayment = { ...database.get('payments', replacement), status: 'failed' };
  database.upsert('quotes', id, legacyQuote);
  database.upsert('payments', replacement, legacyPayment);
  const mine = await quoteRequest('/mine', { token: buyer });
  assert.equal(mine.body.data.quotes[0].status, 'fully_paid');
});

test('Sales assignment, conversation handoff and private project details', { skip: sandbox }, async (t) => {
  const { request, quoteRequest, admin, tokenFor } = await start(t);
  const buyerAccount = 'project-buyer@example.com';
  const firstAccount = 'first-seller@example.com';
  const secondAccount = 'second-seller@example.com';
  for (const [account, role] of [['admin@example.com', 'admin'], [firstAccount, 'seller'], [secondAccount, 'salesperson'], [buyerAccount, 'user']]) {
    database.upsert('users', account, { account, role, name: account });
  }
  const buyer = tokenFor(buyerAccount);
  const firstSeller = tokenFor(firstAccount, 'seller');
  const secondSeller = tokenFor(secondAccount, 'salesperson');
  const sales = (path, options) => request('/api/sales' + path, options);
  const lead = await quoteRequest('/public', {
    method: 'POST', data: { name: 'Project Buyer', company: 'Test Company', country: 'US', email: buyerAccount, specifications: 'Confidential machine requirements' },
  });
  assert.equal(lead.status, 201);
  const id = database.list('quotes').find((quote) => quote.reference === lead.body.data.reference).id;
  const projectPath = `/projects/${id}`;
  const assign = (token, account) => sales(`/inquiries/${id}/assignment`, { method: 'PATCH', token, data: { account } });
  const claim = (token, quoteId = id, conversationId) => sales(`/inquiries/${quoteId}/claim`, { method: 'POST', token, data: { conversationId } });

  assert.equal((await sales('/inquiries', {})).status, 401);
  assert.equal((await sales('/inquiries', { token: buyer })).status, 403);
  const preview = (await sales('/inquiries', { token: firstSeller })).body.data.find((item) => item.id === id);
  assert.equal(preview.canClaim, true);
  assert.equal(preview.canOpen, false);
  assert.equal(preview.customer, undefined);
  assert.equal(preview.specifications, undefined);
  assert.equal((await sales(projectPath, { token: firstSeller })).status, 404);

  const race = await Promise.all([claim(firstSeller), claim(secondSeller)]);
  assert.deepEqual(race.map((response) => response.status).sort(), [200, 409]);
  const winner = race[0].status === 200 ? firstSeller : secondSeller;
  const loser = winner === firstSeller ? secondSeller : firstSeller;
  assert.equal((await sales(projectPath, { token: winner })).body.data.customer.email, buyerAccount);
  assert.equal((await sales(projectPath, { token: loser })).status, 404);
  assert.equal((await assign(winner, secondAccount)).status, 403);
  assert.equal((await assign(admin, buyerAccount)).status, 400);
  assert.equal((await assign(admin, firstAccount)).status, 200);

  const conversationId = 'support-conversation-1';
  database.upsert('supportConversations', conversationId, {
    id: conversationId, assignedAccount: firstAccount, customerAccount: buyerAccount, status: 'resolved',
  });
  assert.equal((await sales(`/inquiries?conversationId=${conversationId}`, { token: secondSeller })).status, 404);
  const related = await sales(`/inquiries?conversationId=${conversationId}`, { token: firstSeller });
  assert.equal(related.status, 200);
  assert.deepEqual(related.body.data.map((project) => project.id), [id]);
  const linked = await claim(firstSeller, id, conversationId);
  assert.equal(linked.body.data.conversationId, conversationId);

  const followUp = await sales(`${projectPath}/follow-up`, { method: 'PATCH', token: firstSeller, data: {
    version: linked.body.data.version, nextFollowUpOn: '2027-01-08', note: 'Internal negotiation notes',
  } });
  assert.equal(followUp.status, 200);
  assert.equal(followUp.body.data.followUps[0].note, 'Internal negotiation notes');
  const mine = await quoteRequest('/mine', { token: buyer });
  assert.equal(mine.body.data.quotes.find((quote) => quote.id === id).sales, undefined);

  const project = database.get('quotes', id);
  Object.assign(project, {
    formalQuote: { version: 1, totalAmount: 500, depositAmount: 500, balanceAmount: 0, currency: 'usd' },
    acceptedAt: '2026-12-01T00:00:00.000Z',
    delivery: { stage: 'shipped', trackingNumber: 'TRACK-001' },
  });
  database.upsert('quotes', id, project);
  database.upsert('payments', 'seller-view-payment', {
    id: 'seller-view-payment', quoteId: id, quoteVersion: 1, type: 'deposit', amount: 500, currency: 'usd', status: 'succeeded',
  });
  assert.equal((await assign(admin, secondAccount)).status, 200);
  assert.equal((await sales(projectPath, { token: firstSeller })).status, 404);
  const reassigned = (await sales(projectPath, { token: secondSeller })).body.data;
  assert.equal(reassigned.status, 'fully_paid');
  assert.equal(reassigned.payments[0].amount, 500);
  assert.equal(reassigned.delivery.trackingNumber, 'TRACK-001');
  assert.equal(reassigned.followUps.length, 1);
  assert.equal(reassigned.conversationId, undefined);

  database.upsert('users', secondAccount, { account: secondAccount, role: 'user' });
  assert.equal((await sales(projectPath, { token: secondSeller })).status, 403);
});
