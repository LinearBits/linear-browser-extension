# Chrome Web Store Listing: LinearBits for LeetCode

**Extension Name**: LinearBits - Spatial Memory Rooms for LeetCode  
**Version**: 1.0.2  
**Last Updated**: 2026-12-17

---

## 1. Store Metadata & Descriptions

### Short Description (up to 132 chars)
Unlock instant spatial algorithm retention: overlays 1:12 miniature memory rooms and invariant landmarks on LeetCode problems.

### Detailed Description
Tired of solving 300+ LeetCode problems only to freeze and blank on basic invariants when screen-sharing during high-stakes technical interviews?

**LinearBits for LeetCode** transforms algorithm practice from rote code memorization into durable spatial memory using the ancient Method of Loci (Memory Palaces).

### Key Features:
- 🏛️ **Instant Spatial Room Drawer**: On any LeetCode problem, tap the unobtrusive LinearBits icon to reveal the matching 1:12 miniature memory room.
- ⚖️ **Core Invariant Anchors**: See the non-negotiable invariant rule (e.g. why `sum > target` must decrement `right` in sorted Two Pointers) visually anchored to physical landmarks.
- 🚶 **Zero-Friction 3D Room Walks**: Jump directly into interactive 3-minute walk-and-retrieve drills on LinearBits with one click.
- 🛡️ **Interview Screen Guarantee**: Built for candidates preparing under real interview deadlines.

### Supported Patterns:
- Two Pointers & Inward Staves
- Sliding Window (Expanding & Contracting Frames)
- Monotonic Stack & Chute Ordering
- Prefix Sum & Precalculated Archives
- Graph Traversal (Archipelago BFS & DFS Flood Fill)
- Binary Tree Divide-and-Conquer
- Dynamic Programming & Topological Subproblems

---

## 2. Permissions Justifications

No API permissions and no `host_permissions`: the extension stores nothing and makes no requests.

| Content script match | Justification |
| :--- | :--- |
| `*://leetcode.com/*` | The script follows in-app URL changes, including transitions that leave the current page contents in place. The drawer stays hidden everywhere except `/problems/*`. |
| `*://*.leetcode.com/*` | Supports localized and international LeetCode subdomains. |

---

## 3. Privacy & Data Use Disclosures
- **Does this extension collect user personal data?** No.
- **Does it sell data to third parties?** No.
- **Does it track user activity across sites?** No. It runs only on `leetcode.com` and shows its drawer only on `/problems/*`.
- **Privacy Policy URL**: `https://linearbits.com/privacy`

---

## 4. Version History
- **v1.0.2**:
  - The toolbar popup provides quick links to the 3D Rooms Studio and LeetCode problems.
- **v1.0.1**:
  - The drawer now appears when a problem is opened from inside LeetCode, not only on a direct load.
  - Dropped the unused `storage` permission and `host_permissions`.
  - "Walk this Room" opens the matching LinearBits room (`/start?pattern=…#room`).
  - The closed drawer is out of the tab order; focus moves into it and back.
- **v1.0.0** (2026-10-27):
  - Initial release.
  - Injected Shadow DOM memory room drawer.
  - Automatic problem slug matching for top 40 NeetCode / Blind75 patterns.
  - Direct 1-click links to LinearBits 3-minute 3D spatial room drills.
