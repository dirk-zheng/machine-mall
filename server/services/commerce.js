const { v4: uuidv4 } = require('uuid');
const db = require('../database');
const stripe = require('./stripePayments');
const { notifyPaymentReceived } = require('./larkNotifications');

const quoteUpdates = new Map();
const successEvents = new Set(['invoice.paid', 'invoice.payment_succeeded']);

async function withQuoteUpdate(quoteId, work) {
  const previous = quoteUpdates.get(quoteId);
  const current = (previous ? previous.catch(() => {}) : Promise.resolve()).then(work);
  quoteUpdates.set(quoteId, current);
  try {
    return await current;
  } finally {
    if (quoteUpdates.get(quoteId) === current) quoteUpdates.delete(quoteId);
  }
}

async function linkPublicQuoteToAccount(reference, account) {
  const quote = db.list('quotes').find((item) => item.reference === reference && item.customer?.email?.toLowerCase() === account);
  if (!quote) return;
  await withQuoteUpdate(quote.id, async () => {
    const current = db.get('quotes', quote.id);
    if (!current || current.formalQuote) return;
    current.account = account;
    current.accountLinkedAt = new Date().toISOString();
    await db.upsert('quotes', current.id, current);
  });
}

function getQuotePayments(quote) {
  return db.list('payments')
    .filter((payment) => payment.quoteId === quote.id && (!payment.quoteVersion || payment.quoteVersion === quote.formalQuote?.version))
    .map((payment) => payment.paidAt ? { ...payment, status: 'succeeded' } : payment);
}

function getPaymentStatus(quote, payments) {
  if (!quote.acceptedAt || !quote.formalQuote) return quote.status;
  const depositPaid = payments.some((payment) => payment.type === 'deposit' && payment.status === 'succeeded');
  const balancePaid = payments.some((payment) => payment.type === 'balance' && payment.status === 'succeeded');
  const activeInvoice = (type) => payments.some((payment) => payment.type === type && payment.hostedInvoiceUrl && payment.status !== 'canceled');

  if (depositPaid && (balancePaid || quote.formalQuote.totalAmount === quote.formalQuote.depositAmount)) return 'fully_paid';
  if (depositPaid) return activeInvoice('balance') ? 'balance_due' : 'deposit_paid';
  return activeInvoice('deposit') ? 'deposit_pending' : 'accepted';
}

// Call within the quote update queue so retries share the same local payment and Stripe idempotency keys.
async function createInvoiceForQuote(quote, type, actor) {
  const formal = quote.formalQuote;
  if (!formal || !quote.acceptedAt) throw Object.assign(new Error('The customer must accept a formal quote before invoicing.'), { status: 400 });

  const payments = getQuotePayments(quote);
  let payment = payments.find((item) => item.type === type && item.status !== 'canceled');
  if (payment?.hostedInvoiceUrl || payment?.status === 'succeeded') return payment;

  const status = getPaymentStatus(quote, payments);
  if (type === 'balance' && status !== 'deposit_paid') throw Object.assign(new Error('The deposit must be paid before creating the balance invoice.'), { status: 400 });
  const amount = type === 'deposit' ? formal.depositAmount : formal.totalAmount - formal.depositAmount;
  if (!Number.isSafeInteger(amount) || amount <= 0) throw Object.assign(new Error(`No ${type} amount is due.`), { status: 400 });

  const now = new Date().toISOString();
  payment ||= {
    id: uuidv4(),
    quoteId: quote.id,
    quoteReference: quote.reference,
    quoteVersion: formal.version,
    account: quote.account || quote.customer?.email || quote.customer?.account,
    type,
    provider: 'stripe',
    amount,
    currency: formal.currency,
    createdAt: now,
    createdBy: actor,
  };
  Object.assign(payment, { status: 'creating', error: null, updatedAt: now });
  await db.upsert('payments', payment.id, payment);

  let result;
  try {
    result = await stripe.createHostedInvoice({
      quote,
      payment,
      description: `${type === 'deposit' ? 'Project deposit' : 'Final balance'} · ${quote.reference} · Quote V${formal.version}`,
      dueDays: type === 'deposit' ? formal.depositDueDays : formal.balanceDueDays,
      onInvoiceCreated: async (invoiceId, customerId) => {
        await db.upsert('payments', payment.id, { ...payment, providerInvoiceId: invoiceId, providerCustomerId: customerId });
        Object.assign(payment, { providerInvoiceId: invoiceId, providerCustomerId: customerId });
      },
    });
  } catch (error) {
    Object.assign(payment, {
      status: stripe.isConfigured() ? 'invoice_failed' : 'configuration_required',
      error: error.message,
      updatedAt: new Date().toISOString(),
    });
    await db.upsert('payments', payment.id, payment);
    throw error;
  }

  Object.assign(payment, {
    providerCustomerId: result.customerId,
    providerInvoiceId: result.invoiceId,
    hostedInvoiceUrl: result.hostedInvoiceUrl,
    invoicePdf: result.invoicePdf,
    status: 'open',
    updatedAt: new Date().toISOString(),
  });
  quote.stripeCustomerId = result.customerId;
  quote.status = getPaymentStatus(quote, [...payments.filter((item) => item.id !== payment.id), payment]);
  quote.updatedAt = payment.updatedAt;

  await db.upsertBatch([
    { name: 'payments', key: payment.id, value: payment },
    { name: 'quotes', key: quote.id, value: quote },
  ]);
  return payment;
}

async function processStripeEvent(event) {
  if (!event?.id || !event?.type) throw new Error('Invalid Stripe event');
  const invoice = event.data?.object || {};
  const paymentId = invoice.metadata?.payment_id ||
    db.list('payments').find((payment) => payment.providerInvoiceId === invoice.id)?.id;
  const payment = paymentId && db.get('payments', paymentId);
  if (!payment) return { ignored: true };

  return withQuoteUpdate(payment.quoteId, async () => {
    if (db.get('paymentEvents', event.id)) return { duplicate: true };

    const current = db.get('payments', payment.id);
    const quote = db.get('quotes', current.quoteId);
    const now = new Date().toISOString();
    const eventRecord = { id: event.id, type: event.type, paymentId: current.id, status: 'ignored', receivedAt: now };
    const matchesInvoice = current.providerInvoiceId === invoice.id && Boolean(invoice.id);
    const succeeded = successEvents.has(event.type);
    const paid = current.status === 'succeeded' || Boolean(current.paidAt);
    const voided = current.status === 'canceled';
    const successMatchesAmount = invoice.status === 'paid' && Number.isSafeInteger(invoice.amount_paid) && invoice.amount_paid >= current.amount &&
      invoice.currency === current.currency;
    const supported = succeeded || ['invoice.payment_failed', 'invoice.voided'].includes(event.type);
    if (!matchesInvoice || !supported || paid || voided || (succeeded && !successMatchesAmount)) {
      await db.upsert('paymentEvents', event.id, eventRecord);
      return { ignored: true };
    }

    if (succeeded) {
      current.status = 'succeeded';
      current.paidAt = new Date((invoice.status_transitions?.paid_at || event.created || Date.now() / 1000) * 1000).toISOString();
      current.providerPaymentIntentId = typeof invoice.payment_intent === 'string' ? invoice.payment_intent : invoice.payment_intent?.id;
    } else if (event.type === 'invoice.voided') {
      current.status = 'canceled';
    } else {
      current.status = 'failed';
      current.failedAt = now;
    }

    current.updatedAt = now;
    eventRecord.status = 'processed';
    const operations = [
      { name: 'payments', key: current.id, value: current },
      { name: 'paymentEvents', key: event.id, value: eventRecord },
    ];
    if (quote) {
      const payments = getQuotePayments(quote).map((item) => item.id === current.id ? current : item);
      quote.status = getPaymentStatus(quote, payments);
      quote.updatedAt = now;
      operations.push({ name: 'quotes', key: quote.id, value: quote });
    }
    await db.upsertBatch(operations);
    if (succeeded && quote) void notifyPaymentReceived({ quote, payment: current });
    return { processed: true, paymentId: current.id };
  });
}

module.exports = { createInvoiceForQuote, getPaymentStatus, getQuotePayments, linkPublicQuoteToAccount, processStripeEvent, withQuoteUpdate };
