const stringSimilarity = require('string-similarity');

async function compute(sources, aiResp) {
  const numSources = Math.max(0, sources.length || 0);

  // base from number of sources (0..50)
  const base = Math.min(50, numSources * 10);

  // agreement: average pairwise similarity (0..1)
  const snippets = sources.map(s => s.snippet || s.title || '');
  let avgSim = 0;
  if (snippets.length > 1) {
    let count = 0; let total = 0;
    for (let i=0;i<snippets.length;i++){
      for (let j=i+1;j<snippets.length;j++){
        total += stringSimilarity.compareTwoStrings(snippets[i], snippets[j]);
        count++;
      }
    }
    avgSim = count ? (total / count) : 0;
  }

  // agreement contribution (0..40)
  const agreeScore = Math.round(Math.min(1, avgSim) * 40);

  // initial score
  let score = Math.min(100, base + agreeScore);

  // conflict detection: if many sources contradict AI (simple heuristic)
  const aiText = (aiResp.answer||'').toLowerCase();
  let conflicts = 0;
  for (const s of sources) {
    const txt = (s.snippet||s.title||'').toLowerCase();
    if (txt && aiText) {
      // if they share few words in common -> possible conflict
      const common = txt.split(/\s+/).filter(w=>w && aiText.includes(w)).length;
      if (common < 3) conflicts++;
    }
  }
  if (conflicts > Math.max(1, Math.floor(numSources/2))) {
    score = Math.max(5, score - 30);
  }

  // build explanation with details
  const agreementPct = Math.round(avgSim * 100);
  let explain = `Based on ${numSources} source${numSources===1?'':'s'}; agreement ${agreementPct}%`;
  if (conflicts > 0) explain += `; ${conflicts} source${conflicts===1?'':'s'} may conflict`;

  if (score > 75) explain = 'High confidence: ' + explain + '.';
  else if (score > 45) explain = 'Medium confidence: ' + explain + '.';
  else explain = 'Low confidence: ' + explain + '.';

  return { score, explain, agreementPct, numSources };
}

module.exports = { compute };
