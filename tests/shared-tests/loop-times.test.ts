import { describe, expect, it } from 'vitest';
import {
  collectVariables,
  filledVariableType,
  parseDsl,
  serializeDsl,
  summarizeCommand,
  validateCommands,
  withTimesLoopsAsRange,
  type Command,
} from '@botream/shared';

const errors = (commands: Command[]) => validateCommands(commands).filter((diagnostic) => diagnostic.severity === 'error');
const parse = (source: string) => parseDsl(source).commands;

describe('loop --type:times', () => {
  const source = ['loop --type:times --times:3 --index:i', '    log --message:"Round $i$"', 'endloop'].join('\n');

  it('parses, validates and serializes back, with no loop variable', () => {
    const { commands, diagnostics } = parseDsl(source);
    expect(diagnostics).toEqual([]);
    expect(errors(commands)).toEqual([]);
    expect(serializeDsl(commands)).toBe(source);
  });

  it('needs --times', () => {
    expect(errors(parse('loop --type:times\nendloop')).length).toBeGreaterThan(0);
  });

  it('is summarized with its count', () => {
    expect(summarizeCommand(parse(source)[0]!)).toBe('3 times · #i');
  });

  it('is sent to agents as a range loop from 1 to --times, keeping the id, --index and the body', () => {
    const tree = parse(['if --condition:true', '    loop --type:times --times:$n$ --index:i', '        log --message:x', '    endloop', 'endif'].join('\n'));
    const [block] = withTimesLoopsAsRange(tree);
    const loop = block!.body![0]!;
    expect(loop.id).toBe(tree[0]!.body![0]!.id);
    expect(loop.params).toEqual({ type: 'range', from: '1', to: '$n$', index: 'i' });
    expect(loop.body).toHaveLength(1);
    // Other loops are left as they are.
    const range = parse('loop --type:range --from:1 --to:2 --variable:k\nendloop');
    expect(withTimesLoopsAsRange(range)).toEqual(range);
  });
});

describe('the type of the variable a command fills', () => {
  const first = (source: string) => parse(source)[0]!;

  it('loop variables follow the loop type; --index is a number', () => {
    expect(filledVariableType(first('loop --type:range --from:1 --to:3 --variable:i\nendloop'), 'variable')).toBe('number');
    expect(filledVariableType(first('loop --type:datatable --table:$t$ --variable:row\nendloop'), 'variable')).toBe('record');
    expect(filledVariableType(first('loop --type:list --list:$l$ --variable:item\nendloop'), 'variable')).toBeUndefined();
    expect(filledVariableType(first('loop --type:times --times:2\nendloop'), 'index')).toBe('number');
  });

  it('--output follows the action', () => {
    expect(filledVariableType(first('wait --type:element --dompath:#a --output:ok'), 'output')).toBe('boolean');
    expect(filledVariableType(first('capture --action:gettext --dompath:#a --output:text'), 'output')).toBe('string');
    expect(filledVariableType(first('folder --action:listfiles --path:C:\\In --output:files'), 'output')).toBe('list');
    expect(filledVariableType(first('database --action:execute --session:db --query:"delete from t" --output:rows'), 'output')).toBe('number');
    expect(filledVariableType(first('humantask --action:create --title:Check --output:id'), 'output')).toBe('number');
  });

  it('error targets are records, --errormessage text and --errorline a number', () => {
    const [block] = parse(['try', '    log --message:x', 'catch --error:err --errormessage:msg --errorline:line', '    log --message:y', 'endtry'].join('\n'));
    const clause = block!.branches![0]!;
    expect(filledVariableType(clause, 'error')).toBe('record');
    expect(filledVariableType(clause, 'errormessage')).toBe('string');
    expect(filledVariableType(clause, 'errorline')).toBe('number');
  });

  it('declared variables get the same types', () => {
    const variables = collectVariables(parse(['file --action:getinfo --path:C:\\a.txt --output:info', 'image --action:exists --image:a.png --output:seen'].join('\n')));
    expect(variables.find((variable) => variable.name === 'info')).toMatchObject({ type: 'record', fields: expect.arrayContaining(['Name', 'Size']) });
    expect(variables.find((variable) => variable.name === 'seen')?.type).toBe('boolean');
  });
});
