const express = require('express');
const router = express.Router();
const Stripe = require('stripe');
const Razorpay = require('razorpay');
const crypto = require('crypto');
const usageStore = require('../services/usageStore');

// Only initialize Stripe if key exists
const stripe = process.env.STRIPE_SECRET_KEY 
  ? new Stripe(process.env.STRIPE_SECRET_KEY) 
  : null;

// Only initialize Razorpay if keys exist
const razorpay = (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET)
  ? new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET,
    })
  : null;

// Pricing Configuration
const PRICING = {
  solo: { inr: 899, usd: 9.99 },
  pro: { inr: 1999, usd: 19.99 },
  enterprise: { inr: 7999, usd: 79.99 }
};

/**
 * Unified endpoint to create a payment session/order.
 * Priority: Detects currency and picks gateway.
 */
router.post('/create-order', async (req, res) => {
  try {
    const { plan, userId, currency = 'usd' } = req.body;
    const cleanPlan = String(plan || '').toLowerCase().trim();
    console.log(`[Payment] Request - User: ${userId}, Plan: ${cleanPlan}, Currency: ${currency}`);
    
    if (!userId || userId === 'guest') {
      return res.status(401).json({ error: 'Please login to purchase a plan.' });
    }

    const price = PRICING[cleanPlan];
    if (!price) {
      console.error(`[Payment] Plan not found in PRICING: "${cleanPlan}"`);
      return res.status(400).json({ error: `Invalid plan: ${cleanPlan}` });
    }

    const amount = currency === 'inr' ? price.inr : price.usd;
    console.log(`[Payment] Amount: ${amount} ${currency.toUpperCase()}`);

    // --- RAZORPAY (India Priority) ---
    if (currency === 'inr') {
      if (!razorpay) {
        return res.status(400).json({ error: 'Razorpay is not configured on this server.' });
      }
      const options = {
        amount: Math.round(amount * 100), // in paisa
        currency: 'INR',
        receipt: `rcpt_${Date.now()}`, // Shortened to stay under 40 chars
        notes: { userId, plan }
      };

      console.log('[Payment] Razorpay Options:', options);
      const order = await razorpay.orders.create(options);
      console.log('[Payment] Razorpay Order Created:', order.id);
      return res.json({ 
        gateway: 'razorpay', 
        orderId: order.id, 
        amount: order.amount, 
        key: process.env.RAZORPAY_KEY_ID 
      });
    }

    // --- STRIPE (Global Priority) ---
    if (currency === 'usd') {
      if (!stripe) {
        return res.status(400).json({ error: 'Stripe is not configured on this server.' });
      }
      const session = await stripe.checkout.sessions.create({
        payment_method_types: ['card'],
        line_items: [{
          price_data: {
            currency: 'usd',
            product_data: {
              name: `Raviance ${plan.toUpperCase()} Plan`,
              description: `Unlock premium features and more credits.`,
            },
            unit_amount: Math.round(amount * 100), // in cents
          },
          quantity: 1,
        }],
        mode: 'payment',
        success_url: `${process.env.FRONTEND_URL}/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${process.env.FRONTEND_URL}/pricing`,
        metadata: { userId, plan }
      });

      return res.json({ gateway: 'stripe', url: session.url });
    }

  } catch (error) {
    console.error('[Payment] Create order failed:', error);
    res.status(500).json({ error: 'Failed to initialize payment.' });
  }
});

/**
 * Verify Razorpay Signature (Frontend Callback)
 */
router.post('/verify-razorpay', async (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature, userId, plan } = req.body;

  if (!razorpay) {
    return res.status(400).json({ error: 'Razorpay is not configured.' });
  }

  const generated_signature = crypto
    .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
    .update(razorpay_order_id + "|" + razorpay_payment_id)
    .digest('hex');

  if (generated_signature === razorpay_signature) {
    // Signature verified!
    await usageStore.upgradeUser(userId, plan);
    return res.json({ success: true });
  } else {
    return res.status(400).json({ error: 'Invalid signature' });
  }
});

/**
 * STRIPE WEBHOOK
 */
router.post('/webhooks/stripe', express.raw({ type: 'application/json' }), async (req, res) => {
  const sig = req.headers['stripe-signature'];
  let event;

  try {
    event = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    const { userId, plan } = session.metadata;
    await usageStore.upgradeUser(userId, plan);
    console.log(`[Stripe] Plan activated for ${userId}`);
  }

  res.json({ received: true });
});

/**
 * RAZORPAY WEBHOOK
 */
router.post('/webhooks/razorpay', async (req, res) => {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  const signature = req.headers['x-razorpay-signature'];

  const expectedSignature = crypto
    .createHmac('sha256', secret)
    .update(JSON.stringify(req.body))
    .digest('hex');

  if (expectedSignature === signature) {
    const { payload } = req.body;
    const payment = payload.payment.entity;
    
    // Check if order was paid
    if (req.body.event === 'order.paid' || req.body.event === 'payment.captured') {
      // Razorpay doesn't always send metadata in webhooks, 
      // but we can fetch the order details if needed.
      const order = await razorpay.orders.fetch(payment.order_id);
      const { userId, plan } = order.notes;
      
      await usageStore.upgradeUser(userId, plan);
      console.log(`[Razorpay] Plan activated for ${userId}`);
    }
  }

  res.json({ status: 'ok' });
});

/**
 * Get User Subscription Status
 */
router.get('/status/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    if (!userId || userId === 'guest') {
      return res.json({ plan: 'free', credits: 0 });
    }
    
    const state = await usageStore.getOrCreateUserState(userId);
    res.json({
      plan: state.plan,
      credits: state.credits,
      deepDiveUsed: state.deepDiveUsed
    });
  } catch (error) {
    console.error('[Payment] Status fetch failed:', error);
    res.status(500).json({ error: 'Failed to fetch status' });
  }
});

module.exports = router;
