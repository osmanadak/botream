import { describe, expect, it } from 'vitest';
import {
  COMMAND_DEFINITIONS,
  collectVariables,
  findReferences,
  TASK_TEMPLATE_CATEGORIES,
  TASK_TEMPLATES,
  findTaskTemplate,
  parseDsl,
  serializeDsl,
  validateCommands,
  type Command,
} from '@botream/shared';
import { sequentialIds, shape } from './helpers.js';

function walk(commands: readonly Command[], visit: (command: Command) => void): void {
  for (const command of commands) {
    visit(command);
    if (command.body) walk(command.body, visit);
    for (const clause of command.branches ?? []) walk(clause.body, visit);
  }
}

describe('task templates', () => {
  it('have unique ids, a known category and something to fill in', () => {
    expect(TASK_TEMPLATES.length).toBeGreaterThanOrEqual(8);
    expect(new Set(TASK_TEMPLATES.map((template) => template.id)).size).toBe(TASK_TEMPLATES.length);
    for (const template of TASK_TEMPLATES) {
      expect(template.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(TASK_TEMPLATE_CATEGORIES).toContain(template.category);
      expect(template.title.trim()).not.toBe('');
      expect(template.description.trim()).not.toBe('');
      expect(template.inputs.length).toBeGreaterThan(0);
      expect(findTaskTemplate(template.id)).toBe(template);
    }
  });

  it.each(TASK_TEMPLATES.map((template) => [template.id, template] as const))('%s parses and validates without problems', (_id, template) => {
    const parsed = parseDsl(template.dsl, { createId: sequentialIds() });
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.commands.length).toBeGreaterThan(0);
    expect(validateCommands(parsed.commands)).toEqual([]);
  });

  it.each(TASK_TEMPLATES.map((template) => [template.id, template] as const))('%s survives a serialize/parse round trip', (_id, template) => {
    const commands = parseDsl(template.dsl, { createId: sequentialIds() }).commands;
    const again = parseDsl(serializeDsl(commands), { createId: sequentialIds() }).commands;
    expect(shape(again)).toEqual(shape(commands));
  });

  it.each(TASK_TEMPLATES.map((template) => [template.id, template] as const))('%s refers only to variables it declares, of the right type', (_id, template) => {
    const commands = parseDsl(template.dsl).commands;
    const declared = new Map(collectVariables(commands).map((variable) => [variable.name.toLowerCase(), variable]));
    walk(commands, (command) => {
      const nodes = [command, ...(command.branches ?? [])];
      for (const node of nodes) {
        for (const [param, value] of Object.entries(node.params)) {
          for (const reference of findReferences(value)) {
            // datatable --action:addcolumn --value: $row$ is the row being calculated.
            if (node.type === 'datatable' && node.params.action === 'addcolumn' && param === 'value' && reference.name.toLowerCase() === 'row') continue;
            expect(declared.has(reference.name.toLowerCase()),`${template.id}: --${param} of ${node.type} uses $${reference.name}$`).toBe(true);
          }
        }
      }
      // Typed data commands (datatable --name:report …) work on a variable of their type.
      const typed = ['string', 'number', 'list', 'dictionary', 'datetime', 'datatable'];
      if (typed.includes(command.type) && command.params.name) {
        const variable = declared.get(command.params.name.toLowerCase());
        expect(variable, `${template.id}: ${command.type} --name:${command.params.name}`).toBeDefined();
        if (variable?.type) expect(variable.type, `${template.id}: ${command.type} --name:${command.params.name}`).toBe(command.type);
      }
    });
  });

  it('use only current commands (the typed data commands, not variable)', () => {
    for (const template of TASK_TEMPLATES) {
      walk(parseDsl(template.dsl).commands, (command) => {
        expect(command.type, template.id).not.toBe('variable');
        expect(COMMAND_DEFINITIONS[command.type].supersededBy, `${template.id}: ${command.type}`).toBeUndefined();
      });
    }
  });

  it('mail templates name the account through --vault and --credential', () => {
    for (const template of TASK_TEMPLATES) {
      walk(parseDsl(template.dsl).commands, (command) => {
        if (command.type !== 'mail' && !(command.type === 'loop' && command.params.type === 'mail')) return;
        expect(command.params.vault, template.id).toBeTruthy();
        expect(command.params.credential, template.id).toBeTruthy();
      });
    }
  });

  it('mark every element to capture with a CAPTURE THIS comment right before it', () => {
    for (const template of TASK_TEMPLATES) {
      const lines = template.dsl.split('\n').map((line) => line.trim());
      lines.forEach((line, index) => {
        if (line.startsWith('capture ')) expect(lines[index - 1], `${template.id} line ${index + 1}`).toMatch(/^comment --text:"CAPTURE THIS/);
      });
    }
  });
});
