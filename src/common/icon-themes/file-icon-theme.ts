//////////////////////////////////////////////////////////////////////////////////////////
//   _  _ ____ _  _ ___  ____                                                           //
//   |_/  |__| |\ | |  \ |  |    This file belongs to Kando, the cross-platform         //
//   | \_ |  | | \| |__/ |__|    pie menu. Read more on github.com/menu/kando           //
//                                                                                      //
//////////////////////////////////////////////////////////////////////////////////////////

// SPDX-FileCopyrightText: Simon Schneegans <code@simonschneegans.de>
// SPDX-License-Identifier: MIT

import { IconTheme } from './icon-theme-registry';
import { FileIconThemeDescription } from '../../common';

const defaultFilter = (icons: string[], searchTerm: string) =>
  searchTerm
    ? icons.filter((icon) => icon.toLowerCase().includes(searchTerm.toLowerCase()))
    : icons;

/**
 * This class is used for custom icon themes loaded from a icon-themes directory on the
 * user's file system.
 */
export class FileIconTheme implements IconTheme {
  private static filterIconsFn: (icons: string[], searchTerm: string) => Array<string> =
    defaultFilter;
  private static nextSvgInstanceId = 0;

  /** Attaches the fuzzy-search filter implementation (used by the settings window). */
  public static setFilterIcons(
    fn: (icons: string[], searchTerm: string) => Array<string>
  ) {
    FileIconTheme.filterIconsFn = fn;
  }

  /**
   * The cache for raw SVG text (in-flight and resolved promises so concurrent renders of
   * the same icon share a single fetch, while each DOM insertion receives its own unique
   * ID namespace).
   */
  private svgIconCache: Map<string, Promise<string | null>> = new Map();

  /** The last reload iteration for this icon theme. */
  private lastReloadIteration = 0;

  /**
   * Creates a new FileIconTheme.
   *
   * @param description The description of the icon theme.
   */
  constructor(private description: FileIconThemeDescription) {}

  /**
   * The name of the icon corresponds to the name of the directory in the icon-themes
   * subdirectory of Kando's config directory.
   */
  get name() {
    return this.description.name;
  }

  /**
   * Creates a div element that contains the icon with the given name.
   *
   * @param icon One of the icons returned by `listIcons`.
   * @param reloadIteration The current reload iteration. If the icon theme has been
   *   reloaded, this number is increased by one. This is used to avoid caching issues.
   * @returns A div element that contains the icon.
   */
  createIcon(icon: string, reloadIteration: number): HTMLElement {
    // If the icon theme has been reloaded, we clear the SVG icon cache to avoid caching.
    if (this.lastReloadIteration !== reloadIteration) {
      this.svgIconCache.clear();
      this.lastReloadIteration = reloadIteration;
    }

    const containerDiv = document.createElement('div');
    containerDiv.classList.add('icon-container');

    // If the icon is an SVG, we want to directly embed it into the DOM. This makes it
    // colorable using the "currentColor" fill property. Otherwise, we use an <img> tag to
    // load the icon.
    if (/\.svg$/i.test(icon)) {
      this.loadAndInjectSvg(
        `${this.iconUrl(icon)}?reload=${reloadIteration}`,
        containerDiv
      );
      return containerDiv;
    }

    const iconDiv = document.createElement('img');
    iconDiv.src = `${this.iconUrl(icon)}?reload=${reloadIteration}`;
    iconDiv.draggable = false;

    containerDiv.appendChild(iconDiv);

    return containerDiv;
  }

  /** Returns information about the icon picker for this icon theme. */
  /**
   * The theme directory is an URL provided by the host. Each path segment of the icon is
   * URL-encoded.
   *
   * @param icon The relative path of the icon.
   * @returns The URL of the icon.
   */
  private iconUrl(icon: string) {
    return `${this.description.directory}/${icon.split('/').map(encodeURIComponent).join('/')}`;
  }

  get iconPickerInfo() {
    return {
      type: 'list' as const,
      usesTextColor: false,
      listIcons: (searchTerm: string) => {
        return FileIconTheme.filterIconsFn(this.description.icons, searchTerm);
      },
    };
  }

  /**
   * As SVG icons are injected directly into the DOM, we need to make sure that nothing
   * clashes between different SVGs. This methods isolated a given SVG content by doing
   * the following:
   *
   * 1. It adds a unique suffix to all IDs in the SVG content.
   * 2. It assigns a unique ID to the <svg> element and uses this ID to scope all CSS styles
   *    in the SVG.
   * 3. It normalizes the viewBox of the SVG content to ensure it scales correctly when
   *    injected into the DOM.
   *
   * @param svgContent The SVG content to normalize.
   * @param uniqueString The unique string used to namespace the SVG content.
   * @returns The namespaced SVG content.
   */
  public static isolateSVG(svgContent: string, uniqueString: string): string | null {
    // First step: Add a unique ID to all IDs in the SVG content. ------------------------

    const idRegex = /id="([^"]+)"/g;
    const urlRefRegex = /url\(#([^)]+)\)/g;
    const hrefRegex = /(xlink:)?href="#([^"]+)"/g;

    const idMap = new Map<string, string>();

    // Find all IDs and map them to new ones.
    svgContent = svgContent.replace(idRegex, (_match, id) => {
      const newId = `${id}__${uniqueString}`;
      idMap.set(id, newId);
      return `id="${newId}"`;
    });

    // Replace all references (url(#...), href="#...", xlink:href="#...").
    svgContent = svgContent.replace(urlRefRegex, (match, id) => {
      const newId = idMap.get(id);
      return newId ? `url(#${newId})` : match;
    });

    svgContent = svgContent.replace(hrefRegex, (match, prefix, id) => {
      const newId = idMap.get(id);
      return newId ? `${prefix ?? ''}href="#${newId}"` : match;
    });

    // Second step: Parse, sanitize, and scope CSS styles in the SVG content. ------------

    const parser = new DOMParser();
    const doc = parser.parseFromString(svgContent, 'image/svg+xml');
    const svgEl = doc.documentElement;
    if (
      !svgEl ||
      svgEl.tagName.toLowerCase() !== 'svg' ||
      doc.querySelector('parsererror')
    ) {
      return null;
    }

    // Strip embedded scripts and inline event handlers from untrusted custom icon files.
    svgEl.querySelectorAll('script').forEach((scriptEl) => scriptEl.remove());
    for (const el of [svgEl, ...Array.from(svgEl.querySelectorAll('*'))]) {
      for (const attr of Array.from(el.attributes)) {
        const lowerName = attr.name.toLowerCase();
        if (
          lowerName.startsWith('on') ||
          ((lowerName === 'href' || lowerName === 'xlink:href') &&
            attr.value.trim().toLowerCase().startsWith('javascript:'))
        ) {
          el.removeAttribute(attr.name);
        }
      }
    }

    // Add the unique ID to the <svg> element
    const uniqueID = `svg-${uniqueString}`;
    svgEl.setAttribute('id', uniqueID);

    // Find all <style> elements
    const styleElements = svgEl.querySelectorAll('style');

    styleElements.forEach((styleEl) => {
      styleEl.textContent = `#${uniqueID} { ${styleEl.textContent} }`;
    });

    // Third step: Normalize the viewBox of the SVG content. -----------------------------

    // If the SVG already has a viewBox, we remove the width and height attributes. If it
    // doesn't have a viewBox, we create one based on the width and height attributes.
    // This is done to ensure that the SVG scales correctly when injected into the DOM.

    if (svgEl.hasAttribute('viewBox')) {
      // Case 1: Already has viewBox — remove width/height
      svgEl.removeAttribute('width');
      svgEl.removeAttribute('height');
    } else {
      // No viewBox — check for width & height
      const widthAttr = svgEl.getAttribute('width');
      const heightAttr = svgEl.getAttribute('height');

      if (widthAttr && heightAttr) {
        // Strip units (e.g. "100px" → 100)
        const width = parseFloat(widthAttr);
        const height = parseFloat(heightAttr);

        if (!isNaN(width) && !isNaN(height)) {
          svgEl.setAttribute('viewBox', `0 0 ${width} ${height}`);
        }

        svgEl.removeAttribute('width');
        svgEl.removeAttribute('height');
      }
    }

    return new XMLSerializer().serializeToString(svgEl);
  }

  /**
   * Loads an SVG icon from the given path and injects it into the given container
   * element. Raw SVG text is cached per URL, while each DOM insertion receives its own
   * unique ID namespace so multiple instances of the same icon never share gradient IDs.
   *
   * @param iconPath The path to the SVG icon.
   * @param containerElement The element to inject the SVG into.
   */
  private async loadAndInjectSvg(iconPath: string, containerElement: HTMLElement) {
    let pending = this.svgIconCache.get(iconPath);
    if (!pending) {
      pending = fetch(iconPath)
        .then(async (response) => {
          if (!response.ok) {
            return null;
          }
          return await response.text();
        })
        .catch((err): null => {
          console.error(`Failed to load icon ${iconPath}:`, err);
          return null;
        });
      this.svgIconCache.set(iconPath, pending);
    }

    const rawSvg = await pending;
    if (rawSvg) {
      const isolated = FileIconTheme.isolateSVG(
        rawSvg,
        `${++FileIconTheme.nextSvgInstanceId}`
      );
      if (isolated) {
        containerElement.innerHTML = isolated;
        return;
      }
    }

    // Do not cache transient failures or malformed responses forever.
    this.svgIconCache.delete(iconPath);
  }
}
