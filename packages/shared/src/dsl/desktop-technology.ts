import type { Command, CommandParams } from '../types/commands.js';

/** The UI technology a desktop element's params ask for, when it is not auto (older agents only know UI Automation 3). */
function chosenTechnology(params: CommandParams): string | null {
  const technology = params.technology?.trim().toLowerCase();
  // capture --technology:html|uia is a web choice that every agent runs (see withBrowserUiCapturesAsDesktop).
  return technology === 'uia3' || technology === 'uia2' ? technology : null;
}

/**
 * The first desktop element found with a chosen UI technology (`--technology:uia2` or `uia3`) in a
 * tree, e.g. "--technology:uia2 on line 4", which needs an agent with
 * DESKTOP_TECHNOLOGY_CAPABILITY; null when there is none. Disabled commands are ignored.
 */
export function desktopTechnologyNeedingNewAgent(commands: readonly Command[]): string | null {
  for (const command of commands) {
    if (command.disabled) continue;
    const technology = chosenTechnology(command.params) ?? (command.branches ?? []).map((clause) => chosenTechnology(clause.params)).find(Boolean);
    if (technology) return `--technology:${technology}${command.line ? ` on line ${command.line}` : ''}`;
    const inner = desktopTechnologyNeedingNewAgent([...(command.body ?? []), ...(command.branches ?? []).flatMap((clause) => clause.body)]);
    if (inner) return inner;
  }
  return null;
}
