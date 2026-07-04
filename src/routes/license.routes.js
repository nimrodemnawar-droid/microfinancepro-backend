// ══════════════════════════════════════════════════════════
// src/routes/license.routes.js
// Handles license purchases via M-Pesa STK Push & Stripe
// ══════════════════════════════════════════════════════════
const express = require('express');
const router  = express.Router();
const axios   = require('axios');
const crypto  = require('crypto');
const { query } = require('../config/database');

const PLANS = {
  starter:      { name:'Starter',      kes:35000, usd:269,  code:'STR' },
  professional: { name:'Professional', kes:85000, usd:649,  code:'PRO' },
  enterprise:   { name:'Enterprise',   kes:185000,usd:1399, code:'ENT' },
};

// ── Generate a license key ──────────────────────────────
function generateKey(plan) {
  const code = PLANS[plan]?.code || 'PRO';
  const rand = () => crypto.randomBytes(2).toString('hex').toUpperCase();
  return `MFP-${code}-${rand()}-${rand()}-${rand()}`;
}

// ── Get M-Pesa access token ─────────────────────────────
async function getMpesaToken() {
  const auth = Buffer.from(
    `${process.env.MPESA_CONSUMER_KEY}:${process.env.MPESA_CONSUMER_SECRET}`
  ).toString('base64');
  const env  = process.env.MPESA_ENV === 'production' ? 'api' : 'sandbox';
  const res  = await axios.get(
    `https://${env}.safaricom.co.ke/oauth/v1/generate?grant_type=client_credentials`,
    { headers: { Authorization: `Basic ${auth}` } }
  );
  return res.data.access_token;
}

// ── M-Pesa STK Push for license purchase ───────────────
router.post('/mpesa-stk', async (req, res) => {
  try {
    const { phone, plan } = req.body;
    if (!phone || !plan) return res.status(400).json({ success:false, message:'Phone and plan required' });
    const planData = PLANS[plan];
    if (!planData) return res.status(400).json({ success:false, message:'Invalid plan' });

    // Format phone: 0712345678 → 254712345678
    const formattedPhone = phone.replace(/^0/, '254').replace(/^\+/, '');

    const token     = await getMpesaToken();
    const shortcode = process.env.MPESA_SHORTCODE;
    const passkey   = process.env.MPESA_PASSKEY;
    const timestamp = new Date().toISOString().replace(/[-:T.Z]/g,'').slice(0,14);
    const password  = Buffer.from(shortcode + passkey + timestamp).toString('base64');
    const env       = process.env.MPESA_ENV === 'production' ? 'api' : 'sandbox';
    const ref       = `MFP-${planData.code}-${formattedPhone.slice(-4)}`;

    const stkRes = await axios.post(
      `https://${env}.safaricom.co.ke/mpesa/stkpush/v1/processrequest`,
      {
        BusinessShortCode: shortcode,
        Password:          password,
        Timestamp:         timestamp,
        TransactionType:   'CustomerPayBillOnline',
        Amount:            planData.kes,
        PartyA:            formattedPhone,
        PartyB:            shortcode,
        PhoneNumber:       formattedPhone,
        CallBackURL:       `${process.env.MPESA_CALLBACK_URL}/api/license/mpesa-callback`,
        AccountReference:  ref,
        TransactionDesc:   `MicroFinancePro ${planData.name} License`,
      },
      { headers: { Authorization: `Bearer ${token}` } }
    );

    // Save pending transaction
    await query(`
      INSERT INTO audit_logs (action, resource_type, resource_id, details, created_at)
      VALUES ('LICENSE_PURCHASE_INITIATED','license',$1,$2,NOW())
    `, [ref, JSON.stringify({ plan, phone: formattedPhone, amount: planData.kes, checkout_id: stkRes.data.CheckoutRequestID })]);

    res.json({
      success:           true,
      checkout_id:       stkRes.data.CheckoutRequestID,
      merchant_request:  stkRes.data.MerchantRequestID,
      message:           `STK push sent to ${phone}. Check your phone and enter your M-Pesa PIN.`,
    });
  } catch (err) {
    console.error('M-Pesa STK error:', err.response?.data || err.message);
    res.status(500).json({ success:false, message: err.response?.data?.errorMessage || 'M-Pesa request failed. Check your Daraja credentials in .env' });
  }
});

// ── M-Pesa callback after payment ──────────────────────
router.post('/mpesa-callback', async (req, res) => {
  try {
    const cb   = req.body.Body?.stkCallback;
    const code = cb?.ResultCode;
    const meta = cb?.CallbackMetadata?.Item || [];
    const get  = (name) => meta.find(i=>i.Name===name)?.Value;

    if (code === 0) {
      // Payment successful — generate and store license key
      const amount  = get('Amount');
      const phone   = String(get('PhoneNumber'));
      const mpesaRef= get('MpesaReceiptNumber');
      const ref     = cb.AccountReference || '';
      const planCode= ref.split('-')[1];
      const planMap = { STR:'starter', PRO:'professional', ENT:'enterprise' };
      const plan    = planMap[planCode] || 'professional';
      const key     = generateKey(plan);

      await query(`
        INSERT INTO audit_logs (action, resource_type, resource_id, details, created_at)
        VALUES ('LICENSE_ACTIVATED','license',$1,$2,NOW())
      `, [key, JSON.stringify({ plan, phone, amount, mpesa_ref: mpesaRef })]);

      console.log(`✅ License purchased: ${key} | Plan: ${plan} | Phone: ${phone} | KES ${amount}`);
      // TODO: Send license key via SMS using Africa's Talking
    }
    res.json({ ResultCode:0, ResultDesc:'Accepted' });
  } catch(err) {
    res.json({ ResultCode:0, ResultDesc:'Accepted' });
  }
});

// ── Stripe checkout session ─────────────────────────────
router.post('/stripe-checkout', async (req, res) => {
  try {
    const { plan } = req.body;
    const planData = PLANS[plan];
    if (!planData) return res.status(400).json({ success:false, message:'Invalid plan' });

    if (!process.env.STRIPE_SECRET_KEY) {
      return res.status(400).json({ success:false, message:'Stripe not configured. Add STRIPE_SECRET_KEY to .env' });
    }

    const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items: [{
        price_data: {
          currency:     'usd',
          unit_amount:  planData.usd * 100, // Stripe uses cents
          product_data: {
            name:        `MicroFinancePro ${planData.name} License`,
            description: 'One-time license. Lifetime access. Kenya MFI Edition.',
          },
        },
        quantity: 1,
      }],
      mode:        'payment',
      success_url: `${process.env.FRONTEND_URL || 'http://localhost:5000'}?stripe_success=1&plan=${plan}&session={CHECKOUT_SESSION_ID}`,
      cancel_url:  `${process.env.FRONTEND_URL || 'http://localhost:5000'}?stripe_cancel=1`,
      metadata:    { plan, plan_code: planData.code },
    });

    res.json({ success:true, url: session.url, session_id: session.id });
  } catch(err) {
    console.error('Stripe error:', err.message);
    res.status(500).json({ success:false, message: err.message });
  }
});

// ── Stripe webhook — generate key after card payment ───
router.post('/stripe-webhook', express.raw({ type:'application/json' }), async (req, res) => {
  try {
    const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
    const sig    = req.headers['stripe-signature'];
    const event  = stripe.webhooks.constructEvent(req.body, sig, process.env.STRIPE_WEBHOOK_SECRET);

    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      const plan    = session.metadata.plan;
      const key     = generateKey(plan);
      const email   = session.customer_details?.email;

      await query(`
        INSERT INTO audit_logs (action, resource_type, resource_id, details, created_at)
        VALUES ('LICENSE_ACTIVATED','license',$1,$2,NOW())
      `, [key, JSON.stringify({ plan, email, stripe_session: session.id, amount_usd: session.amount_total/100 })]);

      console.log(`✅ Stripe License: ${key} | Plan: ${plan} | Email: ${email}`);
      // TODO: Send key via email using nodemailer
    }
    res.json({ received: true });
  } catch(err) {
    res.status(400).send(`Webhook error: ${err.message}`);
  }
});

// ── Check payment status (polling) ─────────────────────
router.post('/check-payment', async (req, res) => {
  try {
    const { checkout_id } = req.body;
    const token     = await getMpesaToken();
    const shortcode = process.env.MPESA_SHORTCODE;
    const passkey   = process.env.MPESA_PASSKEY;
    const timestamp = new Date().toISOString().replace(/[-:T.Z]/g,'').slice(0,14);
    const password  = Buffer.from(shortcode + passkey + timestamp).toString('base64');
    const env       = process.env.MPESA_ENV === 'production' ? 'api' : 'sandbox';

    const r = await axios.post(
      `https://${env}.safaricom.co.ke/mpesa/stkpushquery/v1/query`,
      { BusinessShortCode:shortcode, Password:password, Timestamp:timestamp, CheckoutRequestID:checkout_id },
      { headers:{ Authorization:`Bearer ${token}` } }
    );

    const success = r.data.ResultCode === '0' || r.data.ResultCode === 0;
    res.json({ success, result_code: r.data.ResultCode, message: r.data.ResultDesc });
  } catch(err) {
    res.json({ success:false, message:'Could not verify payment status' });
  }
});

// ── Validate license key ────────────────────────────────
router.post('/validate', async (req, res) => {
  const { license_key } = req.body;
  if (!license_key) return res.status(400).json({ success:false, message:'License key required' });
  const keyRegex = /^MFP-(STR|PRO|ENT)-(M|Y)-[A-Z0-9]{4}-[A-Z0-9]{4}$/;
  if (!keyRegex.test(license_key.toUpperCase())) {
    return res.status(400).json({ success:false, message:'Invalid key format. Example: MFP-PRO-A1B2-C3D4-E5F6' });
  }
  const planMap = { STR:'starter', PRO:'professional', ENT:'enterprise' };
  const planCode = license_key.split('-')[1];
  res.json({ success:true, plan: planMap[planCode], expiry:'lifetime', institution:'Licensed Institution' });
});

module.exports = router;
