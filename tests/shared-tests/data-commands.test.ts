import { describe, expect, it } from 'vitest';
import { COMMAND_DEFINITIONS, DATA_COMMANDS, collectVariables, parseDsl, validateCommands, withVariableCommands } from '@botream/shared';

describe('typed data commands (string, number, boolean, list, dictionary, datetime, datatable)', () => {
  const variable = COMMAND_DEFINITIONS.variable;

  it.each(DATA_COMMANDS)('%s runs as the variable command: every action and its params exist there', (name) => {
    const definition = COMMAND_DEFINITIONS[name];
    for (const [action, variant] of Object.entries(definition.discriminator!.variants)) {
      const target = variable.discriminator!.variants[action];
      expect(target, `variable --action:${action} (for ${name})`).toBeDefined();
      const known = new Set(target!.params.map((param) => param.name));
      for (const param of variant.params) expect(known.has(param.name), `--${param.name} of ${name} --action:${action}`).toBe(true);
    }
  });

  it('keeps variable for existing tasks but marks it as replaced', () => {
    expect(variable.supersededBy).toEqual(DATA_COMMANDS);
    expect(validateCommands(parseDsl('set --name:a --type:string --value:x\nvariable --action:uppercase --name:a').commands).filter((d) => d.severity === 'error')).toEqual([]);
  });

  it('dispatches as variable, nested blocks included', () => {
    const { commands } = parseDsl(
      [
        'set --name:items --type:list --value:["a"]',
        'if --condition:true',
        '    list --action:add --name:items --value:b',
        'endif',
        'string --action:uppercase --name:text',
      ].join('\n'),
    );
    const sent = withVariableCommands(commands);
    expect(sent[1]!.body![0]).toMatchObject({ type: 'variable', params: { action: 'add', name: 'items', value: 'b' } });
    expect(sent[2]!.type).toBe('variable');
    // The stored task keeps what the author wrote.
    expect(commands[2]!.type).toBe('string');
  });

  it('knows the type of what they give back', () => {
    const { commands } = parseDsl(
      [
        'set --name:text --type:string --value:"a,b"',
        'string --action:split --name:text --separator:, --output:parts',
        'string --action:uppercase --name:text --output:loud',
        'string --action:length --name:text --output:size',
        'list --action:join --name:parts --output:joined',
        'list --action:getat --name:parts --index:0 --output:first',
        'datetime --action:now --output:today',
        'datetime --action:format --name:today --format:dd.MM.yyyy --output:day',
      ].join('\n'),
    );
    const types = Object.fromEntries(collectVariables(commands).map((variable) => [variable.name, variable.type]));
    expect(types).toMatchObject({ parts: 'list', loud: 'string', size: 'number', joined: 'string', today: 'datetime', day: 'string' });
    expect(types.first).toBeUndefined();
  });
});
