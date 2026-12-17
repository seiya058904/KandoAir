// SPDX-FileCopyrightText: KandoAir contributors
// SPDX-License-Identifier: MIT

import { expect } from 'chai';

import { MenuInteractionType, ShowMenuOptions } from '../src/common';
import { GENERAL_SETTINGS_SCHEMA_V1 } from '../src/common/settings-schemata/general-settings-v1';
import { CenterText } from '../src/menu-renderer/center-text';
import { Menu } from '../src/menu-renderer/menu';
import { MenuTheme } from '../src/menu-renderer/menu-theme';
import { RenderedRootMenuItem } from '../src/menu-renderer/rendered-menu-item';

function element(
  events?: Map<string, (event: Partial<PointerEvent>) => void>,
  styleProps?: Map<string, string>
) {
  const classes = new Set<string>();
  return {
    classList: {
      add: (...names: string[]) => names.forEach((name) => classes.add(name)),
      remove: (...names: string[]) => names.forEach((name) => classes.delete(name)),
      contains: (name: string) => classes.has(name),
      toggle: (name: string, active: boolean) =>
        active ? classes.add(name) : classes.delete(name),
    },
    style: {
      setProperty(name: string, value: string) {
        styleProps?.set(name, value);
      },
      removeProperty(name: string) {
        styleProps?.delete(name);
      },
    },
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
    let keydown: (event: Partial<KeyboardEvent>) => void;
    let keyup: (event: Partial<KeyboardEvent>) => void;
    const previousDocument = globalThis.document;
    globalThis.document = {
      addEventListener(name: string, handler: typeof keyup) {
        if (name === 'keydown') {
          keydown = handler;
        } else if (name === 'keyup') {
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
      keydown({ key: '1', type: 'keydown' });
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

  it('ignores stray quick-select or Enter keyup when keydown occurred before menu opened', () => {
    let keydown: (event: Partial<KeyboardEvent>) => void;
    let keyup: (event: Partial<KeyboardEvent>) => void;
    const previousDocument = globalThis.document;
    globalThis.document = {
      addEventListener(name: string, handler: typeof keyup) {
        if (name === 'keydown') {
          keydown = handler;
        } else if (name === 'keyup') {
          keyup = handler;
        }
      },
      createElement: element,
    } as unknown as Document;

    try {
      const settings = GENERAL_SETTINGS_SCHEMA_V1.parse({ enableMenuAnimations: false });
      const menu = new Menu(element(), theme, centerText, settings);
      const root = {
        type: 'root',
        name: 'Root',
        children: [{ type: 'button', name: 'First' }],
      } as RenderedRootMenuItem;
      const actions: MenuInteractionType[] = [];
      menu.on('interaction', (type) => actions.push(type));
      menu.show(root, options);

      // Simulate releasing the non-modifier key of a trigger shortcut like Alt+1
      // after Alt was already released: no keydown was observed while open.
      keyup({ key: '1', type: 'keyup' });
      keyup({ key: 'Enter', type: 'keyup' });
      expect(actions).not.to.include(MenuInteractionType.eSelectButton);

      // Once pressed while open, releasing selects the item normally.
      keydown({ key: '1', type: 'keydown' });
      keyup({ key: '1', type: 'keyup' });
      expect(actions).to.include(MenuInteractionType.eSelectButton);
      menu.clear();
    } finally {
      globalThis.document = previousDocument;
    }
  });

  it('escapes quotes and backslashes in --quick-select-key CSS strings', () => {
    const previousDocument = globalThis.document;
    const propsByName = new Map<string, Map<string, string>>();
    const recordingTheme = {
      ...theme,
      createItem: (item: { name: string }) => {
        const props = new Map<string, string>();
        propsByName.set(item.name, props);
        return element(undefined, props);
      },
    } as unknown as MenuTheme;
    globalThis.document = {
      addEventListener() {},
      createElement: element,
    } as unknown as Document;

    try {
      const settings = GENERAL_SETTINGS_SCHEMA_V1.parse({ enableMenuAnimations: false });
      const menu = new Menu(element(), recordingTheme, centerText, settings);
      const root = {
        type: 'root',
        name: 'Root',
        children: [
          {
            type: 'button',
            name: 'Quote',
            selectWorkflow: { quickSelectKey: "'", actions: [] },
          },
          {
            type: 'button',
            name: 'Slash',
            selectWorkflow: { quickSelectKey: '\\', actions: [] },
          },
        ],
      } as RenderedRootMenuItem;
      menu.show(root, options);
      expect(propsByName.get('Quote')?.get('--quick-select-key')).to.equal('"\'"');
      expect(propsByName.get('Slash')?.get('--quick-select-key')).to.equal('"\\\\"');
      menu.clear();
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

  it('clamps near-edge openings and emits accurate move-pointer deltas on a 4K 175% DPI viewport', () => {
    const previousDocument = globalThis.document;
    globalThis.document = {
      addEventListener() {},
      createElement: element,
    } as unknown as Document;

    try {
      const settings = GENERAL_SETTINGS_SCHEMA_V1.parse({
        enableMenuAnimations: false,
        warpMouse: true,
      });
      const menu = new Menu(element(), theme, centerText, settings);
      const root = {
        type: 'root',
        name: 'Root',
        children: [{ type: 'button', name: 'Action' }],
      } as RenderedRootMenuItem;
      const pointerMoves: Array<{ x: number; y: number }> = [];
      menu.on('move-pointer', (delta) => pointerMoves.push(delta));

      const uhd175Viewport = { x: 3840 / 1.75, y: 2076 / 1.75 };
      menu.show(root, {
        ...options,
        windowSize: uhd175Viewport,
        mousePosition: { x: 3800 / 1.75, y: 2050 / 1.75 },
      });
      expect(pointerMoves).to.deep.equal([{ x: -137, y: -145 }]);
      menu.clear();

      // Center opening on 4K 175% should require no clamping warp.
      pointerMoves.length = 0;
      menu.show(root, {
        ...options,
        windowSize: uhd175Viewport,
        mousePosition: { x: 1920 / 1.75, y: 1038 / 1.75 },
      });
      expect(pointerMoves).to.deep.equal([]);
      menu.clear();

      // Fixed-position center opening warps the pointer directly to the viewport center.
      pointerMoves.length = 0;
      menu.show(root, {
        ...options,
        windowSize: uhd175Viewport,
        mousePosition: { x: 320, y: 320 },
        useFixedPosition: true,
        fixedMenuPosition: { x: 0.5, y: 0.5 },
      });
      expect(pointerMoves).to.have.lengthOf(1);
      expect(pointerMoves[0].x).to.be.closeTo(uhd175Viewport.x * 0.5 - 320, 1e-6);
      expect(pointerMoves[0].y).to.be.closeTo(uhd175Viewport.y * 0.5 - 320, 1e-6);
      menu.clear();
    } finally {
      globalThis.document = previousDocument;
    }
  });
});
