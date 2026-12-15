// LinearBits Learn Interview & Architecture Prep Bridge (F17).
// Concatenated into background.bundle.js by scripts/build.mjs — every top-level
// identifier is prefixed with LEARN_PREP_ / learnPrep (plus buildLearnPrepPlan).

const LEARN_PREP_TRACK_RULES = Object.freeze([
  {
    id: 'ml-ai',
    label: 'AI / ML & LLM Systems',
    re: /\b(machine learning|deep learning|pytorch|tensorflow|llm|genai|rag|nlp|computer vision|mlops|cuda)\b/i,
    patterns: [
      {
        title: 'Graph & BFS/DFS Search',
        slug: 'graphs-traversal',
        surface: 'learn/pattern-verse',
        why: 'Model pipelines, DAG execution, and beam search',
      },
      {
        title: 'Heap / Top-K Retrieval',
        slug: 'top-k-elements',
        surface: 'learn/problems',
        why: 'Vector top-k ranking, priority sampling, and schedulers',
      },
      {
        title: 'Dynamic Programming & Memoization',
        slug: 'dynamic-programming',
        surface: 'learn/pattern-verse',
        why: 'Sequence alignment, decoding, and token scoring',
      },
    ],
    rooms: [
      {
        title: 'Top-K Priority Vault',
        hash: '#p/top-k-elements',
        why: 'High-throughput candidate scoring invariants',
      },
      {
        title: 'DAG Topological Foundry',
        hash: '#p/topological-sort',
        why: 'Feature & training pipeline ordering',
      },
    ],
  },
  {
    id: 'frontend',
    label: 'Frontend & Web Platform Engineering',
    re: /\b(frontend|front-end|react|next\.js|vue|angular|svelte|css|html|accessibility|design system|ui engineer|web platform)\b/i,
    patterns: [
      {
        title: 'Trees & DOM Hierarchy Traversal',
        slug: 'tree-dfs-bfs',
        surface: 'learn/pattern-verse',
        why: 'Virtual DOM diffs, accessibility trees, and nested state',
      },
      {
        title: 'Sliding Window & Debounce Streams',
        slug: 'sliding-window',
        surface: 'learn/problems',
        why: 'Async event batching, virtualization, and rate control',
      },
      {
        title: 'Hash Maps & LRU State Caches',
        slug: 'lru-cache',
        surface: 'learn/dojo',
        why: 'Client query normalization and memoized selectors',
      },
    ],
    rooms: [
      {
        title: 'Sliding Window Frame',
        hash: '#p/sliding-window',
        why: 'Viewport virtualization & stream windowing',
      },
      {
        title: 'Tree Traversal Atrium',
        hash: '#p/tree-bfs',
        why: 'Component hierarchy & focus-trap invariants',
      },
    ],
  },
  {
    id: 'infra-cloud',
    label: 'Cloud, SRE & Platform Infrastructure',
    re: /\b(kubernetes|terraform|devops|sre|site reliability|platform engineer|infrastructure|docker|linux|istio|prometheus|observability)\b/i,
    patterns: [
      {
        title: 'Graphs, Shortest Path & Cycle Detection',
        slug: 'graphs',
        surface: 'learn/pattern-verse',
        why: 'Service dependency meshes, routing, and rollout DAGs',
      },
      {
        title: 'Intervals & Capacity Merging',
        slug: 'merge-intervals',
        surface: 'learn/problems',
        why: 'SLO burn windows, bin packing, and scheduler leases',
      },
      {
        title: 'Concurrency & Rate-Limiting Drills',
        slug: 'rate-limiter',
        surface: 'learn/dojo',
        why: 'Token buckets, backpressure, and lock-free queues',
      },
    ],
    rooms: [
      {
        title: 'Merge Intervals Control Room',
        hash: '#p/merge-intervals',
        why: 'Incident timeline & lease coalescing',
      },
      {
        title: 'Topological Rollout Lock',
        hash: '#p/topological-sort',
        why: 'Safe multi-region dependency ordering',
      },
    ],
  },
  {
    id: 'data',
    label: 'Data & Streaming Analytics Engineering',
    re: /\b(data engineer|spark|kafka|snowflake|bigquery|dbt|airflow|etl|data warehouse|flink|clickhouse)\b/i,
    patterns: [
      {
        title: 'Two Heaps & Streaming Medians',
        slug: 'two-heaps',
        surface: 'learn/pattern-verse',
        why: 'Windowed percentiles and streaming watermarks',
      },
      {
        title: 'K-Way Merge & External Sort',
        slug: 'k-way-merge',
        surface: 'learn/problems',
        why: 'LSM compaction, partitioned joins, and log merges',
      },
      {
        title: 'Prefix Sums & Range Aggregations',
        slug: 'prefix-sum',
        surface: 'learn/dojo',
        why: 'OLAP rollups and monotonic window queries',
      },
    ],
    rooms: [
      {
        title: 'K-Way Merge Sluice',
        hash: '#p/k-way-merge',
        why: 'Sorted partition fan-in invariants',
      },
      {
        title: 'Two-Heaps Balance Scale',
        hash: '#p/two-heaps',
        why: 'Live quantile tracking without full sort',
      },
    ],
  },
  {
    id: 'backend',
    label: 'Backend & Distributed Systems',
    re: /\b(backend|back-end|go|golang|rust|java|c\+\+|c#|microservices|distributed|grpc|postgres|postgresql|redis|graphql|api)\b/i,
    patterns: [
      {
        title: 'Hash Maps, Consistent Hashing & LRU',
        slug: 'hash-maps',
        surface: 'learn/pattern-verse',
        why: 'Idempotency keys, hot-shard relief, and bounded caches',
      },
      {
        title: 'Graphs, BFS/DFS & Dependency Locks',
        slug: 'graphs',
        surface: 'learn/problems',
        why: 'Deadlock detection, workflow state machines, and routing',
      },
      {
        title: 'Binary Search on Monotonic Bounds',
        slug: 'binary-search',
        surface: 'learn/dojo',
        why: 'Throughput thresholds, log-structured lookups, and quotas',
      },
    ],
    rooms: [
      {
        title: 'Two Pointers & Sliding Window',
        hash: '#p/sliding-window',
        why: 'Rolling rate-limiter & cursor pagination invariants',
      },
      {
        title: 'Monotonic Stack & Queue',
        hash: '#p/monotonic-stack',
        why: 'Load shedding and tail-latency bounds',
      },
    ],
  },
]);

const LEARN_PREP_SKILL_MODULES = Object.freeze([
  {
    match: /\b(go|golang|grpc|concurrency)\b/i,
    title: 'Go Concurrency, Contexts & Backpressure',
    surface: 'learn/tech',
    tag: 'Go / Systems',
  },
  {
    match: /\b(typescript|javascript|react|next\.js|node\.js)\b/i,
    title: 'TypeScript Runtime, Event Loop & React Rendering',
    surface: 'learn/tech',
    tag: 'TypeScript / Web',
  },
  {
    match: /\b(postgres|postgresql|mysql|sql|redis|dynamodb|mongodb)\b/i,
    title: 'Indexing, MVCC Isolation & Cache Invalidation',
    surface: 'learn/articles',
    tag: 'Storage',
  },
  {
    match: /\b(aws|gcp|azure|kubernetes|docker|terraform|kafka)\b/i,
    title: 'Distributed Queues, Partitioning & Multi-AZ Failover',
    surface: 'learn/articles',
    tag: 'Distributed',
  },
  {
    match: /\b(python|pytorch|llm|machine learning|ai)\b/i,
    title: 'Inference Latency, Eval Harnesses & Retrieval Pipelines',
    surface: 'learn/tech',
    tag: 'AI / Python',
  },
  {
    match: /\b(java|kotlin|spring|c\+\+|rust|c#)\b/i,
    title: 'Memory Layout, Lock Contention & Tail Latency',
    surface: 'learn/tech',
    tag: 'Runtime',
  },
]);

function defaultWorkspaceBase() {
  const api = globalThis.browser || globalThis.chrome;
  const configured = api?.runtime?.getManifest?.()?.homepage_url;
  if (configured) {
    try {
      return `${new URL(configured).origin}/jobs`;
    } catch {
      // Fall back below.
    }
  }
  return 'https://linearbits.com/jobs';
}

function learnPrepSiteOrigin(appBase) {
  const fallback = defaultWorkspaceBase();
  const raw = String(appBase || fallback).trim();
  try {
    const parsed = new URL(raw);
    return parsed.origin;
  } catch {
    return new URL(fallback).origin;
  }
}

function learnPrepSeniorityAdvice(seniority, title) {
  const s = `${seniority || ''} ${title || ''}`.toLowerCase();
  if (/\b(principal|staff|distinguished|architect|director|head|vp)\b/.test(s)) {
    return {
      level: 'Staff / Principal Loop',
      focus:
        'Expect multi-team architecture trade-offs, failure-domain isolation, SLA economics, and pragmatic coding under ambiguity.',
    };
  }
  if (/\b(lead|manager|engineering manager)\b/.test(s)) {
    return {
      level: 'Tech Lead / EM Loop',
      focus:
        'Balance hands-on problem decomposition with system evolution, operational readiness, and execution risk.',
    };
  }
  if (/\b(senior|sr\.?)\b/.test(s)) {
    return {
      level: 'Senior Engineering Loop',
      focus:
        'Prioritize clean invariant-driven coding, bottleneck math (QPS/storage/p99), and production edge cases.',
    };
  }
  if (/\b(intern|junior|entry|new grad|associate)\b/.test(s)) {
    return {
      level: 'Foundations & Speed Loop',
      focus:
        'Drill core pattern recognition, dry-run edge cases aloud, and state time/space complexity before coding.',
    };
  }
  return {
    level: 'Core Full-Loop Prep',
    focus:
      'Pair timed algorithmic pattern recognition with one end-to-end API & data-model design walk.',
  };
}

export function buildLearnPrepPlan(job = {}, appBase = defaultWorkspaceBase()) {
  const origin = learnPrepSiteOrigin(appBase);
  const title = String(job?.title || '').trim();
  const company = String(job?.company || '').trim();
  const skills = Array.isArray(job?.insights?.skills) ? job.insights.skills.map(String) : [];
  const corpus = [title, skills.join(' '), String(job?.description || '').slice(0, 3000)].join(' ');

  const matchedRule =
    LEARN_PREP_TRACK_RULES.find((rule) => rule.re.test(corpus)) ||
    LEARN_PREP_TRACK_RULES[LEARN_PREP_TRACK_RULES.length - 1];

  const seniority = learnPrepSeniorityAdvice(job?.insights?.seniority, title);
  const queryParams = new URLSearchParams();
  if (title) queryParams.set('role', title.slice(0, 80));
  if (company) queryParams.set('company', company.slice(0, 60));
  if (skills.length) queryParams.set('skills', skills.slice(0, 6).join(','));
  const qs = queryParams.toString() ? `?${queryParams.toString()}` : '';

  const dsaPatterns = matchedRule.patterns.map((item) => ({
    title: item.title,
    why: item.why,
    url: `${origin}/${item.surface}?pattern=${encodeURIComponent(item.slug)}`,
  }));

  const techModules = [];
  for (const mod of LEARN_PREP_SKILL_MODULES) {
    if (mod.match.test(corpus)) {
      techModules.push({
        title: mod.title,
        tag: mod.tag,
        url: `${origin}/${mod.surface}${qs}`,
      });
    }
    if (techModules.length >= 3) break;
  }
  if (techModules.length === 0) {
    techModules.push(
      {
        title: 'API Contracts, Idempotency & Data Modeling',
        tag: 'Architecture',
        url: `${origin}/learn/articles${qs}`,
      },
      {
        title: 'Algorithmic Complexity & Trade-Off Atlas',
        tag: 'Foundations',
        url: `${origin}/big-o-atlas`,
      },
    );
  }

  const memoryRooms = matchedRule.rooms.map((room) => ({
    title: room.title,
    why: room.why,
    url: `${origin}/learn/memory-rooms${room.hash}`,
  }));

  return {
    roleTrack: matchedRule.label,
    seniorityLevel: seniority.level,
    seniorityFocus: seniority.focus,
    matchedSkills: skills.slice(0, 8),
    dsaPatterns,
    techModules,
    memoryRooms,
    links: {
      learnHub: `${origin}/learn${qs}`,
      mockInterview: `${origin}/interview${qs}`,
      companyPrep: `${origin}/company-prep${company ? `?company=${encodeURIComponent(company)}` : ''}`,
      dojo: `${origin}/learn/dojo${qs}`,
      studyPlan: `${origin}/learn/plans${qs}`,
    },
  };
}
