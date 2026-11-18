const express = require('express');
const stripe = require('../services/stripePayments');
const { processStripeEvent } = require('../services/commerce');

const router = express.Router();

router.post('/stripe/webhook', express.raw({ type: 'application/json', limit: '1mb' }), async (req, res) => {
  try {
    const event = stripe.verifyWebhook(req.body, req.get('stripe-signature'));
    const result = await processStripeEvent(event);
    res.json({ received: true, ...result });
  } catch (error) {
    console.error(`Stripe webhook rejected: ${error.message}`);
    res.status(400).json({ received: false, message: error.message });
  }
});

module.exports = router;
