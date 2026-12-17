//////////////////////////////////////////////////////////////////////////////////////////
//   _  _ ____ _  _ ___  ____                                                           //
//   |_/  |__| |\ | |  \ |  |    This file belongs to Kando, the cross-platform         //
//   | \_ |  | | \| |__/ |__|    pie menu. Read more on github.com/kando-menu/kando     //
//                                                                                      //
//////////////////////////////////////////////////////////////////////////////////////////

// SPDX-FileCopyrightText: Simon Schneegans <code@simonschneegans.de>
// SPDX-License-Identifier: MIT

import { create } from 'zustand';

import pkg from '../../../package.json';
import type { GeneralSettings } from '../../common';

// Default values mirror GENERAL_SETTINGS_SCHEMA_V1 without bundling Zod into the
// renderer; parity is enforced by unit tests.
export const DEFAULT_GENERAL_SETTINGS: GeneralSettings = {
  version: pkg.version,
  locale: 'auto',
  autoStart: false,
  showIntroductionDialog: true,
  menuTheme: 'default',
  darkMenuTheme: 'default',
  menuThemeColors: {},
  darkMenuThemeColors: {},
  enableDarkModeForMenuThemes: false,
  soundTheme: 'none',
  soundVolume: 0.5,
  enableSelectionWedges: false,
  underlineQuickSelectKey: true,
  drawQuickSelectKey: false,
  fadeInDuration: 75,
  fadeOutDuration: 100,
  enableMenuAnimations: true,
  enablePointerReactiveEffects: true,
  settingsWindowColorScheme: 'system',
  settingsWindowFlavor: 'auto',
  trayIconFlavor: 'color',
  hardwareAcceleration: true,
  lazyInitialization: false,
  zoomFactor: 1,
  hideSettingsButton: false,
  settingsButtonPosition: 'bottom-right',
  maxSelectionRadius: 0,
  centerDeadZone: 50,
  minParentDistance: 150,
  dragThreshold: 15,
  keepInputFocus: false,
  hideOnFocusOut: true,
  enableMarkingMode: true,
  enableTurboMode: true,
  warpMouse: true,
  returnPointerToMenuOpeningPosition: false,
  hoverModeNeedsConfirmation: false,
  triggerCenterClickOnKeyRelease: false,
  gestureMinStrokeLength: 150,
  gestureMinStrokeAngle: 20,
  gestureJitterThreshold: 10,
  gesturePauseTimeout: 100,
  fixedStrokeLength: 0,
  rmbSelectsParent: false,
  sameShortcutBehavior: 'nothing',
  useDefaultOsShowSettingsHotkey: true,
};

// The general settings state object allows access to the settings stored in the user's
// config.json. It is always synchronized with the contents of the file, so any changes
// made in the settings dialog are immediately reflected in the file and vice versa.

/**
 * Use this hook to access the entire general settings object. Usually you will only need
 * a single setting. In this case, use useAppSetting instead.
 */
export const useGeneralSettings = create<GeneralSettings>(() => ({
  ...DEFAULT_GENERAL_SETTINGS,
  menuThemeColors: {},
  darkMenuThemeColors: {},
}));

/**
 * Use this hook to access a single setting from the general settings. This is a
 * convenience wrapper around useGeneralSettings. It returns the value and a setter
 * function.
 */
export const useGeneralSetting = <T extends keyof GeneralSettings>(key: T) => {
  const value = useGeneralSettings((state) => state[key]);
  const setValue = (newValue: GeneralSettings[T]) =>
    useGeneralSettings.setState((state) => ({ ...state, [key]: newValue }));
  return [value, setValue] as const;
};
