import type { MenuId } from './catalog';
import { InkSections } from './dockPrimitives';
import {
  DockKeysTray,
  DockLayoutTray,
  DockMoreTray,
  DockRetakesTray,
} from './DockLayoutAndSessionTrays';
import { DockPrompterTray, DockScenesTray, DockStageTray } from './DockStageAndPrompterTrays';
import { DockToolGroupTray } from './DockToolGroupTray';
import type { DockTrayProps } from './dockTrayTypes';

export type { DockTrayProps } from './dockTrayTypes';

const MENU_TITLE: Record<MenuId, string> = {
  mark: 'Mark',
  shape: 'Shapes',
  focus: 'Focus',
  privacy: 'Privacy',
  color: 'Ink',
  stage: 'Stage',
  prompter: 'Prompter',
  layout: 'Layout',
  more: 'More',
  retakes: 'Take markers',
  scenes: 'Timer & scenes',
  keys: 'Keyboard shortcuts',
};

export function getMenuTitle(menu: MenuId): string {
  return MENU_TITLE[menu];
}

export function DockTrayContent(props: DockTrayProps) {
  switch (props.menu) {
    case 'mark':
    case 'shape':
    case 'focus':
    case 'privacy':
      return <DockToolGroupTray id={props.menu} {...props} />;
    case 'color':
      return <InkSections snapshot={props.snapshot} send={props.send} />;
    case 'stage':
      return <DockStageTray {...props} />;
    case 'scenes':
      return <DockScenesTray {...props} />;
    case 'prompter':
      return <DockPrompterTray {...props} />;
    case 'layout':
      return <DockLayoutTray {...props} />;
    case 'retakes':
      return <DockRetakesTray {...props} />;
    case 'more':
      return <DockMoreTray {...props} />;
    case 'keys':
      return <DockKeysTray />;
  }
}
