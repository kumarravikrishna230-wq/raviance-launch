const BaseConnector = require('../base');
const axios = require('axios');
const tokenService = require('../../services/tokenService');

class GitHubConnector extends BaseConnector {
  constructor() {
    super({ provider: 'github' });

    this.registerAction({
      name: 'list_repos',
      description: 'List repositories for a user. If authenticated, lists private repos too.',
      parameters: {
        type: 'object',
        properties: {
          username: { type: 'string', description: 'GitHub username' }
        },
        required: ['username']
      },
      handler: async ({ username }, context) => {
        const token = await tokenService.getToken(context.userId, 'github');
        const url = `https://api.github.com/users/${username}/repos`;
        
        const headers = { 'Accept': 'application/vnd.github.v3+json' };
        if (token) headers['Authorization'] = `token ${token}`;

        const response = await axios.get(url, { headers });
        return response.data.map(repo => ({
          name: repo.name,
          url: repo.html_url,
          description: repo.description,
          stars: repo.stargazers_count
        }));
      }
    });

    this.registerAction({
      name: 'create_issue',
      description: 'Create a new issue in a repository. Requires authentication.',
      parameters: {
        type: 'object',
        properties: {
          owner: { type: 'string', description: 'Owner of the repo' },
          repo: { type: 'string', description: 'Name of the repo' },
          title: { type: 'string', description: 'Issue title' },
          body: { type: 'string', description: 'Issue description' }
        },
        required: ['owner', 'repo', 'title']
      },
      handler: async ({ owner, repo, title, body }, context) => {
        const token = await tokenService.getToken(context.userId, 'github');
        if (!token) {
          throw new Error('Authentication required for this action. Please connect your GitHub account.');
        }

        const url = `https://api.github.com/repos/${owner}/${repo}/issues`;
        const response = await axios.post(url, { title, body }, {
          headers: {
            'Accept': 'application/vnd.github.v3+json',
            'Authorization': `token ${token}`
          }
        });

        return {
          id: response.data.id,
          number: response.data.number,
          url: response.data.html_url,
          status: 'created'
        };
      }
    });
  }
}

module.exports = new GitHubConnector();
