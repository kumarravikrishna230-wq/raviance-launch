class RequestQueue {
  constructor() {
    this.paidQueue = [];
    this.freeQueue = [];
    this.timer = null;
    this.maxPerSecond = 2;
    this.intervalMs = Math.ceil(1000 / this.maxPerSecond);
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.flushOne(), this.intervalMs);
  }

  stop() {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  flushOne() {
    const next = this.paidQueue.shift() || this.freeQueue.shift();
    if (!next) return;
    next();
  }

  schedule(task, { priority = 'free' } = {}) {
    this.start();
    return new Promise((resolve, reject) => {
      const wrapped = async () => {
        try {
          const result = await task();
          resolve(result);
        } catch (error) {
          reject(error);
        }
      };

      if (priority === 'paid') {
        this.paidQueue.push(wrapped);
      } else {
        this.freeQueue.push(wrapped);
      }
    });
  }
}

module.exports = new RequestQueue();
