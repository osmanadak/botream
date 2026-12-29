import { describe, expect, it } from 'vitest';
import {
  browserUiProblem,
  desktopTechnologyNeedingNewAgent,
  formatBrowserUiLocator,
  parseBrowserUiLocator,
  parseDsl,
  validateCommands,
  withBrowserUiCapturesAsDesktop,
  type Command,
} from '@botream/shared';

function commands(source: string): Command[] {
  const result = parseDsl(source);
  expect(result.diagnostics).toEqual([]);
  return result.commands;
}

describe('browser window locators', () => {
  it('writes and reads by=target and XPaths', () => {
    expect(formatBrowserUiLocator({ by: 'name', target: 'Open' })).toBe('name=Open');
    expect(formatBrowserUiLocator({ by: 'xpath', target: '/Window/Button[1]' })).toBe('/Window/Button[1]');
    expect(parseBrowserUiLocator('name=Save as')).toEqual({ by: 'name', target: 'Save as' });
    expect(parseBrowserUiLocator(' AutomationId = btn=1 ')).toEqual({ by: 'automationid', target: 'btn=1' });
    expect(parseBrowserUiLocator('(//Button)[2]')).toEqual({ by: 'xpath', target: '(//Button)[2]' });
    expect(parseBrowserUiLocator('#submit')).toBeNull();
    expect(parseBrowserUiLocator('index=3')).toBeNull();
  });
});

describe('capture --technology:uia', () => {
  it('runs as a desktop command in its window', () => {
    const [converted] = withBrowserUiCapturesAsDesktop(
      commands('capture --action:click --technology:uia --window:$window1$ --browser:$page$ --dompath:"name=Open" --timeout:5 --onerror:continue'),
    );
    expect(converted).toMatchObject({ type: 'desktop', params: { action: 'click', window: '$window1$', by: 'name', target: 'Open', timeout: '5', onerror: 'continue' } });
    expect(converted!.params).not.toHaveProperty('dompath');
    expect(converted!.params).not.toHaveProperty('browser');
    expect(converted!.params).not.toHaveProperty('technology');
  });

  it('reads the text as the value property, also inside blocks', () => {
    const [loop] = withBrowserUiCapturesAsDesktop(
      commands('loop --type:times --times:2\n  capture --action:gettext --technology:uia --window:$w$ --dompath:"/Window/Edit" --output:text\nendloop'),
    );
    expect(loop!.body![0]).toMatchObject({ type: 'desktop', params: { action: 'getproperty', property: 'value', by: 'xpath', target: '/Window/Edit', output: 'text' } });
  });

  it('leaves page elements as they are, without the technology', () => {
    const [html, auto] = withBrowserUiCapturesAsDesktop(commands('capture --action:click --technology:html --dompath:"#a"\ncapture --action:click --dompath:"#b"'));
    expect(html).toMatchObject({ type: 'capture', params: { action: 'click', dompath: '#a' } });
    expect(html!.params).not.toHaveProperty('technology');
    expect(auto).toMatchObject({ type: 'capture', params: { action: 'click', dompath: '#b' } });
  });

  it('needs no newer agent: html and uia are not desktop technologies', () => {
    expect(desktopTechnologyNeedingNewAgent(commands('capture --action:click --technology:uia --window:$w$ --dompath:"name=Open"'))).toBeNull();
  });

  it('is checked in the editor: the action, the window and the locator', () => {
    const problem = (source: string) => browserUiProblem(commands(source)[0]!);
    expect(problem('capture --action:click --technology:uia --window:$w$ --dompath:"name=Open"')).toBeNull();
    expect(problem('capture --action:gettable --technology:uia --window:$w$ --dompath:"name=Open" --output:t')?.param).toBe('action');
    expect(problem('capture --action:click --technology:uia --dompath:"name=Open"')?.param).toBe('window');
    expect(problem('capture --action:click --technology:uia --window:$w$ --dompath:"#open"')?.param).toBe('dompath');
    expect(problem('capture --action:gettable --technology:html --dompath:"#t" --output:t')).toBeNull();

    const source = 'set --name:w --type:window --path:chrome.exe --title:"* - Google Chrome"\ncapture --action:upload --technology:uia --window:$w$ --dompath:"name=Open" --file:a.txt';
    const diagnostics = validateCommands(commands(source));
    expect(diagnostics).toEqual([expect.objectContaining({ code: 'invalid-value', param: 'action' })]);
  });
});
