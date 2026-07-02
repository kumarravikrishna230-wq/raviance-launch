const PQueue = require('p-queue').default;

// keep concurrency low to avoid API rate limits
const queue = new PQueue({ concurrency: 2, intervalCap: 5, interval: 1000 });

function add(fn) { return queue.add(fn); }

module.exports = { add };
