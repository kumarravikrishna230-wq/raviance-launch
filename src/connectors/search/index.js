const BaseConnector = require('../base');
const SearchAdapter = require('../../services/searchAdapter');

class SearchConnector extends BaseConnector {
  constructor() {
    super({ provider: 'search' });

    this.registerAction({
      name: 'web_search',
      description: 'Search the live web for real-time information, news, or data.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'The search query' },
          limit: { type: 'number', description: 'Number of results to return', default: 5 }
        },
        required: ['query']
      },
      handler: async ({ query, limit = 5 }, context) => {
        const results = await SearchAdapter.search(query, true, limit);
        return results.map(r => ({
          title: r.title,
          url: r.url,
          snippet: r.snippet
        }));
      }
    });
  }
}

module.exports = new SearchConnector();
