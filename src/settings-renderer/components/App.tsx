//////////////////////////////////////////////////////////////////////////////////////////
//   _  _ ____ _  _ ___  ____                                                           //
//   |_/  |__| |\ | |  \ |  |    This file belongs to Kando, the cross-platform         //
//   | \_ |  | | \| |__/ |__|    pie menu. Read more on github.com/kando-menu/kando     //
//                                                                                      //
//////////////////////////////////////////////////////////////////////////////////////////

// SPDX-FileCopyrightText: Simon Schneegans <code@simonschneegans.de>
// SPDX-License-Identifier: MIT

import { WindowWithAPIs } from '../settings-window-api';
declare const window: WindowWithAPIs;

import React from 'react';
import { Tooltip } from 'react-tooltip';
import MouseTrap from 'mousetrap';
import classNames from 'classnames/bind';

import type { SettingsWindowSidebarWidths } from '../../common';
import { useAppState, useGeneralSetting, useMenuSettings } from '../state';
import { MenuList, CollectionList } from './menu-list';
import { MenuPreview, PreviewHeader, PreviewFooter } from './menu-preview';
import { Properties } from './menu-properties';
import { Note, Sidebar, WindowControls } from './common';

/* eslint-disable @typescript-eslint/naming-convention */
const GeneralSettingsDialog = React.lazy(() => import('./dialogs/GeneralSettingsDialog'));
const AboutDialog = React.lazy(() => import('./dialogs/AboutDialog'));
const IntroDialog = React.lazy(() => import('./dialogs/IntroDialog'));
const MenuThemesDialog = React.lazy(() => import('./dialogs/MenuThemesDialog'));
/* eslint-enable @typescript-eslint/naming-convention */

import * as classes from './App.module.scss';
const cx = classNames.bind(classes);

/**
 * This is the main component of the settings dialog. It manages the layout of the
 * different components: the menu list on the left, the menu preview in the center, and
 * the properties on the right. It also handles global shortcuts for undo and redo, and
 * sets the color scheme of the body element based on the user's settings.
 */
export default function App({
  sidebarWidths,
  initialMaximized,
}: {
  readonly sidebarWidths: SettingsWindowSidebarWidths;
  readonly initialMaximized: boolean;
}) {
  const [settingsWindowColorScheme] = useGeneralSetting('settingsWindowColorScheme');
  const [settingsWindowFlavor] = useGeneralSetting('settingsWindowFlavor');
  const backend = useAppState((state) => state.backendInfo);
  const settingsDialogVisible = useAppState((state) => state.settingsDialogVisible);
  const aboutDialogVisible = useAppState((state) => state.aboutDialogVisible);
  const introDialogVisible = useAppState((state) => state.introDialogVisible);
  const themesDialogVisible = useAppState((state) => state.themesDialogVisible);
  const settingsWindowBanner = backend?.settingsWindowBanner;

  // Keep lazy dialogs mounted after their first open so Modal fade-out transitions play.
  const [mountedGeneral, setMountedGeneral] = React.useState(settingsDialogVisible);
  const [mountedAbout, setMountedAbout] = React.useState(aboutDialogVisible);
  const [mountedIntro, setMountedIntro] = React.useState(introDialogVisible);
  const [mountedThemes, setMountedThemes] = React.useState(themesDialogVisible);

  React.useEffect(() => {
    if (settingsDialogVisible) {
      setMountedGeneral(true);
    }
  }, [settingsDialogVisible]);
  React.useEffect(() => {
    if (aboutDialogVisible) {
      setMountedAbout(true);
    }
  }, [aboutDialogVisible]);
  React.useEffect(() => {
    if (introDialogVisible) {
      setMountedIntro(true);
    }
  }, [introDialogVisible]);
  React.useEffect(() => {
    if (themesDialogVisible) {
      setMountedThemes(true);
    }
  }, [themesDialogVisible]);

  // Bind global undo/redo shortcuts.
  React.useEffect(() => {
    MouseTrap.bind('mod+z', () => {
      useMenuSettings.temporal.getState().undo();
      return false;
    });
    MouseTrap.bind(['mod+y', 'mod+shift+z'], () => {
      useMenuSettings.temporal.getState().redo();
      return false;
    });

    return () => {
      MouseTrap.unbind('mod+z');
      MouseTrap.unbind(['mod+y', 'mod+shift+z']);
    };
  }, []);

  // Set the global color scheme to the body element.
  React.useLayoutEffect(() => {
    const body = document.body;

    if (settingsWindowColorScheme === 'system') {
      body.classList.add('systemColors');
    }
    if (settingsWindowColorScheme === 'light') {
      body.classList.add('lightColors');
    }
    if (settingsWindowColorScheme === 'dark') {
      body.classList.add('darkColors');
    }
    return () => {
      body.classList.remove('systemColors');
      body.classList.remove('lightColors');
      body.classList.remove('darkColors');
    };
  }, [settingsWindowColorScheme]);

  // The first commit already uses the saved widths. Notify the host only once, including
  // when React repeats effects in development.
  const readySent = React.useRef(false);
  React.useLayoutEffect(() => {
    if (!readySent.current) {
      readySent.current = true;
      window.settingsAPI.settingsWindowReady();
    }
  }, []);

  const onLeftSidebarWidthChanged = React.useCallback((width: number) => {
    window.settingsAPI.setSidebarWidth('left', width);
  }, []);

  const onRightSidebarWidthChanged = React.useCallback((width: number) => {
    window.settingsAPI.setSidebarWidth('right', width);
  }, []);

  return (
    <>
      <div
        className={cx({
          outerContainer: true,
          transparentLightFlavor: settingsWindowFlavor === 'transparent-light',
          transparentDarkFlavor: settingsWindowFlavor === 'transparent-dark',
          transparentSystemFlavor: settingsWindowFlavor === 'transparent-system',
          sakuraLightFlavor: settingsWindowFlavor === 'sakura-light',
          sakuraDarkFlavor: settingsWindowFlavor === 'sakura-dark',
          sakuraSystemFlavor: settingsWindowFlavor === 'sakura-system',
        })}>
        <div
          className={cx({
            innerContainer: true,
          })}>
          <Sidebar
            initialWidth={sidebarWidths.left}
            mainDirection="row"
            position="left"
            onWidthChanged={onLeftSidebarWidthChanged}>
            <CollectionList />
            <MenuList />
          </Sidebar>
          <div
            className={cx({
              centerArea: true,
            })}>
            <PreviewHeader />
            <MenuPreview />
            <PreviewFooter />
          </div>
          <Sidebar
            initialWidth={sidebarWidths.right}
            mainDirection="column"
            position="right"
            onWidthChanged={onRightSidebarWidthChanged}>
            <Properties />
          </Sidebar>
        </div>
        {Boolean(settingsWindowBanner) && (
          <div
            className={cx({
              bannerBackground: true,
            })}>
            <Note isCentered useMarkdown noteStyle="warning">
              {settingsWindowBanner}
            </Note>
          </div>
        )}
        <React.Suspense fallback={null}>
          {mountedGeneral ? <GeneralSettingsDialog /> : null}
          {mountedAbout ? <AboutDialog /> : null}
          {mountedIntro ? <IntroDialog /> : null}
          {mountedThemes ? <MenuThemesDialog /> : null}
        </React.Suspense>
      </div>
      <WindowControls initialMaximized={initialMaximized} />
      <Tooltip
        delayShow={500}
        id="main-tooltip"
        openEvents={{
          click: true,
          mouseover: true,
          focus: true,
        }}
      />
    </>
  );
}
