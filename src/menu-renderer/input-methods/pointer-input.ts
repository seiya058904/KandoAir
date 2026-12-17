//////////////////////////////////////////////////////////////////////////////////////////
//   _  _ ____ _  _ ___  ____                                                           //
//   |_/  |__| |\ | |  \ |  |    This file belongs to Kando, the cross-platform         //
//   | \_ |  | | \| |__/ |__|    pie menu. Read more on github.com/kando-menu/kando     //
//                                                                                      //
//////////////////////////////////////////////////////////////////////////////////////////

// SPDX-FileCopyrightText: Simon Schneegans <code@simonschneegans.de>
// SPDX-License-Identifier: MIT

import * as math from '../../common/math';
import { Vec2, SelectionSource } from '../../common';
import { InputMethod, ButtonState, InputState, SelectionType } from './input-method';
import { GestureDetector } from './gesture-detector';

/**
 * This class detects mouse gestures. It listens to motion, button, and key events and
 * calls the InputMethod's callbacks accordingly. It supports the so-called "Marking Mode"
 * and the "Turbo Mode". In marking mode, items can be dragged around and are selected
 * when the mouse is stationary for some time or makes a sharp turn. "Turbo Mode" works
 * similar to marking mode, but requires a modifier key to be pressed instead of the mouse
 * button.
 */
export class PointerInput extends InputMethod {
  /**
   * This is the threshold in pixels which is used to differentiate between a click and a
   * drag. If the mouse is moved more than this threshold before the mouse button is
   * released, an item is dragged.
   */
  public dragThreshold = 15;

  /** If enabled, items can be selected by dragging the mouse over them. */
  public enableMarkingMode = true;

  /**
   * If enabled, items can be selected by hovering over them while holding down a keyboard
   * key.
   */
  public enableTurboMode = true;

  /**
   * If enabled, items can be selected by hovering over them. Like turbo mode without any
   * key. This is very advanced, but extremely fast.
   */
  public enableHoverMode = true;

  /** If set to true, the hover mode will only select final actions with a mouse click. */
  public hoverModeNeedsConfirmation = false;

  /**
   * If enabled, pressing a key while hovering over the center of a menu will trigger the
   * center-click workflow.
   */
  public triggerCenterClickOnKeyRelease = false;

  /**
   * This is used to detect gestures in "Marking Mode" and "Turbo Mode". It is fed with
   * motion events and emits a selection event if either the mouse pointer was stationary
   * for some time or if the mouse pointer made a sharp turn.
   */
  public gestureDetector: GestureDetector = new GestureDetector();

  /** The current pointer position. */
  private pointerPosition: Vec2 = { x: 0, y: 0 };

  /** The current input state. */
  private buttonState = ButtonState.eReleased;

  /**
   * If set to true, the turbo mode can only be activated after a key is released. This is
   * useful if the menu is not opened under the mouse pointer.
   */
  private deferredTurboMode = false;

  /** The position where the mouse was when the user pressed a mouse button the last time. */
  private clickPosition: Vec2 = { x: 0, y: 0 };

  /** The position where the mouse was when the user pressed a keyboard key the last time. */
  private keydownPosition: Vec2 = { x: 0, y: 0 };

  /** The position of the currently selected submenu. */
  private centerPosition: Vec2 = { x: 0, y: 0 };

  /** The interactive radius of the currently selected item. */
  private centerRadius = 0;

  private active = false;

  /** Creates a new PointerInput instance. */
  constructor() {
    super();

    // Forward selection events from the gesture detector. In hover mode, we select any
    // item that is hovered over. In marking and turbo mode, we only select submenus via
    // gestures, final lactions need to be selected by pointer-up events.
    this.gestureDetector.on('selection', (position: Vec2) => {
      this.selectCallback(
        position,
        this.enableHoverMode && !this.hoverModeNeedsConfirmation
          ? SelectionType.eActiveItem
          : SelectionType.eSubmenuOnly,
        SelectionSource.eGesture
      );
    });
  }

  /** @inheritdoc */
  public setCurrentCenter(center: Vec2, radius: number) {
    this.update(center, center, this.buttonState);
    this.gestureDetector.reset();
    this.gestureDetector.onMotionEvent(center);
    this.keydownPosition = center;
    this.centerRadius = radius;
  }

  /** Starts accepting input for a newly shown menu. */
  public onShowMenu(deferTurboMode: boolean) {
    this.active = true;
    this.buttonState = ButtonState.eReleased;
    this.deferredTurboMode = deferTurboMode;
  }

  /** Cancels the current gesture and ignores input until the next opening. */
  public onHideMenu() {
    this.active = false;
    this.gestureDetector.reset();
    this.clickPosition = null;
    this.buttonState = ButtonState.eReleased;
  }

  /*
   * This method should be called when the pointer is moved.
   *
   * @param event The mouse event.
   */
  public onMotionEvent(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();

    if (!this.active) {
      return;
    }

    // Chromium already aligns continuous pointer moves to frames and dispatches pending
    // moves before discrete input. Process all delivered moves in that order.
    const position = { x: event.clientX, y: event.clientY };
    let newButtonState = this.buttonStateAt(position);

    // We check if the turbo mode should be activated. This is the case if any key is
    // pressed and the mouse is moved more than this.dragThreshold since the last keydown
    // event. Also, the turbo mode is activated if any modifier key is pressed.
    let shouldEnterTurboMode = false;
    const canEnterTurboMode =
      (this.enableTurboMode || this.enableHoverMode) &&
      !this.deferredTurboMode &&
      this.buttonState !== ButtonState.eDragged;

    if (canEnterTurboMode) {
      if (
        this.enableHoverMode ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey
      ) {
        shouldEnterTurboMode =
          math.getDistance(position, this.keydownPosition) > this.dragThreshold;
      }
    }

    if (shouldEnterTurboMode) {
      newButtonState = ButtonState.eDragged;
    }

    // Store the absolute mouse position, as well as the mouse position, distance, and
    // angle relative to the currently selected item.
    this.update(position, this.centerPosition, newButtonState);

    // This can potentially lead to a selection event.
    if (this.buttonState === ButtonState.eDragged) {
      this.gestureDetector.onMotionEvent(this.pointerPosition);
    }
  }

  /**
   * This method should be called when a mouse button is pressed.
   *
   * @param event The mouse event.
   */
  public onPointerDownEvent(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();

    if (!this.active) {
      return;
    }

    // Go back or hide the menu on right click events.
    if (event.button === 2) {
      this.closeCallback();
      return;
    }

    // Go back using the mouse back button.
    if (event.button === 3) {
      this.selectCallback(
        this.pointerPosition,
        SelectionType.eParent,
        SelectionSource.eClick
      );
      return;
    }

    this.clickPosition = { x: event.clientX, y: event.clientY };

    // Store the absolute mouse position, as well as the mouse position, distance, and
    // angle relative to the currently selected item.
    this.update(this.clickPosition, this.centerPosition, ButtonState.eClicked);

    // A new gesture may start here.
    this.gestureDetector.reset();
  }

  /**
   * This method should be called when a mouse button is released.
   *
   * @param event The mouse event.
   */
  public onPointerUpEvent(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();

    if (!this.active || event.button === 2 || event.button === 3) {
      return;
    }

    this.gestureDetector.reset();

    const position = { x: event.clientX, y: event.clientY };
    const button = this.buttonStateAt(position);
    const clickSelection = button === ButtonState.eClicked;

    // Do not trigger marking-mode selections on the center item.
    const markingModeSelection =
      button === ButtonState.eDragged &&
      math.getDistance(position, this.centerPosition) > this.centerRadius;
    if (clickSelection || markingModeSelection) {
      // Refresh hover before selecting, including releases between two motion samples.
      this.update(position, this.centerPosition, button);
      this.selectCallback(position, SelectionType.eActiveItem, SelectionSource.eClick);
    }

    this.clickPosition = null;

    // Store the absolute mouse position, as well as the mouse position, distance, and
    // angle relative to the currently selected item.
    if (this.active) {
      this.update(position, this.centerPosition, ButtonState.eReleased);
    }
  }

  /** Ends a canceled mouse, touch or pen gesture without selecting an item. */
  public onPointerCancelEvent() {
    if (!this.active) {
      return;
    }
    this.gestureDetector.reset();
    this.clickPosition = null;
    this.update(this.pointerPosition, this.centerPosition, ButtonState.eReleased);
  }

  /** This method should be called when a key is pressed. */
  public onKeyDownEvent() {
    if (!this.deferredTurboMode) {
      this.keydownPosition = {
        x: this.pointerPosition.x,
        y: this.pointerPosition.y,
      };
    }
  }

  /**
   * This method should be called when a key is released.
   *
   * @param event The keyboard event.
   */
  public onKeyUpEvent(event: KeyboardEvent) {
    // Key-up events only matter while the menu is active and turbo mode is enabled.
    if (!this.active || !this.enableTurboMode) {
      return;
    }

    // On some (all?) Linux environments, event.metaKey is not false even if the key has
    // been released with this event. Therefore, we explicitly check if the key was
    // released: https://github.com/kando-menu/kando/issues/788
    const stillAnyModifierPressed =
      event.ctrlKey ||
      (event.key === 'Meta' ? false : event.metaKey) ||
      event.shiftKey ||
      event.altKey;

    if (!stillAnyModifierPressed) {
      this.deferredTurboMode = false;

      // Only if triggerCenterClickOnKeyRelease is enabled, we trigger the center-click-
      // workflow when a key is released while hovering over the center of a menu. Else,
      // we do not trigger selections on the center item in turbo mode.
      let triggerSelection = false;

      if (this.triggerCenterClickOnKeyRelease) {
        triggerSelection = true;
      } else {
        triggerSelection =
          this.buttonState === ButtonState.eDragged &&
          math.getDistance(this.pointerPosition, this.centerPosition) > this.centerRadius;
      }

      if (triggerSelection) {
        this.gestureDetector.reset();
        this.selectCallback(
          this.pointerPosition,
          SelectionType.eActiveItem,
          SelectionSource.eGesture
        );
      }

      this.update(this.pointerPosition, this.centerPosition, ButtonState.eReleased);
    }
  }

  // Private interface -------------------------------------------------------------------

  private buttonStateAt(position: Vec2): ButtonState {
    if (
      this.buttonState === ButtonState.eClicked &&
      this.clickPosition &&
      math.getDistance(position, this.clickPosition) >= this.dragThreshold
    ) {
      return this.enableMarkingMode ? ButtonState.eDragged : ButtonState.eReleased;
    }
    return this.buttonState;
  }

  /**
   * Store the absolute mouse position, as well as the current center of the menu, and the
   * current button state. If either of these values changed, a new state will be
   * emitted.
   *
   * @param pointer The current pointer coordinates.
   * @param center The current center of the menu.
   * @param button The current button state.
   */
  private update(pointer: Vec2, center: Vec2, button: ButtonState) {
    if (
      this.centerPosition.x !== center.x ||
      this.centerPosition.y !== center.y ||
      this.buttonState !== button ||
      this.pointerPosition.x !== pointer.x ||
      this.pointerPosition.y !== pointer.y
    ) {
      this.centerPosition = center;
      this.buttonState = button;
      this.pointerPosition = pointer;

      const toPointer = math.subtract(pointer, center);

      const state: InputState = {
        button,
        absolutePosition: pointer,
        relativePosition: toPointer,
        distance: math.getLength(toPointer),
        angle: math.getAngle(toPointer),
      };

      this.stateCallback(state);
    }
  }
}
