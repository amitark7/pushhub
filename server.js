// PushHub backend — receives requests from the PushHub UI and performs the
// real send: Web Push (VAPID) via the `web-push` library, or FCM via
// `firebase-admin`. Nothing here is persisted; credentials are used
// per-request and discarded.

const express = require('express');
const cors = require('cors');
const webpush = require('web-push');
const admin = require('firebase-admin');

const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

const PORT = process.env.PORT || 4000;

// ---------------------------------------------------------------------------
// POST /api/send/vapid
// body: {
//   vapidPublicKey, vapidPrivateKey, subject,
//   subscription: { endpoint, keys: { p256dh, auth } },
//   payload: { ...arbitrary JSON... }
// }
// ---------------------------------------------------------------------------
app.post('/api/send/vapid', async (req, res) => {
  const { vapidPublicKey, vapidPrivateKey, subject, subscription, payload } = req.body || {};

  if (!vapidPublicKey || !vapidPrivateKey) {
    return res.status(400).json({ error: 'Missing VAPID public/private key.' });
  }
  if (!subscription || !subscription.endpoint) {
    return res.status(400).json({ error: 'Missing subscription endpoint.' });
  }

  try {
    webpush.setVapidDetails(
      subject || 'mailto:admin@example.com',
      vapidPublicKey,
      vapidPrivateKey
    );

    await webpush.sendNotification(
      subscription,
      JSON.stringify(payload || {})
    );

    return res.json({ success: true, message: 'Push sent via web-push (VAPID).' });
  } catch (err) {
    console.error('VAPID send error:', err);
    const statusCode = err.statusCode || 500;
    return res.status(statusCode >= 400 && statusCode < 600 ? statusCode : 500).json({
      error: err.body || err.message || 'Failed to send push notification.'
    });
  }
});

// ---------------------------------------------------------------------------
// POST /api/send/fcm
// body: {
//   serviceAccount: { ...full service account JSON... },
//   token: "device fcm token",
//   payload: { notification: { title, body }, ... } or { title, body }
// }
// ---------------------------------------------------------------------------
app.post('/api/send/fcm', async (req, res) => {
  const { serviceAccount, token, payload } = req.body || {};

  if (!serviceAccount || !serviceAccount.project_id) {
    return res.status(400).json({ error: 'Missing or invalid service account JSON.' });
  }
  if (!token) {
    return res.status(400).json({ error: 'Missing fcm token.' });
  }

  // Each request gets its own short-lived Firebase app instance, named after
  // the project id, so different service accounts don't collide.
  const appName = `pushhub-${serviceAccount.project_id}-${Date.now()}`;
  let firebaseApp;

  try {
    firebaseApp = admin.initializeApp(
      { credential: admin.credential.cert(serviceAccount) },
      appName
    );

    const notification = payload && payload;

    const message = {
      token,
      data: notification
    };

    const response = await admin.messaging(firebaseApp).send(message);

    return res.json({ success: true, message: `Push sent via FCM (id: ${response}).` });
  } catch (err) {
    console.error('FCM send error:', err);
    return res.status(400).json({ error: err.message || 'Failed to send FCM push.' });
  } finally {
    if (firebaseApp) {
      await firebaseApp.delete().catch(() => {});
    }
  }
});

app.get('/health', (req, res) => res.json({ ok: true }));

app.listen(PORT, () => {
  console.log(`PushHub backend listening on http://localhost:${PORT}`);
});
