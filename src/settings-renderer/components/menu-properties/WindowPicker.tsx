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
import { TbCheck, TbX, TbStopwatch } from 'react-icons/tb';

import { Modal, Button } from '../common';

import * as classes from './WindowPicker.module.scss';

type Props = {
  /** Function to call when a new window is selected. */
  readonly onSelect: (value: string) => void;

  /** Function to call when the dialog should be closed. */
  readonly onClose: () => void;

  /** The picking mode. */
  readonly mode: 'application' | 'title';

  /** Visibility of the modal. */
  readonly isVisible: boolean;
};

/**
 * This component allows the user to select an application name or a window title by
 * clicking on a button. The user has to wait for a few seconds during which the
 * application or window should be focused. After that, the application name or window
 * title is read and returned to the parent component.
 */
export default function WindowPicker(props: Props) {
  const timeout = 5;
  const [value, setValue] = React.useState<string | null>(null);
  const [timer, setTimer] = React.useState(timeout + 1);
  const requestIdRef = React.useRef(0);

  // Clear the value, cancel any in-flight query, and stop countdown on visibility change.
  React.useEffect(() => {
    requestIdRef.current += 1;
    setTimer(timeout + 1);
    if (props.isVisible) {
      setValue(null);
    }
  }, [props.isVisible]);

  // Reduce the timer every second while the modal is visible.
  React.useEffect(() => {
    if (!props.isVisible) {
      return;
    }

    if (timer === 0) {
      // Stop the timer and query foreground window info without cancelling the promise
      // when timer transitions back to timeout + 1.
      const requestId = ++requestIdRef.current;
      const mode = props.mode;
      setTimer(timeout + 1);

      window.settingsAPI
        .getWMInfo()
        .then((wmInfo) => {
          if (requestIdRef.current !== requestId) {
            return;
          }
          setValue(mode === 'application' ? wmInfo.appName : wmInfo.windowName);
        })
        .catch((error) => console.error('Failed to get foreground window info:', error));
      return;
    }

    if (timer <= timeout) {
      const handle = setTimeout(() => {
        setTimer((prev) => prev - 1);
      }, 1000);
      return () => {
        clearTimeout(handle);
      };
    }
  }, [timer, props.mode, props.isVisible]);

  const getCaption = () => {
    if (timer > timeout) {
      if (value) {
        return i18next.t('settings.window-picker-dialog.result', { name: value });
      }

      return i18next.t('settings.window-picker-dialog.instructions');
    }

    return '';
  };

  const getButtonLabel = () => {
    if (value && timer > timeout) {
      return i18next.t('settings.window-picker-dialog.restart-countdown');
    }
    if (timer > timeout) {
      return i18next.t('settings.window-picker-dialog.start-countdown');
    }
    return i18next.t('settings.window-picker-dialog.countdown', { count: timer });
  };

  return (
    <Modal isVisible={props.isVisible} maxWidth={400} onClose={props.onClose}>
      <div className={classes.container}>
        <div className={classes.caption}>{getCaption()}</div>
        <div className={classes.recordButton}>
          <Button
            icon={<TbStopwatch />}
            isDisabled={timer <= timeout}
            label={getButtonLabel()}
            size="large"
            variant="primary"
            onClick={() => {
              setTimer(5);
            }}
          />
        </div>
        <div className={classes.buttons}>
          <Button
            isBlock
            icon={<TbX />}
            label={i18next.t('settings.cancel')}
            onClick={() => {
              props.onClose();
            }}
          />
          <Button
            isBlock
            icon={<TbCheck />}
            isDisabled={!value || value === ''}
            label={i18next.t('settings.window-picker-dialog.confirm')}
            variant="primary"
            onClick={() => {
              props.onSelect(value);
              props.onClose();
            }}
          />
        </div>
      </div>
    </Modal>
  );
}
