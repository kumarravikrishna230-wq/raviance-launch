require('dotenv').config();
const express = require('express');
const cors = require('cors');
const searchRouter = require('./routes/search');
const feedbackRouter = require('./routes/feedback');
const likesRouter = require('./routes/likes');
const errorHandler = require('./middleware/errorHandler');
const rateLimit = require('./middleware/rateLimit');

const http = require('http');
const { Server } = require('socket.io');
const financeService = require('./services/financeService');
const cron = require('node-cron');
const discoverService = require('./services/discoverService');

const paymentRouter = require('./routes/payment');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" }
});

app.use(cors());

// Stripe Webhook needs RAW body before express.json() is applied
app.use('/api/payments', (req, res, next) => {
  if (req.originalUrl === '/api/payments/webhooks/stripe') {
    next();
  } else {
    express.json()(req, res, next);
  }
}, paymentRouter);

app.use(express.json({ limit: '20mb' }));

// Start Finance Service and link to Socket.io
financeService.start();
financeService.setUpdateCallback((data) => {
  io.emit('priceUpdate', data);
});

// Discover Snapshot Management
discoverService.loadSnapshot();
// Optional: Auto-refresh if no snapshot or outdated (one-time check)
if (!discoverService.getSnapshot()) {
  discoverService.refreshSnapshot().catch(console.error);
}

// Cron Job: Midnight IST (00:00)
cron.schedule("0 0 * * *", async () => {
  try {
    await discoverService.refreshSnapshot();
  } catch (err) {
    console.error("Cron failed:", err);
  }
}, {
  timezone: "Asia/Kolkata"
});

// Socket.io connection handling
io.on('connection', (socket) => {
  console.log('Client connected to Socket.io');
  // Send initial prices
  socket.emit('initialPrices', financeService.getLatestPrices());
});

// simple health
app.get('/', (req, res) => res.json({ ok: true }));
app.get('/ping', (req, res) => res.send('pong'));

const imageRouter = require('./routes/image');
const scraperRouter = require('./routes/scraper');
const financeRouter = require('./routes/finance');
const newsRouter = require('./routes/news');
const weatherRouter = require('./routes/weather');
const chartRouter = require('./routes/chart');

const agentRouter = require('./routes/agent');
const authRouter = require('./routes/auth');
const profileRouter = require('./routes/profile');
const translateRouter = require('./routes/translate');
const speechRouter = require('./routes/speech');

app.use('/search', rateLimit, searchRouter);
app.use('/feedback', feedbackRouter);
app.use('/likes', likesRouter);
app.use('/image', imageRouter);
app.use('/scrape', scraperRouter);
app.use('/api/finance', financeRouter);
app.use('/api/ask-chart', chartRouter);
app.use('/news', newsRouter);
app.use('/weather', rateLimit, weatherRouter);
app.use('/agent', agentRouter);
app.use('/auth', authRouter);
app.use('/api/profile', profileRouter);
app.use('/api/translate', translateRouter);
app.use('/speech', rateLimit, speechRouter);

app.use(errorHandler);

const port = process.env.PORT || 4000;
server.listen(port, () => console.log(`Backend listening on ${port}`));
