const WebSocket = require('ws');
require('dotenv').config();

class FinanceService {
  constructor() {
    this.apiKey = process.env.FINNHUB_API_KEY;
    this.ws = null;
    this.cache = {};
    this.symbols = ['BINANCE:BTCUSDT', 'BINANCE:ETHUSDT', 'AAPL', 'MSFT', 'GOOGL', 'AMZN', 'TSLA'];
    this.onUpdate = null; // Callback for Socket.io broadcasting
  }

  start() {
    console.log('Starting FinanceService with Finnhub WebSocket...');
    this.connect();
  }

  connect() {
    this.ws = new WebSocket(`wss://ws.finnhub.io?token=${this.apiKey}`);

    this.ws.on('open', () => {
      console.log('Connected to Finnhub WebSocket');
      this.symbols.forEach(symbol => {
        this.ws.send(JSON.stringify({ type: 'subscribe', symbol }));
      });
    });

    this.ws.on('message', (data) => {
      const message = JSON.parse(data);
      if (message.type === 'trade') {
        message.data.forEach(trade => {
          const { s: symbol, p: price } = trade;
          this.cache[symbol] = {
            symbol,
            price: price.toFixed(2),
            timestamp: Date.now()
          };
          
          if (this.onUpdate) {
            this.onUpdate(this.cache[symbol]);
          }
        });
      }
    });

    this.ws.on('error', (err) => {
      console.error('Finnhub WS Error:', err);
    });

    this.ws.on('close', () => {
      console.log('Finnhub WS Connection closed. Reconnecting in 5s...');
      setTimeout(() => this.connect(), 5000);
    });
  }

  getLatestPrices() {
    return Object.values(this.cache);
  }

  setUpdateCallback(callback) {
    this.onUpdate = callback;
  }
}

module.exports = new FinanceService();
