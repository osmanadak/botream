import { describe, expect, it } from 'vitest';
import { chooseTargetTab, previewTab } from '../../extension/src/background/targetTab';

const tabs = [
  { id: 1, url: 'http://localhost:5173/tasks/7', lastAccessed: 500 }, // the editor
  { id: 2, url: 'https://shop.example/orders?page=2', lastAccessed: 100 },
  { id: 3, url: 'https://mail.example/inbox', lastAccessed: 400 },
  { id: 4, url: 'chrome://settings', lastAccessed: 450 },
  { id: 5, url: 'https://shop.example/login', lastAccessed: 300 },
];

describe('chooseTargetTab', () => {
  it('shows the --browser page: same address, else same site', () => {
    expect(chooseTargetTab(tabs, 1, 'https://shop.example/orders?page=2')?.id).toBe(2);
    // Same site, the most recently used tab of it.
    expect(chooseTargetTab(tabs, 1, 'https://shop.example/')?.id).toBe(5);
  });

  it('falls back to the last used tab that is not the editor and can show the picker', () => {
    expect(chooseTargetTab(tabs, 1, null)?.id).toBe(3);
    expect(chooseTargetTab(tabs, 1, 'https://elsewhere.example/')?.id).toBe(3);
    expect(chooseTargetTab([{ id: 1, url: 'chrome://newtab' }], undefined, null)).toBeUndefined();
  });

  it('skips other tabs of the Botream editor site', () => {
    const withSecondEditor = [...tabs, { id: 6, url: 'http://localhost:5173/tasks', lastAccessed: 490 }];
    expect(chooseTargetTab(withSecondEditor, 1, null)?.id).toBe(3);
  });
});

describe('previewTab', () => {
  it('reads the page the items were clicked in, else the same site, never another page', () => {
    expect(previewTab(tabs, 'https://shop.example/orders?page=2')).toEqual({ tab: tabs[1], match: 'exact' });
    expect(previewTab(tabs, 'https://shop.example/orders?page=3')).toEqual({ tab: tabs[4], match: 'site' });
    expect(previewTab(tabs, 'https://elsewhere.example/')).toBeUndefined();
    expect(previewTab(tabs, 'chrome://settings')).toBeUndefined();
  });
});
