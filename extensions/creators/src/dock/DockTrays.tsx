import { MENU_TITLES, type MenuId } from './catalog';
import { DockPalette } from './DockPalette';
import { DockSessionTray } from './DockSessionTray';
import { DockStudioTray } from './DockStudioTray';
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

export function getMenuTitle(menu: MenuId): string {
  return MENU_TITLES[menu];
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
    case 'session':
      return <DockSessionTray {...props} />;
    case 'studio':
      return <DockStudioTray {...props} />;
    case 'palette':
      return <DockPalette {...props} />;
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
