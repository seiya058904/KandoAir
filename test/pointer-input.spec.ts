// SPDX-FileCopyrightText: KandoAir contributors
// SPDX-License-Identifier: MIT

import { expect } from 'chai';

import { Vec2 } from '../src/common';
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
});
