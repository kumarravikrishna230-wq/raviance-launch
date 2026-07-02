const executor = require('../runtime/executor');
const github = require('./github');
const browser = require('./browser');

const reddit = require('./reddit');
const search = require('./search');

// Register all connectors
executor.registerConnector(github);
executor.registerConnector(browser);
executor.registerConnector(reddit);
executor.registerConnector(search);

module.exports = executor;
