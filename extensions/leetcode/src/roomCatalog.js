(function () {
  'use strict';

  const LEARN_ORIGIN = 'https://linearbits.com';
  const ROOMS = {
    'two-pointers': {
      pattern: 'Two Pointers',
      roomTitle: 'Two Pointers Hall',
      character: 'Ness',
      district: 'Lower Invariant Gates',
      linearBitsSlug: 'two-pointers',
      chamber: 'two-pointers',
      onboarding: 'two-pointers',
      invariant: 'left < right; if (sum > target) right-- else left++',
      spatialCue: 'Enter the Grand Hall. Two sentinels stand at opposite walls. The golden scale in the center tilts — too heavy, the right walker steps inward.',
    },
    'sliding-window': {
      pattern: 'Sliding Window',
      roomTitle: 'Conservatory of the Expanding Frame',
      character: 'Aria',
      district: 'Lakeside Glassworks',
      linearBitsSlug: 'sliding-window',
      chamber: 'sliding-window',
      onboarding: 'sliding-window',
      invariant: 'right pointer expands window; left pointer contracts while window condition breaks.',
      spatialCue: 'A brass frame on oiled glass rails. Aria expands the frame to the right until the glass clouds, then slides the left edge forward to clear it.',
    },
    'prefix-sum': {
      pattern: 'Prefix Sum & Cumulative Hashing',
      roomTitle: 'The Precalculated Archives',
      character: 'Vaughn',
      district: 'Central Ledger District',
      linearBitsSlug: 'prefix-sum',
      chamber: 'prefix-sum',
      onboarding: 'hash-map',
      invariant: 'sum(i..j) = prefix[j] - prefix[i-1]. Hash map checks target diff in O(1).',
      spatialCue: 'Stacked stone tablets. Rather than counting every tablet on each query, Vaughn measures the height difference between two markers.',
    },
    'monotonic-stack': {
      pattern: 'Monotonic Stack',
      roomTitle: 'The Foundry of Ordered Staves',
      character: 'Kael',
      district: 'Iron Foundry Ward',
      linearBitsSlug: 'monotonic-stack',
      chamber: 'monotonic-stack',
      onboarding: null,
      invariant: 'Strict monotonic slope; new arrival violating order pops predecessors and claims distance.',
      spatialCue: 'A chute of decreasing iron rods. When a towering rod arrives, all shorter rods in front are cast down into the crucible.',
    },
    'graph-bfs-dfs': {
      pattern: 'Graph Traversal (BFS & Island Flood Fill)',
      roomTitle: 'The Archipelago Transit Tower',
      character: 'Milo',
      district: 'Canal Works & Bridges',
      linearBitsSlug: 'graph-bfs',
      chamber: 'breadth-first-search',
      onboarding: 'bfs',
      invariant: 'Visited matrix prevents cycles; FIFO queue processes level-by-level shortest path.',
      spatialCue: 'Milo stands at the beacon tower. Lanterns light outwards ring by ring across the canal network, turning visited stones from blue to gold.',
    },
    'tree-traversal': {
      pattern: 'Binary Tree & Divide-and-Conquer',
      roomTitle: 'The Arbor of Branching Paths',
      character: 'Lyra',
      district: 'Upper Canopy Spire',
      linearBitsSlug: 'binary-tree',
      chamber: 'divide-and-conquer',
      onboarding: null,
      invariant: 'Base case returns null/0; root combines left subtree result and right subtree result.',
      spatialCue: 'A symmetrical twin-trunk redwood. Lyra climbs the trunk to the split; rope bridges stretch left and right, carrying return messages.',
    },
    'dynamic-programming': {
      pattern: 'Dynamic Programming & Memoization',
      roomTitle: 'The Tapestry of Subproblems',
      character: 'Silas',
      district: 'Weavers Quarter',
      linearBitsSlug: 'dynamic-programming',
      chamber: 'dynamic-programming',
      onboarding: 'dp',
      invariant: 'dp[i] depends only on optimal solutions to smaller subproblems; cached in table.',
      spatialCue: 'Silas weaves a geometric rug from top to bottom. Each thread knot relies precisely on the knot directly above and diagonally left.',
    },
  };

  const SLUG_MAP = {
    'two-sum': 'prefix-sum',
    'two-sum-ii-input-array-is-sorted': 'two-pointers',
    '3sum': 'two-pointers',
    '3sum-closest': 'two-pointers',
    '4sum': 'two-pointers',
    'container-with-most-water': 'two-pointers',
    'trapping-rain-water': 'two-pointers',
    'sort-colors': 'two-pointers',
    'valid-palindrome': 'two-pointers',
    'remove-duplicates-from-sorted-array': 'two-pointers',
    'squares-of-a-sorted-array': 'two-pointers',
    'longest-substring-without-repeating-characters': 'sliding-window',
    'minimum-window-substring': 'sliding-window',
    'sliding-window-maximum': 'sliding-window',
    'longest-repeating-character-replacement': 'sliding-window',
    'permutation-in-string': 'sliding-window',
    'find-all-anagrams-in-a-string': 'sliding-window',
    'fruit-into-baskets': 'sliding-window',
    'subarray-sum-equals-k': 'prefix-sum',
    'range-sum-query-immutable': 'prefix-sum',
    'product-of-array-except-self': 'prefix-sum',
    'continuous-subarray-sum': 'prefix-sum',
    'daily-temperatures': 'monotonic-stack',
    'next-greater-element-i': 'monotonic-stack',
    'next-greater-element-ii': 'monotonic-stack',
    'largest-rectangle-in-histogram': 'monotonic-stack',
    'online-stock-span': 'monotonic-stack',
    'number-of-islands': 'graph-bfs-dfs',
    'clone-graph': 'graph-bfs-dfs',
    'course-schedule': 'graph-bfs-dfs',
    'course-schedule-ii': 'graph-bfs-dfs',
    'pacific-atlantic-water-flow': 'graph-bfs-dfs',
    'word-ladder': 'graph-bfs-dfs',
    'rotting-oranges': 'graph-bfs-dfs',
    'invert-binary-tree': 'tree-traversal',
    'maximum-depth-of-binary-tree': 'tree-traversal',
    'validate-binary-search-tree': 'tree-traversal',
    'binary-tree-level-order-traversal': 'tree-traversal',
    'lowest-common-ancestor-of-a-binary-search-tree': 'tree-traversal',
    'diameter-of-binary-tree': 'tree-traversal',
    'path-sum': 'tree-traversal',
    'path-sum-ii': 'tree-traversal',
    'path-sum-iii': 'tree-traversal',
    'sum-root-to-leaf-numbers': 'tree-traversal',
    'sum-of-left-leaves': 'tree-traversal',
    'climbing-stairs': 'dynamic-programming',
    'coin-change': 'dynamic-programming',
    'house-robber': 'dynamic-programming',
    'longest-increasing-subsequence': 'dynamic-programming',
    'partition-equal-subset-sum': 'dynamic-programming',
    'minimum-path-sum': 'dynamic-programming',
    'longest-palindromic-substring': 'dynamic-programming',
  };

  // `/learn/rooms-studio?palace=algorithms-house&chamber=<chamber>&ref=leetcode_ext`
  // opens the canonical public 3D Rooms Studio directly in the matched chamber.
  function roomUrl(data) {
    const params = new URLSearchParams();
    params.set('palace', 'algorithms-house');
    if (data.chamber) params.set('chamber', data.chamber);
    params.set('ref', 'leetcode_ext');
    return `${LEARN_ORIGIN}/learn/rooms-studio?${params}`;
  }

  const PATTERN_ROOMS = Object.freeze(Object.fromEntries(
    Object.entries(ROOMS).map(([key, room]) => [key, Object.freeze({ ...room, matched: true, roomUrl: roomUrl(room) })]),
  ));

  // A keyword in the title is a guess, so the drawer offers the other rooms as well.
  const GUESSED_ROOMS = Object.freeze(Object.fromEntries(
    Object.entries(PATTERN_ROOMS).map(([key, room]) => [key, Object.freeze({ ...room, guessed: true })]),
  ));

  const UNMATCHED_ROOM = Object.freeze({
    pattern: 'Unmatched Pattern',
    roomTitle: 'Choose a Pattern Room',
    character: 'Select a pattern below',
    district: 'Algorithms House',
    linearBitsSlug: 'algorithms-house',
    chamber: '',
    onboarding: 'algorithms',
    invariant: 'Pick the algorithmic pattern for this problem to reveal its core invariant.',
    spatialCue: 'This problem is not auto-mapped yet. Pick a pattern room below to load its spatial anchor and 3D room.',
    matched: false,
    roomUrl: `${LEARN_ORIGIN}/learn/rooms-studio?palace=algorithms-house&ref=leetcode_ext`,
  });

  function extractLeetCodeSlug(pathname) {
    const match = pathname.match(/^\/problems\/([^/?#]+)/);
    return match ? match[1].trim().toLowerCase() : null;
  }

  function matchPatternRoom(rawSlug) {
    const slug = rawSlug?.trim().toLowerCase();
    if (!slug) return UNMATCHED_ROOM;
    const key = Object.prototype.hasOwnProperty.call(SLUG_MAP, slug) ? SLUG_MAP[slug] : undefined;
    if (key && Object.prototype.hasOwnProperty.call(PATTERN_ROOMS, key)) return PATTERN_ROOMS[key];

    if (slug.includes('window') || slug.includes('substring')) return GUESSED_ROOMS['sliding-window'];
    if (slug.includes('tree') || slug.includes('depth')) return GUESSED_ROOMS['tree-traversal'];
    if (slug.includes('graph') || slug.includes('island')) return GUESSED_ROOMS['graph-bfs-dfs'];
    if (slug.includes('stack') || slug.includes('temperature') || slug.includes('histogram')) return GUESSED_ROOMS['monotonic-stack'];
    if (slug.includes('sum') || slug.includes('subarray')) return GUESSED_ROOMS['prefix-sum'];
    if (slug.includes('dp') || slug.includes('coin') || slug.includes('robber')) return GUESSED_ROOMS['dynamic-programming'];

    return UNMATCHED_ROOM;
  }

  globalThis.LinearBitsRoomCatalog = Object.freeze({ PATTERN_ROOMS, UNMATCHED_ROOM, extractLeetCodeSlug, matchPatternRoom });
})();
