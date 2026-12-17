//////////////////////////////////////////////////////////////////////////////////////////
//   _  _ ____ _  _ ___  ____                                                           //
//   |_/  |__| |\ | |  \ |  |    This file belongs to Kando, the cross-platform         //
//   | \_ |  | | \| |__/ |__|    pie menu. Read more on github.com/kando-menu/kando     //
//                                                                                      //
//////////////////////////////////////////////////////////////////////////////////////////

// SPDX-FileCopyrightText: Simon Schneegans <code@simonschneegans.de>
// SPDX-License-Identifier: MIT

import { WindowWithAPIs } from '../../settings-window-api';
declare const window: WindowWithAPIs;

import React from 'react';
import i18next from 'i18next';
import { TbBackspaceFilled, TbReload } from 'react-icons/tb';

import {
  Popover,
  ThemedIcon,
  Button,
  Note,
  Base64IconPicker,
  GridIconPicker,
  Dropdown,
} from '.';

import { IconThemeRegistry } from '../../../common/icon-themes/icon-theme-registry';
import { ensureSimpleIconsStylesheet } from '../../../common/icon-themes/simple-icons-theme';
import { useAppState } from '../../state';

import * as classes from './IconChooserButton.module.scss';

type Props = {
  /** Function to call when the color is changed. */
  readonly onChange?: (icon: string, theme: string) => void;

  /** Name of the icon. */
  readonly icon: string;

  /** Name of the icon theme. */
  readonly theme: string;

  /** The size of the icon. */
  readonly iconSize?: number | string;

  /** Size of the button. Defaults to 'medium'. */
  readonly buttonSize?: 'small' | 'medium' | 'large';

  /** Forwarded to the button component. */
  readonly isGrouped?: boolean;

  /** Forwards the variant to the button component. Defaults to 'secondary'. */
  readonly variant?: 'primary' | 'secondary' | 'invisible' | 'tool' | 'pill';
};

/**
 * This stores the last icon theme selected by the user in the icon picker. It is used to
 * reopen the icon picker with the same theme when the user opens it again.
 */
let lastSelectedTheme: string | null = null;
let lastIconName: string | null = null;

const searchableBuiltInThemes = new Set([
  'simple-icons',
  'simple-icons-colored',
  'material-symbols-rounded',
  'emoji',
]);

/**
 * A customizable color button component.
 *
 * @param props - The properties for the color button component.
 * @returns A color button element.
 */
export default function IconChooserButton(props: Props) {
  const [reloadCount, setReloadCount] = React.useState(0);
  const [indexesReadyFor, setIndexesReadyFor] = React.useState<number>();
  const [isPopoverOpen, setIsPopoverOpen] = React.useState(false);
  const [filterTerm, setFilterTerm] = React.useState('');
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const [theme, setTheme] = React.useState(
    lastIconName === props.icon && lastSelectedTheme ? lastSelectedTheme : props.theme
  );

  React.useEffect(() => {
    if (isPopoverOpen) {
      setTimeout(() => searchInputRef.current?.focus(), 0);
    }
  }, [isPopoverOpen]);

  React.useEffect(() => {
    if (lastIconName === props.icon && lastSelectedTheme) {
      setTheme(lastSelectedTheme);
    } else {
      setTheme(props.theme);
    }
  }, [props.theme, props.icon]);

  // Reload the icon pickers when the icon themes are reloaded.
  React.useEffect(() => {
    const onReload = () => {
      setReloadCount((count) => count + 1);
    };

    IconThemeRegistry.getInstance().on('reload-icon-themes', onReload);
    return () => {
      IconThemeRegistry.getInstance().off('reload-icon-themes', onReload);
    };
  }, []);

  const loadInstalledApps = useAppState((state) => state.loadInstalledApps);
  const pickerInfo = IconThemeRegistry.getInstance().getIconPickerInfo(theme);
  const needsIconIndexes = pickerInfo.type === 'list';

  // Ensure Simple Icons CSS is loaded before rendering the grid when viewing Simple Icons.
  React.useEffect(() => {
    if (isPopoverOpen && (theme === 'simple-icons' || theme === 'simple-icons-colored')) {
      ensureSimpleIconsStylesheet();
    }
  }, [isPopoverOpen, theme]);

  // Enumerate Windows installed apps lazily when the user first switches to System Icons.
  React.useEffect(() => {
    if (isPopoverOpen && theme === 'system') {
      void loadInstalledApps();
    }
  }, [isPopoverOpen, theme, loadInstalledApps]);

  // Load the search data when any list chooser first needs it, including after a
  // registry reload has replaced the theme objects.
  React.useEffect(() => {
    if (!isPopoverOpen || !needsIconIndexes || indexesReadyFor === reloadCount) {
      return;
    }
    let active = true;
    void import('../../utils/icon-picker-data')
      .then(({ attachIconPickerData }) => {
        if (active) {
          attachIconPickerData();
          setIndexesReadyFor(reloadCount);
        }
      })
      .catch((error) => console.error('Failed to load icon search data:', error));
    return () => {
      active = false;
    };
  }, [isPopoverOpen, needsIconIndexes, indexesReadyFor, reloadCount]);

  const getPicker = () => {
    if (pickerInfo.type === 'list') {
      if (searchableBuiltInThemes.has(theme) && indexesReadyFor !== reloadCount) {
        return null;
      }
      return (
        <GridIconPicker
          key={`${theme}-${reloadCount}`}
          filterTerm={filterTerm}
          selectedIcon={props.icon}
          theme={theme}
          onChange={(value) => props.onChange(value, theme)}
          onClose={() => setIsPopoverOpen(false)}
        />
      );
    } else if (pickerInfo.type === 'base64') {
      return (
        <Base64IconPicker
          key={`${theme}-${reloadCount}`}
          initialValue={props.icon}
          onChange={(value) => props.onChange(value, theme)}
        />
      );
    }
    return null;
  };

  const allThemes = Array.from(
    IconThemeRegistry.getInstance().getThemes().entries()
  ).sort((a, b) => a[1].name.localeCompare(b[1].name));

  return (
    <Popover
      content={
        <div className={classes.container}>
          <div className={classes.row}>
            <div className={classes.iconThemeSelector}>
              <Dropdown
                initialValue={theme}
                options={allThemes.map(([key, name]) => ({
                  value: key,
                  label: name.name,
                }))}
                onChange={(newTheme) => {
                  lastSelectedTheme = newTheme;
                  lastIconName = props.icon;
                  setTheme(newTheme);
                }}
              />
              <Button
                isGrouped
                icon={<TbReload />}
                size="small"
                tooltip={i18next.t('settings.icon-picker-dialog.reload-button-tooltip')}
                onClick={() => {
                  window.settingsAPI.reloadIconThemes();
                }}
              />
            </div>
            {pickerInfo.type === 'list' && (
              <div className={classes.searchInput}>
                <input
                  ref={searchInputRef}
                  placeholder={i18next.t(
                    'settings.icon-picker-dialog.search-placeholder'
                  )}
                  type="text"
                  value={filterTerm}
                  onChange={(event) => {
                    setFilterTerm(event.target.value);
                  }}
                />
                <Button
                  isGrouped
                  icon={<TbBackspaceFilled />}
                  onClick={() => {
                    setFilterTerm('');
                  }}
                />
              </div>
            )}
          </div>
          {getPicker()}
          {pickerInfo.hint ? (
            <Note useMarkdown marginTop={10}>
              {pickerInfo.hint}
            </Note>
          ) : null}
        </div>
      }
      isVisible={isPopoverOpen}
      position="bottom"
      onClose={() => setIsPopoverOpen(false)}>
      <Button
        icon={<ThemedIcon name={props.icon} size={props.iconSize} theme={props.theme} />}
        isGrouped={props.isGrouped}
        size={props.buttonSize}
        variant={props.variant}
        onClick={() => setIsPopoverOpen(!isPopoverOpen)}
      />
    </Popover>
  );
}
