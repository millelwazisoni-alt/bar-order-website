
// Millennium Festival refreshments ordering server
// PostgreSQL / Neon backend

try { process.loadEnvFile(); } catch (e) {}

const express = require('express');
const crypto = require('crypto');
const { Pool } = require('pg');

const PORT = process.env.PORT || 3000;
const PIN = process.env.STAFF_PIN || '1234';
const BASE = (process.env.BASE_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const PROVIDER = process.env.PAYMENT_PROVIDER || 'mock';

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is missing. Configure it in your environment.');
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

const app = express();
app.use(express.json({ limit: '20kb' }));
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY'
  });

  if (BASE.startsWith('https://')) {
    res.set('Strict-Transport-Security', 'max-age=15552000');
  }

  if (req.path.startsWith('/api/')) {
    res.set('Cache-Control', 'no-store');
  }

  next();
});

const now = () => new Date().toISOString();

async function isPaused() {
  const result = await pool.query(
    "SELECT value FROM settings WHERE key = 'paused'"
  );
  return result.rows[0]?.value === '1';
}

// Live updates for staff and order board
const subscribers = new Set();

function ping() {
  subscribers.forEach(res => res.write('data: update\n\n'));
}

setInterval(() => {
  subscribers.forEach(res => res.write(': ping\n\n'));
}, 25000);

app.get('/api/stream', (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive'
  });

  res.write('retry: 2000\n\n');
  subscribers.add(res);

  req.on('close', () => subscribers.delete(res));
});

// Mark a pending payment as paid.
async function markPaid(client, paymentId, method, reference) {
  const payment = await client.query(
    "SELECT * FROM payments WHERE id = $1 FOR UPDATE",
    [paymentId]
  );

  const p = payment.rows[0];

  if (!p || p.status !== 'pending') return false;

  await client.query(
    `UPDATE payments
     SET status = 'paid',
         method = $1,
         provider_ref = COALESCE($2, provider_ref),
         paid_at = NOW()
     WHERE id = $3`,
    [method, reference || null, paymentId]
  );

  await client.query(
    `UPDATE orders
     SET status = 'received'
     WHERE id = $1 AND status = 'awaiting_payment'`,
    [p.order_id]
  );

  return true;
}

// Demo checkout only. No real money is processed.
async function checkout(paymentId, returnUrl) {
  if (PROVIDER !== 'mock') {
    throw new Error('Real payment provider integration is not configured.');
  }

  const payment = await pool.query(
    'SELECT amount_cents FROM payments WHERE id = $1',
    [paymentId]
  );

  if (!payment.rows.length) throw new Error('Payment not found.');

  return `${BASE}/mock-pay?p=${paymentId}&r=${encodeURIComponent(returnUrl)}`;
}

// Demo payment page
app.get('/mock-pay', async (req, res) => {
  try {
    const paymentId = Number(req.query.p);
    const returnUrl = String(req.query.r || '');

    const expectedOrigin = new URL(BASE).origin;
    const suppliedOrigin = new URL(returnUrl).origin;

    if (
      PROVIDER !== 'mock' ||
      !Number.isInteger(paymentId) ||
      suppliedOrigin !== expectedOrigin
    ) {
      return res.sendStatus(404);
    }

    const result = await pool.query(
      "SELECT amount_cents FROM payments WHERE id = $1 AND status = 'pending'",
      [paymentId]
    );

    if (!result.rows.length) return res.sendStatus(404);

    const amount = (result.rows[0].amount_cents / 100).toFixed(2);

    res.send(`<!doctype html>
      <html lang="en">
      <head>
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <link rel="stylesheet" href="/style.css">
        <title>Demo payment</title>
      </head>
      <body>
        <main>
          <h1>Demo payment</h1>
          <p class="muted">Test mode: no money moves.</p>
          <p class="big">R${amount}</p>
          <button class="cta" id="pay">Complete demo payment</button>
          <p id="message"></p>
        </main>
        <script>
          document.getElementById('pay').onclick = async () => {
            const button = document.getElementById('pay');
            button.disabled = true;
            try {
              const response = await fetch('/api/mock-pay/${paymentId}', {
                method: 'POST'
              });
              if (!response.ok) throw new Error('Payment failed');
              location.href = ${JSON.stringify(returnUrl)};
            } catch (error) {
              document.getElementById('message').textContent = error.message;
              button.disabled = false;
            }
          };
        </script>
      </body>
      </html>`);
  } catch (error) {
    res.sendStatus(404);
  }
});

app.post('/api/mock-pay/:id', async (req, res) => {
  if (PROVIDER !== 'mock') return res.sendStatus(404);

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const paid = await markPaid(
      client,
      req.params.id,
      'card',
      'mock'
    );

    await client.query('COMMIT');

    if (!paid) return res.status(409).json({ error: 'Payment is no longer pending.' });

    ping();
    res.json({ ok: true });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error(error);
    res.status(500).json({ error: 'Could not complete demo payment.' });
  } finally {
    client.release();
  }
});

// Menu used by the ordering page
app.get('/api/menu', async (req, res) => {
  try {
    const [event, items, paused] = await Promise.all([
      pool.query(
        `SELECT e.name AS event, b.name AS bar
         FROM events e
         JOIN bars b ON b.event_id = e.id
         WHERE e.id = 1`
      ),
      pool.query(
        `SELECT id, name, category, price_cents, image_url
         FROM menu_items
         WHERE event_id = 1 AND active = TRUE
         ORDER BY id`
      ),
      isPaused()
    ]);

    res.json({
      ...(event.rows[0] || { event: 'Millennium Festival', bar: 'Festival Refreshments' }),
      paused,
      items: items.rows
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Could not load the menu.' });
  }
});

// Catalogue used by the refreshments page
app.get('/api/refreshments', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, category, price_cents, image_url
       FROM menu_items
       WHERE event_id = 1 AND active = TRUE
       ORDER BY id`
    );

    res.json({ items: result.rows });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Could not load refreshments.' });
  }
});

// Create an order
app.post('/api/orders', async (req, res) => {
  const { channel, items } = req.body || {};

  if (!['qr', 'kiosk'].includes(channel)) {
    return res.status(400).json({ error: 'Invalid order channel.' });
  }

  if (!Array.isArray(items) || !items.length || items.length > 30) {
    return res.status(400).json({ error: 'Invalid order.' });
  }

  const quantities = new Map();

  for (const item of items) {
    const id = String(item.id);
    const qty = Number(item.qty);

    if (!/^\d+$/.test(id) || !Number.isInteger(qty) || qty < 1 || qty > 20) {
      return res.status(400).json({ error: 'Invalid item.' });
    }

    quantities.set(id, (quantities.get(id) || 0) + qty);
  }

  const units = [...quantities.values()].reduce((sum, qty) => sum + qty, 0);

  if (units > 40 || [...quantities.values()].some(qty => qty > 20)) {
    return res.status(400).json({ error: 'Too many items.' });
  }

  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const paused = await client.query(
      "SELECT value FROM settings WHERE key = 'paused'"
    );

    if (paused.rows[0]?.value === '1') {
      await client.query('ROLLBACK');
      return res.status(503).json({
        error: 'Ordering is paused. Please order at the bar.'
      });
    }

    const ids = [...quantities.keys()];

    const menu = await client.query(
      `SELECT id, name, price_cents
       FROM menu_items
       WHERE id = ANY($1::bigint[])
         AND event_id = 1
         AND active = TRUE`,
      [ids]
    );

    if (menu.rows.length !== ids.length) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'One or more items are unavailable.' });
    }

    let total = 0;

    for (const item of menu.rows) {
      total += item.price_cents * quantities.get(String(item.id));
    }

    if (!Number.isSafeInteger(total)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Order total is invalid.' });
    }

    // Prevent two simultaneous orders receiving the same order number.
    await client.query('SELECT pg_advisory_xact_lock(1, 1)');

    const number = await client.query(
      `SELECT COALESCE(MAX(order_no), 0) + 1 AS next_no
       FROM orders
       WHERE event_id = 1 AND bar_id = 1`
    );

    const orderNo = number.rows[0].next_no;
    const token = crypto.randomBytes(16).toString('hex');

    const order = await client.query(
      `INSERT INTO orders
       (event_id, bar_id, order_no, channel, public_token, created_at)
       VALUES (1, 1, $1, $2, $3, NOW())
       RETURNING id`,
      [orderNo, channel, token]
    );

    const orderId = order.rows[0].id;

    for (const item of menu.rows) {
      await client.query(
        `INSERT INTO order_items
         (order_id, menu_item_id, item_name, unit_price_cents, qty)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          orderId,
          item.id,
          item.name,
          item.price_cents,
          quantities.get(String(item.id))
        ]
      );
    }

    const payment = await client.query(
      `INSERT INTO payments
       (order_id, method, provider, amount_cents, status)
       VALUES ($1, 'card', $2, $3, 'pending')
       RETURNING id`,
      [orderId, PROVIDER, total]
    );

    await client.query('COMMIT');

    const output = {
      orderNo,
      total_cents: total,
      token
    };

    if (channel === 'qr') {
      output.payUrl = await checkout(
        payment.rows[0].id,
        `${BASE}/status.html?t=${token}`
      );
    }

    ping();
    res.json(output);
  } catch (error) {
    await client.query('ROLLBACK');
    console.error(error);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  } finally {
    client.release();
  }
});

// Public order status
app.get('/api/orders/:token', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT
         o.order_no,
         o.status,
         COALESCE(
           json_agg(
             json_build_object(
               'name', oi.item_name,
               'qty', oi.qty,
               'unit_price_cents', oi.unit_price_cents
             )
           ) FILTER (WHERE oi.id IS NOT NULL),
           '[]'
         ) AS items
       FROM orders o
       LEFT JOIN order_items oi ON oi.order_id = o.id
       WHERE o.public_token = $1
       GROUP BY o.id`,
      [req.params.token]
    );

    result.rows.length
      ? res.json(result.rows[0])
      : res.sendStatus(404);
  } catch (error) {
    console.error(error);
    res.sendStatus(500);
  }
});

// Public order board
app.get('/api/board', async (req, res) => {
  try {
    const [ready, preparing] = await Promise.all([
      pool.query(
        "SELECT order_no FROM orders WHERE status = 'ready' ORDER BY ready_at"
      ),
      pool.query(
        `SELECT order_no FROM orders
         WHERE status IN ('received', 'preparing')
         ORDER BY id`
      )
    ]);

    res.json({
      ready: ready.rows.map(row => row.order_no),
      preparing: preparing.rows.map(row => row.order_no)
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Could not load the order board.' });
  }
});

// Staff authentication
function staff(req, res, next) {
  const supplied = Buffer.from(req.get('x-staff-pin') || '');
  const expected = Buffer.from(PIN);

  if (
    supplied.length === expected.length &&
    crypto.timingSafeEqual(supplied, expected)
  ) {
    return next();
  }

  return res.sendStatus(401);
}

// Staff orders
app.get('/api/staff/orders', staff, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT o.id, o.order_no, o.channel, o.status, o.created_at,
              STRING_AGG(
                oi.qty::text || ' × ' || oi.item_name,
                ', ' ORDER BY oi.id
              ) AS items
       FROM orders o
       JOIN order_items oi ON oi.order_id = o.id
       WHERE o.status NOT IN ('collected', 'cancelled')
       GROUP BY o.id
       ORDER BY o.created_at`
    );

    res.json(result.rows);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Could not load staff orders.' });
  }
});

// Staff menu
app.get('/api/staff/menu', staff, async (req, res) => {
  try {
    const [paused, items] = await Promise.all([
      isPaused(),
      pool.query(
        'SELECT id, name, active FROM menu_items WHERE event_id = 1 ORDER BY id'
      )
    ]);

    res.json({ paused, items: items.rows });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Could not load staff menu.' });
  }
});

// Pause or resume ordering
app.post('/api/staff/paused', staff, async (req, res) => {
  try {
    await pool.query(
      `UPDATE settings SET value = $1 WHERE key = 'paused'`,
      [req.body.paused ? '1' : '0']
    );

    ping();
    res.json({ ok: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Could not update ordering status.' });
  }
});

// Activate or deactivate a menu item
app.post('/api/staff/menu/:id', staff, async (req, res) => {
  try {
    await pool.query(
      'UPDATE menu_items SET active = $1 WHERE id = $2 AND event_id = 1',
      [!!req.body.active, req.params.id]
    );

    ping();
    res.json({ ok: true });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: 'Could not update menu item.' });
  }
});

// Staff order actions
app.post('/api/staff/orders/:id/:action', staff, async (req, res) => {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const result = await client.query(
      'SELECT * FROM orders WHERE id = $1 FOR UPDATE',
      [req.params.id]
    );

    const order = result.rows[0];

    if (!order) {
      await client.query('ROLLBACK');
      return res.sendStatus(404);
    }

    const paymentResult = await client.query(
      'SELECT * FROM payments WHERE order_id = $1 ORDER BY id DESC LIMIT 1 FOR UPDATE',
      [order.id]
    );

    const payment = paymentResult.rows[0];
    const action = req.params.action;

    if (action === 'paid') {
      const paid = payment && await markPaid(
        client,
        payment.id,
        'card',
        'terminal'
      );

      if (order.status !== 'awaiting_payment' || !paid) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Payment cannot be marked paid.' });
      }
    } else if (action === 'cancel') {
      if (order.status !== 'awaiting_payment' || !payment) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'This order cannot be cancelled.' });
      }

      await client.query(
        "UPDATE orders SET status = 'cancelled' WHERE id = $1",
        [order.id]
      );

      await client.query(
        "UPDATE payments SET status = 'failed' WHERE id = $1 AND status = 'pending'",
        [payment.id]
      );
    } else if (action === 'refund') {
      if (
        !['received', 'preparing', 'ready'].includes(order.status) ||
        !payment ||
        payment.status !== 'paid'
      ) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'This order cannot be refunded.' });
      }

      await client.query(
        "UPDATE orders SET status = 'cancelled' WHERE id = $1",
        [order.id]
      );

      await client.query(
        "UPDATE payments SET status = 'refunded' WHERE id = $1",
        [payment.id]
      );

      await client.query(
        `INSERT INTO refunds (payment_id, amount_cents, reason)
         VALUES ($1, $2, $3)`,
        [payment.id, payment.amount_cents, 'Cancelled by staff']
      );
    } else {
      const transitions = {
        start: ['received', 'preparing', 'preparing_at'],
        ready: ['preparing', 'ready', 'ready_at'],
        collect: ['ready', 'collected', 'collected_at']
      };

      const transition = transitions[action];

      if (!transition || order.status !== transition[0]) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'This action is not allowed.' });
      }

      await client.query(
        `UPDATE orders SET status = $1, ${transition[2]} = NOW() WHERE id = $2`,
        [transition[1], order.id]
      );
    }

    await client.query('COMMIT');

    ping();
    res.json({ ok: true });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error(error);
    res.status(500).json({ error: 'Could not update the order.' });
  } finally {
    client.release();
  }
});

// Serve the website
app.use(express.static(__dirname + '/public'));

async function start() {
  try {
    await pool.query('SELECT 1');
    console.log('Connected to PostgreSQL database.');

    app.listen(PORT, () => {
      console.log(`Millennium Festival website running on port ${PORT}.`);

      if (PIN === '1234') {
        console.warn('WARNING: Set a private STAFF_PIN in your environment.');
      }

      if (PROVIDER === 'mock') {
        console.warn('DEMO CHECKOUT ONLY: no real payments are processed.');
      }
    });
  } catch (error) {
    console.error('Database connection failed:', error.message);
    process.exit(1);
  }
}

start();
