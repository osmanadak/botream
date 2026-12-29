import { describe, expect, it } from 'vitest';
import { desktopTechnologyNeedingNewAgent, parseDsl, serializeDsl, startWebCaptureRequestSchema, validateCommands } from '@botream/shared';

const parse = (source: string) => parseDsl(source).commands;

describe('--technology on desktop elements', () => {
  it('parses, validates and serializes back on desktop, wait and if', () => {
    const source = [
      'desktop --action:click --window:$w$ --by:name --target:Save --technology:uia2',
      'wait --type:desktopelement --window:$w$ --by:name --target:Done --technology:uia3',
      'if --type:desktopelementexists --window:$w$ --by:name --target:Error --technology:auto',
      'endif',
    ].join('\n');
    const { commands, diagnostics } = parseDsl(source);
    expect(diagnostics).toEqual([]);
    expect(validateCommands(commands).filter((diagnostic) => diagnostic.severity === 'error')).toEqual([]);
    expect(serializeDsl(commands)).toBe(source);
  });

  it('accepts only auto, uia3 and uia2', () => {
    const errors = validateCommands(parse('desktop --action:click --window:$w$ --by:name --target:Save --technology:msaa')).filter(
      (diagnostic) => diagnostic.severity === 'error',
    );
    expect(errors.length).toBeGreaterThan(0);
  });

  it('names the first chosen technology for agents that only know UI Automation 3', () => {
    expect(desktopTechnologyNeedingNewAgent(parse('desktop --action:click --window:$w$ --by:name --target:Save --technology:auto'))).toBeNull();
    expect(desktopTechnologyNeedingNewAgent(parse('desktop --action:click --window:$w$ --by:name --target:Save'))).toBeNull();
    const nested = parse(['loop --type:times --times:2', '    desktop --action:click --window:$w$ --by:name --target:Save --technology:uia2', 'endloop'].join('\n'));
    expect(desktopTechnologyNeedingNewAgent(nested)).toMatch(/^--technology:uia2 on line 2$/);
  });

  it('is sent with a desktop capture request', () => {
    expect(startWebCaptureRequestSchema.parse({ technology: 'uia2' }).technology).toBe('uia2');
    expect(startWebCaptureRequestSchema.safeParse({ technology: 'java' }).success).toBe(false);
  });
});
