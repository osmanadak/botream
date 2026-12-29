import { describe, expect, it } from 'vitest';
import { serializeDsl, summarizeCommand } from '@botream/shared';
import { analyze, codes, parse, shape } from './helpers.js';

describe('if / elseif condition types', () => {
  it('keeps the classic expression form without --type', () => {
    expect(analyze('if --condition:$a$>5\nendif')).toEqual([]);
    expect(codes(analyze('if\nendif'))).toEqual(['missing-param']);
  });

  it.each([
    'if --type:expression --condition:$a$>5',
    'if --type:string --left:$status$ --operator:equals --right:active',
    'if --type:string --left:$name$ --operator:isempty',
    'if --type:string --left:$code$ --operator:matches --right:"^[A-Z]{3}$" --ignorecase:true',
    'if --type:number --left:$count$ --operator:">=" --right:10',
    'if --type:boolean --value:$isValid$ --is:false',
    'if --type:fileexists --path:"C:\\Reports\\*.xlsx"',
    'if --type:filenotexists --path:"C:\\in\\data.csv"',
    'if --type:folderexists --path:"C:\\Projects\\2026*"',
    'if --type:foldernotexists --path:"C:\\Archive"',
    'if --type:windowexists --window:$notepad$ --timeout:5',
    'if --type:windownotexists --window:$notepad$',
  ])('%s is valid and round-trips', (header) => {
    const source = `${header}\n    log --message:ok\nendif`;
    expect(analyze(source)).toEqual([]);
    // Canonical output may drop unnecessary quotes; the meaning must survive.
    expect(shape(parse(serializeDsl(parse(source))))).toEqual(shape(parse(source)));
  });

  it('checks params per condition type', () => {
    expect(codes(analyze('if --type:number --left:$a$ --operator:">" --right:abc\nendif'))).toEqual(['invalid-value']);
    expect(codes(analyze('if --type:string --left:$a$ --operator:like\nendif'))).toEqual(['invalid-value']);
    expect(codes(analyze('if --type:windowexists --window:notepad\nendif'))).toEqual(['invalid-value']);
    expect(codes(analyze('if --type:fileexists\nendif'))).toEqual(['missing-param']);
    expect(codes(analyze('if --type:fileexists --path:x --condition:$a$\nendif'))).toEqual(['unknown-param']);
  });

  it('supports the same types on elseif', () => {
    const source = [
      'if --type:fileexists --path:"C:\\a.txt"',
      'elseif --type:number --left:$n$ --operator:"<" --right:3',
      'elseif --condition:$x$',
      'else',
      'endif',
    ].join('\n');
    expect(analyze(source)).toEqual([]);
    expect(codes(analyze('if --condition:$a$\nelseif --type:boolean\nendif'))).toEqual(['missing-param']);
  });

  it.each([
    ['if --type:fileexists --path:"C:\\Reports\\*.xlsx"', 'File exists: C:\\Reports\\*.xlsx'],
    ['if --type:foldernotexists --path:"C:\\Archive"', 'Folder does not exist: C:\\Archive'],
    ['if --type:windowexists --window:$np$ --timeout:5', 'Window exists: $np$ (wait 5s)'],
    ['if --type:string --left:$s$ --operator:startswith --right:INV', '$s$ starts with "INV"'],
    ['if --type:string --left:$s$ --operator:isnotempty', '$s$ is not empty'],
    ['if --type:number --left:$n$ --operator:">=" --right:10', '$n$ >= 10'],
    ['if --type:boolean --value:$ok$', '$ok$ is true'],
    ['if --condition:$a$>5', '$a$>5'],
  ])('summary of %s', (header, expected) => {
    expect(summarizeCommand(parse(`${header}\nendif`)[0]!)).toBe(expected);
  });
});
