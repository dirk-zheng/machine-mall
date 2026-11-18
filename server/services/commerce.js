const { v4: uuidv4 } = require('uuid');
const db = require('../database');
const stripe = require('./stripePayments');
const { notifyPaymentReceived } = require('./larkNotifications');

function findPaymentForQuote(quoteId, type) {
  return db.list('payments').find((payment) => payment.quoteId === quoteId && payment.type === type && payment.status !== 'canceled');
}

async function createInvoiceForQuote(quote, type, actor = 'system') {
  const formal = quote.formalQuote;
  if (!formal || quote.status === 'new') throw Object.assign(new Error('A formal quote is required before creating an invoice.'), { status: 400 });
  if (type === 'deposit' && !quote.acceptedAt) throw Object.assign(new Error('The customer must accept the quote before the deposit invoice is created.'), { status: 400 });
  if (type === 'balance' && quote.status !== 'deposit_paid') throw Object.assign(new Error('The deposit must be paid before creating the balance invoice.'), { status: 400 });

  const amount = type === 'deposit' ? formal.depositAmount : formal.totalAmount - formal.depositAmount;
  if (!Number.isInteger(amount) || amount <= 0) throw Object.assign(new Error(`No ${type} amount is due.`), { status: 400 });
  let payment = findPaymentForQuote(quote.id, type);
  if (payment?.hostedInvoiceUrl) return payment;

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
    status: 'creating',
    createdAt: now,
    createdBy: actor,
  };
  payment.status = 'creating';
  payment.error = null;
  payment.updatedAt = now;
  await db.upsert('payments', payment.id, payment);

  try {
    const result = await stripe.createHostedInvoice({
      quote,
      payment,
      description: `${type === 'deposit' ? 'Project deposit' : 'Final balance'} · ${quote.reference} · Quote V${formal.version}`,
      dueDays: type === 'deposit' ? formal.depositDueDays : formal.balanceDueDays,
    });
    Object.assign(payment, {
      providerCustomerId: result.customerId,
      providerInvoiceId: result.invoiceId,
      hostedInvoiceUrl: result.hostedInvoiceUrl,
      invoicePdf: result.invoicePdf,
      status: 'open',
      updatedAt: new Date().toISOString(),
    });
    quote.stripeCustomerId = result.customerId;
    quote.status = type === 'deposit' ? 'deposit_pending' : 'balance_due';
    quote.updatedAt = payment.updatedAt;
    await db.upsertBatch([
      { name: 'payments', key: payment.id, value: payment },
      { name: 'quotes', key: quote.id, value: quote },
    ]);
    return payment;
  } catch (error) {
    payment.status = stripe.isConfigured() ? 'invoice_failed' : 'configuration_required';
    payment.error = error.message;
    payment.updatedAt = new Date().toISOString();
    await db.upsert('payments', payment.id, payment);
    throw error;
  }
}

async function processStripeEvent(event) {
  if (!event?.id || !event?.type) throw new Error('Invalid Stripe event');
  if (db.get('paymentEvents', event.id)) return { duplicate: true };
  const object = event.data?.object || {};
  const paymentId = object.metadata?.payment_id;
  const payment = paymentId
    ? db.get('payments', paymentId)
    : db.list('payments').find((item) => item.providerInvoiceId === object.id);
  const receivedAt = new Date().toISOString();

  if (!payment) {
    await db.upsert('paymentEvents', event.id, { id: event.id, type: event.type, status: 'ignored', receivedAt });
    return { ignored: true };
  }

  const quote = db.get('quotes', payment.quoteId);
  if (['invoice.paid', 'invoice.payment_succeeded'].includes(event.type)) {
    payment.status = 'succeeded';
    payment.paidAt = new Date((object.status_transitions?.paid_at || event.created || Date.now() / 1000) * 1000).toISOString();
    payment.providerPaymentIntentId = typeof object.payment_intent === 'string' ? object.payment_intent : object.payment_intent?.id;
    if (quote) {
      quote.status = payment.type === 'deposit' ? 'deposit_paid' : 'fully_paid';
      quote.updatedAt = receivedAt;
    }
  } else if (event.type === 'invoice.payment_failed') {
    payment.status = 'failed';
    payment.failedAt = receivedAt;
  } else if (event.type === 'invoice.voided') {
    payment.status = 'canceled';
  } else {
    await db.upsert('paymentEvents', event.id, { id: event.id, type: event.type, paymentId: payment.id, status: 'ignored', receivedAt });
    return { ignored: true };
  }

  payment.updatedAt = receivedAt;
  const operations = [
    { name: 'payments', key: payment.id, value: payment },
    { name: 'paymentEvents', key: event.id, value: { id: event.id, type: event.type, paymentId: payment.id, status: 'processed', receivedAt } },
  ];
  if (quote) operations.push({ name: 'quotes', key: quote.id, value: quote });
  await db.upsertBatch(operations);
  if (payment.status === 'succeeded' && quote) void notifyPaymentReceived({ quote, payment });
  return { processed: true, paymentId: payment.id };
}

module.exports = { createInvoiceForQuote, processStripeEvent, findPaymentForQuote };
