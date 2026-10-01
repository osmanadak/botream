import { Button, Tooltip } from 'antd';
import { BorderOutlined } from '@ant-design/icons';
import { findNode, updateParams } from '@task1/shared';
import { useEditorStore } from '@/store/editorStore';
import { palette } from '@/theme/themeConfig';

const AREA_PARAMS = ['x', 'y', 'width', 'height'] as const;

/**
 * Under --window of `wait --type:screenchange`: which area is watched, a button that lets the
 * user drag it on the agent's screen, and one that goes back to the whole window (or screen).
 */
export function RegionSummary({ onMark }: { onMark: () => void }) {
  const selectedId = useEditorStore((state) => state.selectedId);
  const params = useEditorStore((state) => (state.selectedId ? findNode(state.commands, state.selectedId)?.node.params : undefined));
  if (!params || !selectedId) return null;

  const whole = params.window ? 'window' : 'screen';
  const hasArea = Boolean(params.width && params.height);
  const clear = () => {
    const { commands, setCommands } = useEditorStore.getState();
    const next = Object.fromEntries(Object.entries(params).filter(([name]) => !(AREA_PARAMS as readonly string[]).includes(name)));
    setCommands(updateParams(commands, selectedId, next), selectedId);
  };

  return (
    <div className="flex items-center gap-2 rounded-lg px-2.5 py-2" style={{ background: palette.pageBg, border: `1px solid ${palette.border}` }}>
      <BorderOutlined style={{ color: hasArea ? palette.primary : palette.textSubtle }} />
      <span className="min-w-0 flex-1 truncate" style={{ fontSize: 12, color: palette.text }}>
        {hasArea ? (
          <>
            <b>
              {params.width} × {params.height}
            </b>{' '}
            px at {params.x ?? 0}, {params.y ?? 0} of the {whole}
          </>
        ) : (
          <>Watching the whole {whole}</>
        )}
      </span>
      {hasArea && (
        <Tooltip title={`Watch the whole ${whole} again`}>
          <Button size="small" type="text" onClick={clear}>
            Clear
          </Button>
        </Tooltip>
      )}
      <Tooltip title="Drag a rectangle on the agent's screen around the part that changes">
        <Button size="small" type="primary" ghost icon={<BorderOutlined />} onClick={onMark}>
          Mark area
        </Button>
      </Tooltip>
    </div>
  );
}
