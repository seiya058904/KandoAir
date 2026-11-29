// SPDX-FileCopyrightText: KandoAir contributors
// SPDX-License-Identifier: MIT

import { expect } from 'chai';

import { MenuInteractionType, ShowMenuOptions } from '../src/common';
import { GENERAL_SETTINGS_SCHEMA_V1 } from '../src/common/settings-schemata/general-settings-v1';
import { CenterText } from '../src/menu-renderer/center-text';
import { Menu } from '../src/menu-renderer/menu';
import { MenuTheme } from '../src/menu-renderer/menu-theme';
import { RenderedRootMenuItem } from '../src/menu-renderer/rendered-menu-item';

function element(events?: Map<string, (event: Partial<PointerEvent>) => void>) {
  const classes = new Set<string>();
  return {
    classList: {
      add: (...names: string[]) => names.forEach((name) => classes.add(name)),
      remove: (...names: string[]) => names.forEach((name) => classes.delete(name)),
      contains: (name: string) => classes.has(name),
      toggle: (name: string, active: boolean) =>
        active ? classes.add(name) : classes.delete(name),
    },
    style: { setProperty() {}, removeProperty() {} },
    appendChild() {},
    insertBefore() {},
    replaceChildren() {},
    addEventListener(name: string, callback: (event: Partial<PointerEvent>) => void) {
      events?.set(name, callback);
    },
  } as unknown as HTMLElement;
}

const theme = {
  maxMenuRadius: 160,
  drawChildrenBelow: true,
  createItem: () => element(),
  setCenterProperties() {},
  setChildProperties() {},
  setParentProperties() {},
} as unknown as MenuTheme;
const centerText = { hide() {}, show() {} } as unknown as CenterText;
const options: ShowMenuOptions = {
  mousePosition: { x: 320, y: 320 },
  windowSize: { x: 640, y: 640 },
  zoomFactor: 1,
  useFixedPosition: false,
  fixedMenuPosition: { x: 0.5, y: 0.5 },
  anchoredMode: false,
  hoverMode: false,
  systemIconsChanged: false,
};

describe('Menu rendering', () => {
  it('builds through grandchildren, adds deeper nodes on navigation, and releases them on close', () => {
    let keyup: (event: Partial<KeyboardEvent>) => void;
    const previousDocument = globalThis.document;
    globalThis.document = {
      addEventListener(name: string, handler: typeof keyup) {
        if (name === 'keyup') {
          keyup = handler;
        }
      },
      createElement: element,
    } as unknown as Document;

    try {
      const settings = GENERAL_SETTINGS_SCHEMA_V1.parse({ enableMenuAnimations: false });
      const menu = new Menu(element(), theme, centerText, settings);
      const leaf = { type: 'button', name: 'Action' };
      const nested = { type: 'submenu', name: 'Nested', children: [leaf] };
      const child = { type: 'submenu', name: 'Child', children: [nested] };
      const root = {
        type: 'root',
        name: 'Root',
        children: [child],
      } as RenderedRootMenuItem;
      menu.show(root, options);
      expect(nested).to.have.property('renderData');
      expect(leaf).not.to.have.property('renderData');
      keyup({ key: '1', type: 'keyup' });
      expect(leaf).to.have.nested.property('renderData.path').that.deep.equals([0, 0, 0]);
      menu.triggerInteraction(MenuInteractionType.eCloseSubmenu);
      menu.clear();
      expect(nested).not.to.have.property('renderData');
      expect(leaf).not.to.have.property('renderData');
      menu.show(root, options);
      expect(leaf).not.to.have.property('renderData');
    } finally {
      globalThis.document = previousDocument;
    }
  });

  it('closes without executing the pressed item if the release is outside the selection radius', () => {
    const previousDocument = globalThis.document;
    globalThis.document = {
      addEventListener() {},
      createElement: element,
    } as unknown as Document;

    try {
      const settings = GENERAL_SETTINGS_SCHEMA_V1.parse({
        enableMenuAnimations: false,
        maxSelectionRadius: 100,
      });
      const events = new Map<string, (event: Partial<PointerEvent>) => void>();
      const menu = new Menu(element(events), theme, centerText, settings);
      const root = {
        type: 'root',
        name: 'Root',
        children: [{ type: 'button', name: 'Action' }],
      } as RenderedRootMenuItem;
      const actions: MenuInteractionType[] = [];
      menu.on('interaction', (type) => actions.push(type));
      menu.show(root, options);

      const pointer = {
        clientY: 320,
        button: 0,
        preventDefault() {},
        stopPropagation() {},
      };
      events.get('pointerdown')({ ...pointer, clientX: 418 });
      events.get('pointerup')({ ...pointer, clientX: 422 });
      menu.clear();

      expect(actions).to.include(MenuInteractionType.eCloseMenu);
      expect(actions).not.to.include(MenuInteractionType.eSelectButton);
    } finally {
      globalThis.document = previousDocument;
    }
  });
});
