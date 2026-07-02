const BaseConnector = require('../base');
const puppeteer = require('puppeteer');

class BrowserConnector extends BaseConnector {
  constructor() {
    super({ provider: 'browser' });

    this.registerAction({
      name: 'navigate_and_summarize',
      description: 'Navigate to a URL and extract the main visible text for analysis.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'The URL to visit' },
          wait_for: { type: 'string', description: 'Optional CSS selector to wait for' }
        },
        required: ['url']
      },
      handler: async ({ url, wait_for }, context) => {
        let browser;
        try {
          console.log(`[BrowserConnector] Launching browser to visit ${url}...`);
          browser = await puppeteer.launch({
            headless: "new",
            args: ['--no-sandbox', '--disable-setuid-sandbox']
          });
          const page = await browser.newPage();
          
          await page.setViewport({ width: 1280, height: 800 });
          await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 });

          if (wait_for) {
            await page.waitForSelector(wait_for, { timeout: 5000 });
          }

          // Extract text and a screenshot (base64)
          const text = await page.evaluate(() => document.body.innerText.slice(0, 5000));
          const title = await page.title();
          
          return {
            status: 'success',
            title,
            url,
            contentSnippet: text.replace(/\s+/g, ' ').trim(),
            message: `Successfully read content from ${title}`
          };
        } catch (err) {
          console.error(`[BrowserConnector] Error:`, err.message);
          throw new Error(`Failed to browse ${url}: ${err.message}`);
        } finally {
          if (browser) await browser.close();
        }
      }
    });

    this.registerAction({
      name: 'take_screenshot',
      description: 'Capture a visual screenshot of a webpage.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'URL to screenshot' }
        },
        required: ['url']
      },
      handler: async ({ url }, context) => {
        let browser;
        try {
          browser = await puppeteer.launch({ headless: "new" });
          const page = await browser.newPage();
          await page.goto(url, { waitUntil: 'networkidle2' });
          const buffer = await page.screenshot({ encoding: 'base64' });
          
          return {
            status: 'success',
            url,
            screenshotBase64: buffer,
            message: `Captured screenshot of ${url}`
          };
        } finally {
          if (browser) await browser.close();
        }
      }
    });
  }
}

module.exports = new BrowserConnector();
