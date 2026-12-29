import { describe, expect, it } from 'vitest';
import { collectVariables, parseDsl, serializeDsl, validateCommands, variableParts, type Command } from '@botream/shared';

const parse = (source: string): Command[] => parseDsl(source).commands;
const codes = (source: string) => validateCommands(parse(source)).map((diagnostic) => diagnostic.code);

describe('throw', () => {
  it('needs a message, except inside catch where it passes the caught error on', () => {
    expect(codes('throw --message:"Invoice $no$ has no total"')).toEqual([]);
    expect(codes('throw')).toEqual(['missing-param']);
    expect(codes(['try', '    log --message:x', 'catch', '    throw', 'endtry'].join('\n'))).toEqual([]);
    // In the try section (not the catch) there is nothing to pass on.
    expect(codes(['try', '    throw', 'catch', 'endtry'].join('\n'))).toEqual(['missing-param']);
  });

  it('round-trips in the DSL', () => {
    const source = ['try', '    throw --message:"Stop here"', 'catch', '    throw', 'finally', '    log --message:done', 'endtry'].join('\n');
    expect(serializeDsl(parse(source))).toBe(source);
  });
});

describe('variableParts', () => {
  it('knows what is inside each kind of variable', () => {
    const variables = collectVariables(
      parse(
        [
          'set --name:items --type:list --value:["a"]',
          'set --name:config --type:dictionary --value:{"env": "prod", "max retries": 3}',
          'set --name:people --type:datatable --value:{"columns": ["Name", "Age"], "rows": []}',
          'set --name:title --type:string',
          'set --name:n --type:number',
          'restapi --action:get --url:x --output:response',
          'try',
          'catch --error:err',
          'endtry',
          'loop --type:eachfile --folder:C:\\In --variable:file',
          'endloop',
        ].join('\n'),
      ),
    );
    const parts = Object.fromEntries(variables.map((variable) => [variable.name, variableParts(variable)]));
    expect(parts.items).toEqual({ shape: 'list', keys: [] });
    // Keys with spaces cannot follow a dot, so they are not offered.
    expect(parts.config).toEqual({ shape: 'keyed', keys: ['env'] });
    expect(parts.people).toEqual({ shape: 'table', keys: ['Name', 'Age'] });
    expect(parts.title?.shape).toBe('text');
    expect(parts.n?.shape).toBe('value');
    expect(parts.response?.keys).toContain('StatusCode');
    expect(parts.file?.keys).toContain('Extension');
    expect(parts.err?.keys).toEqual(['Message', 'Type', 'CommandLine', 'CommandType', 'Timestamp']);
    expect(parts.System?.keys).toEqual(expect.arrayContaining(['Date', 'Machine', 'Clipboard', 'TaskName']));
  });
});
