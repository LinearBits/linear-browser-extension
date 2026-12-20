// Pure local on-the-fly matcher comparing any extracted job posting or feed
// card against the user's synced Main Résumé snapshot. Zero DOM, no chrome.*,
// no network calls — publishes onto globalThis.__linearJobKitParts.
(() => {
  const ALIASES = Object.freeze({
    golang: 'go',
    js: 'javascript',
    ts: 'typescript',
    node: 'nodejs',
    'node.js': 'nodejs',
    reactjs: 'react',
    'react.js': 'react',
    vuejs: 'vue',
    'vue.js': 'vue',
    nextjs: 'next.js',
    nuxtjs: 'nuxt',
    k8s: 'kubernetes',
    postgres: 'postgresql',
    psql: 'postgresql',
    mongo: 'mongodb',
    gcp: 'google cloud',
    'amazon web services': 'aws',
    tf: 'terraform',
    'ci/cd': 'ci cd',
    cicd: 'ci cd',
    ml: 'machine learning',
    'spring boot': 'spring',
    springboot: 'spring',
    'gh actions': 'github actions',
    'github-actions': 'github actions',
    'rest apis': 'rest',
    restful: 'rest',
    dotnet: '.net',
    'asp.net': '.net',
    sklearn: 'scikit-learn',
    rails: 'ruby on rails',
  });

  const ROLE_STOP = new Set([
    'a', 'an', 'the', 'and', 'or', 'of', 'for', 'to', 'in', 'with', 'at', 'by',
    'senior', 'sr', 'staff', 'principal', 'lead', 'junior', 'jr', 'mid', 'entry',
    'i', 'ii', 'iii', 'iv', 'engineer', 'developer', 'specialist', 'associate',
  ]);

  function normSkill(raw) {
    const clean = String(raw || '')
      .toLowerCase()
      .replace(/^[,;:!?()[\]{}"']+|[.,;:!?()[\]{}"']+$/g, '')
      .trim();
    if (!clean) return '';
    return ALIASES[clean] || clean;
  }

  function tokenize(text) {
    return String(text || '')
      .toLowerCase()
      .split(/[^a-z0-9+#./-]+/)
      .map((t) => t.replace(/^[/-]+|[./-]+$/g, ''))
      .filter(Boolean);
  }

  function hasPhrase(haystack, wordsSet, token) {
    const norm = normSkill(token);
    if (!norm) return false;
    if (norm.includes(' ') || norm.includes('.') || norm.includes('+') || norm.includes('#')) {
      return haystack.includes(norm);
    }
    if (wordsSet.has(norm)) return true;
    for (const [alias, canon] of Object.entries(ALIASES)) {
      if (canon === norm && (wordsSet.has(alias) || (alias.includes(' ') && haystack.includes(alias)))) {
        return true;
      }
    }
    return false;
  }

  function roleTerms(title) {
    return tokenize(title).filter((w) => w.length >= 3 && !ROLE_STOP.has(w));
  }

  function displaySkill(raw) {
    const text = String(raw || '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    const map = {
      go: 'Go', aws: 'AWS', gcp: 'GCP', sql: 'SQL', api: 'API', rest: 'REST',
      grpc: 'gRPC', css: 'CSS', html: 'HTML', llm: 'LLM', nlp: 'NLP',
      etl: 'ETL', sre: 'SRE', tdd: 'TDD', wasm: 'WASM', nodejs: 'Node.js',
      typescript: 'TypeScript', javascript: 'JavaScript', postgresql: 'PostgreSQL',
      mongodb: 'MongoDB', kubernetes: 'Kubernetes', graphql: 'GraphQL',
      bigquery: 'BigQuery', 'ci cd': 'CI/CD', redis: 'Redis', mysql: 'MySQL', php: 'PHP', sap: 'SAP', seo: 'SEO',
      'machine learning': 'Machine learning', fastapi: 'FastAPI', pytorch: 'PyTorch', tensorflow: 'TensorFlow',
      hubspot: 'HubSpot', quickbooks: 'QuickBooks', dbt: 'dbt', linkedin: 'LinkedIn', github: 'GitHub', ios: 'iOS', 'github actions': 'GitHub Actions',
      'next.js': 'Next.js', '.net': '.NET', 'c++': 'C++', 'c#': 'C#',
      'google cloud': 'Google Cloud', 'sql server': 'SQL Server',
    };
    const lower = text.toLowerCase();
    return map[lower] || (lower.length <= 3 ? text.toUpperCase() : text.charAt(0).toUpperCase() + text.slice(1));
  }

  function normalizeMainResume(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const skills = [...new Set((Array.isArray(raw.skills) ? raw.skills : []).map(normSkill).filter(Boolean))].slice(0, 80);
    const targetRoles = (Array.isArray(raw.targetRoles) ? raw.targetRoles : [])
      .map((r) => String(r || '').trim())
      .filter(Boolean)
      .slice(0, 12);
    const keywords = (Array.isArray(raw.keywords) ? raw.keywords : [])
      .map((k) => String(k || '').toLowerCase().trim())
      .filter((k) => k.length >= 3)
      .slice(0, 24);
    if (!skills.length && !targetRoles.length && !keywords.length) return null;
    return {
      id: String(raw.id || '').trim(),
      variantId: String(raw.variantId || '').trim(),
      title: String(raw.title || '').trim(),
      headline: String(raw.headline || '').trim(),
      seniority: String(raw.seniority || '').trim(),
      yearsExperience: Number.isFinite(Number(raw.yearsExperience)) ? Number(raw.yearsExperience) : 0,
      skills,
      targetRoles,
      keywords,
      versionHash: String(raw.versionHash || '').trim(),
    };
  }

  function matchJobToMainResume(job, rawMainResume) {
    const resume = normalizeMainResume(rawMainResume);
    if (!job || !resume) return null;
    const title = String(job.title || '').trim();
    const desc = String(job.description || job.jd || '').slice(0, 24000);
    const extractedSkills = Array.isArray(job.insights?.skills) ? job.insights.skills : [];
    const jobText = `${title}\n${desc}\n${extractedSkills.join(' ')}`.toLowerCase();
    const wordsSet = new Set(tokenize(jobText).map(normSkill));

    const resumeSkillSet = new Set(resume.skills);
    const matchedSkills = [];
    const missingSkills = [];
    const seenJobSkill = new Set();

    // 1. Check skills explicitly listed on the posting (highest precision for missing skills).
    for (const raw of extractedSkills) {
      const norm = normSkill(raw);
      if (!norm || seenJobSkill.has(norm)) continue;
      seenJobSkill.add(norm);
      if (resumeSkillSet.has(norm)) matchedSkills.push(displaySkill(raw));
      else missingSkills.push(displaySkill(raw));
    }

    // 2. Scan posting text for additional skills present on the Main Résumé.
    const seenMatched = new Set(matchedSkills.map(normSkill));
    for (const skill of resume.skills) {
      if (seenMatched.has(skill)) continue;
      if (hasPhrase(jobText, wordsSet, skill)) {
        seenMatched.add(skill);
        matchedSkills.push(displaySkill(skill));
      }
    }

    // 3. Role title / keyword alignment.
    const jobRoleTerms = new Set(roleTerms(title));
    const resumeRoleTerms = new Set([
      ...resume.targetRoles.flatMap(roleTerms),
      ...resume.keywords.map((k) => k.toLowerCase()),
    ]);
    let titleHits = 0;
    for (const term of jobRoleTerms) {
      if (resumeRoleTerms.has(term)) titleHits += 1;
    }
    const titleMatched = jobRoleTerms.size > 0 && titleHits > 0;
    const titleScore = jobRoleTerms.size > 0 ? Math.min(1, titleHits / Math.min(jobRoleTerms.size, 3)) : 0;

    // 4. Deterministic blend (0..100).
    let skillScore = 0;
    if (extractedSkills.length > 0) {
      const covered = extractedSkills.filter((s) => resumeSkillSet.has(normSkill(s))).length;
      skillScore = Math.min(1, covered / extractedSkills.length);
    } else if (matchedSkills.length > 0) {
      skillScore = Math.min(1, matchedSkills.length / 6);
    }
    if (!matchedSkills.length && !missingSkills.length && !titleMatched) return null;

    const rawScore = Math.round(
      extractedSkills.length > 0
        ? skillScore * 75 + titleScore * 25
        : titleMatched
          ? Math.min(92, skillScore * 55 + titleScore * 45)
          : skillScore * 70,
    );
    const score = Math.max(0, Math.min(99, rawScore));
    const verdict =
      score >= 70 ? 'Strong fit' : score >= 45 ? 'Good fit' : score >= 25 ? 'Partial fit' : 'Stretch';

    return {
      matched: true,
      score,
      verdict,
      matchedSkills: matchedSkills.slice(0, 10),
      missingSkills: missingSkills.slice(0, 8),
      titleMatched,
      resumeId: resume.id,
      resumeTitle: resume.title || 'Main résumé',
      source: 'main-resume-local',
    };
  }

  const parts = (globalThis.__linearJobKitParts ||= {});
  parts.displaySkill = displaySkill;
  parts.normalizeMainResume = normalizeMainResume;
  parts.matchJobToMainResume = matchJobToMainResume;
})();
