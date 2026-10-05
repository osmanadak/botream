import { App, Button, Tooltip } from 'antd';
import { MedicineBoxOutlined } from '@ant-design/icons';
import { applyHealedProperties, parseElementProperties, propertyLabel, type Command, type HealingSuggestion } from '@task1/shared';
import { editorActions } from '@/components/Editor/editorActions';
import { useResolveHealing } from '@/hooks/useHealings';
import { palette } from '@/theme/themeConfig';
import { getErrorMessage } from '@/utils/apiError';
import { propertiesPatch } from './elementProperties';

/** Properties that tell a person which element it is, most telling first. */
const TELLING: Record<HealingSuggestion['kind'], readonly string[]> = {
  web: ['text', 'aria-label', 'placeholder', 'id', 'name', 'title'],
  desktop: ['name', 'automationid', 'classname'],
};

/**
 * Shown on a command whose element the agent could not find and replaced with the most similar
 * one (self-healing): how often and how similar, and the element used. Apply puts that element's
 * properties into the table (and so the locator); Dismiss forgets the suggestion.
 */
export function HealingSuggestionCard({ command, suggestion }: { command: Command; suggestion: HealingSuggestion }) {
  const { message } = App.useApp();
  const resolve = useResolveHealing();
  const kind = suggestion.kind;
  const gate = suggestion.properties[kind === 'web' ? 'tag' : 'controltype'] ?? 'element';
  const label = TELLING[kind].map((name) => [name, suggestion.properties[name]] as const).find(([, value]) => value);
  const percent = Math.floor(suggestion.score * 100);

  const done = (applied: boolean) =>
    resolve.mutate(
      { commandId: command.id, applied },
      {
        onSuccess: () => void message.success(applied ? 'Suggestion applied. Save the task to keep it.' : 'Suggestion dismissed'),
        onError: (error) => void message.error(getErrorMessage(error)),
      },
    );

  const apply = () => {
    const properties = parseElementProperties(kind, command.params.properties);
    const next = applyHealedProperties(kind, properties, suggestion.properties, suggestion.healed);
    const params = { ...command.params };
    for (const [name, value] of Object.entries(propertiesPatch(kind, next))) {
      if (value === undefined) delete params[name];
      else params[name] = value;
    }
    editorActions.setParams(command.id, params);
    done(true);
  };

  return (
    <div className="mx-5 mt-4 flex flex-col gap-2 rounded-lg px-3 py-2.5" style={{ background: '#fffaeb', border: '1px solid #fedf89' }}>
      <div className="flex items-start gap-2" style={{ fontSize: 13, color: '#93370d' }}>
        <MedicineBoxOutlined style={{ marginTop: 3 }} />
        {suggestion.used ? (
          <span>
            <b>Self-healed</b> in {suggestion.count === 1 ? 'a run' : `${suggestion.count} runs`} (last {new Date(suggestion.lastAt).toLocaleString()}): the element was not
            found, so a {percent} % similar one was used.
          </span>
        ) : (
          <span>
            <b>Not found</b> in {suggestion.count === 1 ? 'a run' : `${suggestion.count} runs`} (last {new Date(suggestion.lastAt).toLocaleString()}). Self-healing found a{' '}
            {percent} % similar element but did not use it (the task only suggests, or the click cannot be undone), so the step failed.
          </span>
        )}
      </div>
      <div className="truncate" style={{ fontSize: 12.5, color: palette.textStrong }} title={suggestion.healed}>
        Used: <code>{gate}</code>
        {label && (
          <>
            {' '}
            {propertyLabel(kind, label[0]).toLowerCase()} <code>{label[1]}</code>
          </>
        )}
      </div>
      <div className="flex gap-2">
        <Tooltip title="Put the properties of the element used into the table, so the task finds it directly">
          <Button size="small" type="primary" loading={resolve.isPending} onClick={apply}>
            Apply
          </Button>
        </Tooltip>
        <Button size="small" disabled={resolve.isPending} onClick={() => done(false)}>
          Dismiss
        </Button>
      </div>
    </div>
  );
}
