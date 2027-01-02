import { describe, expect, test } from 'bun:test';
import { resolveViewportLayout } from './useViewportLayout';

describe('resolveViewportLayout', () => {
  test('classifies narrow portrait phones (320px and 390px) into phone-portrait with bottom sheet inspector', () => {
    const se = resolveViewportLayout(320, 568, true);
    expect(se.orientation).toBe('portrait');
    expect(se.layoutMode).toBe('phone-portrait');
    expect(se.inspectorPresentation).toBe('sheet');
    expect(se.isPhone).toBe(true);
    expect(se.isCompactWidth).toBe(true);

    const iphone = resolveViewportLayout(390, 844, true);
    expect(iphone.orientation).toBe('portrait');
    expect(iphone.layoutMode).toBe('phone-portrait');
    expect(iphone.inspectorPresentation).toBe('sheet');
    expect(iphone.isTouchDevice).toBe(true);
  });

  test('classifies landscape phones (844x390 and 667x375) into phone-landscape with side drawer inspector and compact height', () => {
    const iphoneLandscape = resolveViewportLayout(844, 390, true);
    expect(iphoneLandscape.orientation).toBe('landscape');
    expect(iphoneLandscape.layoutMode).toBe('phone-landscape');
    expect(iphoneLandscape.inspectorPresentation).toBe('drawer');
    expect(iphoneLandscape.isPhone).toBe(true);
    expect(iphoneLandscape.isCompactHeight).toBe(true);

    const smallLandscape = resolveViewportLayout(667, 375, true);
    expect(smallLandscape.layoutMode).toBe('phone-landscape');
    expect(smallLandscape.inspectorPresentation).toBe('drawer');
  });

  test('classifies tablets (portrait 768x1024 and short landscape 960x600) into tablet with drawer inspector', () => {
    const ipadPortrait = resolveViewportLayout(768, 1024, true);
    expect(ipadPortrait.orientation).toBe('portrait');
    expect(ipadPortrait.layoutMode).toBe('tablet');
    expect(ipadPortrait.inspectorPresentation).toBe('drawer');
    expect(ipadPortrait.isPhone).toBe(false);

    const compactTablet = resolveViewportLayout(960, 600, true);
    expect(compactTablet.orientation).toBe('landscape');
    expect(compactTablet.layoutMode).toBe('tablet');
    expect(compactTablet.inspectorPresentation).toBe('drawer');
  });

  test('classifies desktop viewports (1280x800 and 1440x900) into desktop with docked inspector', () => {
    const desktop = resolveViewportLayout(1440, 900, false);
    expect(desktop.orientation).toBe('landscape');
    expect(desktop.layoutMode).toBe('desktop');
    expect(desktop.inspectorPresentation).toBe('docked');
    expect(desktop.isPhone).toBe(false);
    expect(desktop.isCompactWidth).toBe(false);
    expect(desktop.isCompactHeight).toBe(false);
  });

  test('propagates keyboardOpen state accurately', () => {
    const kb = resolveViewportLayout(390, 844, true, true);
    expect(kb.keyboardOpen).toBe(true);
    expect(kb.layoutMode).toBe('phone-portrait');
  });
});
