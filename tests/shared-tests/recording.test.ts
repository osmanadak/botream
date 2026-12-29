import { describe, expect, it } from 'vitest';
import { describeRecording, inventedElements, orderRecordedSteps, parseDsl, recordingToCommands, serializeDsl, validateCommands, type RecordedStep, type RecordedWebStep } from '@botream/shared';

const element = (selector: string, properties?: { name: string; value: string; use: boolean }[]): NonNullable<RecordedWebStep['element']> => ({
  selector,
  css: selector,
  xpath: '',
  tagName: 'input',
  text: '',
  url: 'https://shop.example.com/login',
  pageTitle: 'Login',
  ...(properties ? { properties } : {}),
});

const notepad = { title: 'Untitled - Notepad', path: 'C:\\Windows\\notepad.exe', processName: 'notepad' };
const desktopElement = (name: string, window = notepad): NonNullable<RecordedStep['desktopElement']> => ({
  by: 'name',
  target: name,
  automationId: '',
  name,
  className: '',
  controlType: 'MenuItem',
  window,
  properties: [
    { name: 'controltype', value: 'MenuItem', use: true },
    { name: 'name', value: name, use: true },
  ],
});

describe('recording to commands', () => {
  it('opens the page, replays each step and leaves passwords out', () => {
    let n = 0;
    const steps: RecordedWebStep[] = [
      { action: 'open', url: 'https://shop.example.com/login' },
      { action: 'settext', element: element('#user', [{ name: 'tag', value: 'input', use: true }, { name: 'id', value: 'user', use: true }]), value: 'ali' },
      { action: 'settext', element: element('#pwd'), value: '', secret: true },
      { action: 'select', element: element('#lang'), value: 'Türkçe' },
      { action: 'check', element: element('#remember') },
      { action: 'submit', element: element('#pwd') },
      { action: 'navigate', url: 'https://shop.example.com/orders' },
      { action: 'click', element: element('a.first') },
    ];
    const commands = recordingToCommands(steps, { browserVariable: 'page', createId: () => `c${++n}` });
    expect(serializeDsl(commands)).toBe(
      [
        'browser --action:open --url:https://shop.example.com/login --output:page',
        'capture --browser:$page$ --action:settext --dompath://input[@id="user"] --properties:{"match": {"tag": "input", "id": "user"}, "other": {}} --value:ali',
        'comment --text:"Enter the password here: keep it in a vault and use a credential variable ($cred.Password$)"',
        'capture --browser:$page$ --action:settext --dompath:#pwd --value:""',
        'capture --browser:$page$ --action:select --dompath:#lang --value:Türkçe',
        'capture --browser:$page$ --action:check --dompath:#remember',
        'capture --browser:$page$ --action:submit --dompath:#pwd',
        'browser --browser:$page$ --action:navigate --url:https://shop.example.com/orders',
        'capture --browser:$page$ --action:click --dompath:a.first',
      ].join('\n'),
    );
    expect(validateCommands(commands).filter((problem) => problem.severity === 'error')).toEqual([]);
    expect(describeRecording(steps)).toBe('6 steps on shop.example.com');
    expect(recordingToCommands([], { browserVariable: 'page', createId: () => 'x' })).toEqual([]);
  });

  it('gives element commands the screenshot of their step', () => {
    const picture = (imageId: string) => ({ imageId, width: 100, height: 50, highlight: { x: 1, y: 2, width: 3, height: 4 } });
    const steps: RecordedStep[] = [
      { action: 'click', element: element('#ok'), screenshot: picture('web-1') },
      { action: 'click', element: element('#cancel') },
      { action: 'click', source: 'desktop', window: notepad, desktopElement: desktopElement('File'), screenshot: picture('desk-1') },
    ];
    const commands = recordingToCommands(steps, { browserVariable: 'page', pageExists: true, createId: () => 'x' });
    expect(commands.map((command) => command.params.image)).toEqual(['web-1', undefined, undefined, 'desk-1']);
    expect(commands[3]?.type).toBe('desktop');
  });

  it('keeps the frame of an element and notes values the task must compute', () => {
    const steps: RecordedWebStep[] = [
      { action: 'settext', element: element('#date'), value: '05.10.2026', frame: '#content >> iframe[name="form"]', valueRule: 'today minus 2 days, as dd.MM.yyyy' },
      { action: 'click', element: element('#ok') },
    ];
    const commands = recordingToCommands(steps, { browserVariable: 'page', pageExists: true, createId: () => 'x' });
    expect(serializeDsl(commands)).toBe(
      [
        'comment --text:"Computed value: today minus 2 days, as dd.MM.yyyy (recorded: 05.10.2026)"',
        'capture --browser:$page$ --action:settext --dompath:#date --frame:"#content >> iframe[name=`"form`"]" --value:05.10.2026',
        'capture --browser:$page$ --action:click --dompath:#ok',
      ].join('\n'),
    );
    expect(validateCommands(commands).filter((problem) => problem.severity === 'error')).toEqual([]);
  });

  it('puts browser and desktop steps in the order they happened and attaches each window once', () => {
    let n = 0;
    const steps: RecordedStep[] = [
      // Browser steps (with times) come first from the agent, desktop steps after them.
      { action: 'open', url: 'https://shop.example.com/', at: 1000 },
      { action: 'click', element: element('#export'), at: 1001 },
      { action: 'keys', element: element('#grid'), keys: '[CTRL+A][CTRL+C]', at: 3000 },
      { action: 'doubleclick', element: element('td.first'), at: 5000 },
      { action: 'click', source: 'desktop', desktopElement: desktopElement('File'), at: 2000 },
      { action: 'keys', source: 'desktop', window: notepad, keys: 'Total: 42[ENTER]', at: 2500 },
      { action: 'keys', source: 'desktop', window: notepad, secret: true, at: 2600 },
      { action: 'rightclick', source: 'desktop', desktopElement: desktopElement('Edit'), at: 4000 },
      { action: 'keys', source: 'desktop', window: { title: 'Calculator', path: null, processName: 'ApplicationFrameHost' }, keys: '12+30=', at: 4500 },
    ];
    const commands = recordingToCommands(steps, {
      browserVariable: 'page',
      createId: () => `c${++n}`,
      // window1 is taken by another variable of the task: the next free name is used.
      isTaken: (name) => name === 'window1',
    });
    expect(serializeDsl(commands)).toBe(
      [
        'browser --action:open --url:https://shop.example.com/ --output:page',
        'capture --browser:$page$ --action:click --dompath:#export',
        'window --action:attach --path:notepad.exe --output:window2',
        'desktop --window:$window2$ --action:click --by:xpath --target://MenuItem[@Name="File"] --properties:{"match": {"controltype": "MenuItem", "name": "File"}, "other": {}}',
        'sendkeys --window:$window2$ --keys:"Total: 42[ENTER]"',
        'comment --text:"Enter the password here: keep it in a vault and use a credential variable ($cred.Password$)"',
        'capture --browser:$page$ --action:sendkeys --dompath:#grid --keys:[CTRL+A][CTRL+C]',
        'desktop --window:$window2$ --action:rightclick --by:xpath --target://MenuItem[@Name="Edit"] --properties:{"match": {"controltype": "MenuItem", "name": "Edit"}, "other": {}}',
        // Store apps have no program path: the window is attached by its title.
        'window --action:attach --title:Calculator --output:window3',
        'sendkeys --window:$window3$ --keys:12+30=',
        'capture --browser:$page$ --action:doubleclick --dompath:td.first',
      ].join('\n'),
    );
    expect(validateCommands(commands).filter((problem) => problem.severity === 'error')).toEqual([]);
    expect(describeRecording(steps)).toBe('8 steps on shop.example.com and the desktop');
  });

  it('turns the mouse wheel and drags into mouse commands at window positions', () => {
    const steps: RecordedStep[] = [
      { action: 'scroll', source: 'desktop', window: notepad, x: 300, y: 250, amount: -2.5, at: 1 },
      { action: 'drag', source: 'desktop', window: notepad, x: 100, y: 50, tox: 400, toy: 350, at: 2 },
      { action: 'scroll', source: 'desktop', window: notepad, x: 1, y: 1, amount: 0, at: 3 },
    ];
    const commands = recordingToCommands(steps, { browserVariable: 'page', createId: () => 'x' });
    expect(serializeDsl(commands)).toBe(
      [
        'window --action:attach --path:notepad.exe --output:window1',
        'mouse --window:$window1$ --action:scroll --amount:-2.5 --x:300 --y:250',
        'mouse --window:$window1$ --action:drag --x:100 --y:50 --tox:400 --toy:350',
      ].join('\n'),
    );
    expect(validateCommands(commands).filter((problem) => problem.severity === 'error')).toEqual([]);
  });

  it('turns wheel steps in the browser into scrolling the page or a panel', () => {
    const steps: RecordedStep[] = [
      { action: 'open', url: 'https://shop.example.com/', at: 1 },
      { action: 'scroll', amount: -3, at: 2 },
      { action: 'scroll', element: element('#results'), amount: 1.5, at: 3 },
      { action: 'scroll', amount: 0, at: 4 },
    ];
    const commands = recordingToCommands(steps, { browserVariable: 'page', createId: () => 'x' });
    expect(serializeDsl(commands)).toBe(
      [
        'browser --action:open --url:https://shop.example.com/ --output:page',
        'browser --browser:$page$ --action:scroll --amount:-3',
        'capture --browser:$page$ --action:scroll --dompath:#results --amount:1.5',
      ].join('\n'),
    );
    expect(validateCommands(commands).filter((problem) => problem.severity === 'error')).toEqual([]);
  });

  it('works on the page the task already has when the selected command gives one', () => {
    const steps: RecordedStep[] = [
      { action: 'open', url: 'https://shop.example.com/', at: 1 },
      { action: 'click', element: element('#export'), at: 2 },
      { action: 'navigate', url: 'https://shop.example.com/orders', at: 3 },
    ];
    const commands = recordingToCommands(steps, { browserVariable: 'shop', pageExists: true, createId: () => 'x' });
    expect(serializeDsl(commands)).toBe(
      ['capture --browser:$shop$ --action:click --dompath:#export', 'browser --browser:$shop$ --action:navigate --url:https://shop.example.com/orders'].join('\n'),
    );
  });

  it('uses a window variable the task already has', () => {
    const steps: RecordedStep[] = [{ action: 'click', source: 'desktop', desktopElement: desktopElement('File'), at: 1 }];
    const commands = recordingToCommands(steps, {
      browserVariable: 'page',
      createId: () => 'x',
      existingWindowVariable: (window) => (window.path?.endsWith('notepad.exe') ? 'editor' : undefined),
    });
    expect(serializeDsl(commands)).toContain('desktop --window:$editor$ --action:click');
    expect(commands.some((command) => command.type === 'window')).toBe(false);
  });

  it('keeps steps without a time after the step before them', () => {
    const ordered = orderRecordedSteps([
      { action: 'open', url: 'https://a.example', at: 10 },
      { action: 'click', element: element('#a') },
      { action: 'keys', source: 'desktop', window: notepad, keys: 'x', at: 5 },
    ]);
    expect(ordered.map((step) => step.action)).toEqual(['keys', 'open', 'click']);
  });
});

describe('refined recordings', () => {
  const recorded = parseDsl(
    [
      'browser --action:open --url:"https://crm.example.com" --output:page',
      'capture --browser:$page$ --action:settext --dompath:"//input[@id=\'search\']" --properties:"{`"match`": {`"tag`": `"input`", `"id`": `"search`"}}" --value:"Ahmet"',
      'capture --browser:$page$ --action:click --dompath:"//button[.=\'Ara\']"',
      'desktop --window:$window1$ --action:click --by:automationid --target:btnSave',
    ].join('\n'),
  ).commands;

  it('accepts reordering, loops, variables and waits on recorded elements', () => {
    const refined = parseDsl(
      [
        'input --name:names --type:list --default:["Ahmet","Ayşe"]',
        'loop --type:list --list:$names$ --variable:name',
        '    capture --browser:$page$ --action:settext --dompath:"//input[@id=\'search\']" --properties:"{`"match`": {`"tag`": `"input`", `"id`": `"search`"}}" --value:$name$',
        '    wait --browser:$page$ --type:element --dompath:"//button[.=\'Ara\']"',
        '    capture --browser:$page$ --action:click --dompath:"//button[.=\'Ara\']"',
        'endloop',
        'desktop --window:$window1$ --action:click --by:automationid --target:btnSave',
      ].join('\n'),
    ).commands;
    expect(inventedElements(recorded, refined)).toEqual([]);
  });

  it('reports elements that were not recorded and changed properties', () => {
    const refined = parseDsl(
      [
        'capture --browser:$page$ --action:click --dompath:"//button[@id=\'submit\']"',
        'capture --browser:$page$ --action:settext --dompath:"//input[@id=\'search\']" --properties:"{`"match`": {`"tag`": `"input`"}}" --value:x',
        'desktop --window:$window1$ --action:click --by:name --target:Save',
      ].join('\n'),
    ).commands;
    expect(inventedElements(recorded, refined)).toEqual([
      "capture uses an element that was not recorded: //button[@id='submit']",
      "capture changed the recorded object properties of dompath://input[@id='search']",
      'desktop uses an element that was not recorded: Save',
    ]);
  });
});
