const BaseConnector = require('../base');
const axios = require('axios');

class RedditConnector extends BaseConnector {
  constructor() {
    super({ provider: 'reddit' });

    this.registerAction({
      name: 'get_feed',
      description: 'Get posts from a specific subreddit',
      parameters: {
        type: 'object',
        properties: {
          subreddit: { type: 'string', description: 'Subreddit name (e.g., "technology")' },
          limit: { type: 'number', description: 'Number of posts to fetch', default: 10 }
        },
        required: ['subreddit']
      },
      handler: async ({ subreddit, limit = 10 }, context) => {
        const url = `https://www.reddit.com/r/${subreddit}.json?limit=${limit}`;
        const response = await axios.get(url);
        return response.data.data.children.map(child => ({
          title: child.data.title,
          author: child.data.author,
          score: child.data.score,
          url: `https://reddit.com${child.data.permalink}`,
          num_comments: child.data.num_comments
        }));
      }
    });

    this.registerAction({
      name: 'search',
      description: 'Search Reddit for posts matching a query',
      parameters: {
        type: 'object',
        properties: {
          q: { type: 'string', description: 'Search query' },
          limit: { type: 'number', description: 'Max results', default: 5 }
        },
        required: ['q']
      },
      handler: async ({ q, limit = 5 }, context) => {
        const url = `https://www.reddit.com/search.json?q=${encodeURIComponent(q)}&limit=${limit}`;
        const response = await axios.get(url);
        return response.data.data.children.map(child => ({
          title: child.data.title,
          subreddit: child.data.subreddit,
          url: `https://reddit.com${child.data.permalink}`
        }));
      }
    });

    // Placeholder for authenticated actions
    this.registerAction({
      name: 'create_post',
      description: 'Create a new post on Reddit (Requires OAuth)',
      parameters: {
        type: 'object',
        properties: {
          subreddit: { type: 'string', description: 'Target subreddit' },
          title: { type: 'string', description: 'Post title' },
          text: { type: 'string', description: 'Post body (markdown)' }
        },
        required: ['subreddit', 'title']
      },
      handler: async ({ subreddit, title, text }, context) => {
        return {
          status: 'success_mock',
          message: `Post "${title}" would be created in r/${subreddit} if OAuth was active.`,
          simulated_id: 't3_' + Math.random().toString(36).substring(7)
        };
      }
    });
  }
}

module.exports = new RedditConnector();
