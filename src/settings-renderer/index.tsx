//////////////////////////////////////////////////////////////////////////////////////////
//   _  _ ____ _  _ ___  ____                                                           //
//   |_/  |__| |\ | |  \ |  |    This file belongs to Kando, the cross-platform         //
//   | \_ |  | | \| |__/ |__|    pie menu. Read more on github.com/kando-menu/kando     //
//                                                                                      //
//////////////////////////////////////////////////////////////////////////////////////////

// SPDX-FileCopyrightText: Simon Schneegans <code@simonschneegans.de>
// SPDX-FileCopyrightText: KandoAir contributors
// SPDX-License-Identifier: MIT

import './index.scss';

import { WindowWithAPIs, SETTINGS_WINDOW_API } from './settings-window-api';
import { COMMON_WINDOW_API } from '../common/common-window-api';
declare const window: WindowWithAPIs;

// In KandoAir, the APIs are provided by the WebView2 bridge instead of a preload script.
Object.assign(window, { commonAPI: COMMON_WINDOW_API, settingsAPI: SETTINGS_WINDOW_API });

import React from 'react';
import { createRoot } from 'react-dom/client';
import i18next from 'i18next';

import App from './components/App';
import {
  useAppState,
  useGeneralSettings,
  useMenuSettings,
  getSelectedChild,
} from './state';
import { IconThemeRegistry } from '../common/icon-themes/icon-theme-registry';
import { Base64Theme } from '../common/icon-themes/base64-theme';
import { ensureSimpleIconsStylesheet } from '../common/icon-themes/simple-icons-theme';
import { ActionTypeRegistry } from '../common/action-type-registry';
import KeyMapper from '../common/key-mapper';

/**
 * This file is the main entry point for Kando's settings renderer process. It is
 * responsible for drawing the settings window. The window is created when the the user
 * wants to open the settings and destroyed when the user closes it. So the code below is
 * executed whenever the user opens the settings.
 */

// Wire up the the settings --------------------------------------------------------------

// Fetch all startup state in a single IPC round-trip so the first render paints fast.
window.settingsAPI.bootstrap().then(async (bootstrap) => {
  const {
    locales,
    generalSettings,
    menuSettings,
    darkMode,
    backendInfo,
    versionInfo,
    activeMenuTheme,
    selectedMenu,
    sidebarWidths,
    iconThemes,
    isMaximized,
    hasSimpleIcons,
  } = bootstrap;

  if (hasSimpleIcons) {
    ensureSimpleIconsStylesheet();
  }

  // Initialize i18next with the current locale and the english fallback locale.
  await i18next.init({
    lng: locales.current,
    fallbackLng: locales.fallbackLng,
  });

  Object.keys(locales.data).forEach((key) => {
    i18next.addResourceBundle(
      key,
      'translation',
      locales.data[key].translation,
      true,
      true
    );
  });

  Base64Theme.setHintProvider(() =>
    i18next.t('settings.icon-picker-dialog.base64-hint', {
      link: 'https://www.base64-image.de/',
    })
  );

  // Initialize the icon theme registry using bootstrapped icon theme metadata.
  await IconThemeRegistry.getInstance().init(iconThemes);

  // This will be called whenever the icons should be reloaded.
  window.settingsAPI.onReloadIconThemes(async () => {
    await IconThemeRegistry.getInstance().init();
  });

  // Initialize the keyboard layout map so shortcut recording works with IMEs.
  KeyMapper.init();

  // Validate State --------------------------------------------------------------------

  // This function is called whenever the app state or the menu settings change. It
  // makes sure that the current state is valid. For instance, if a menu is deleted, the
  // selected menu might be invalid.
  const validateState = () => {
    const { menus, collections } = useMenuSettings.getState();
    const {
      selectedMenu,
      selectMenu,
      selectedCollection,
      selectCollection,
      selectedChildPath,
      selectParent,
    } = useAppState.getState();

    // Make sure that the selected menu is valid. This could for instance happen if the
    // currently selected menu is deleted by an external event (e.g. by editing the
    // settings file) or by re-doing a previously undone deletion :).
    if (selectedMenu >= menus.length) {
      selectMenu(menus.length - 1);
      return;
    }

    // Also make sure that the selected collection is valid.
    if (selectedCollection < -1) {
      selectCollection(-1);
      return;
    }
    if (selectedCollection >= collections.length) {
      selectCollection(collections.length - 1);
      return;
    }

    // Make sure that the selected child path is valid.
    if (selectedMenu >= 0) {
      const selectedItem = getSelectedChild(menus, selectedMenu, selectedChildPath);
      if (!selectedItem) {
        selectParent();
        return;
      }
    }
  };

  useAppState.subscribe(validateState);
  useMenuSettings.subscribe(validateState);

  // Initialize the action type registry -----------------------------------------------

  ActionTypeRegistry.init(backendInfo);

  // Initialize the global state objects -----------------------------------------------

  // Make sure to not record the initial state of the menu settings in the undo history.
  useGeneralSettings.setState(generalSettings);
  useMenuSettings.temporal.getState().pause();
  useMenuSettings.setState(menuSettings);
  useMenuSettings.temporal.getState().resume();
  useAppState.setState({
    backendInfo,
    versionInfo,
    darkMode,
    menuThemes: activeMenuTheme ? [activeMenuTheme] : [],
    menuThemesLoaded: false,
    soundThemes: [],
    soundThemesLoaded: false,
    selectedMenu,
    introDialogVisible: generalSettings.showIntroductionDialog,
  });

  // Update the state whenever the settings change in the host process, suppressing
  // echo-back to the host inside the Zustand subscribers.
  let applyingFromHost = false;
  window.commonAPI.generalSettings.onChange((newSettings) => {
    applyingFromHost = true;
    try {
      useGeneralSettings.setState(newSettings);
    } finally {
      applyingFromHost = false;
    }
  });

  window.commonAPI.menuSettings.onChange((newSettings) => {
    applyingFromHost = true;
    try {
      useMenuSettings.setState(newSettings);
    } finally {
      applyingFromHost = false;
    }
  });

  window.commonAPI.darkModeChanged((darkMode) => {
    useAppState.setState({ darkMode });
    if (!useAppState.getState().menuThemesLoaded) {
      window.commonAPI
        .getMenuTheme()
        .then((theme) => {
          if (!useAppState.getState().menuThemesLoaded && theme) {
            useAppState.setState({ menuThemes: [theme] });
          }
        })
        .catch((error) => console.error('Failed to refresh active menu theme:', error));
    }
  });

  window.settingsAPI.onMenuThemesChanged((menuThemes) => {
    useAppState.setState({ menuThemes, menuThemesLoaded: true });
  });

  window.settingsAPI.onSoundThemesChanged((soundThemes) => {
    useAppState.setState({ soundThemes, soundThemesLoaded: true });
  });

  // Send the settings to the host process whenever they change.
  useGeneralSettings.subscribe((newSettings) => {
    if (!applyingFromHost) {
      window.commonAPI.generalSettings.set(newSettings);
    }
  });

  useMenuSettings.subscribe((newSettings) => {
    if (!applyingFromHost) {
      window.commonAPI.menuSettings.set({
        menus: newSettings.menus,
        collections: newSettings.collections,
      });
    }
  });

  // Make sure to never open files or links by accident when dragging them over the
  // settings window.
  window.addEventListener('dragover', (e) => e.preventDefault(), false);
  window.addEventListener('drop', (e) => e.preventDefault(), false);

  // Create the settings dialog app object.
  const root = createRoot(document.body);
  root.render(
    <React.StrictMode>
      <App initialMaximized={isMaximized} sidebarWidths={sidebarWidths} />
    </React.StrictMode>
  );
});
