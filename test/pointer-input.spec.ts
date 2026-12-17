// SPDX-FileCopyrightText: KandoAir contributors
// SPDX-License-Identifier: MIT

import { expect } from 'chai';

import { Vec2 } from '../src/common';
import { GestureDetector } from '../src/menu-renderer/input-methods/gesture-detector';
import { PointerInput } from '../src/menu-renderer/input-methods/pointer-input';
import { ButtonState, InputState } from '../src/menu-renderer/input-methods/input-method';

function mouse(x: number, y: number, button = 0): MouseEvent {
  return {
    clientX: x,
    clientY: y,
    button,
    preventDefault() {},
    stopPropagation() {},
  } as MouseEvent;
}

function openMenu() {
  const pointer = new PointerInput();
  let latest: InputState;
  const selections: Array<{ selected: Vec2; hitTested: Vec2 }> = [];
  pointer.onUpdateState((state) => {
    latest = state;
  });
  pointer.onSelection((selected) => {
    selections.push({ selected, hitTested: latest.absolutePosition });
  });
  pointer.enableHoverMode = false;
  pointer.onShowMenu(false);
  pointer.setCurrentCenter({ x: 300, y: 300 }, 40);
  return { pointer, selections };
}

describe('Menu pointer input', () => {
  it('hit-tests the release position when it crosses another wedge before the next move', () => {
    const { pointer, selections } = openMenu();
    pointer.onPointerDownEvent(mouse(300, 300));
    pointer.onMotionEvent(mouse(300, 230));
    pointer.onPointerUpEvent(mouse(370, 300));
    expect(selections).to.deep.equal([
      { selected: { x: 370, y: 300 }, hitTested: { x: 370, y: 300 } },
    ]);
  });

  it('enters marking mode on the first motion past the drag threshold', () => {
    const { pointer } = openMenu();
    let button: ButtonState;
    pointer.onUpdateState((state) => {
      button = state.button;
    });
    pointer.onPointerDownEvent(mouse(300, 300));
    pointer.onMotionEvent(mouse(350, 300));
    expect(button).to.equal(ButtonState.eDragged);
  });

  it('ignores release after pointer cancellation or hiding', () => {
    const { pointer, selections } = openMenu();
    pointer.onPointerDownEvent(mouse(350, 300));
    pointer.onPointerCancelEvent();
    pointer.onPointerUpEvent(mouse(350, 300));
    pointer.onPointerDownEvent(mouse(350, 300));
    pointer.onHideMenu();
    pointer.onPointerUpEvent(mouse(350, 300));
    expect(selections).to.have.lengthOf(0);
  });

  it('ignores keyup events after hiding even with triggerCenterClickOnKeyRelease', () => {
    const { pointer, selections } = openMenu();
    pointer.enableTurboMode = true;
    pointer.triggerCenterClickOnKeyRelease = true;
    pointer.onHideMenu();
    pointer.onKeyUpEvent({
      key: 'a',
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      altKey: false,
    } as KeyboardEvent);
    expect(selections).to.have.lengthOf(0);
  });

  it('resets fixedStrokeLength gestures cleanly at idealCoords without overshoot carry-over', () => {
    const detector = new GestureDetector();
    detector.centerDeadZone = 50;
    detector.fixedStrokeLength = 50;
    const emitted: Vec2[] = [];
    detector.on('selection', (coords: Vec2) => emitted.push(coords));

    detector.onMotionEvent({ x: 0, y: 0 });
    detector.onMotionEvent({ x: 250, y: 0 });
    // This triggers the first selection at (100, 0) and must not overwrite strokeEnd with (260, 0).
    detector.onMotionEvent({ x: 260, y: 0 });
    expect(emitted).to.deep.equal([{ x: 100, y: 0 }]);

    // A tiny move near (100, 0) must not immediately trigger a second selection.
    detector.onMotionEvent({ x: 110, y: 0 });
    expect(emitted).to.have.lengthOf(1);
  });
});
