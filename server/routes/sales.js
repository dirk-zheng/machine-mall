const express = require('express');
const { v4: uuidv4 } = require('uuid');
const db = require('../database');
const { authenticateToken, requireAdmin } = require('../middleware/auth');
const { getPaymentStatus, getQuotePayments, withQuoteUpdate } = require('../services/commerce');

const router = express.Router();
const accountKey = (value) => typeof value === 'string' ? value.trim().toLowerCase() : '';
const isSeller = (user) => ['seller', 'salesperson'].includes(user.role);
const isAdmin = (user) => user.role === 'admin';

function canViewProject(quote, user) {
  return isAdmin(user) || quote.sales?.assignedAccount === accountKey(user.account);
}

function canClaim(quote) {
  return !quote.sales?.assignedAccount && !quote.formalQuote && quote.status === 'new';
}

function getConversation(id, user) {
  if (typeof id !== 'string' || !id) return null;
  const conversation = db.get('supportConversations', id);
  if (!conversation || conversation.status === 'closed') return null;
  return isAdmin(user) || accountKey(conversation.assignedAccount) === accountKey(user.account) ? conversation : null;
}

function matchesConversation(quote, conversation) {
  const customer = accountKey(conversation.customerAccount);
  const quoteAccount = accountKey(quote.account || quote.customer?.account);
  if (customer && quoteAccount) return quoteAccount === customer;
  if (customer && accountKey(quote.customer?.email) === customer) return true;
  return Boolean(quote.visitorId) && quote.visitorId === conversation.customerVisitorId;
}

function inquirySummary(quote, user) {
  const canOpen = canViewProject(quote, user);
  return {
    id: quote.id,
    reference: quote.reference,
    source: quote.source === 'public-website' ? 'website' : 'rfq',
    company: quote.customer?.company,
    name: canOpen ? quote.customer?.name : undefined,
    product: quote.productCategory || quote.items?.[0]?.name,
    quantity: quote.estimatedQuantity,
    status: quote.acceptedAt ? getPaymentStatus(quote, getQuotePayments(quote)) : quote.status,
    createdAt: quote.createdAt,
    assignedAccount: quote.sales?.assignedAccount,
    assignedName: quote.sales?.assignedName,
    nextFollowUpOn: quote.sales?.nextFollowUpOn,
    expiresAt: quote.formalQuote?.expiresAt,
    deliveryStage: quote.delivery?.stage,
    expectedDelivery: quote.delivery?.expectedDelivery,
    canOpen,
    canClaim: isSeller(user) && canClaim(quote),
  };
}

function projectDetails(quote, user) {
  const sales = quote.sales || {};
  return {
    ...inquirySummary(quote, user),
    customer: quote.customer,
    country: quote.customer?.country,
    market: quote.market,
    specifications: quote.specifications,
    destination: quote.deliveryDestination,
    targetDelivery: quote.targetDelivery,
    customerRequirements: quote.notes,
    items: quote.items || [],
    formalQuote: quote.formalQuote,
    acceptedAt: quote.acceptedAt,
    payments: getQuotePayments(quote).map(({ id, type, status, amount, currency, paidAt }) => ({
      id, type, status, amount, currency, paidAt,
    })),
    delivery: quote.delivery,
    followUps: sales.followUps || [],
    version: sales.version || 0,
    conversationId: getConversation(sales.conversationId, user)?.id,
  };
}

function mutate(handler) {
  return (req, res, next) => withQuoteUpdate(req.params.id, async () => {
    const quote = db.get('quotes', req.params.id);
    if (!quote) return res.status(404).json({ message: 'Inquiry not found.' });
    return handler(req, res, quote);
  }).catch(next);
}

async function save(quote, changes) {
  quote.sales = { ...quote.sales, ...changes, version: (quote.sales?.version || 0) + 1, updatedAt: new Date().toISOString() };
  await db.upsert('quotes', quote.id, quote);
}

router.use(authenticateToken, (req, res, next) => {
  const canUseSales = isSeller(req.user) || isAdmin(req.user);
  const account = accountKey(req.user.account);
  const current = canUseSales && db.list('users').find((user) => accountKey(user.account) === account);
  if (!current || (isAdmin(req.user) ? !isAdmin(current) : !isSeller(current))) {
    return res.status(403).json({ message: 'Access denied. Sales staff only.' });
  }
  res.set('Cache-Control', 'no-store');
  next();
});

router.get('/inquiries', (req, res) => {
  const { conversationId } = req.query;
  const conversation = getConversation(conversationId, req.user);
  if (conversationId !== undefined && !conversation) return res.status(404).json({ message: 'Conversation not found.' });
  const quotes = db.list('quotes')
    .filter((quote) => (canViewProject(quote, req.user) || canClaim(quote)) && (!conversation || matchesConversation(quote, conversation)))
    .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))
    .map((quote) => inquirySummary(quote, req.user));
  res.json({ data: quotes });
});

router.get('/projects/:id', (req, res) => {
  const quote = db.get('quotes', req.params.id);
  if (!quote || !canViewProject(quote, req.user)) return res.status(404).json({ message: 'Project not found.' });
  res.json({ data: projectDetails(quote, req.user) });
});

router.post('/inquiries/:id/claim', mutate(async (req, res, quote) => {
  if (!isSeller(req.user)) return res.status(403).json({ message: 'Sales representatives can claim inquiries. Administrators can assign them.' });
  const alreadyAssigned = canViewProject(quote, req.user);
  if (!alreadyAssigned && !canClaim(quote)) {
    return res.status(409).json({ message: 'This inquiry is no longer available to claim.' });
  }

  const { conversationId } = req.body;
  const conversation = getConversation(conversationId, req.user);
  if (conversationId !== undefined && (!conversation || !matchesConversation(quote, conversation))) {
    return res.status(404).json({ message: 'No matching conversation is available to link.' });
  }

  const changes = alreadyAssigned ? {} : {
    assignedAccount: accountKey(req.user.account),
    assignedName: req.user.name || req.user.account,
    assignedBy: req.user.account,
    assignedAt: new Date().toISOString(),
  };
  if (conversation && quote.sales?.conversationId !== conversation.id) changes.conversationId = conversation.id;
  if (Object.keys(changes).length) await save(quote, changes);
  res.json({ data: projectDetails(quote, req.user) });
}));

router.patch('/inquiries/:id/assignment', requireAdmin, mutate(async (req, res, quote) => {
  const account = accountKey(req.body.account);
  const seller = account && db.list('users').find((user) => accountKey(user.account) === account && isSeller(user));
  if (!seller) return res.status(400).json({ message: 'Select an existing sales representative.' });
  if (quote.sales?.assignedAccount !== account) {
    await save(quote, {
      assignedAccount: account,
      assignedName: seller.name || seller.account,
      assignedBy: req.user.account,
      assignedAt: new Date().toISOString(),
    });
  }
  res.json({ data: inquirySummary(quote, req.user) });
}));

router.patch('/projects/:id/follow-up', mutate(async (req, res, quote) => {
  if (!canViewProject(quote, req.user)) return res.status(404).json({ message: 'Project not found.' });
  const { version, nextFollowUpOn, note } = req.body;
  if (version !== (quote.sales?.version || 0)) return res.status(409).json({ message: 'This project changed. Refresh it before saving.' });
  if (typeof nextFollowUpOn !== 'string') return res.status(400).json({ message: 'Enter a valid follow-up date.' });
  if (nextFollowUpOn) {
    const date = new Date(nextFollowUpOn);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextFollowUpOn) ||
        Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== nextFollowUpOn) {
      return res.status(400).json({ message: 'Enter a valid follow-up date.' });
    }
  }
  if (typeof note !== 'string' || note.trim().length > 2000) {
    return res.status(400).json({ message: 'Keep the follow-up note under 2,000 characters.' });
  }

  const followUps = quote.sales?.followUps || [];
  if (note.trim()) followUps.unshift({
    id: uuidv4(), note: note.trim(), createdAt: new Date().toISOString(), createdBy: req.user.name || req.user.account,
  });
  if (note.trim() || nextFollowUpOn !== (quote.sales?.nextFollowUpOn || '')) {
    await save(quote, { followUps, nextFollowUpOn });
  }
  res.json({ data: projectDetails(quote, req.user) });
}));

module.exports = router;
