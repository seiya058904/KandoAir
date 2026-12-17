// SPDX-FileCopyrightText: KandoAir contributors
// SPDX-License-Identifier: MIT

import { expect } from 'chai';

import { GENERAL_SETTINGS_SCHEMA_V1 } from '../src/common/settings-schemata/general-settings-v1';
import { MENU_SETTINGS_SCHEMA_V2 } from '../src/common/settings-schemata/menu-settings-v2';
import { DEFAULT_GENERAL_SETTINGS } from '../src/settings-renderer/state/general-settings';
import {
  DEFAULT_MENU_SETTINGS,
  useMenuSettings,
} from '../src/settings-renderer/state/menu-settings';

describe('Settings defaults and store guards', () => {
  it('keeps DEFAULT_GENERAL_SETTINGS in sync with GENERAL_SETTINGS_SCHEMA_V1', () => {
    expect(DEFAULT_GENERAL_SETTINGS).to.deep.equal(GENERAL_SETTINGS_SCHEMA_V1.parse({}));
  });

  it('keeps DEFAULT_MENU_SETTINGS in sync with MENU_SETTINGS_SCHEMA_V2', () => {
    expect(DEFAULT_MENU_SETTINGS).to.deep.equal(MENU_SETTINGS_SCHEMA_V2.parse({}));
  });

  it('ignores moveMenuItem calls with invalid menu or item paths without throwing', () => {
    const original = structuredClone(useMenuSettings.getState().menus);
    try {
      useMenuSettings.setState({ menus: [] });
      expect(() =>
        useMenuSettings.getState().moveMenuItem(0, [0], 0, [0])
      ).not.to.throw();
      expect(() =>
        useMenuSettings.getState().moveMenuItem(99, [0, 1], 0, [-1])
      ).not.to.throw();
    } finally {
      useMenuSettings.setState({ menus: original });
    }
  });
});
