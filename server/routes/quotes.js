const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { notifyQuoteInquiry } = require('../services/larkNotifications');
const db = require('../database');
const { authenticateToken, requireAdmin } = require('../middleware/auth');
const { createInvoiceForQuote, getPaymentStatus, getQuotePayments, withQuoteUpdate } = require('../services/commerce');
const stripe = require('../services/stripePayments');

const router = express.Router();
const recentSubmissions = new Map();
const deliveryStages = ['production', 'inspection', 'ready_to_ship', 'shipped', 'delivered', 'after_sales'];

function updateQuote(handler) {
  return (req, res, next) => withQuoteUpdate(req.params.id, () => handler(req, res)).catch(next);
}

//清理并限制公开询价字段的文本长度
function clean(value, max = 500) {
  return String(value || '').trim().slice(0, max);
}

//接收无需登录的公开询价并持久化保存
router.post('/public', async (req, res) => {
  try {
    if (req.body.website) return res.status(200).json({ code: 200, data: { reference: 'RECEIVED' } });

    const name = clean(req.body.name, 100);
    const company = clean(req.body.company, 150);
    const country = clean(req.body.country, 100);
    const email = clean(req.body.email, 200).toLowerCase();
    if (!name || !company || !country || !email) return res.status(400).json({ code: 400, message: 'Name, company, country and email are required.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ code: 400, message: 'Enter a valid business email.' });

    const clientKey = `${req.ip}:${email}`;
    const lastSubmission = recentSubmissions.get(clientKey) || 0;
    if (Date.now() - lastSubmission < 60_000) return res.status(429).json({ code: 429, message: 'Please wait before sending another inquiry.' });

    const quantity = req.body.estimatedQuantity ? Number(req.body.estimatedQuantity) : null;
    if (quantity !== null && (!Number.isInteger(quantity) || quantity < 1)) return res.status(400).json({ code: 400, message: 'Estimated quantity must be a positive whole number.' });
    const now = new Date();
    const visitorId = clean(req.get('x-visitor-id'), 80);
    const reference = `WEB-${now.toISOString().slice(0, 10).replace(/-/g, '')}-${uuidv4().slice(0, 6).toUpperCase()}`;
    const quote = {
      id: uuidv4(), reference, status: 'new', source: 'public-website', visitorId,
      customer: { name, company, country, email, whatsapp: clean(req.body.whatsapp, 100) },
      buyerProfile: {
        businessType: clean(req.body.businessType, 100),
        salesChannels: clean(req.body.salesChannels, 300),
        websiteUrl: clean(req.body.websiteUrl, 300),
        targetRetailPrice: clean(req.body.targetRetailPrice, 100),
        annualVolume: clean(req.body.annualVolume, 100),
      },
      productCategory: clean(req.body.productCategory, 80),
      targetCustomerProfile: clean(req.body.targetCustomerProfile),
      specifications: clean(req.body.specifications),
      estimatedQuantity: quantity,
      deliveryDestination: clean(req.body.deliveryDestination, 150), targetDelivery: clean(req.body.targetDelivery, 150), notes: clean(req.body.message, 2000),
      items: [], createdAt: now.toISOString(),
    };
    await db.upsert('quotes', quote.id, quote);
    await db.recordVisitorEvent({
      eventType: 'quote.public_submitted', entityType: 'quote', entityId: quote.id,
      visitorId: req.get('x-visitor-id'),
      ip: req.ip, userAgent: req.get('user-agent'), data: { reference, source: quote.source }
    });
    recentSubmissions.set(clientKey, Date.now());
    void notifyQuoteInquiry(quote);
    res.status(201).json({ code: 201, data: { reference, message: 'Inquiry received.' } });
  } catch (error) {
    console.error('Public quote error:', error);
    res.status(500).json({ code: 500, message: 'Unable to save the inquiry.' });
  }
});

function normalizedAccount(value) {
  return String(value || '').trim().toLowerCase();
}

function customerOwnsQuote(quote, user) {
  const account = normalizedAccount(user?.account);
  if (quote.formalQuote && quote.account) return account === normalizedAccount(quote.account);
  return Boolean(account) && [quote.account, quote.customer?.email, quote.customer?.account]
    .some((value) => normalizedAccount(value) === account);
}

function publicPayment(payment) {
  if (!payment) return null;
  return {
    id: payment.id,
    type: payment.type,
    amount: payment.amount,
    currency: payment.currency,
    status: payment.status,
    hostedInvoiceUrl: payment.hostedInvoiceUrl,
    invoicePdf: payment.invoicePdf,
    paidAt: payment.paidAt,
    error: payment.status === 'configuration_required' ? payment.error : undefined,
  };
}

function withPayments(quote) {
  const payments = getQuotePayments(quote);
  return { ...quote, status: getPaymentStatus(quote, payments), payments: payments.map(publicPayment) };
}

function withCustomerPayments({ sales, ...quote }) {
  return withPayments(quote);
}

router.get('/mine', authenticateToken, (req, res) => {
  const quotes = db.list('quotes')
    .filter((quote) => customerOwnsQuote(quote, req.user))
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))
    .map(withCustomerPayments);
  res.json({ code: 200, data: { quotes, stripe: stripe.configuration() } });
});

router.get('/admin', authenticateToken, requireAdmin, (req, res) => {
  const quotes = db.list('quotes')
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))
    .map(withPayments);
  res.json({ code: 200, data: { quotes, stripe: stripe.configuration() } });
});

router.get('/admin/payments', authenticateToken, requireAdmin, (req, res) => {
  const payments = db.list('payments')
    .map((payment) => payment.paidAt ? { ...payment, status: 'succeeded' } : payment)
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
  res.json({ code: 200, data: { payments, stripe: stripe.configuration() } });
});

router.post('/:id/formalize', authenticateToken, requireAdmin, updateQuote(async (req, res) => {
  try {
    const quote = db.get('quotes', req.params.id);
    if (!quote) return res.status(404).json({ code: 404, message: 'Inquiry not found.' });
    if (quote.acceptedAt) return res.status(409).json({ code: 409, message: 'An accepted quote cannot be revised. Create a new inquiry for a revised commercial offer.' });

    const currency = clean(req.body.currency || 'usd', 3).toLowerCase();
    if (!/^[a-z]{3}$/.test(currency)) return res.status(400).json({ code: 400, message: 'Enter a valid three-letter currency.' });
    const lineItems = Array.isArray(req.body.lineItems) ? req.body.lineItems.map((item) => ({
      description: clean(item.description, 300),
      quantity: Number(item.quantity),
      unitAmount: Number(item.unitAmount),
    })) : [];
    if (!lineItems.length || lineItems.some((item) => !item.description || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || !Number.isSafeInteger(item.unitAmount) || item.unitAmount < 0)) {
      return res.status(400).json({ code: 400, message: 'Each quote line requires a description, positive quantity and non-negative unit amount.' });
    }
    const totalAmount = lineItems.reduce((sum, item) => sum + item.quantity * item.unitAmount, 0);
    const depositAmount = Number(req.body.depositAmount);
    if (!Number.isSafeInteger(totalAmount) || !Number.isSafeInteger(depositAmount) || depositAmount < 1 || depositAmount > totalAmount) {
      return res.status(400).json({ code: 400, message: 'Deposit amount must be a positive amount no greater than the quote total.' });
    }
    const expiresInput = String(req.body.expiresAt || '');
    const expiresAt = new Date(/^\d{4}-\d{2}-\d{2}$/.test(expiresInput) ? `${expiresInput}T23:59:59.999Z` : expiresInput);
    if (Number.isNaN(expiresAt.getTime()) || expiresAt <= new Date()) return res.status(400).json({ code: 400, message: 'Quote expiration must be a future date.' });
    const customerAccount = normalizedAccount(req.body.customerAccount || quote.account || quote.customer?.email || quote.customer?.account);
    if (!customerAccount.includes('@')) return res.status(400).json({ code: 400, message: 'A customer email account is required.' });

    const now = new Date().toISOString();
    const versions = Array.isArray(quote.formalVersions) ? quote.formalVersions : [];
    const formalQuote = {
      version: versions.length + 1,
      currency,
      lineItems,
      totalAmount,
      depositAmount,
      balanceAmount: totalAmount - depositAmount,
      depositDueDays: Math.max(1, Math.min(90, Number(req.body.depositDueDays) || 7)),
      balanceDueDays: Math.max(1, Math.min(90, Number(req.body.balanceDueDays) || 7)),
      expiresAt: expiresAt.toISOString(),
      terms: clean(req.body.terms, 4000),
      issuedAt: now,
      issuedBy: req.user.account,
    };
    quote.account = customerAccount;
    quote.customer = { ...quote.customer, email: quote.customer?.email || customerAccount, account: customerAccount };
    quote.formalVersions = [...versions, formalQuote];
    quote.formalQuote = formalQuote;
    quote.status = 'sent';
    quote.updatedAt = now;
    await db.upsert('quotes', quote.id, quote);
    res.json({ code: 200, data: withPayments(quote) });
  } catch (error) {
    console.error('Formal quote error:', error);
    res.status(500).json({ code: 500, message: 'Unable to create the formal quote.' });
  }
}));

router.post('/:id/accept', authenticateToken, updateQuote(async (req, res) => {
  try {
    const quote = db.get('quotes', req.params.id);
    if (!quote) return res.status(404).json({ code: 404, message: 'Quote not found.' });
    if (!customerOwnsQuote(quote, req.user)) return res.status(403).json({ code: 403, message: 'This quote belongs to another account.' });
    if (!quote.formalQuote) return res.status(400).json({ code: 400, message: 'This inquiry does not have a formal quote yet.' });
    if (!quote.acceptedAt) {
      if (new Date(quote.formalQuote.expiresAt) <= new Date()) return res.status(409).json({ code: 409, message: 'This quote has expired. Ask the sales team for a revised quote.' });
      if (req.body.acceptedTerms !== true) return res.status(400).json({ code: 400, message: 'You must accept the quote and payment terms.' });
      if (req.body.version !== quote.formalQuote.version) return res.status(409).json({ code: 409, message: 'The quote changed. Refresh and review the current version before accepting.' });
      quote.acceptedAt = new Date().toISOString();
      quote.acceptedBy = req.user.account;
      quote.acceptedVersion = quote.formalQuote.version;
      quote.status = 'accepted';
      quote.updatedAt = quote.acceptedAt;
      await db.upsert('quotes', quote.id, quote);
    }
    let payment;
    try {
      payment = await createInvoiceForQuote(quote, 'deposit', req.user.account);
    } catch (error) {
      if (error.status === 503) {
        return res.status(503).json({ code: 503, message: error.message, data: withCustomerPayments(db.get('quotes', quote.id)) });
      }
      throw error;
    }
    res.json({ code: 200, data: { quote: withCustomerPayments(db.get('quotes', quote.id)), payment: publicPayment(payment) } });
  } catch (error) {
    console.error('Quote acceptance error:', error);
    res.status(error.status || 500).json({ code: error.status || 500, message: error.message || 'Unable to accept the quote.' });
  }
}));

router.post('/:id/balance-invoice', authenticateToken, requireAdmin, updateQuote(async (req, res) => {
  try {
    const quote = db.get('quotes', req.params.id);
    if (!quote) return res.status(404).json({ code: 404, message: 'Quote not found.' });
    const payment = await createInvoiceForQuote(quote, 'balance', req.user.account);
    res.json({ code: 200, data: { quote: withPayments(db.get('quotes', quote.id)), payment: publicPayment(payment) } });
  } catch (error) {
    console.error('Balance invoice error:', error);
    res.status(error.status || 500).json({ code: error.status || 500, message: error.message || 'Unable to create the balance invoice.' });
  }
}));

router.patch('/:id/delivery', authenticateToken, requireAdmin, updateQuote(async (req, res) => {
  const quote = db.get('quotes', req.params.id);
  if (!quote) return res.status(404).json({ code: 404, message: 'Inquiry not found.' });

  const status = getPaymentStatus(quote, getQuotePayments(quote));
  if (!['deposit_paid', 'balance_due', 'fully_paid'].includes(status)) {
    return res.status(409).json({ code: 409, message: 'Delivery updates can begin after the deposit is paid.' });
  }

  const previous = quote.delivery;
  const { stage } = req.body;
  if (req.body.updatedAt !== (previous?.updatedAt ?? null)) {
    return res.status(409).json({ code: 409, message: 'Delivery details changed. Refresh the quote before updating them.' });
  }
  const currentIndex = deliveryStages.indexOf(previous?.stage);
  const nextIndex = deliveryStages.indexOf(stage);
  if (nextIndex < 0 || nextIndex < currentIndex || nextIndex > currentIndex + 1) {
    return res.status(400).json({ code: 400, message: 'Select the current or next delivery stage.' });
  }
  const expectedDelivery = String(req.body.expectedDelivery ?? '').trim();
  if (expectedDelivery) {
    const date = new Date(expectedDelivery);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expectedDelivery) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== expectedDelivery) {
      return res.status(400).json({ code: 400, message: 'Enter a valid estimated delivery date.' });
    }
  }

  const now = new Date().toISOString();
  const milestones = [...(previous?.milestones || [])];
  if (stage !== previous?.stage) milestones.push({ stage, reachedAt: now });
  quote.delivery = {
    stage,
    milestones,
    expectedDelivery,
    carrier: clean(req.body.carrier, 100),
    trackingNumber: clean(req.body.trackingNumber, 100),
    customerNote: clean(req.body.customerNote, 1000),
    updatedAt: now,
  };
  quote.updatedAt = now;
  await db.upsert('quotes', quote.id, quote);
  res.json({ code: 200, data: withPayments(quote) });
}));

module.exports = router;
