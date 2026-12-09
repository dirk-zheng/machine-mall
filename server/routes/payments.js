const express = require('express');
const stripe = require('../services/stripePayments');
const { processStripeEvent } = require('../services/commerce');

const router = express.Router();

router.post('/stripe/webhook', express.raw({ type: 'application/json', limit: '1mb' }), async (req, res) => {
  let event;
  try {
    event = stripe.verifyWebhook(req.body, req.get('stripe-signature'));
  } catch (error) {
    return res.status(400).json({ received: false, message: 'Invalid Stripe webhook.' });
  }
  try {
    const result = await processStripeEvent(event);
    res.json({ received: true, ...result });
  } catch (error) {
    console.error(`Stripe webhook processing failed: ${error.message}`);
    res.status(500).json({ received: false, message: 'Unable to process Stripe webhook.' });
  }
});

module.exports = router;
