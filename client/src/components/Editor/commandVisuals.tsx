import type { ReactNode } from 'react';
import {
  AimOutlined,
  ApiOutlined,
  BranchesOutlined,
  ChromeOutlined,
  ClockCircleOutlined,
  CodeOutlined,
  DatabaseOutlined,
  DesktopOutlined,
  EditOutlined,
  ExportOutlined,
  FieldTimeOutlined,
  FileExcelOutlined,
  FileOutlined,
  FolderOutlined,
  ImportOutlined,
  MailOutlined,
  MessageOutlined,
  NodeIndexOutlined,
  PlayCircleOutlined,
  ProfileOutlined,
  RetweetOutlined,
  SafetyOutlined,
  StepForwardOutlined,
  StopOutlined,
  TagOutlined,
  WindowsOutlined,
} from '@ant-design/icons';
import { COMMAND_DEFINITIONS, type ClauseName, type CommandCategory, type CommandName } from '@task1/shared';

export const CATEGORY_COLORS: Record<CommandCategory, { color: string; background: string }> = {
  General: { color: '#475467', background: '#f2f4f7' },
  'Flow Control': { color: '#6d28d9', background: '#f3effe' },
  Web: { color: '#0e7490', background: '#ecfeff' },
  Desktop: { color: '#1d4ed8', background: '#eff6ff' },
  Data: { color: '#047857', background: '#ecfdf5' },
  Communication: { color: '#c2410c', background: '#fff7ed' },
  System: { color: '#a16207', background: '#fefce8' },
};

const COMMAND_ICONS: Record<CommandName, ReactNode> = {
  comment: <MessageOutlined />,
  set: <TagOutlined />,
  log: <ProfileOutlined />,
  messagebox: <MessageOutlined />,
  delay: <ClockCircleOutlined />,
  input: <ImportOutlined />,
  output: <ExportOutlined />,
  if: <BranchesOutlined />,
  loop: <RetweetOutlined />,
  try: <SafetyOutlined />,
  break: <StopOutlined />,
  continue: <StepForwardOutlined />,
  runtask: <PlayCircleOutlined />,
  browser: <ChromeOutlined />,
  capture: <AimOutlined />,
  wait: <FieldTimeOutlined />,
  window: <WindowsOutlined />,
  desktop: <DesktopOutlined />,
  variable: <EditOutlined />,
  excel: <FileExcelOutlined />,
  database: <DatabaseOutlined />,
  mail: <MailOutlined />,
  restapi: <ApiOutlined />,
  file: <FileOutlined />,
  folder: <FolderOutlined />,
  run: <CodeOutlined />,
};

const LABELS: Partial<Record<CommandName | ClauseName, string>> = {
  messagebox: 'Message box',
  runtask: 'Run task',
  restapi: 'REST API',
  elseif: 'Else if',
};

export function commandLabel(type: CommandName | ClauseName): string {
  return LABELS[type] ?? type.charAt(0).toUpperCase() + type.slice(1);
}

export function commandIcon(type: CommandName): ReactNode {
  return COMMAND_ICONS[type] ?? <NodeIndexOutlined />;
}

export function commandColors(type: CommandName) {
  return CATEGORY_COLORS[COMMAND_DEFINITIONS[type].category];
}

interface CommandIconTileProps {
  type: CommandName;
  size?: number;
}

/** Small colored tile with the command's icon. */
export function CommandIconTile({ type, size = 26 }: CommandIconTileProps) {
  const colors = commandColors(type);
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center"
      style={{ width: size, height: size, borderRadius: 7, fontSize: size * 0.52, ...colors }}
    >
      {commandIcon(type)}
    </span>
  );
}
