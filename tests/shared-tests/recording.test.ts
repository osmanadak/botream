import { describe, expect, it } from 'vitest';
import { describeRecording, recordingToCommands, serializeDsl, validateCommands, type RecordedWebStep } from '@task1/shared';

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
});
