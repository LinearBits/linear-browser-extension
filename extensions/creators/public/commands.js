// Mirrors RecordingToolsCommand in packages/recording-tools/src/useRecordingToolsRemote.ts. Anything the
// dock sends passes through here before it reaches a page.
const TOOLS = new Set([
  'pointer',
  'laser',
  'highlight',
  'pen',
  'vanish',
  'arrow',
  'rect',
  'ellipse',
  'line',
  'step',
  'text',
  'stamp',
  'erase',
  'zoom',
  'spotlight',
  'blur',
  'loupe',
  'measure',
  'zap',
  'dom-snap',
]);
const COLORS = new Set([
  '#ffe66d',
  '#62e9ff',
  '#ff8dc6',
  '#34d399',
  '#c084fc',
  '#fb923c',
  '#f87171',
  '#ffffff',
]);
const ACTIONS = new Set([
  'undo',
  'redo',
  'clear',
  'reset-all',
  'reset-zoom',
  'close',
  'toggle-reading-guide',
  'toggle-crosshair',
  'toggle-click-ripple',
  'toggle-cursor-halo',
  'toggle-keystroke-hud',
  'toggle-comet-trail',
  'toggle-lower-third',
  'toggle-watermark',
  'toggle-complexity-badge',
  'toggle-letterbox',
  'toggle-agenda-card',
  'auto-redact-secrets',
  'restore-zapped',
  'toggle-design-mode',
  'toggle-freeze-animations',
  'toggle-scroll-lock',
  'toggle-auto-scroll',
  'toggle-spotlight-pulse',
  'export-svg',
  'request-snapshot',
]);
const BOARDS = new Set([
  'off',
  'blackboard',
  'chalkboard',
  'whiteboard',
  'blueprint',
  'dots',
  'split-board',
  'split-right',
]);

const coordinate = (value) => Number.isFinite(value) && Math.abs(value) <= 100_000;

function validRect(rect) {
  return (
    Boolean(rect) &&
    typeof rect === 'object' &&
    coordinate(rect.x) &&
    coordinate(rect.y) &&
    coordinate(rect.width) &&
    coordinate(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

export function validCommand(command) {
  if (!command || typeof command !== 'object') return false;
  switch (command.type) {
    case 'focus-rect':
      return (
        ['spotlight', 'zoom', 'frame', 'blur'].includes(command.mode) && validRect(command.rect)
      );
    case 'zap-point':
      return coordinate(command.x) && coordinate(command.y);
    case 'select':
      return TOOLS.has(command.tool);
    case 'color':
      return COLORS.has(command.color);
    case 'custom-color':
      return typeof command.color === 'string' && /^#[0-9a-fA-F]{6}$/i.test(command.color);
    case 'vanish-duration':
      return Number.isFinite(command.duration) && command.duration >= 1 && command.duration <= 60;
    case 'arrow-style':
      return ['straight', 'curved', 'double'].includes(command.style);
    case 'loupe-config':
      return (
        (command.factor === undefined || [1.5, 2, 3, 4].includes(command.factor)) &&
        (command.radius === undefined ||
          (Number.isFinite(command.radius) && command.radius >= 20 && command.radius <= 200))
      );
    case 'blur-style':
      return ['gaussian', 'pixelate'].includes(command.style);
    case 'highlight-blend':
      return ['multiply', 'screen', 'normal'].includes(command.mode);
    case 'callout-style':
      return (
        (command.size === undefined || ['standard', 'large', 'display'].includes(command.size)) &&
        (command.theme === undefined || ['dark', 'accent', 'outline'].includes(command.theme))
      );
    case 'trigger-count-in':
      return (
        command.seconds === undefined ||
        (Number.isInteger(command.seconds) && command.seconds >= 1 && command.seconds <= 10)
      );
    case 'letterbox-ratio':
      return ['2.39:1', '1.85:1', '1:1', 'cinema'].includes(command.ratio);
    case 'set-lower-third':
      return (
        typeof command.title === 'string' &&
        command.title.length <= 100 &&
        (command.subtitle === undefined ||
          (typeof command.subtitle === 'string' && command.subtitle.length <= 150))
      );
    case 'set-watermark':
      return typeof command.text === 'string' && command.text.length <= 60;
    case 'stroke-width':
      return [4, 10, 18].includes(command.width);
    case 'stroke-style':
      return ['solid', 'dashed', 'glow'].includes(command.style);
    case 'stamp-char':
      return (
        typeof command.stamp === 'string' && command.stamp.length > 0 && command.stamp.length <= 8
      );
    case 'text-prompt':
      return typeof command.text === 'string' && command.text.length <= 200;
    case 'zoom-preset':
      return [1.5, 2, 3].includes(command.scale);
    case 'spotlight-shape':
      return ['rect', 'rounded', 'circle'].includes(command.shape);
    case 'spotlight-darkness':
      return Number.isFinite(command.darkness) && command.darkness >= 20 && command.darkness <= 95;
    case 'grid-mode':
      return ['off', 'thirds', 'golden', 'square', 'center'].includes(command.grid ?? command.mode);
    case 'safe-frame':
      return ['off', '16:9', '9:16', '4:3'].includes(command.frame);
    case 'board-mode':
      return BOARDS.has(command.board ?? command.mode);
    case 'page-filter':
      return ['none', 'grayscale', 'contrast', 'invert', 'sepia'].includes(command.filter);
    case 'timer-action':
      return (
        ['toggle', 'start', 'pause', 'reset', 'preset'].includes(command.action) &&
        (command.seconds === undefined ||
          (Number.isInteger(command.seconds) && command.seconds >= 0 && command.seconds <= 7200))
      );
    case 'save-scene':
    case 'load-scene':
      return [0, 1, 2, 3, 4].includes(command.slot);
    case 'dock-position':
      return ['bottom-right', 'bottom-center', 'top-center', 'left', 'right'].includes(
        command.position,
      );
    default:
      return ACTIONS.has(command.type);
  }
}
