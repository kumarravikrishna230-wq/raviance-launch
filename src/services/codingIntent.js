/**

 * Strict coding-intent detection — avoids book/education false positives.

 */



const CODING_KEYWORDS = [

  'javascript', 'typescript', 'python', 'java', 'kotlin', 'swift', 'golang', 'go lang',

  'rust', 'ruby', 'php', 'csharp', 'c#', 'c++', 'cpp', 'html', 'css', 'scss', 'sass',

  'sql', 'nosql', 'mongodb', 'postgresql', 'mysql', 'redis', 'graphql', 'rest api',

  'react', 'vue', 'angular', 'nextjs', 'next.js', 'nodejs', 'node.js', 'express',

  'django', 'flask', 'fastapi', 'spring boot', 'laravel', 'rails', 'dotnet', '.net',

  'npm', 'yarn', 'pnpm', 'pip', 'cargo', 'maven', 'gradle', 'webpack', 'vite', 'babel',

  'eslint', 'prettier', 'jest', 'pytest', 'unittest', 'mocha', 'cypress', 'selenium',

  'docker', 'kubernetes', 'k8s', 'terraform', 'ansible', 'jenkins', 'github actions',

  'git', 'github', 'gitlab', 'bitbucket', 'pull request', 'merge conflict', 'commit hash',

  'vscode', 'visual studio', 'intellij', 'neovim', 'ide', 'sdk', 'api endpoint',

  'microservice', 'serverless', 'lambda', 'websocket', 'json', 'yaml', 'xml', 'regex',

  'algorithm', 'data structure', 'big o', 'leetcode', 'hackerrank', 'stack overflow',

  'compile', 'compiler', 'runtime', 'debugger', 'breakpoint', 'stack trace',

  'syntax error', 'type error', 'null pointer', 'segmentation fault',

  'function', 'callback', 'promise', 'async await', 'closure', 'inheritance',

  'interface', 'abstract class', 'generics', 'refactor', 'code review',

  'hello world', 'fizzbuzz', 'binary search', 'quicksort', 'recursion',

  'source code', 'code snippet', 'code block', 'copy paste code', 'write code',

  'fix bug', 'debug code', 'implement function', 'unit test', 'integration test',

  'ci/cd', 'devops', 'repository', 'monorepo', 'package.json', 'requirements.txt',

  'import statement', 'export default', 'console.log', 'printf', 'std::',

  'tensorflow', 'pytorch', 'pandas', 'numpy', 'opencv',

];



const CODING_PHRASES = [

  /\b(write|show|give|debug|fix|explain|generate|create)\s+.{0,30}\b(code|function|script|program|snippet|api)\b/i,

  /\b(how\s+to|help\s+me)\s+(code|program|implement|debug)\b/i,

  /\b(python|javascript|typescript|java|sql|react|node)\s+(code|example|snippet|function)\b/i,

  /```[\s\S]*?```/,

  /\b(fix|resolve)\s+(this|my|the)\s+(error|bug|exception)\b/i,

  /\bwhat(?:'s| is) wrong with (?:this|my) code\b/i,

];



const NON_CODING_EDUCATION = [

  /\b\d+(?:st|nd|rd|th)?\s+grade\b/i,

  /\bclass\s+\d+\b/i,

  /\b(book|textbook|novel|chapter|chapters|syllabus|curriculum|ncert|cbse|icse)\b/i,

  /\b(history|geography|biology|chemistry|physics)\s+(book|chapter|textbook)\b/i,

  /\bwho\s+(wrote|authored)\b/i,

  /\bai\s+company\b/i,

  /\bcompany\s+ai\b/i,

];



function normalizeQuery(query) {

  return (query || '').toLowerCase().replace(/\s+/g, ' ').trim();

}



function countKeywordHits(q) {

  let hits = 0;

  for (const kw of CODING_KEYWORDS) {

    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    const re = new RegExp(`\\b${escaped.replace(/\s+/g, '\\s+')}\\b`, 'i');

    if (re.test(q)) hits += 1;

  }

  return hits;

}



/**

 * True only when the query clearly asks for programming help.

 */

function isCodingQuery(query) {

  const q = normalizeQuery(query);

  if (!q) return false;



  if (NON_CODING_EDUCATION.some((p) => p.test(q))) {

    if (!CODING_PHRASES.some((p) => p.test(q)) && !/```/.test(q)) {

      return false;

    }

  }



  if (CODING_PHRASES.some((p) => p.test(q))) return true;



  const hits = countKeywordHits(q);

  if (hits >= 2) return true;



  if (hits === 1 && /\b(code|coding|programming|developer|software engineer)\b/i.test(q)) {

    return true;

  }



  return false;

}



/**

 * Downgrade coding intent/format when heuristics say the query is not programming.

 */

function applyCodingGuard(intentPayload, query) {

  if (!intentPayload || isCodingQuery(query)) return intentPayload;



  const out = { ...intentPayload, weights: { ...(intentPayload.weights || {}) } };

  const hadCoding =

    out.primaryIntent === 'coding' ||

    (out.secondaryIntents || []).includes('coding');



  if (!hadCoding) return out;



  delete out.weights.coding;

  out.secondaryIntents = (out.secondaryIntents || []).filter((i) => i !== 'coding');



  if (out.primaryIntent === 'coding') {

    const bookish = /\b(book|chapter|chapters|textbook|syllabus|grade|class\s+\d+)\b/i.test(query);

    out.primaryIntent = bookish ? 'learning' : 'search';

    out.weights[out.primaryIntent] = (out.weights[out.primaryIntent] || 0) + (out.weights.coding || 1);

    if (bookish && !out.secondaryIntents.includes('research')) {

      out.secondaryIntents.push('research');

      out.weights.research = 0.25;

    }

  }



  const total = Object.values(out.weights).reduce((s, v) => s + v, 0);

  if (total > 0) {

    Object.keys(out.weights).forEach((k) => {

      out.weights[k] = out.weights[k] / total;

    });

  } else {

    out.weights[out.primaryIntent] = 1;

  }



  if (['code', 'table+code', 'split-view'].includes(out.suggestedFormat)) {

    out.suggestedFormat = out.primaryIntent === 'learning' ? 'bullets' : 'paragraphs';

  }



  return out;

}



module.exports = { isCodingQuery, applyCodingGuard, CODING_KEYWORDS };


