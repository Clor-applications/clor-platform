/**
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * Features is a destination from Home and a tool from everywhere else.
 *
 * Both faces target the same thing; which one the rail shows is decided by
 * where the user is standing, never by the destination. From Home the rail
 * goes to the full page, like any rail entry. From inside a module it opens
 * the panel over the screen — <main> is keyed on `active`, so navigating out
 * of a half-typed invoice would remount it empty. What this holds is that the
 * decision is one explicit function reading the current route, that the panel
 * state is never derived from the route, and that the rail never hard-codes
 * either answer.
 */

const APP = readFileSync('src/App.jsx', 'utf8');
const PANEL = readFileSync('src/features/features/FeaturesPanel.jsx', 'utf8');
const CSS = readFileSync('src/index.css', 'utf8');
const rail = APP.slice(APP.indexOf('aria-label="Modules"'), APP.indexOf('<CommandPalette'));
const sections = rail.slice(rail.indexOf('className="app-nav-sections'));

describe('the rail', () => {
  it('asks one decision function, from the current route, never the destination', () => {
    expect(APP).toMatch(/import \{[^}]*\bfeaturesPresentationFor\b[^}]*\} from '\.\/features\/features\/featuresPresentation';/);
    expect(APP).toMatch(/if \(featuresPresentationFor\(active\) === 'page'\) \{\s*goTo\('features'\);\s*return;\s*\}\s*openFeatures\(trigger\);/);
    expect(sections).toContain("const isFeatures = item.key === 'features';");
    expect(sections).toMatch(/else if \(isFeatures\) handleFeaturesNavigation\(event\.currentTarget\);\s*else goTo\(item\.key\);/);
    expect(sections).not.toContain('openFeatures(');
  });

  it('puts an open panel away when its own entry is pressed again, without navigating', () => {
    expect(APP).toMatch(/const handleFeaturesNavigation = useCallback\(\s*\(trigger = null\) => \{\s*if \(featuresOpen\) \{\s*setFeaturesOpen\(false\);\s*return;\s*\}/);
  });

  it('lights the route it is on, never an overlay merely open over it', () => {
    expect(sections).toContain('const isActive = active === item.key;');
    expect(sections).toContain("aria-current={isActive ? 'page' : undefined}");
    expect(sections).not.toMatch(/data-active=\{[^}]*featuresOpen/);
    expect(sections).toContain('aria-expanded={isFeatures ? featuresOpen : undefined}');
  });

  it('puts the panel away on the way to anywhere, including where it already is', () => {
    expect(APP).toMatch(/const goTo = useCallback\(\(key\) => \{\s*setFeaturesOpen\(false\);[\s\S]*?setMobileNavOpen\(false\);\s*setActive\(key\);\s*\}, \[\]\);/);
    expect(APP).toContain('onClick={() => goTo(item.key)}');
  });

  it('puts the panel away when a group is opened, not only when a screen is chosen', () => {
    /* Purchases, Sales, Inventory and Master Data are groups: their rail
       entry unfolds children rather than navigating. Leaving the panel over
       the page while the group unfolded beside it would take two clicks to
       reach anything. */
    expect(rail).toMatch(/if \(entry\.type === 'group'\) \{\s*setFeaturesOpen\(false\);\s*setOpenGroups\(\{ \[entry\.key\]: true \}\);/);
  });

  it('stays operable while the panel is open', () => {
    const aside = APP.slice(APP.indexOf('<aside'), APP.indexOf('<nav', APP.indexOf('<aside')));
    expect(aside).not.toMatch(/\binert=/);
  });

  it('sends ⌘K through the same decision', () => {
    const from = APP.indexOf('<CommandPalette');
    const site = APP.slice(from, APP.indexOf('<main', from));
    expect(site).toMatch(/if \(item\.key === 'features'\) \{\s*handleFeaturesNavigation\(\);\s*return;/);
  });
});

describe('the screen underneath', () => {
  it('keeps its key, so it is not remounted by the panel', () => {
    expect(APP).toMatch(/<main\s+id="main-content"\s+key=\{active\}\s+inert=\{featuresOpen \|\| undefined\}/);
  });

  it('is the only region the panel makes inert', () => {
    /* The scrim is measured from <main> and stops at the content edge, so
       anything it does not cover must stay clickable — a header you can read
       and click with nothing happening is worse than one that is washed. */
    expect((APP.match(/inert=\{featuresOpen \|\| undefined\}/g) || []).length).toBe(1);
  });

  it('closes the panel on any real navigation', () => {
    expect(APP).toMatch(/useEffect\(\(\) => \{\s*setFeaturesOpen\(false\);\s*\}, \[active\]\);/);
  });
});

describe('the Features route', () => {
  it('renders the full page — for the rail, a saved link and a refresh alike', () => {
    expect(APP).toContain("case 'features':\n        return <FeaturesPage");
  });

  it('wears page chrome, not panel chrome', () => {
    /* A close button on a full page would be a control with nowhere to go.
       Panel chrome belongs to FeaturesPanel; the catalogue belongs to both. */
    const page = readFileSync('src/features/features/FeaturesPage.jsx', 'utf8');
    expect(page).toContain('<PageHeader');
    expect(page).not.toContain('Close Features');
    expect(page).not.toContain('ui-feature-scrim');
    expect(page).not.toMatch(/role="dialog"/);
    for (const shared of ['FeatureCatalog', 'FeatureFilters', 'FeatureSaveActions']) {
      expect(page).toContain(shared);
      expect(PANEL).toContain(shared);
    }
  });
});

describe('Features on a narrow screen', () => {
  const catalogue = readFileSync('src/features/features/FeatureCatalog.jsx', 'utf8');

  it('fits the search input in the panel at phone widths', () => {
    expect(catalogue).toContain('className="ui-feature-search"');
    expect(catalogue).toContain('className="ui-input w-full"');
    expect(CSS).toMatch(/@media \(max-width: 720px\) \{\s*\.ui-feature-search \{ width: min\(100%, 22rem\)/);
  });

  it('stacks catalogue rows without horizontal scrolling', () => {
    expect(catalogue).toContain('className="ui-feature-grid"');
    expect(CSS).toMatch(/@media \(max-width: 850px\) \{\s*\.ui-feature-grid \{ grid-template-columns: minmax\(0, 1fr\)/);
    expect(PANEL).toContain('overflow-y-auto overflow-x-hidden');
  });

  it('uses CSS for responsive search and catalogue layout', () => {
    expect(catalogue).not.toMatch(/scrollLeft|scrollIntoView|scrollBy|window\.innerWidth/);
  });
});

describe('the panel', () => {
  it('does not claim modality it does not have, and does not trap Tab', () => {
    /* The rail beside it is operable, so telling a screen-reader user the
       rest of the page is not there would be a lie — and so would a Tab that
       wrapped inside the panel while a mouse could leave it. */
    expect(PANEL).toContain('aria-modal="false"');
    expect(PANEL).not.toMatch(/e\.key\s*[!=]==?\s*'Tab'/);
    expect(PANEL).not.toContain('FOCUSABLE');
  });

  it('bounds its scrim to the content area rather than the viewport', () => {
    const rule = CSS.slice(CSS.indexOf('.ui-feature-scrim {'), CSS.indexOf('}', CSS.indexOf('.ui-feature-scrim {')));
    expect(rule).not.toMatch(/inset:\s*0/);
    /* Placed from the measured rect, every edge, so nothing spills onto the
       rail or the header. */
    expect(PANEL).toMatch(/top: box\.top, left: box\.left, width: box\.width, height: box\.height/);
  });

  it('is a drawer on the layer scale, not a number of its own', () => {
    expect(PANEL).toContain("zIndex: 'var(--z-drawer)'");
    expect(PANEL).toContain("zIndex: 'var(--z-drawer-panel)'");
    expect(PANEL).not.toMatch(/z-\[|zIndex: \d/);
    expect(PANEL).toContain('<OverlayLayerContext.Provider value="drawer">');
  });

  it('measures the content area rather than assuming the rail width', () => {
    expect(PANEL).toContain("document.getElementById('main-content')");
    expect(PANEL).toContain('new ResizeObserver(update)');
  });

  it('washes the content without blurring it', () => {
    const rule = CSS.slice(CSS.indexOf('.ui-feature-scrim {'), CSS.indexOf('.ui-feature-panel {'));
    expect(rule).not.toContain('backdrop-filter');
    expect(rule).toContain('rgb(24 24 27 / 0.24)');
    expect(rule).toContain(":root[data-theme='dark'] .ui-feature-scrim");
  });

  it('settles into place rather than sliding in from off screen', () => {
    expect(CSS).toMatch(/@keyframes ui-panel-in \{\s*from \{ transform: translate3d\(-12px, 0, 0\); opacity: 0; \}/);
    expect(CSS).toMatch(/\.ui-feature-panel \{[^}]*animation: ui-panel-in 180ms/);
    expect(CSS).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.ui-feature-panel \{ animation-name: ui-fade/);
  });
});
